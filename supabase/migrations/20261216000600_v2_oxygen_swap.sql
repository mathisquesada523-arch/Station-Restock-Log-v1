-- Oxygen, take 2 (owner, Dec 16, 2026). "No one is ever going to need an empty tank."
-- How it really works: a crew uses a tank and leaves the empty at the station; a supervisor
-- brings full tanks from Station 32 and takes ALL the empties back, one for one; the oxygen
-- vendor swaps empties for fulls at 32. Same flow for D and M tanks.
--
-- 1. Empty-tank items leave PAR, counts, stock screens and needs (_par_table skips them).
--    Tank items supplied by another station also leave the Freehold hub's lists.
-- 2. A crew logging a full tank used adds the same number of empties at that station
--    (trigger, same batch). Voiding that usage takes the empties back off.
-- 3. oxygen_status(): per station and tank size, fulls on hand, PAR, empties waiting.
-- 4. oxygen_swap(): one save = fulls moved from 32 to the station + empties moved back to 32.
--    Plain transfers, so Activity > Reverse works as for any restock. 32's empties are not shown.
-- 5. set_empty_tanks(): a supervisor fixes the empties number at a station (a count line).

create or replace function public._par_table(p_location uuid)
returns table (location_id uuid, item_id uuid, par int, par_is_override boolean, par_set boolean)
language sql stable security definer set search_path = '' as $$
  with station as (
    select l.id as location_id, i.id as item_id, l.type, l.organization_id,
      coalesce(po.par, ceil(i.par_per_ambulance * l.ambulance_count
        + case when l.type = 'main' then i.main_station_buffer else 0 end)::int) as par,
      po.par is not null as ovr,
      (po.par is not null or i.par_per_ambulance > 0 or (l.type = 'main' and i.main_station_buffer > 0)) as par_set
    from public.locations l
    join public.items i on i.organization_id = l.organization_id
    left join public.par_overrides po on po.location_id = l.id and po.item_id = i.id
    where l.active and i.active and not i.hub_only and i.empty_of is null and l.type <> 'hub'
  ),
  hub as (
    select h.id as location_id, i.id as item_id,
      coalesce(po.par, (select coalesce(sum(s.par), 0) from station s
        where s.item_id = i.id and s.organization_id = h.organization_id))::int as par,
      po.par is not null as ovr,
      (po.par is not null or exists (select 1 from station s where s.item_id = i.id and s.par_set)) as par_set
    from public.locations h
    join public.items i on i.organization_id = h.organization_id
    left join public.par_overrides po on po.location_id = h.id and po.item_id = i.id
    where h.type = 'hub' and h.active and i.active and i.empty_of is null and i.supply_location_id is null
  )
  select location_id, item_id, par, ovr, par_set from station where p_location is null or location_id = p_location
  union all
  select location_id, item_id, par, ovr, par_set from hub where p_location is null or location_id = p_location
$$;

-- Crew use of a full tank leaves an empty at the station. Voiding that use takes it back off.
create or replace function public._oxygen_empties()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_empty uuid;
  v_orig public.stock_events%rowtype;
  v_auto bigint;
begin
  if new.event_type = 'usage' and not new.is_void then
    select i.id into v_empty from public.items i where i.empty_of = new.item_id limit 1;
    if v_empty is not null then
      insert into public.stock_events (organization_id, event_type, item_id, location_id, quantity, occurred_at,
        actor_user_id, batch_id, note, device_label)
      values (new.organization_id, 'adjustment', v_empty, new.location_id, new.quantity, new.occurred_at,
        new.actor_user_id, new.batch_id, 'Empty left by crew use', new.device_label);
    end if;
  elsif new.is_void and new.corrects_event_id is not null then
    select * into v_orig from public.stock_events e where e.id = new.corrects_event_id;
    if v_orig.event_type = 'usage' then
      select e.id into v_auto from public.stock_events e
      join public.items i on i.id = e.item_id and i.empty_of = v_orig.item_id
      where e.batch_id = v_orig.batch_id and e.event_type = 'adjustment' and not e.is_void
        and e.note = 'Empty left by crew use' and e.quantity = v_orig.quantity
        and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)
      order by e.id limit 1;
      if v_auto is not null then
        insert into public.stock_events (organization_id, event_type, item_id, location_id, quantity,
          actor_user_id, batch_id, corrects_event_id, is_void, note)
        select e.organization_id, 'adjustment', e.item_id, e.location_id, -e.quantity,
          new.actor_user_id, new.batch_id, e.id, true, new.note
        from public.stock_events e where e.id = v_auto;
      end if;
    end if;
  end if;
  return null;
