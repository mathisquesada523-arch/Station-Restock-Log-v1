-- NOT APPLIED
-- Admin Delete for good failed on a MOG refill: oxygen_bottle_fills still pointed at the batch
-- (oxygen_bottle_fills_batch_id_fkey). Same admin_delete_entry as 20261221001700, plus the fill
-- rows for that batch are copied into the audit log and removed before the batch is deleted.
-- Reverse/undo does not delete the batch, so void_event is unchanged.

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
  v_all_batches uuid[];
  v_needs uuid[];
  v_lines int;
  v_bottle uuid;
  v_first public.oxygen_bottle_moves%rowtype;
  v_prev public.oxygen_bottle_moves%rowtype;
  v_bottles_back int := 0;
  v_bottles_kept int := 0;
  v_findings int := 0;
  v_fills int := 0;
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
  v_all_batches := array_append(v_fix_batches, v_b.id);

  insert into public.config_changes (organization_id, changed_by, table_name, row_id, action, before, after)
  values (v_org, v_actor, 'batches', v_b.id::text, 'admin_delete_entry', jsonb_build_object(
    'batch', to_jsonb(v_b),
    'events', (select coalesce(jsonb_agg(to_jsonb(e) order by e.id), '[]') from public.stock_events e
               where e.id = any(v_events) or e.id = any(v_fixes)),
    'needs', (select coalesce(jsonb_agg(to_jsonb(n)), '[]') from public.needs n where n.id = any(v_needs)),
    'bottle_moves', (select coalesce(jsonb_agg(to_jsonb(m) order by m.id), '[]') from public.oxygen_bottle_moves m
               where m.batch_id = any(v_all_batches)),
    'bottle_fills', (select coalesce(jsonb_agg(to_jsonb(f) order by f.id), '[]') from public.oxygen_bottle_fills f
               where f.batch_id = any(v_all_batches)),
    'eom_findings', (select coalesce(jsonb_agg(to_jsonb(f)), '[]') from public.eom_findings f
               where f.batch_id = any(v_all_batches))),
    jsonb_build_object('reason', v_reason));

  -- Oxygen bottles this entry moved.
  for v_bottle in select distinct m.bottle_id from public.oxygen_bottle_moves m where m.batch_id = any(v_all_batches) loop
    perform 1 from public.oxygen_bottles where id = v_bottle for update;
    select * into v_first from public.oxygen_bottle_moves m
      where m.bottle_id = v_bottle and m.batch_id = any(v_all_batches) order by m.id limit 1;
    if exists (select 1 from public.oxygen_bottle_moves m where m.bottle_id = v_bottle and m.id > v_first.id
               and (m.batch_id is null or not (m.batch_id = any(v_all_batches)))) then
      update public.oxygen_bottle_moves set batch_id = null
        where bottle_id = v_bottle and batch_id = any(v_all_batches);
      v_bottles_kept := v_bottles_kept + 1;
    else
      select * into v_prev from public.oxygen_bottle_moves m
        where m.bottle_id = v_bottle and m.id < v_first.id order by m.id desc limit 1;
      update public.oxygen_bottles set status = v_first.from_status, location_id = v_first.from_location_id,
        updated_at = v_prev.at, updated_by = v_prev.actor_user_id
        where id = v_bottle;
      delete from public.oxygen_bottle_moves where bottle_id = v_bottle and batch_id = any(v_all_batches);
      v_bottles_back := v_bottles_back + 1;
    end if;
  end loop;

  -- MOG fills point at the batch. Remove them so the batch can be deleted.
  delete from public.oxygen_bottle_fills where batch_id = any(v_all_batches);
  get diagnostics v_fills = row_count;

  -- EOM findings keep their record, without the link to the deleted stock use.
  update public.eom_findings set batch_id = null where batch_id = any(v_all_batches);
  get diagnostics v_findings = row_count;

  perform set_config('restock.admin_delete', 'on', true);
  delete from public.stock_events where id = any(v_fixes);
  delete from public.stock_events where id = any(v_events);
  get diagnostics v_lines = row_count;
  perform set_config('restock.admin_delete', 'off', true);

  delete from public.needs where id = any(v_needs);
  delete from public.batches b where b.id = any(v_fix_batches) and b.type = 'void'
    and not exists (select 1 from public.stock_events e where e.batch_id = b.id);
  delete from public.batches where id = v_b.id;

  return jsonb_build_object('status', 'ok', 'actor', v_actor, 'lines', v_lines, 'reversals', cardinality(v_fixes),
    'bottles_back', v_bottles_back, 'bottles_kept', v_bottles_kept, 'eom_findings', v_findings, 'bottle_fills', v_fills);
end $$;
revoke all on function public.admin_delete_entry(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_delete_entry(uuid, text) to authenticated;

notify pgrst, 'reload schema';
