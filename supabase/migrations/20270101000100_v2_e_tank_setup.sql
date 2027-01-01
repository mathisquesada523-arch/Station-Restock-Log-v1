-- NOT APPLIED
-- Admins can mark Supplies items as D/M/E oxygen tanks and link the empty twin.
-- Crew list returns tank_size so Log supplies can ask for E bottle numbers only when an E tank item exists.
-- MOG history can return 51 rows so the screen knows whether Load more is needed.
-- Does not edit 20261231000100 or 20261231000200.

create or replace function public.admin_save_item(p_item jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_old public.items%rowtype;
  v_id uuid := nullif(p_item ->> 'id', '')::uuid;
  v_name text;
  v_cat text;
  v_pack text;
  v_unit text;
  v_expiry boolean;
  v_par numeric;
  v_buf numeric;
  v_active boolean;
  v_hub_only boolean;
  v_tank text;
  v_empty_of uuid;
  v_full public.items%rowtype;
begin
  if p_item is null or jsonb_typeof(p_item) <> 'object' then raise exception 'Nothing to save.'; end if;
  if v_id is not null then
    select * into v_old from public.items i where i.id = v_id and i.organization_id = v_org;
    if not found then raise exception 'That item was not found.'; end if;
  end if;

  v_name := case when p_item ? 'name' then btrim(coalesce(p_item ->> 'name', '')) else v_old.name end;
  if v_name is null or char_length(v_name) not between 1 and 120 then
    raise exception 'Item name must be 1 to 120 characters.';
  end if;
  if exists (select 1 from public.items i where i.organization_id = v_org and lower(i.name) = lower(v_name)
             and i.id is distinct from v_id) then
    raise exception 'There is already an item called %.', v_name;
  end if;

  if p_item ? 'category_id' then
    select c.name into v_cat from public.categories c
    where c.id = nullif(p_item ->> 'category_id', '')::uuid and c.organization_id = v_org;
    if v_cat is null then raise exception 'Pick a category.'; end if;
  else
    v_cat := v_old.category;
    if v_cat is null then raise exception 'Pick a category.'; end if;
  end if;

  v_pack := case when p_item ? 'pack_note' then nullif(btrim(coalesce(p_item ->> 'pack_note', '')), '') else v_old.pack_note end;
  if v_pack is not null and char_length(v_pack) > 120 then raise exception 'Pack note is too long (120 max).'; end if;

  v_unit := case when p_item ? 'unit' then nullif(btrim(coalesce(p_item ->> 'unit', '')), '') else v_old.unit end;
  v_unit := coalesce(v_unit, 'each');
  if char_length(v_unit) > 20 then raise exception 'Unit is too long (20 max).'; end if;

  v_expiry := case when p_item ? 'tracks_expiry' then coalesce((p_item ->> 'tracks_expiry')::boolean, false)
                   else coalesce(v_old.tracks_expiry, false) end;
  v_active := case when p_item ? 'active' then coalesce((p_item ->> 'active')::boolean, true)
                   else coalesce(v_old.active, true) end;
  v_hub_only := case when p_item ? 'hub_only' then coalesce((p_item ->> 'hub_only')::boolean, false)
                     else coalesce(v_old.hub_only, false) end;
  v_par := case when p_item ? 'par_per_ambulance' then coalesce((p_item ->> 'par_per_ambulance')::numeric, 0)
                else coalesce(v_old.par_per_ambulance, 0) end;
  v_buf := case when p_item ? 'main_station_buffer' then coalesce((p_item ->> 'main_station_buffer')::numeric, 0)
                else coalesce(v_old.main_station_buffer, 0) end;
  if v_par < 0 or v_par > 100000 or v_buf < 0 or v_buf > 100000 then
    raise exception 'PAR numbers must be between 0 and 100000.';
  end if;

  v_tank := case when p_item ? 'tank_size' then nullif(upper(btrim(coalesce(p_item ->> 'tank_size', ''))), '')
                 else v_old.tank_size end;
  if v_tank is not null and v_tank not in ('D', 'M', 'E') then
    raise exception 'Oxygen tank size must be D, M or E.';
  end if;
  if p_item ? 'empty_of' then
    v_empty_of := nullif(p_item ->> 'empty_of', '')::uuid;
  else
    v_empty_of := v_old.empty_of;
  end if;
  if v_empty_of is not null then
    if v_tank is null then raise exception 'An empty tank needs a size.'; end if;
    if v_id is not null and v_empty_of = v_id then raise exception 'An empty tank cannot point at itself.'; end if;
    select * into v_full from public.items i where i.id = v_empty_of and i.organization_id = v_org;
    if not found or v_full.empty_of is not null or v_full.tank_size is distinct from v_tank then
      raise exception 'Pick the full tank of the same size.';
    end if;
    if exists (select 1 from public.items i where i.empty_of = v_empty_of and i.id is distinct from v_id) then
      raise exception 'That full tank already has an empty twin.';
    end if;
  end if;
  if v_tank is null then v_empty_of := null; end if;

  if v_id is null then
    insert into public.items (organization_id, name, category, pack_note, unit, tracks_expiry,
      par_per_ambulance, main_station_buffer, active, hub_only, tank_size, empty_of, sort_order)
    values (v_org, v_name, v_cat, v_pack, v_unit, v_expiry, v_par, v_buf, v_active, v_hub_only, v_tank, v_empty_of,
      (select coalesce(max(i.sort_order), 0) + 10 from public.items i where i.organization_id = v_org and i.category = v_cat))
    returning id into v_id;
  else
    update public.items i set name = v_name, category = v_cat, pack_note = v_pack, unit = v_unit,
      tracks_expiry = v_expiry, par_per_ambulance = v_par, main_station_buffer = v_buf, active = v_active, hub_only = v_hub_only,
      tank_size = v_tank, empty_of = v_empty_of,
      sort_order = case when i.category = v_cat then i.sort_order else
        (select coalesce(max(x.sort_order), 0) + 10 from public.items x where x.organization_id = v_org and x.category = v_cat) end
    where i.id = v_id;
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_id, 'actor', v_actor);
end $$;

