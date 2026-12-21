-- Crew rig check (owner design, docs/rig-check-plan.md). Crews (badge, no sign-in) check their
-- vehicle + unit at the start of every shift. A check feeds VPM: readings, the vehicle's current
-- unit, new damage. Problems go on the supervisors' Rig checks list. Vehicle status never changes.
-- Existing data is not changed: new tables, new functions, vpm_save gains the Gas/Diesel field.

create table public.rig_checks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  vehicle_id uuid not null references public.eom_vehicles (id),
  unit text not null check (char_length(unit) between 1 and 30),
  user_id uuid not null references public.app_users (id),
  badge text not null,
  shift_start timestamptz not null,
  answers jsonb not null,
  problems jsonb not null default '[]'::jsonb,
  reason text check (reason in ('switch', 'early')),
  switch_reason text,
  reading_event uuid,
  client_submission_id text not null,
  device_label text,
  created_at timestamptz not null default now(),
  reviewed_by uuid references public.app_users (id),
  reviewed_at timestamptz,
  changes jsonb not null default '[]'::jsonb,
  unique (organization_id, client_submission_id)
);
create index rig_checks_shift on public.rig_checks (organization_id, shift_start, created_at);

-- Lists shown on the check, editable by admins any time.
create table public.rig_lists (
  organization_id uuid not null default public.default_org() references public.organizations (id),
  list text not null check (list in ('unitized', 'lifting', 'suv', 'sup_units', 'fto_units')),
  items jsonb not null,
  primary key (organization_id, list)
);
alter table public.rig_checks enable row level security;
alter table public.rig_lists enable row level security;
revoke all on public.rig_checks, public.rig_lists from public, anon, authenticated;

insert into public.rig_lists (organization_id, list, items) values
  (public.default_org(), 'unitized', '["AED","Getac with charger","Portable Suction with charger","BCON Bag","Pry Bar, or Axe and Halligan","Laminated unitized item sheet","Jump bag","Oxygen bag","Turnout Coats x2","Helmets x2","Extrication Goggles x2","Extrication Gloves x2 pair"]'),
  (public.default_org(), 'lifting', '["Stair chair","Reeves","Backboard","Scoop stretcher","Immobilization and splinting devices","Stretcher"]'),
  (public.default_org(), 'suv', '["AED","Getac with charger","Portable suction","BCON Bag","CCP Bag","Pry bar, or Axe and Halligan","Jump bag / Oxygen bag","Vests and Helmets"]'),
  -- SUV / QRV units (rig check only, not EOM).
  (public.default_org(), 'sup_units', '["MS101","MS102","MS201","MS202","MS301","MS302","MS401","MS402","MS901","MS902"]'),
  (public.default_org(), 'fto_units', '["MS110","MS210","MS310","MS410"]')
on conflict do nothing;

