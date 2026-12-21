-- Oxygen bottle type (steel or aluminum), from D4H (Dec 21, 2026): D4H Serial Number = bottle,
-- Manufacturer = type. All M bottles are steel; 30 D bottles are steel; D0009, D0036 (no
-- manufacturer in D4H) and D0182, D0183, D0185 (not in D4H) stay not set. Every other D is aluminum.
-- Only adds a column and fills it; no bottle's place, status or history changes.

alter table public.oxygen_bottles
  add column material text check (material in ('steel', 'aluminum'));

update public.oxygen_bottles set material = 'steel' where size = 'M';

update public.oxygen_bottles set material = case
    when number in ('D0010', 'D0012', 'D0013', 'D0014', 'D0015', 'D0016', 'D0019', 'D0020', 'D0021', 'D0022',
      'D0025', 'D0026', 'D0027', 'D0028', 'D0030', 'D0035', 'D0038', 'D0046', 'D0055', 'D0057', 'D0058', 'D0059',
      'D0060', 'D0120', 'D0127', 'D0128', 'D0134', 'D0135', 'D0136', 'D0138') then 'steel'
    when number in ('D0009', 'D0036', 'D0182', 'D0183', 'D0185') then null
    else 'aluminum'
  end
where size = 'D';

-- Same function as 20261220000200, plus material (return type changes, so drop first).
drop function public.oxygen_bottles(uuid);
create function public.oxygen_bottles(p_location uuid default null)
returns table (
  id uuid, number text, size text, status text, location_id uuid, location_name text, station_number int,
  updated_at timestamptz, updated_by_name text, last_kind text, material text
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('stock.read_all') then
    raise exception 'You do not have access to stock levels.' using errcode = '42501';
  end if;
  return query
  select b.id, b.number, b.size, b.status, b.location_id, l.name, l.station_number, b.updated_at, u.display_name,
    (select m.kind from public.oxygen_bottle_moves m where m.bottle_id = b.id order by m.at desc, m.id desc limit 1),
    b.material
  from public.oxygen_bottles b
  left join public.locations l on l.id = b.location_id
  left join public.app_users u on u.id = b.updated_by
  where b.organization_id = public.current_org() and (p_location is null or b.location_id = p_location)
  order by b.size, b.number;
end $$;
revoke all on function public.oxygen_bottles(uuid) from public, anon, authenticated;
grant execute on function public.oxygen_bottles(uuid) to authenticated;

-- Admins set or fix a bottle's type (owner, Dec 21). Recorded in config_changes with who and when.
create or replace function public.set_bottle_type(p_number text, p_material text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_b public.oxygen_bottles%rowtype;
  v_material text := nullif(lower(trim(coalesce(p_material, ''))), '');
begin
  if v_material is not null and v_material not in ('steel', 'aluminum') then
    raise exception 'Type must be steel, aluminum or not set.' using errcode = '22023';
  end if;
  select * into v_b from public.oxygen_bottles
    where organization_id = public.current_org() and number = upper(trim(p_number)) for update;
  if not found then
    raise exception 'No bottle %.', p_number using errcode = 'P0002';
  end if;
  if v_b.material is not distinct from v_material then
    return v_material;
  end if;
  update public.oxygen_bottles set material = v_material where id = v_b.id;
  insert into public.config_changes (organization_id, changed_by, table_name, row_id, action, before, after)
  values (v_b.organization_id, v_actor, 'oxygen_bottles', v_b.number, 'set_type',
    jsonb_build_object('material', v_b.material), jsonb_build_object('material', v_material));
  return v_material;
end $$;
revoke all on function public.set_bottle_type(text, text) from public, anon, authenticated;
grant execute on function public.set_bottle_type(text, text) to authenticated;