end $$;
revoke all on function public._oxygen_empties() from public, anon, authenticated;

create trigger stock_events_oxygen_empties after insert on public.stock_events
  for each row execute function public._oxygen_empties();

-- Per station and tank size: fulls on hand, PAR, empties waiting. Supplier stations (32) skip
-- their own items: their empties go back to the vendor, outside the app.
create or replace function public.oxygen_status(p_location uuid default null)
returns table (
  location_id uuid, location_name text, region_name text, station_number int,
  item_id uuid, item_name text, empty_item_id uuid, supply_location_id uuid, supply_name text,
  fulls int, par int, empties int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('stock.read_all') then
    raise exception 'You do not have access to stock levels.' using errcode = '42501';
  end if;
  return query
  select l.id, l.name, r.name, l.station_number,
    f.id, f.name, e.id, f.supply_location_id, sl.name,
    coalesce(sf.on_hand, 0)::int, coalesce(p.par, 0), greatest(coalesce(se.on_hand, 0), 0)::int
  from public.items f
  join public.items e on e.empty_of = f.id and e.active
  join public.locations l on l.organization_id = f.organization_id and l.active and l.type <> 'hub'
    and l.id is distinct from f.supply_location_id
  left join public.regions r on r.id = l.region_id
  left join public.locations sl on sl.id = f.supply_location_id
  left join public._par_table(p_location) p on p.location_id = l.id and p.item_id = f.id
  left join public._stock_rows(p_location) sf on sf.location_id = l.id and sf.item_id = f.id
  left join public._stock_rows(p_location) se on se.location_id = l.id and se.item_id = e.id
  where f.organization_id = public.current_org() and f.active
    and (p_location is null or l.id = p_location)
  order by l.sort_order, l.station_number, f.sort_order, f.name;
end $$;
revoke all on function public.oxygen_status(uuid) from public, anon, authenticated;
grant execute on function public.oxygen_status(uuid) to authenticated;

-- One swap at a station: p_lines = [{ item_id: <full tank item>, fulls: n, empties: n }].
create or replace function public.oxygen_swap(
  p_location_id uuid, p_lines jsonb, p_client_submission_id text default null, p_note text default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_full public.items%rowtype;
  v_empty uuid;
  v_batch uuid;
  v_line jsonb;
  v_fulls int;
  v_empties int;
  v_need uuid;
  v_lines int := 0;
begin
  perform 1 from public.locations l where l.id = p_location_id and l.organization_id = v_org and l.active and l.type <> 'hub';
  if not found then raise exception 'That station is not available.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one tank.';
  end if;
  if p_client_submission_id is not null then
    select b.id into v_batch from public.batches b
    where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'duplicate', true); end if;
  end if;

  for v_line in select x from jsonb_array_elements(p_lines) x loop
    select * into v_full from public.items i
    where i.id = (v_line ->> 'item_id')::uuid and i.organization_id = v_org and i.active and i.supply_location_id is not null;
    if not found then raise exception 'One of the tanks is no longer available. Reload and try again.'; end if;
    if v_full.supply_location_id = p_location_id then raise exception 'Tanks for % come from this station.', v_full.name; end if;
    select i.id into v_empty from public.items i where i.empty_of = v_full.id and i.active limit 1;
    v_fulls := coalesce((v_line ->> 'fulls')::int, 0);
    v_empties := coalesce((v_line ->> 'empties')::int, 0);
    if v_fulls < 0 or v_empties < 0 or v_fulls > 1000 or v_empties > 1000 then
      raise exception 'Tank numbers for % must be 0 or more.', v_full.name;
    end if;
    if v_empties > 0 and v_empty is null then raise exception '% has no empty-tank item.', v_full.name; end if;
    if v_fulls = 0 and v_empties = 0 then continue; end if;

    if v_batch is null then
      insert into public.batches (type, location_id, from_location_id, actor_user_id, client_submission_id, note, finished_at)
      values ('transfer', p_location_id, v_full.supply_location_id, v_actor, p_client_submission_id,
        coalesce(left(p_note, 500), 'Oxygen swap'), now())
      returning id into v_batch;
    end if;

    if v_fulls > 0 then
      select n.id into v_need from public.needs n
      where n.location_id = p_location_id and n.item_id = v_full.id and n.cancelled_at is null
      order by n.created_at limit 1;
      insert into public.stock_events (event_type, item_id, location_id, from_location_id, quantity, actor_user_id, batch_id, need_id, note)
      values ('transfer', v_full.id, p_location_id, v_full.supply_location_id, v_fulls, v_actor, v_batch, v_need, 'Oxygen swap: full tanks dropped');
      v_lines := v_lines + 1;
    end if;
    if v_empties > 0 then
      insert into public.stock_events (event_type, item_id, location_id, from_location_id, quantity, actor_user_id, batch_id, note)
      values ('transfer', v_empty, v_full.supply_location_id, p_location_id, v_empties, v_actor, v_batch, 'Oxygen swap: empties picked up');
      v_lines := v_lines + 1;
    end if;
  end loop;

  if v_batch is null then raise exception 'Enter at least one tank dropped or picked up.'; end if;
  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'lines', v_lines);
