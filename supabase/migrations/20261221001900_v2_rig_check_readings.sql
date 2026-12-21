-- Rig check (owner, Dec 21, 2026):
--  * Finding 3: a glucometer control outside its range no longer blocks the check. It is saved and
--    listed as a problem for the supervisor ("Glucometer control 1 out of range: 80 (should be 87 to 109)").
--  * Finding 4: the reading message says which number is off (mileage or engine hours, lower or a big jump).
--  * Finding 14: the screen warns before saving when a reading is lower or a big jump; the crew checks the
--    gauge and ticks "I checked" (answers.reading_confirmed). Then the reading IS sent to VPM (so it counts
--    as the daily check) with a note, and the check lists "Crew checked and confirmed (sent to VPM): ...".
--    Without the tick (older screens), readings that look off are kept off VPM as before.
--  * rig_check_form gives each vehicle's last reading so the screen can warn.
-- Same functions as 20261221001500 apart from these changes. No data is changed.

create or replace function public._rig_reading(p_vehicle uuid, p_check uuid, p_answers jsonb, p_actor uuid, p_author text, out event uuid, out why text)
language plpgsql security definer set search_path = '' as $$
declare
  v_info jsonb;
  v_prev jsonb;
  m numeric := (p_answers ->> 'miles')::numeric;
  h numeric := (p_answers ->> 'hours')::numeric;
  pm numeric;
  ph numeric;
  v_parts text[] := '{}';
begin
  select info into v_info from public.vpm_profiles where vehicle = p_vehicle;
  select details into v_prev from public.vpm_events where vehicle = p_vehicle and checked is not null
    order by checked desc, entered desc limit 1;
  v_prev := coalesce(v_prev, v_info -> 'scan', '{}'::jsonb);
  pm := (v_prev ->> 'miles')::numeric;
  ph := (v_prev ->> 'hours')::numeric;
  if v_info ->> 'status' = 'Away for repairs' then
    why := 'vehicle is marked away for repairs';
    return;
  end if;
  if m < pm then v_parts := v_parts || ('mileage ' || m || ' is lower than the last reading (' || pm || ')'); end if;
  if h < ph then v_parts := v_parts || ('engine hours ' || h || ' are lower than the last reading (' || ph || ')'); end if;
  if m > pm + 1000 then v_parts := v_parts || ('mileage ' || m || ' is over 1000 more than the last reading (' || pm || ')'); end if;
  if h > ph + 100 then v_parts := v_parts || ('engine hours ' || h || ' are over 100 more than the last reading (' || ph || ')'); end if;
  if cardinality(v_parts) > 0 then
    why := array_to_string(v_parts, '; ');
    if (p_answers ->> 'reading_confirmed') is distinct from 'true' then return; end if;
  end if;
  insert into public.vpm_events (vehicle, actor, author, checked, kind, details)
    values (p_vehicle, p_actor, p_author, now(), 'Reading', jsonb_strip_nulls(jsonb_build_object(
      'source', 'Rig check', 'miles', m, 'hours', h, 'rig', p_check,
      'note', case when why is not null then 'Crew checked and confirmed at rig check: ' || why end)))
    returning id into event;
end $$;

create or replace function public.rig_check_form() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label,
        'info', jsonb_strip_nulls(jsonb_build_object('type', p.info -> 'type', 'meter', p.info -> 'meter', 'fuel', p.info -> 'fuel')),
        'unit', public._rig_unit_of(p.info),
        'last', (select jsonb_strip_nulls(jsonb_build_object('miles', d.details -> 'miles', 'hours', d.details -> 'hours'))
          from (select coalesce((select e.details from public.vpm_events e where e.vehicle = v.id and e.checked is not null
            order by e.checked desc, e.entered desc limit 1), p.info -> 'scan', '{}'::jsonb) as details) d)) order by v.sort_order, v.label)
      from public.eom_vehicles v left join public.vpm_profiles p on p.vehicle = v.id
      where v.organization_id = public.default_org() and v.active), '[]'::jsonb),
    'units', coalesce((select jsonb_agg(k.label order by k.label) from public.eom_kits k
      where k.organization_id = public.default_org() and k.active), '[]'::jsonb),
    'lists', coalesce((select jsonb_object_agg(list, items) from public.rig_lists where organization_id = public.default_org()), '{}'::jsonb),
    'shift', public._rig_shift())
$$;

create or replace function public.submit_rig_check(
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
  if (a ->> 'reading_confirmed') = 'true' then v_out := v_out || jsonb_build_object('reading_confirmed', true); end if;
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
    if v_num < v_q.lo or v_num > v_q.hi then
      if v_q.key not like 'glucose%' then raise exception '% must be % to %.', v_q.label, v_q.lo, v_q.hi; end if;
      if v_num < 0 or v_num > 1000 then raise exception 'Enter %.', v_q.label; end if;
      v_problems := v_problems || to_jsonb(v_q.label || ' out of range: ' || v_num || ' (should be ' || v_q.lo || ' to ' || v_q.hi || ')');
    end if;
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
    v_problems := v_problems || to_jsonb(case when v_reading.event is null then 'Readings not sent to VPM: ' || v_reading.why
      else 'Crew checked and confirmed (sent to VPM): ' || v_reading.why end);
  end if;
  if (v_out ->> 'damage')::boolean then
    insert into public.vpm_events (vehicle, actor, author, kind, details)
      values (p_vehicle_id, v_user.id, v_user.display_name, 'Damage', jsonb_build_object(
        'description', v_out -> 'missing' ->> 'damage', 'location', 'Reported on rig check', 'stage', 'New', 'source', 'Rig check'));
  end if;
  update public.rig_checks set reading_event = v_reading.event, problems = v_problems where id = v_id;

  return jsonb_build_object('id', v_id, 'problems', v_problems, 'reading', v_reading.event is not null);
end $$;

create or replace function public.rig_check_reassign(p_id uuid, p_vehicle_id uuid, p_unit text) returns jsonb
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
      where x #>> '{}' not like 'Readings not sent to VPM:%' and x #>> '{}' not like 'Crew checked and confirmed%'), '[]'::jsonb);
    select * into v_reading from public._rig_reading(p_vehicle_id, c.id, c.answers, c.user_id,
      (select display_name from public.app_users where id = c.user_id));
    if v_reading.why is not null then
      v_problems := v_problems || to_jsonb(case when v_reading.event is null then 'Readings not sent to VPM: ' || v_reading.why
        else 'Crew checked and confirmed (sent to VPM): ' || v_reading.why end);
    end if;
    update public.rig_checks set reading_event = v_reading.event where id = c.id;
  end if;
  update public.rig_checks set vehicle_id = p_vehicle_id, unit = v_unit, problems = v_problems,
      changes = changes || jsonb_build_array(jsonb_build_object('at', now(), 'by', u.display_name,
        'from', v_old || ' · ' || c.unit, 'to', v_new || ' · ' || v_unit))
    where id = c.id;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public._rig_reading(uuid, uuid, jsonb, uuid, text), public.rig_check_form(),
  public.submit_rig_check(text, uuid, text, jsonb, text, text, text, text), public.rig_check_reassign(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.rig_check_form(), public.submit_rig_check(text, uuid, text, jsonb, text, text, text, text) to anon, authenticated;
grant execute on function public.rig_check_reassign(uuid, uuid, text) to authenticated;
