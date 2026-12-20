-- Owner, Dec 20: FTOs no longer add items to a station or take lines off the Set aside list.
-- Same functions as 20261220000100_v2_set_aside, only the permission changes:
-- report.submit (FTO and up) -> walkthrough.write (supervisor and up).
-- No table or data change; existing Adds and set-aside rows stay exactly as they are.

-- Take something off the list without adding it anywhere (no stock change).
create or replace function public.close_set_aside(p_id uuid, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
begin
  update public.set_asides s set closed_at = now(), closed_by = v_actor,
    close_reason = coalesce(nullif(left(btrim(p_reason), 300), ''), 'Removed from the list')
  where s.id = p_id and s.organization_id = public.current_org() and s.closed_at is null;
  if not found then raise exception 'That set-aside line was not found.'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

-- Add items to a station. Lines: [{item_id, qty, set_aside_id?}].
-- With set_aside_id the line uses up that set-aside amount (same item, not more than is left).
-- Without it the note says where the items came from ("Other: ...").
create or replace function public.add_to_station(
  p_location_id uuid, p_lines jsonb, p_note text default null, p_client_submission_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_loc public.locations%rowtype;
  v_batch uuid;
  v_line jsonb;
  v_item uuid;
  v_qty int;
  v_sa uuid;
  v_s public.set_asides%rowtype;
  v_from text;
  v_by text;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_ev bigint;
  v_n int := 0;
begin
  select * into v_loc from public.locations where id = p_location_id and organization_id = v_org and active;
  if not found then raise exception 'Pick a station.'; end if;
  if v_loc.type = 'hub' then raise exception 'Freehold gets stock with Receive delivery.'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Nothing to add.'; end if;
  if jsonb_array_length(p_lines) > 300 then raise exception 'Too many lines.'; end if;
  if p_client_submission_id is not null then
    select id into v_batch from public.batches where organization_id = v_org and client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'duplicate', true, 'batch_id', v_batch); end if;
  end if;

  insert into public.batches (type, location_id, actor_user_id, client_submission_id, note, finished_at)
  values ('delivery', p_location_id, v_actor, p_client_submission_id, coalesce('Added: ' || v_note, 'Added'), now())
  returning id into v_batch;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    begin
      v_item := (v_line->>'item_id')::uuid;
      v_qty := (v_line->>'qty')::int;
      v_sa := nullif(v_line->>'set_aside_id', '')::uuid;
    exception when others then
      raise exception 'Each line needs an item and a whole number.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 100000 then raise exception 'Add 1 or more.'; end if;
    if not exists (select 1 from public.items where id = v_item and organization_id = v_org) then
      raise exception 'Unknown item.';
    end if;
    if public._is_tank_item(v_item) then raise exception 'Oxygen tanks are moved with Oxygen swap.'; end if;

    if v_sa is not null then
      select * into v_s from public.set_asides s
      where s.id = v_sa and s.organization_id = v_org and s.closed_at is null for update;
      if not found then raise exception 'That set-aside line is no longer on the list.'; end if;
      if v_s.item_id <> v_item then raise exception 'The set-aside line is for a different item.'; end if;
      if v_qty > v_s.qty_left then
        raise exception 'Only % left from that set-aside line.', v_s.qty_left;
      end if;
      select name into v_from from public.locations where id = v_s.from_location_id;
      select display_name into v_by from public.app_users where id = v_s.set_by;
      insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
      values ('delivery_received', v_item, p_location_id, v_qty, v_actor, v_batch,
        left('Added: set aside from ' || v_from || coalesce(' by ' || v_by, '')
          || ' (' || to_char(v_s.set_at at time zone 'America/New_York', 'Mon DD') || ')'
          || coalesce('. ' || v_note, ''), 500))
      returning id into v_ev;
      update public.set_asides set qty_left = qty_left - v_qty where id = v_s.id;
      insert into public.set_aside_adds (set_aside_id, event_id, qty) values (v_s.id, v_ev, v_qty);
    else
      insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
      values ('delivery_received', v_item, p_location_id, v_qty, v_actor, v_batch,
        left('Added: other' || coalesce(' - ' || v_note, ' (no note)'), 500));
    end if;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('status', 'ok', 'lines', v_n, 'batch_id', v_batch);
end $$;

revoke all on function public.close_set_aside(uuid, text) from public, anon, authenticated;
grant execute on function public.close_set_aside(uuid, text) to authenticated;
revoke all on function public.add_to_station(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.add_to_station(uuid, jsonb, text, text) to authenticated;
