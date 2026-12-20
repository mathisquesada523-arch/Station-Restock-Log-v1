-- Owner, Dec 20 (FTO live test): FTOs could still put items on the Set aside list
-- (record_set_aside needed only report.submit) and read that list. Since FTOs no longer
-- Add items (20261220000500), both now need walkthrough.write (supervisor and up).
-- Same bodies as 20261220000100_v2_set_aside; set_aside_list becomes plpgsql so the
-- permission is checked even when the list is empty.
-- No table or data change; existing set-aside rows stay exactly as they are.

create or replace function public.record_set_aside(
  p_location_id uuid, p_lines jsonb, p_client_submission_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_line jsonb;
  v_item uuid;
  v_qty int;
  v_n int := 0;
begin
  if not exists (select 1 from public.locations where id = p_location_id and organization_id = v_org and active) then
    raise exception 'Pick a station.';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Nothing to set aside.';
  end if;
  if jsonb_array_length(p_lines) > 300 then raise exception 'Too many lines.'; end if;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    begin
      v_item := (v_line->>'item_id')::uuid;
      v_qty := (v_line->>'qty')::int;
    exception when others then
      raise exception 'Each line needs an item and a whole number.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 100000 then raise exception 'Set aside 1 or more.'; end if;
    if not exists (select 1 from public.items where id = v_item and organization_id = v_org) then
      raise exception 'Unknown item.';
    end if;
    if public._is_tank_item(v_item) then raise exception 'Oxygen tanks are moved with Oxygen swap, not set aside.'; end if;
    insert into public.set_asides (from_location_id, item_id, qty, qty_left, set_by, client_submission_id)
    values (p_location_id, v_item, v_qty, v_qty, v_actor, p_client_submission_id)
    on conflict (organization_id, client_submission_id, item_id) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return jsonb_build_object('status', 'ok', 'set_aside', v_n);
end $$;

-- What is waiting to be added somewhere (oldest first).
create or replace function public.set_aside_list()
returns table (
  id uuid, from_location_id uuid, from_location_name text, item_id uuid, item_name text,
  qty int, qty_left int, set_by_name text, set_by_me boolean, set_at timestamptz
) language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
begin
  return query
  select s.id, s.from_location_id, l.name, s.item_id, i.name, s.qty, s.qty_left,
    u.display_name, s.set_by = v_actor, s.set_at
  from public.set_asides s
  join public.locations l on l.id = s.from_location_id
  join public.items i on i.id = s.item_id
  left join public.app_users u on u.id = s.set_by
  where s.organization_id = public.current_org() and s.qty_left > 0 and s.closed_at is null
  order by s.set_at, l.name, i.name;
end $$;

revoke all on function public.record_set_aside(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_set_aside(uuid, jsonb, text) to authenticated;
revoke all on function public.set_aside_list() from public, anon, authenticated;
grant execute on function public.set_aside_list() to authenticated;