drop function public.public_items();
create function public.public_items()
returns table (id uuid, name text, category text, pack_note text, sort_order int, unit text, tank_size text)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.category, i.pack_note, i.sort_order, i.unit, i.tank_size
  from public.items i
  left join public.categories c on c.organization_id = i.organization_id and c.name = i.category
  where i.active and not i.hub_only and i.empty_of is null and i.organization_id = public.default_org()
  order by c.sort_order nulls last, i.category, i.sort_order, i.name
$$;
revoke all on function public.public_items() from public, anon, authenticated;
grant execute on function public.public_items() to anon, authenticated;

create or replace function public.mog_fills(
  p_limit int default 50, p_before timestamptz default null, p_number text default null
) returns table (
  id bigint, filled_at timestamptz, number text, start_psi int, end_psi int,
  location_id uuid, location_name text, filled_by_name text, note text
) language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 51));
  v_nums text[] := '{}';
  v_try text;
  v_size text;
begin
  if not public.has_permission('walkthrough.write') then
    raise exception 'You do not have access to do this.' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_number, '')), '') is not null then
    v_try := public._bottle_number(p_number);
    if v_try is not null then
      v_nums := array[v_try];
    else
      foreach v_size in array array['D', 'M', 'E'] loop
        v_try := public._bottle_number(p_number, v_size);
        if v_try is not null then v_nums := v_nums || v_try; end if;
      end loop;
    end if;
    if cardinality(v_nums) = 0 then return; end if;
  end if;
  return query
  select f.id, f.filled_at, b.number, f.start_psi, f.end_psi, f.location_id, l.name, u.display_name, f.note
  from public.oxygen_bottle_fills f
  join public.oxygen_bottles b on b.id = f.bottle_id
  left join public.locations l on l.id = f.location_id
  left join public.app_users u on u.id = f.filled_by
  where f.organization_id = public.current_org()
    and (p_before is null or f.filled_at < p_before)
    and (cardinality(v_nums) = 0 or b.number = any (v_nums))
  order by f.filled_at desc, f.id desc
  limit v_limit;
end $$;
revoke all on function public.mog_fills(int, timestamptz, text) from public, anon, authenticated;
grant execute on function public.mog_fills(int, timestamptz, text) to authenticated;

notify pgrst, 'reload schema';