-- SUVs and QRVs get the shorter form. Same rule as fleetTab in src/lib/vpm.js (TMU-1 counts as an SUV, SO-90/91 as ambulances).
create function public._rig_suv(p_label text, p_info jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select upper(btrim(coalesce(p_label, ''))) = 'TMU-1'
    or (upper(btrim(coalesce(p_label, ''))) not in ('SO-90', 'SO-91')
      and upper(btrim(coalesce(p_info ->> 'type', ''))) in ('QRV', 'SUV'))
$$;

-- A unit as listed: ambulances use the EOM units (MS kits), SUVs / QRVs the supervisor and FTO units.
-- p_suv null = either list (supervisor reassign).
create function public._rig_unit_label(p_org uuid, p_unit text, p_suv boolean) returns text
language sql stable security definer set search_path = '' as $$
  select u.x from (
    select k.label x, false suv from public.eom_kits k where k.organization_id = p_org and k.active
    union all
    select t.x, true from public.rig_lists l cross join jsonb_array_elements_text(l.items) t(x)
      where l.organization_id = p_org and l.list in ('sup_units', 'fto_units')) u
  where upper(u.x) = upper(btrim(coalesce(p_unit, ''))) and (p_suv is null or u.suv = p_suv)
  limit 1
$$;

-- Shift windows 7am-7pm and 7pm-7am, fleet local time. Returns the start of the shift holding p.
create function public._rig_shift(p timestamptz default now()) returns timestamptz
language sql stable set search_path = '' as $$
  select (case when extract(hour from l) >= 19 then date_trunc('day', l) + interval '19 hours'
    when extract(hour from l) < 7 then date_trunc('day', l) - interval '5 hours'
    else date_trunc('day', l) + interval '7 hours' end) at time zone 'America/New_York'
  from (select p at time zone 'America/New_York' as l) s
$$;

create function public._rig_unit_of(info jsonb) returns text
language sql immutable set search_path = '' as $$
  select nullif(btrim(case when info ? 'transfer' then info -> 'transfer' ->> 'unit' else info ->> 'unit' end), '')
$$;

-- Makes p_unit the current unit of p_vehicle (VPM current assignment, home kept) and takes it off
-- any other vehicle. Each change is a VPM history row.
create function public._rig_set_unit(p_org uuid, p_vehicle uuid, p_unit text, p_actor uuid, p_author text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_cur jsonb;
  v_new jsonb;
  v_unit text := btrim(p_unit);
begin
  for r in select p.vehicle, p.info from public.vpm_profiles p join public.eom_vehicles ev on ev.id = p.vehicle
      where ev.organization_id = p_org and ev.id <> p_vehicle and upper(public._rig_unit_of(p.info)) = upper(v_unit)
      order by ev.label for update of p loop
    v_cur := coalesce(r.info -> 'transfer', jsonb_strip_nulls(jsonb_build_object('region', r.info -> 'region', 'station', r.info -> 'station')));
    v_new := v_cur - 'unit';
    update public.vpm_profiles set info = (info - 'transfer') || jsonb_build_object('transfer', v_new), rev = rev + 1
      where vehicle = r.vehicle;
    insert into public.vpm_events (vehicle, actor, author, kind, details)
      values (r.vehicle, p_actor, p_author, 'Transfer', v_new || jsonb_build_object('source', 'Rig check',
        'note', v_unit || ' moved to another vehicle. ' || coalesce(p_note, '')));
  end loop;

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
      || jsonb_build_object('unit', v_unit, 'source', 'Rig check', 'note', coalesce(p_note, '')));
end $$;

-- Sends the miles / hours to VPM as a reading, unless something looks wrong. Returns
-- (event id or null, reason it was not sent or null).
create function public._rig_reading(p_vehicle uuid, p_check uuid, p_answers jsonb, p_actor uuid, p_author text, out event uuid, out why text)
language plpgsql security definer set search_path = '' as $$
declare
  v_info jsonb;
  v_prev jsonb;
  m numeric := (p_answers ->> 'miles')::numeric;
  h numeric := (p_answers ->> 'hours')::numeric;
begin
  select info into v_info from public.vpm_profiles where vehicle = p_vehicle;
  select details into v_prev from public.vpm_events where vehicle = p_vehicle and checked is not null
    order by checked desc, entered desc limit 1;
  v_prev := coalesce(v_prev, v_info -> 'scan', '{}'::jsonb);
  if v_info ->> 'status' = 'Away for repairs' then
    why := 'vehicle is marked away for repairs';
  elsif m < (v_prev ->> 'miles')::numeric or h < (v_prev ->> 'hours')::numeric then
    why := 'lower than the last reading (' || coalesce(v_prev ->> 'miles', '?') || ' mi'
      || coalesce(' / ' || (v_prev ->> 'hours') || ' h', '') || ')';
  elsif m > (v_prev ->> 'miles')::numeric + 1000 or h > (v_prev ->> 'hours')::numeric + 100 then
    why := 'much higher than the last reading (' || coalesce(v_prev ->> 'miles', '?') || ' mi'
      || coalesce(' / ' || (v_prev ->> 'hours') || ' h', '') || ')';
  else
    insert into public.vpm_events (vehicle, actor, author, checked, kind, details)
      values (p_vehicle, p_actor, p_author, now(), 'Reading', jsonb_strip_nulls(jsonb_build_object(
        'source', 'Rig check', 'miles', m, 'hours', h, 'rig', p_check)))
      returning id into event;
  end if;
end $$;

-- What the crew form needs (no sign-in): vehicles with their current unit, units, lists.
create function public.rig_check_form() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label,
        'info', jsonb_strip_nulls(jsonb_build_object('type', p.info -> 'type', 'meter', p.info -> 'meter', 'fuel', p.info -> 'fuel')),
        'unit', public._rig_unit_of(p.info)) order by v.sort_order, v.label)
      from public.eom_vehicles v left join public.vpm_profiles p on p.vehicle = v.id
      where v.organization_id = public.default_org() and v.active), '[]'::jsonb),
    'units', coalesce((select jsonb_agg(k.label order by k.label) from public.eom_kits k
      where k.organization_id = public.default_org() and k.active), '[]'::jsonb),
    'lists', coalesce((select jsonb_object_agg(list, items) from public.rig_lists where organization_id = public.default_org()), '{}'::jsonb),
    'shift', public._rig_shift())
$$;

