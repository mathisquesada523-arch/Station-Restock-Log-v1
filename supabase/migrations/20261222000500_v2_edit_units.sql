-- Units and vehicles on the announcement page can be edited (owner, Dec 22, 2026): a supervisor or
-- admin picks which vehicle each unit is on. It is the same current unit VPM and the rig check use,
-- so nothing is stored twice. Adds one function; no existing data changes.

-- _rig_set_unit as in 20261221001500, plus: a null vehicle only takes the unit off, and the caller
-- can name the source shown in VPM history. Rig checks call it exactly as before.
drop function public._rig_set_unit(uuid, uuid, text, uuid, text, text);
create function public._rig_set_unit(p_org uuid, p_vehicle uuid, p_unit text, p_actor uuid, p_author text, p_note text, p_source text default 'Rig check')
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_cur jsonb;
  v_new jsonb;
  v_unit text := btrim(p_unit);
begin
  for r in select p.vehicle, p.info from public.vpm_profiles p join public.eom_vehicles ev on ev.id = p.vehicle
      where ev.organization_id = p_org and ev.id is distinct from p_vehicle and upper(public._rig_unit_of(p.info)) = upper(v_unit)
      order by ev.label for update of p loop
    v_cur := coalesce(r.info -> 'transfer', jsonb_strip_nulls(jsonb_build_object('region', r.info -> 'region', 'station', r.info -> 'station')));
    v_new := v_cur - 'unit';
    update public.vpm_profiles set info = (info - 'transfer') || jsonb_build_object('transfer', v_new), rev = rev + 1
      where vehicle = r.vehicle;
    insert into public.vpm_events (vehicle, actor, author, kind, details)
      values (r.vehicle, p_actor, p_author, 'Transfer', v_new || jsonb_build_object('source', p_source,
        'note', v_unit || case when p_vehicle is null then ' taken off this vehicle. ' else ' moved to another vehicle. ' end || coalesce(p_note, '')));
  end loop;
  if p_vehicle is null then return; end if;

  insert into public.vpm_profiles (vehicle) values (p_vehicle) on conflict do nothing;
  select info into v_cur from public.vpm_profiles where vehicle = p_vehicle for update;
  if upper(public._rig_unit_of(v_cur)) is not distinct from upper(v_unit) then return; end if;
  if upper(btrim(coalesce(v_cur ->> 'unit', ''))) = upper(v_unit) and (not v_cur ? 'transfer'
      or ((v_cur -> 'transfer' ->> 'region') is not distinct from (v_cur ->> 'region')
        and (v_cur -> 'transfer' ->> 'station') is not distinct from (v_cur ->> 'station'))) then
    v_new := null; -- back on its home unit
    update public.vpm_profiles set info = info - 'transfer', rev = rev + 1 where vehicle = p_vehicle;
  else
    v_new := (coalesce(v_cur -> 'transfer', jsonb_strip_nulls(jsonb_build_object('region', v_cur -> 'region', 'station', v_cur -> 'station'))) - 'unit')
      || jsonb_build_object('unit', v_unit);
    update public.vpm_profiles set info = (info - 'transfer') || jsonb_build_object('transfer', v_new), rev = rev + 1
      where vehicle = p_vehicle;
  end if;
  insert into public.vpm_events (vehicle, actor, author, kind, details)
    values (p_vehicle, p_actor, p_author, 'Transfer', coalesce(v_new, '{}'::jsonb)
      || jsonb_build_object('unit', v_unit, 'source', p_source, 'note', coalesce(p_note, '')));
end $$;
revoke all on function public._rig_set_unit(uuid, uuid, text, uuid, text, text, text) from public, anon, authenticated;

-- announcement_page as in 20261222000400, plus vehicle ids and, for editors, what they can pick from.
create or replace function public.announcement_page() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid := public.current_org();
  v_edit boolean := public.has_permission('walkthrough.write');
  v_on boolean;
  v_units boolean;
  v_sup text[];