end $$;
revoke all on function public.oxygen_swap(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.oxygen_swap(uuid, jsonb, text, text) to authenticated;

-- Fix the empties number at a station (it was wrong, or a tank went back another way).
create or replace function public.set_empty_tanks(p_location_id uuid, p_full_item_id uuid, p_qty int)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_empty uuid;
  v_batch uuid;
begin
  if p_qty is null or p_qty < 0 or p_qty > 1000 then raise exception 'Enter 0 or more empty tanks.'; end if;
  perform 1 from public.locations l where l.id = p_location_id and l.organization_id = v_org and l.active and l.type <> 'hub';
  if not found then raise exception 'That station is not available.'; end if;
  select e.id into v_empty from public.items e join public.items f on f.id = e.empty_of
  where f.id = p_full_item_id and f.organization_id = v_org and e.active limit 1;
  if v_empty is null then raise exception 'That tank was not found.'; end if;

  insert into public.batches (type, location_id, actor_user_id, note, finished_at)
  values ('walkthrough', p_location_id, v_actor, 'Empty tanks corrected', now())
  returning id into v_batch;
  insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
  values ('count', v_empty, p_location_id, p_qty, v_actor, v_batch, 'Empty tanks corrected');
  return jsonb_build_object('status', 'ok', 'batch_id', v_batch);
end $$;
revoke all on function public.set_empty_tanks(uuid, uuid, int) from public, anon, authenticated;
grant execute on function public.set_empty_tanks(uuid, uuid, int) to authenticated;

-- Supplies label: empties are a pickup list now.
update public.items set pack_note = 'Empty portable waiting for pickup (pickup list only)'
  where empty_of is not null and pack_note = 'Empty portable waiting for pickup';
update public.items set pack_note = 'Empty main waiting for pickup (pickup list only)'
  where empty_of is not null and pack_note = 'Empty main waiting for pickup';