-- Rig checks already done this shift on the same vehicle, unit or badge (asked before saving).
create function public.rig_check_conflicts(p_badge text, p_vehicle_id uuid, p_unit text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_badge text := left(btrim(coalesce(p_badge, '')), 20);
begin
  if not exists (select 1 from public.app_users where organization_id = public.default_org() and badge = v_badge and active) then
    raise exception 'Badge % is not on the active roster. Check the number or ask a supervisor.', v_badge;
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('vehicle', v.label, 'unit', c.unit, 'at', c.created_at, 'badge', c.badge,
      'same', case when c.vehicle_id = p_vehicle_id then 'vehicle' when upper(c.unit) = upper(btrim(p_unit)) then 'unit' else 'badge' end)
      order by c.created_at desc)
    from public.rig_checks c join public.eom_vehicles v on v.id = c.vehicle_id
    where c.organization_id = public.default_org() and c.shift_start = public._rig_shift()
      and (c.vehicle_id = p_vehicle_id or upper(c.unit) = upper(btrim(p_unit)) or c.badge = v_badge)), '[]'::jsonb);
end $$;

create function public.submit_rig_check(
  p_badge text, p_vehicle_id uuid, p_unit text, p_answers jsonb,
  p_reason text default null, p_switch_reason text default null,
  p_client_submission_id text default null, p_device_label text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := public.default_org();
  v_user public.app_users%rowtype;
  v_vehicle public.eom_vehicles%rowtype;
  v_info jsonb;
  v_badge text := left(btrim(coalesce(p_badge, '')), 20);
  v_unit text := upper(btrim(coalesce(p_unit, '')));
  v_device text := nullif(left(btrim(coalesce(p_device_label, '')), 300), '');
  v_shift timestamptz := public._rig_shift();
  a jsonb := coalesce(p_answers, '{}'::jsonb);
  v_out jsonb := '{}'::jsonb;
  v_problems jsonb := '[]'::jsonb;
  v_id uuid;
  v_n int;
  v_q record;
  v_txt text;
  v_meter boolean;
  v_diesel boolean;
  v_suv boolean;
  v_prev record;
  v_reading record;
  v_switch text := nullif(left(btrim(coalesce(p_switch_reason, '')), 200), '');
  v_num numeric;
begin
  if p_client_submission_id is null or char_length(p_client_submission_id) not between 8 and 80 then
    raise exception 'Missing submission id. Reload the page and try again.';
  end if;
  select id into v_id from public.rig_checks where organization_id = v_org and client_submission_id = p_client_submission_id;
  if found then return jsonb_build_object('id', v_id, 'duplicate', true); end if;

  select * into v_user from public.app_users u where u.organization_id = v_org and u.badge = v_badge and u.active;
  if not found then raise exception 'Badge % is not on the active roster. Check the number or ask a supervisor.', v_badge; end if;
  select * into v_vehicle from public.eom_vehicles where id = p_vehicle_id and organization_id = v_org and active;
  if not found then raise exception 'That vehicle is not on the list. Reload and try again.'; end if;
  select info into v_info from public.vpm_profiles where vehicle = p_vehicle_id;
  v_info := coalesce(v_info, '{}'::jsonb);
  v_suv := public._rig_suv(v_vehicle.label, v_info);
  v_unit := public._rig_unit_label(v_org, p_unit, v_suv);
  if v_unit is null then raise exception 'Pick your unit number from the list.'; end if;
  if jsonb_typeof(a) <> 'object' then raise exception 'Answer every question.'; end if;

  select count(*) into v_n from public.submission_guard g
    where g.fn = 'submit_rig' and g.badge = v_badge and g.created_at > now() - interval '1 hour';
  if v_n >= 20 then raise exception 'Too many rig checks for badge % in the last hour. Ask a supervisor.', v_badge; end if;
  insert into public.submission_guard (fn, badge, device_label) values ('submit_rig', v_badge, v_device);

  -- Same vehicle, unit or badge already checked this shift: the crew must say why.
  if exists (select 1 from public.rig_checks c where c.organization_id = v_org and c.shift_start = v_shift
      and (c.vehicle_id = p_vehicle_id or upper(c.unit) = upper(v_unit) or c.badge = v_badge)) then
    if p_reason is null then raise exception 'Already checked this shift. Confirm your vehicle and unit.'; end if;
    if p_reason not in ('switch', 'early') then raise exception 'Say why you are checking again.'; end if;
    if p_reason = 'switch' and v_switch is null then raise exception 'Say why you switched vehicle or unit.'; end if;
  else
    p_reason := null; v_switch := null;
  end if;

  v_meter := coalesce(v_info ->> 'meter', 'true') <> 'false';
  v_diesel := coalesce(v_info ->> 'fuel', 'Diesel') <> 'Gas';
  v_out := jsonb_build_object('form', case when v_suv then 'suv' else 'ambulance' end);

  -- Readings.
  begin
    v_num := (a ->> 'miles')::numeric;
  exception when others then v_num := null; end;
  if v_num is null or v_num < 0 or v_num > 2000000 or v_num::text in ('NaN', 'Infinity') then raise exception 'Enter the mileage.'; end if;
  v_out := v_out || jsonb_build_object('miles', v_num);
  if v_meter then
    begin
      v_num := (a ->> 'hours')::numeric;
    exception when others then v_num := null; end;
    if v_num is null or v_num < 0 or v_num > 200000 or v_num::text in ('NaN', 'Infinity') then raise exception 'Enter the engine hours.'; end if;
    v_out := v_out || jsonb_build_object('hours', v_num);
  end if;

  -- Yes / No questions. good = the answer that needs nothing; a different answer asks what is wrong.
  -- SUV / QRV form: vehicle questions (no DEF), one equipment list, medications.
  for v_q in select * from (values
      ('ewd', 'EWDs and sirens working', true, true),
      ('fuel', 'Fuel above 3/4', true, true),
      ('def', 'DEF above 1/2', true, v_diesel and not v_suv),
      ('damage', 'New damage', false, true),
      ('radios', 'Two portable radios present', true, not v_suv),
      ('unitized', 'All unitized items accounted for', true, not v_suv),
      ('equipment', 'All equipment accounted for', true, v_suv),
      ('aed_pads', 'AED pads in date', true, not v_suv),
      ('suction', 'Portable suction supplies present', true, not v_suv),
      ('lifting', 'All lifting and moving devices accounted for', true, not v_suv),
      ('spares', 'Two spare portables present', true, not v_suv),
      ('meds', 'Medications in date', true, true),
      ('cabinet', 'All cabinet supplies present and in date', true, not v_suv)) q(key, label, good, asked) loop
    if not v_q.asked then continue; end if;
    if jsonb_typeof(a -> v_q.key) is distinct from 'boolean' then raise exception 'Answer: %.', v_q.label; end if;
    v_out := v_out || jsonb_build_object(v_q.key, (a ->> v_q.key)::boolean);
    if (a ->> v_q.key)::boolean <> v_q.good then
      v_txt := nullif(left(btrim(coalesce(a -> 'missing' ->> v_q.key, '')), 500), '');
      if v_txt is null then
        raise exception '%: say what is wrong or missing.', v_q.label;
      end if;
      v_out := jsonb_set(v_out, '{missing}', coalesce(v_out -> 'missing', '{}'::jsonb) || jsonb_build_object(v_q.key, v_txt));
      v_problems := v_problems || to_jsonb(case when v_q.key = 'damage' then 'New damage: ' || v_txt
        else v_q.label || ': No. ' || v_txt end);
    end if;
  end loop;
  if not v_suv then
    v_txt := nullif(left(btrim(coalesce(a ->> 'radio_ids', '')), 100), '');
    if v_txt is null then raise exception 'Say which portable radios (for example 324A, 324B).'; end if;
    v_out := v_out || jsonb_build_object('radio_ids', v_txt);
  end if;

  -- Glucometer controls (owner ranges) and oxygen PSI. SUVs / QRVs: jump bag PSI only.
  for v_q in select * from (values ('glucose1', 'Glucometer control 1', 87, 109, not v_suv), ('glucose2', 'Glucometer control 2', 215, 269, not v_suv),
      ('o2_main', 'Main O2 PSI', 0, 3000, not v_suv), ('o2_jump', 'Jump bag portable O2 PSI', 0, 3000, true),
      ('o2_stretcher', 'Stretcher portable O2 PSI', 0, 3000, not v_suv)) q(key, label, lo, hi, asked) loop
    if not v_q.asked then continue; end if;
    begin
      v_num := (a ->> v_q.key)::numeric;
    exception when others then v_num := null; end;
    if v_num is null then raise exception 'Enter %.', v_q.label; end if;
    if v_num < v_q.lo or v_num > v_q.hi then raise exception '% must be % to %.', v_q.label, v_q.lo, v_q.hi; end if;
    v_out := v_out || jsonb_build_object(v_q.key, v_num);
  end loop;
  v_txt := nullif(left(btrim(coalesce(a ->> 'concerns', '')), 1000), '');
  if v_txt is not null then
    v_out := v_out || jsonb_build_object('concerns', v_txt);
    v_problems := v_problems || to_jsonb('Concern: ' || v_txt);
  end if;

  -- Moved off another vehicle / unit this shift.
  if p_reason = 'switch' then
    select v.label, c.unit into v_prev from public.rig_checks c join public.eom_vehicles v on v.id = c.vehicle_id
      where c.organization_id = v_org and c.shift_start = v_shift and c.badge = v_badge
        and (c.vehicle_id <> p_vehicle_id or upper(c.unit) <> upper(v_unit))
      order by c.created_at desc limit 1;
    v_problems := v_problems || to_jsonb('Crew moved' || coalesce(' off ' || v_prev.label || ' (' || v_prev.unit || ')', '')
      || ': ' || v_switch);
  elsif p_reason = 'early' then
    v_problems := v_problems || to_jsonb('Extra check this shift (came in early / partial shift)'::text);
  end if;

  insert into public.rig_checks (organization_id, vehicle_id, unit, user_id, badge, shift_start, answers, problems,
      reason, switch_reason, client_submission_id, device_label)
    values (v_org, p_vehicle_id, v_unit, v_user.id, v_badge, v_shift, v_out, v_problems,
      p_reason, v_switch, p_client_submission_id, v_device)
    returning id into v_id;

  -- VPM: current unit, reading, damage.
  perform public._rig_set_unit(v_org, p_vehicle_id, v_unit, v_user.id, v_user.display_name, 'Rig check by badge ' || v_badge || '.');
  select * into v_reading from public._rig_reading(p_vehicle_id, v_id, v_out, v_user.id, v_user.display_name);
  if v_reading.why is not null then
    v_problems := v_problems || to_jsonb('Readings not sent to VPM: ' || v_reading.why);
  end if;
  if (v_out ->> 'damage')::boolean then
    insert into public.vpm_events (vehicle, actor, author, kind, details)
      values (p_vehicle_id, v_user.id, v_user.display_name, 'Damage', jsonb_build_object(
        'description', v_out -> 'missing' ->> 'damage', 'location', 'Reported on rig check', 'stage', 'New', 'source', 'Rig check'));
  end if;
  update public.rig_checks set reading_event = v_reading.event, problems = v_problems where id = v_id;

  return jsonb_build_object('id', v_id, 'problems', v_problems, 'reading', v_reading.event is not null);
end $$;

-- Supervisors: one shift's rig checks (day = 7am-7pm, night = 7pm-7am starting that date).
create function public.rig_checks_list(p_day date, p_night boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  u public.app_users%rowtype;
  v_start timestamptz := (p_day + case when p_night then time '19:00' else time '07:00' end) at time zone 'America/New_York';
begin
  select * into u from public.app_users where id = public.current_app_user_id();
  if u.role is null or u.role::text not in ('admin', 'supervisor') then raise exception 'Staff access required'; end if;
  return jsonb_build_object('shift', v_start, 'current', public._rig_shift(),
    'checks', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'vehicle_id', c.vehicle_id, 'vehicle', v.label,
        'unit', c.unit, 'badge', c.badge, 'name', p.display_name, 'at', c.created_at, 'answers', c.answers,
        'problems', c.problems, 'reason', c.reason, 'switch_reason', c.switch_reason, 'reading', c.reading_event is not null,
        'reviewed_at', c.reviewed_at, 'reviewed_by', r.display_name, 'changes', c.changes) order by v.sort_order, v.label, c.created_at)
      from public.rig_checks c join public.eom_vehicles v on v.id = c.vehicle_id
      join public.app_users p on p.id = c.user_id left join public.app_users r on r.id = c.reviewed_by
      where c.organization_id = u.organization_id and c.shift_start = v_start), '[]'::jsonb),
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'unit', public._rig_unit_of(p.info))
        order by v.sort_order, v.label)
      from public.eom_vehicles v left join public.vpm_profiles p on p.vehicle = v.id
      where v.organization_id = u.organization_id and v.active), '[]'::jsonb),
    'units', coalesce((select jsonb_agg(x order by x) from (select k.label x from public.eom_kits k
        where k.organization_id = u.organization_id and k.active
      union select t.x from public.rig_lists l cross join jsonb_array_elements_text(l.items) t(x)
        where l.organization_id = u.organization_id and l.list in ('sup_units', 'fto_units')) w), '[]'::jsonb),
    'lists', coalesce((select jsonb_object_agg(list, items) from public.rig_lists where organization_id = u.organization_id), '{}'::jsonb));