begin
  if v_org is null then
    raise exception 'You need to sign in first.' using errcode = '42501';
  end if;
  select page_on, show_units into v_on, v_units from public.announcement_settings where organization_id = v_org;
  v_sup := array(select upper(t.item) from public.rig_lists l cross join jsonb_array_elements_text(l.items) t(item)
    where l.organization_id = v_org and l.list = 'sup_units');
  v_on := coalesce(v_on, false);
  v_units := coalesce(v_units, false);
  return jsonb_build_object('on', v_on, 'show_units', v_units, 'can_edit', v_edit,
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'active', a.active,
        'updated_at', a.updated_at, 'by', u.display_name) order by a.created_at desc, a.id)
      from public.announcements a left join public.app_users u on u.id = a.updated_by
      where a.organization_id = v_org and (v_edit or (v_on and a.active))), '[]'::jsonb),
    'units', case when v_edit or (v_on and v_units) then coalesce((
      select jsonb_agg(jsonb_build_object('unit', public._rig_unit_of(p.info), 'vehicle', v.label, 'vehicle_id', v.id, 'status', p.info ->> 'status', 'region', r.name)
        order by r.sort_order nulls last, public._rig_unit_of(p.info), v.sort_order, v.label)
      from public.eom_vehicles v join public.vpm_profiles p on p.vehicle = v.id
      -- The first digit of the unit number is its region (MS311 = 3, Central). Event and MS9xx units have none,
      -- and supervisor units (the rig check's sup_units list) are kept out of the regions (owner): all show under Other.
      left join public.regions r on r.organization_id = v_org
        and r.code::text = substring(upper(public._rig_unit_of(p.info)) from '^MS([0-9])')
        and upper(public._rig_unit_of(p.info)) <> all (v_sup)
      where v.organization_id = v_org and v.active and public._rig_unit_of(p.info) is not null), '[]'::jsonb)
      else '[]'::jsonb end)
    -- Editors also get every unit (on a vehicle or not) and every active vehicle to choose from.
    || case when not v_edit then '{}'::jsonb else jsonb_build_object(
      'all_units', coalesce((
        select jsonb_agg(jsonb_build_object('unit', x.unit, 'suv', x.suv, 'region', r.name) order by r.sort_order nulls last, x.unit)
        from (
          select k.label as unit, false as suv from public.eom_kits k where k.organization_id = v_org and k.active
          union
          select t.item, true from public.rig_lists l cross join jsonb_array_elements_text(l.items) t(item)
            where l.organization_id = v_org and l.list in ('sup_units', 'fto_units')) x
        left join public.regions r on r.organization_id = v_org and r.code::text = substring(upper(x.unit) from '^MS([0-9])')
          and upper(x.unit) <> all (v_sup)), '[]'::jsonb),
      'vehicles', coalesce((
        select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'status', p.info ->> 'status',
          'info', jsonb_strip_nulls(jsonb_build_object('type', p.info -> 'type'))) order by v.sort_order, v.label)
        from public.eom_vehicles v left join public.vpm_profiles p on p.vehicle = v.id
        where v.organization_id = v_org and v.active), '[]'::jsonb)) end;
end $$;

-- p_changes: [{unit, vehicle: id or null, was: [vehicle ids the editor saw it on]}]. All or nothing.
create function public.set_unit_vehicles(p_changes jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  u public.app_users%rowtype;
  x jsonb;
  v_unit text;
  v_vehicle uuid;
  v_label text;
  v_suv boolean;
  v_now jsonb;
begin
  if not public.has_permission('walkthrough.write') then
    raise exception 'Only supervisors and admins can change units and vehicles.' using errcode = '42501';
  end if;
  select * into u from public.app_users where id = public.current_app_user_id();
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) not between 1 and 200 then
    raise exception 'Nothing changed.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_changes) c group by upper(btrim(c ->> 'unit')) having count(*) > 1) then
    raise exception 'Each unit can be listed once.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_changes) c where c ->> 'vehicle' is not null group by c ->> 'vehicle' having count(*) > 1) then
    raise exception 'Two units cannot be on the same vehicle.';
  end if;

  perform 1 from public.vpm_profiles p join public.eom_vehicles v on v.id = p.vehicle
    where v.organization_id = u.organization_id order by v.label for update of p;

  -- Check every line against what is current before moving anything.
  for x in select value from jsonb_array_elements(p_changes) loop
    v_unit := btrim(coalesce(x ->> 'unit', ''));
    if v_unit = '' then raise exception 'Pick a unit from the list.'; end if;
    v_vehicle := (x ->> 'vehicle')::uuid;
    if v_vehicle is not null then
      select v.label, public._rig_suv(v.label, p.info) into v_label, v_suv
        from public.eom_vehicles v left join public.vpm_profiles p on p.vehicle = v.id
        where v.id = v_vehicle and v.organization_id = u.organization_id and v.active;
      if not found then raise exception 'Pick a vehicle from the list.'; end if;
      if public._rig_unit_label(u.organization_id, v_unit, v_suv) is null then
        raise exception '% cannot go on %.', v_unit, v_label;
      end if;
    end if;
    select coalesce(jsonb_agg(v.id), '[]'::jsonb) into v_now
      from public.eom_vehicles v join public.vpm_profiles p on p.vehicle = v.id
      where v.organization_id = u.organization_id and v.active and upper(public._rig_unit_of(p.info)) = upper(v_unit);
    if jsonb_typeof(x -> 'was') is distinct from 'array' or not (v_now @> (x -> 'was') and (x -> 'was') @> v_now) then
      raise exception '% was just changed by someone else. Check the list, then save again.', v_unit;
    end if;
  end loop;

  for x in select value from jsonb_array_elements(p_changes) loop
    v_vehicle := (x ->> 'vehicle')::uuid;
    v_unit := coalesce(public._rig_unit_label(u.organization_id, x ->> 'unit', null), btrim(x ->> 'unit'));
    perform public._rig_set_unit(u.organization_id, v_vehicle, v_unit, u.id, u.display_name,
      'Changed on the announcement page.', 'Announcement page');
  end loop;
end $$;
revoke all on function public.set_unit_vehicles(jsonb) from public, anon, authenticated;
grant execute on function public.set_unit_vehicles(jsonb) to authenticated;
notify pgrst, 'reload schema';
