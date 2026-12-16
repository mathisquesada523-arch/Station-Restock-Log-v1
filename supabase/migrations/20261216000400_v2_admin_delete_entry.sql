-- Admin: delete a saved entry for good (owner, Dec 16, 2026: "a remove button on the Activity
-- page, but only admin can delete things completely"). One entry = one batch: a crew entry,
-- restock, delivery or count, with every line saved together. Its reversals/undos go too, and
-- its count requests (needs). A full copy is written to config_changes before anything is
-- deleted. The ledger stays locked for everything else: the guard only lets a DELETE through
-- while this function has switched it on for its own transaction.

create or replace function public.stock_events_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('restock.admin_delete', true) = 'on' then
    return old;
  end if;
  raise exception 'Stock history cannot be edited or deleted. Record a correction instead.'
    using errcode = 'P0001';
end $$;

create or replace function public.admin_delete_entry(p_batch_id uuid, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_b public.batches%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_events bigint[];
  v_fixes bigint[];
  v_fix_batches uuid[];
  v_needs uuid[];
  v_lines int;
begin
  if char_length(v_reason) < 3 then raise exception 'Say why (3 characters or more).'; end if;
  select * into v_b from public.batches where id = p_batch_id and organization_id = v_org for update;
  if not found then raise exception 'That entry was not found.'; end if;
  if v_b.type = 'void' then
    raise exception 'This is a reversal. Delete the original entry instead; its reversal goes with it.';
  end if;

  select coalesce(array_agg(id), '{}') into v_events from public.stock_events where batch_id = v_b.id;
  select coalesce(array_agg(id), '{}') into v_needs from public.needs where batch_id = v_b.id;
  if exists (select 1 from public.stock_events e where e.need_id = any(v_needs) and e.batch_id <> v_b.id) then
    raise exception 'A later restock filled a request from this count. Delete that restock first.';
  end if;
  select coalesce(array_agg(id), '{}'), coalesce(array_agg(distinct batch_id), '{}') into v_fixes, v_fix_batches
    from public.stock_events where corrects_event_id = any(v_events);

  insert into public.config_changes (organization_id, changed_by, table_name, row_id, action, before, after)
  values (v_org, v_actor, 'batches', v_b.id::text, 'admin_delete_entry', jsonb_build_object(
    'batch', to_jsonb(v_b),
    'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.id), '[]') from public.stock_events e
               where e.id = any(v_events) or e.id = any(v_fixes)),
    'needs', (select coalesce(jsonb_agg(to_jsonb(n)), '[]') from public.needs n where n.id = any(v_needs))),
    jsonb_build_object('reason', v_reason));

  perform set_config('restock.admin_delete', 'on', true);
  delete from public.stock_events where id = any(v_fixes);
  delete from public.stock_events where id = any(v_events);
  get diagnostics v_lines = row_count;
  perform set_config('restock.admin_delete', 'off', true);

  delete from public.needs where id = any(v_needs);
  delete from public.batches b where b.id = any(v_fix_batches) and b.type = 'void'
    and not exists (select 1 from public.stock_events e where e.batch_id = b.id);
  delete from public.batches where id = v_b.id;

  return jsonb_build_object('status', 'ok', 'actor', v_actor, 'lines', v_lines, 'reversals', cardinality(v_fixes));
end $$;
revoke all on function public.admin_delete_entry(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_delete_entry(uuid, text) to authenticated;