end $$;

create function public.rig_check_review(p_id uuid, p_reviewed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare u public.app_users%rowtype;
begin
  select * into u from public.app_users where id = public.current_app_user_id();
  if u.role is null or u.role::text not in ('admin', 'supervisor') then raise exception 'Staff access required'; end if;
  update public.rig_checks set reviewed_by = case when p_reviewed then u.id end, reviewed_at = case when p_reviewed then now() end
    where id = p_id and organization_id = u.organization_id;
  if not found then raise exception 'Rig check not found'; end if;
end $$;

-- Fix a wrong vehicle / unit pick. Moves the unit in VPM and the reading to the right vehicle.
create function public.rig_check_reassign(p_id uuid, p_vehicle_id uuid, p_unit text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  u public.app_users%rowtype;
  c public.rig_checks%rowtype;
  v_unit text := upper(btrim(coalesce(p_unit, '')));
  v_old text;
  v_new text;
  v_reading record;
  v_problems jsonb;
begin
  select * into u from public.app_users where id = public.current_app_user_id();
  if u.role is null or u.role::text not in ('admin', 'supervisor') then raise exception 'Staff access required'; end if;
  select * into c from public.rig_checks where id = p_id and organization_id = u.organization_id for update;
  if not found then raise exception 'Rig check not found'; end if;
  if not exists (select 1 from public.eom_vehicles where id = p_vehicle_id and organization_id = u.organization_id and active) then
    raise exception 'Pick a vehicle from the list.';
  end if;
  v_unit := public._rig_unit_label(u.organization_id, p_unit, null);
  if v_unit is null then raise exception 'Pick a unit from the list.'; end if;
  if c.vehicle_id = p_vehicle_id and c.unit = v_unit then raise exception 'Nothing changed.'; end if;
  select label into v_old from public.eom_vehicles where id = c.vehicle_id;
  select label into v_new from public.eom_vehicles where id = p_vehicle_id;

  perform public._rig_set_unit(u.organization_id, p_vehicle_id, v_unit, u.id, u.display_name,
    'Rig check reassigned from ' || v_old || ' (' || c.unit || ').');
  v_problems := c.problems;
  if c.vehicle_id <> p_vehicle_id then
    if c.reading_event is not null then delete from public.vpm_events where id = c.reading_event; end if;
    v_problems := coalesce((select jsonb_agg(x) from jsonb_array_elements(c.problems) x
      where x #>> '{}' not like 'Readings not sent to VPM:%'), '[]'::jsonb);
    select * into v_reading from public._rig_reading(p_vehicle_id, c.id, c.answers, c.user_id,
      (select display_name from public.app_users where id = c.user_id));
    if v_reading.why is not null then v_problems := v_problems || to_jsonb('Readings not sent to VPM: ' || v_reading.why); end if;
    update public.rig_checks set reading_event = v_reading.event where id = c.id;
  end if;
  update public.rig_checks set vehicle_id = p_vehicle_id, unit = v_unit, problems = v_problems,
      changes = changes || jsonb_build_array(jsonb_build_object('at', now(), 'by', u.display_name,
        'from', v_old || ' · ' || c.unit, 'to', v_new || ' · ' || v_unit))
    where id = c.id;
  return jsonb_build_object('ok', true);
end $$;

create function public.rig_set_list(p_list text, p_items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  u public.app_users%rowtype;
  v_items jsonb;
begin
  select * into u from public.app_users where id = public.current_app_user_id();
  if u.role is null or u.role::text <> 'admin' then raise exception 'Admin access required'; end if;
  if p_list not in ('unitized', 'lifting', 'suv', 'sup_units', 'fto_units') then raise exception 'Unknown list'; end if;
  if jsonb_typeof(p_items) is distinct from 'array' then raise exception 'List needed'; end if;
  select jsonb_agg(case when p_list like '%units' then upper(btrim(x #>> '{}')) else btrim(x #>> '{}') end) into v_items from jsonb_array_elements(p_items) x where btrim(coalesce(x #>> '{}', '')) <> '';
  if v_items is null or jsonb_array_length(v_items) > 40
      or exists (select 1 from jsonb_array_elements_text(v_items) t where char_length(t) > 80) then
    raise exception 'Enter 1 to 40 items, each up to 80 characters.';
  end if;
  insert into public.rig_lists (organization_id, list, items) values (u.organization_id, p_list, v_items)
    on conflict (organization_id, list) do update set items = excluded.items;
end $$;

revoke all on function public._rig_shift(timestamptz), public._rig_unit_of(jsonb), public._rig_suv(text, jsonb), public._rig_unit_label(uuid, text, boolean),
  public._rig_set_unit(uuid, uuid, text, uuid, text, text), public._rig_reading(uuid, uuid, jsonb, uuid, text),
  public.rig_check_form(), public.rig_check_conflicts(text, uuid, text),
  public.submit_rig_check(text, uuid, text, jsonb, text, text, text, text),
  public.rig_checks_list(date, boolean), public.rig_check_review(uuid, boolean),
  public.rig_check_reassign(uuid, uuid, text), public.rig_set_list(text, jsonb) from public, anon, authenticated;
grant execute on function public.rig_check_form(), public.rig_check_conflicts(text, uuid, text),
  public.submit_rig_check(text, uuid, text, jsonb, text, text, text, text) to anon, authenticated;
grant execute on function public.rig_checks_list(date, boolean), public.rig_check_review(uuid, boolean),
  public.rig_check_reassign(uuid, uuid, text), public.rig_set_list(text, jsonb) to authenticated;


-- vpm_save as in 20261221001300, plus the Gas / Diesel profile field (rig check hides DEF for gas).
create or replace function public.vpm_save(entries jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 u app_users; v eom_vehicles; p vpm_profiles; x jsonb; k text; a jsonb; old jsonb;
 stamp timestamptz; prev vpm_events; following jsonb; area text; code text; m numeric; h numeric; pic text; base text; st text;
begin
 select * into u from app_users where id=current_app_user_id();
 if u.role is null or u.role::text not in ('admin','supervisor') then raise exception 'Staff access required'; end if;
 if coalesce(jsonb_array_length(entries),0)=0 then raise exception 'Enter a vehicle'; end if;
 for x in select value from jsonb_array_elements(entries) order by value->>'id' loop
  k:=x->>'kind'; a:=jsonb_strip_nulls(x->'data'); stamp:=null; pic:=null;
  if jsonb_typeof(a) is distinct from 'object' then raise exception 'Invalid entry'; end if;
  if exists(select from jsonb_each(a) where jsonb_typeof(value) in ('object','array')) then raise exception 'Invalid fields'; end if;
  if a ? 'photo' and k<>'Damage' then raise exception 'Only damage reports accept photos'; end if;
  if k='Profile' and u.role::text='admin' and x->>'id' is null then
   insert into eom_vehicles(organization_id,label) values(u.organization_id,upper(trim(a->>'label'))) returning * into v;
  else
   select * into strict v from eom_vehicles where id=(x->>'id')::uuid and organization_id=u.organization_id for update;
  end if;
  insert into vpm_profiles(vehicle) values(v.id) on conflict do nothing;
  select * into p from vpm_profiles where vehicle=v.id for update;
  if p.rev is distinct from (x->>'rev')::integer then raise exception '% changed. Refresh and try again.',v.label; end if;
  old:=p.info;
  if not v.active and k<>'Profile' then raise exception 'Vehicle retired'; end if;
  if k in ('Profile','Transfer') and nullif(trim(a->>'station'),'') is not null then
   select r.name into area from locations l join regions r on r.id=l.region_id
    where l.organization_id=u.organization_id and (l.station_number is not null or l.name like 'Station 11%')
    and coalesce(l.station_number::text,'11')=trim(a->>'station');
   if area is null then raise exception 'Choose a listed station'; end if;
   a:=a || jsonb_build_object('region',area,'station',trim(a->>'station'));
  end if;
  if k='Profile' and u.role::text='admin' then
   code:=upper(trim(a->>'barcode'));
   if nullif(code,'') is not null and code is distinct from upper(trim(old->>'barcode')) then
    perform pg_advisory_xact_lock(hashtext(u.organization_id::text),hashtext(code));
    if exists(select from vpm_profiles other join eom_vehicles ev on ev.id=other.vehicle
      where ev.organization_id=u.organization_id and ev.id<>v.id and upper(trim(other.info->>'barcode'))=code)
      then raise exception 'Fleet barcode already assigned. Check the vehicle number.'; end if;
    a:=a || jsonb_build_object('barcode',code);
   end if;
   if a->>'basis'='off' and old->>'ticket' in ('Not Started','In Progress') then
    raise exception 'Finish the open LOF ticket before disabling tracking'; end if;
   if exists(select from eom_vehicles where organization_id=u.organization_id and id<>v.id and
     regexp_replace(upper(label),'^SO[- ]?','')=regexp_replace(upper(trim(a->>'label')),'^SO[- ]?',''))
     then raise exception 'Vehicle number already exists'; end if;
   if (a ? 'meter' and jsonb_typeof(a->'meter')<>'boolean') or (a->>'target')::text in ('NaN','Infinity') or (a->>'interval') in ('NaN','Infinity') or (a->>'warning') in ('NaN','Infinity')
    or coalesce(a->>'fuel','Diesel') not in ('Gas','Diesel') or nullif(trim(a->>'label'),'') is null or coalesce(a->>'basis','') not in ('hours','miles','off')
    or coalesce((a->>'interval')::numeric,0)<=0 or coalesce((a->>'warning')::numeric,-1)<0
    or (a->>'target')::numeric<0 or a->>'meter'='false' and a->>'basis'='hours'
    then raise exception 'Check number, meter and service settings'; end if;
   update eom_vehicles set label=upper(trim(a->>'label')),active=coalesce((a->>'active')::boolean,v.active) where id=v.id;
   p.info:=(old-'target') || (select jsonb_object_agg(key,value) from jsonb_each(a)
    where key in ('type','fuel','barcode','manufacturer','height','extinguisher','expires','region','station','unit','basis','interval','warning','meter','target','review','custom'));
  elsif k='Transfer' then
   p.info:=(old-'transfer') || case when a ? 'region' then jsonb_build_object('transfer',a) else '{}'::jsonb end;
  elsif k='Damage' then
   if nullif(trim(a->>'description'),'') is null or nullif(a->>'location','') is null then raise exception 'Describe the damage and location'; end if;
   pic:=a->>'photo';
   if length(pic)>800000 or pic !~ '^data:image/jpeg;base64,/9j/[a-zA-Z0-9+/=]+$' then raise exception 'Invalid or oversized JPEG'; end if;
   a:=(a-'photo') || '{"stage":"New"}';
  elsif k='Damage update' then
   if coalesce(a->>'stage','') not in ('Acknowledged','Scheduled for repair','Repaired')
    or not exists(select from vpm_events where vehicle=v.id and kind='Damage' and id=(a->>'damage')::uuid)
    then raise exception 'Invalid damage update'; end if;
  elsif k in ('Ticket','Availability','Reading','Pickup') then
   if k='Ticket' then
    if coalesce(old->>'basis','off')='off' then raise exception 'Set up LOF tracking first'; end if;
    if coalesce(a->>'ticket','')<>(case when old->>'ticket'='Not Started' then 'In Progress' else 'Not Started' end)
     or old->>'ticket'='In Progress' then raise exception 'Check ticket stage'; end if;
    p.info:=old || jsonb_build_object('ticket',a->>'ticket');
    if a->>'ticket'='In Progress' then a:=a || '{"status":"Away for repairs"}'; end if;
   end if;
   if k in ('Reading','Pickup','Availability') and (k<>'Availability' or old->>'status'='Away for repairs' and a->>'status'<>'Away for repairs') then
    stamp:=(a->>'time')::timestamp at time zone 'America/New_York';
    m:=(a->>'miles')::numeric; h:=(a->>'hours')::numeric;
    if k='Reading' and a->>'source'='Fleet' then raise exception 'Use Fleet pickup'; end if;
    if m::text in ('NaN','Infinity') or h::text in ('NaN','Infinity') or stamp is null or stamp>clock_timestamp() or not isfinite(stamp) or m is null or m<0 or h<0
     or (h is null and coalesce(old->>'meter','true')<>'false')
     or coalesce(a->>'source','') not in ('ImageTrend','Physical','Fleet')
     then raise exception '% needs a valid check time and readings',v.label; end if;
    if k='Reading' and old->>'status'='Away for repairs' and
       stamp>=coalesce((old->>'awaySince')::timestamptz,'-infinity'::timestamptz)
       then raise exception 'Vehicle is away. Record its return first.'; end if;
    select details into following from vpm_events where vehicle=v.id and checked>stamp
     order by checked,entered desc limit 1;
    if m>(following->>'miles')::numeric or h>(following->>'hours')::numeric
     then raise exception '% exceeds the next recorded reading. Check the date and values.',v.label; end if;
    select * into prev from vpm_events where vehicle=v.id and checked<=stamp order by checked desc,entered desc limit 1;
    if prev.id is null then prev.details:=old->'scan'; end if;
    if (m<(prev.details->>'miles')::numeric or h<(prev.details->>'hours')::numeric)
     and nullif(trim(a->>'note'),'') is null then raise exception '% needs a reason for lower readings',v.label; end if;
    if (exists(select from vpm_events where vehicle=v.id and checked>stamp) or m>(prev.details->>'miles')::numeric+1000 or h>(prev.details->>'hours')::numeric+100)
     and a->>'confirm' is distinct from 'true' then raise exception '% has a large jump or older check. Confirm readings.',v.label; end if;
    if k='Pickup' then
     if exists(select from vpm_events where vehicle=v.id and checked>stamp) then raise exception 'Pickup cannot precede the latest reading'; end if;
     if old->>'ticket' is distinct from 'In Progress' or nullif(trim(a->>'note'),'') is null
      or coalesce(a->>'lof','') not in ('Yes','No') or a->>'status'='Away for repairs'
      then raise exception 'Confirm work and readiness'; end if;
     p.info:=old || '{"ticket":"Completed"}';
     base:=old->>'basis';
     if a->>'lof'='Yes' and base in ('hours','miles') then
      p.info:=p.info || jsonb_build_object('target',(a->>base)::numeric+(old->>'interval')::numeric);
      a:=a || jsonb_build_object('target',p.info->'target');
     end if;
    end if;
   end if;
   if k in ('Availability','Pickup') or (k='Ticket' and a->>'ticket'='In Progress') then
    st:=a->>'status';
    if nullif(trim(st),'') is null or (st not in ('In service','OOS at station','Away for repairs','Reserve') and st is distinct from old->>'custom')
     then raise exception 'Choose availability'; end if;
    if old->>'status'='Away for repairs' and st<>'Away for repairs' and
     (stamp is null or (k<>'Pickup' and old->>'ticket'='In Progress') or stamp < (old->>'awaySince')::timestamptz)
     then raise exception 'Enter pickup readings on return'; end if;
    p.info:=p.info || jsonb_build_object('status',st);
    if st='Away for repairs' and old->>'status' is distinct from st then p.info:=p.info || jsonb_build_object('awaySince',date_trunc('minute',now())); end if;
   else a:=a-'status'; end if;
  else raise exception 'Action not allowed'; end if;
  update vpm_profiles set info=p.info,rev=rev+1 where vehicle=v.id;
  insert into vpm_events(vehicle,actor,author,checked,kind,details,photo)
   values(v.id,u.id,u.display_name,stamp,k,a-'status' || case when a ? 'status' and k in ('Pickup','Availability','Ticket') then jsonb_build_object('status',p.info->>'status') else '{}'::jsonb end,pic);
 end loop;
end $$;
notify pgrst, 'reload schema';
