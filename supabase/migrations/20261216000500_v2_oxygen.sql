-- Oxygen (owner, Dec 16, 2026). The oxygen company delivers and collects only at Station 32,
-- so every D tank (portable) and M tank (main) comes from and goes back to 32. Stations keep a
-- PAR of FULL tanks (most keep D tanks, only some keep M tanks) and supervisors also want to
-- see how many EMPTY tanks sit at each station, to bring that many full ones over.
--
-- 1. items.supply_location_id: where an item is restocked from. Null = Freehold (the hub).
--    Station 32 receives deliveries for its items; Needs lists them as "Load at Station 32".
-- 2. items.empty_of: marks an "empty tank" item and links it to its full tank. Empties are
--    counted at stations (no PAR), shown on Needs, and hidden from the crew log.
-- 3. Four items in a new "Oxygen Tanks" category, counted in tanks, supplied from Station 32.
--    No PAR is set here: the owner sets each station's PAR on the PAR page.

alter table public.items
  add column if not exists supply_location_id uuid references public.locations (id),
  add column if not exists empty_of uuid references public.items (id);
alter table public.items add constraint items_empty_not_self check (empty_of is null or empty_of <> id);

-- Admin: where an item is restocked from (null = Freehold). Audited by audit_items.
create or replace function public.admin_set_item_supply(p_item_id uuid, p_location_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
begin
  if p_location_id is not null then
    perform 1 from public.locations l where l.id = p_location_id and l.organization_id = v_org and l.active;
    if not found then raise exception 'That location was not found.'; end if;
    -- Freehold itself is the default: store it as null so "from Freehold" has one meaning.
    if exists (select 1 from public.locations l where l.id = p_location_id and l.type = 'hub') then
      p_location_id := null;
    end if;
  end if;
  update public.items set supply_location_id = p_location_id where id = p_item_id and organization_id = v_org;
  if not found then raise exception 'That item was not found.'; end if;
  return jsonb_build_object('status', 'ok', 'actor', v_actor);
end $$;
revoke all on function public.admin_set_item_supply(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_set_item_supply(uuid, uuid) to authenticated;

-- Crew list: empties are counted by supervisors, not logged as used.
create or replace function public.public_items()
returns table (id uuid, name text, category text, pack_note text, sort_order int, unit text)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.category, i.pack_note, i.sort_order, i.unit
  from public.items i
  left join public.categories c on c.organization_id = i.organization_id and c.name = i.category
  where i.active and not i.hub_only and i.empty_of is null and i.organization_id = public.default_org()
  order by c.sort_order nulls last, i.category, i.sort_order, i.name
$$;

-- Seed the tank items (once; names can be changed in Supplies afterwards).
do $$
declare
  v_org uuid := public.default_org();
  v_32 uuid;
  v_d uuid;
  v_m uuid;
  v_sort int;
begin
  if v_org is null then return; end if;
  select id into v_32 from public.locations where organization_id = v_org and station_number = 32 and active;
  if exists (select 1 from public.items where organization_id = v_org and name in ('D Tank (full)', 'M Tank (full)')) then
    return;
  end if;
  select coalesce(max(sort_order), 0) + 10 into v_sort from public.categories where organization_id = v_org;
  insert into public.categories (organization_id, name, sort_order) values (v_org, 'Oxygen Tanks', v_sort)
    on conflict do nothing;

  insert into public.items (organization_id, name, category, unit, pack_note, sort_order, supply_location_id)
    values (v_org, 'D Tank (full)', 'Oxygen Tanks', 'tank', 'Portable', 10, v_32) returning id into v_d;
  insert into public.items (organization_id, name, category, unit, pack_note, sort_order, supply_location_id)
    values (v_org, 'M Tank (full)', 'Oxygen Tanks', 'tank', 'Main', 20, v_32) returning id into v_m;
  insert into public.items (organization_id, name, category, unit, pack_note, sort_order, supply_location_id, empty_of)
    values (v_org, 'D Tank (empty)', 'Oxygen Tanks', 'tank', 'Empty portable waiting for pickup', 30, v_32, v_d),
           (v_org, 'M Tank (empty)', 'Oxygen Tanks', 'tank', 'Empty main waiting for pickup', 40, v_32, v_m);
end $$;
