-- Changes future actions only. Existing records and RPC grants stay intact.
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
  v_med jsonb;
  v_name text;
  v_month text;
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
      if v_q.key = 'damage' then
        if coalesce(a->>'damage_location','') not in ('Front','Rear','Driver side','Passenger side','Roof','Cab','Patient compartment','Other') then
          raise exception 'Select the damage location.';
        end if;
        v_out := v_out || jsonb_build_object('damage_location', a->>'damage_location');
      elsif v_q.key = 'meds' then
        if jsonb_typeof(a->'expired') is distinct from 'array' then raise exception 'Choose the expired medication.'; end if;
        if jsonb_array_length(a->'expired') not between 1 and 20 then raise exception 'List 1 to 20 expired medications.'; end if;
        v_txt := null;
        v_out := v_out || jsonb_build_object('expired','[]'::jsonb);
        for v_med in select value from jsonb_array_elements(a->'expired') loop
          v_name := btrim(v_med->>'name');
          v_month := v_med->>'expiry';
          if jsonb_typeof(v_med->'name') is distinct from 'string' or length(v_name) not between 1 and 80
             or coalesce(v_month,'') !~ '^[1-9][0-9]{3}-(0[1-9]|1[012])$' then
            raise exception 'Enter the medication and expiration month and year.';
          end if;
          v_txt := concat_ws(', ', v_txt, v_name || ' (' || right(v_month,2) || '/' || left(v_month,4) || ')');
          v_out := jsonb_set(v_out,'{expired}',(v_out->'expired') || jsonb_build_object('name',v_name,'expiry',v_month));
        end loop;
      end if;
      if v_txt is null then
        raise exception '%: say what is wrong or missing.', v_q.label;
      end if;
      v_out := jsonb_set(v_out, '{missing}', coalesce(v_out -> 'missing', '{}'::jsonb) || jsonb_build_object(v_q.key, v_txt));
      v_problems := v_problems || to_jsonb(case when v_q.key = 'damage' then 'New damage: ' || (a->>'damage_location') || ' - ' || v_txt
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
    if v_q.key in ('o2_main','o2_jump','o2_stretcher') and v_num <= 700 then
      v_problems := v_problems || to_jsonb(
        case when v_num < 500 or (v_num = 500 and v_q.key <> 'o2_main')
          then 'Replace oxygen: ' else 'Low oxygen: ' end || v_q.label || ' = ' || v_num);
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
        'description', v_out -> 'missing' ->> 'damage', 'location', v_out->>'damage_location', 'stage', 'New', 'source', 'Rig check', 'rig', v_id));
  end if;
  update public.rig_checks set reading_event = v_reading.event, problems = v_problems where id = v_id;

  return jsonb_build_object('id', v_id, 'problems', v_problems, 'reading', v_reading.event is not null);
end $$;

-- No guessed dates. Keep bottle movement timestamps and locations untouched.
alter table public.oxygen_bottles add column hydro_last date, add column hydro_due date,
  add constraint hydro_dates check ((hydro_last is null and hydro_due is null)
    or (hydro_last is not null and hydro_due is not null and hydro_due > hydro_last));

drop function public.oxygen_bottles(uuid);
create function public.oxygen_bottles(p_location uuid default null)
returns table (
  id uuid, number text, size text, status text, location_id uuid, location_name text, station_number int,
  updated_at timestamptz, updated_by_name text, last_kind text, material text, hydro_last date, hydro_due date
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('stock.read_all') then
    raise exception 'You do not have access to stock levels.' using errcode = '42501';
  end if;
  return query
  select b.id, b.number, b.size, b.status, b.location_id, l.name, l.station_number, b.updated_at, u.display_name,
    (select m.kind from public.oxygen_bottle_moves m where m.bottle_id = b.id order by m.at desc, m.id desc limit 1),
    b.material, b.hydro_last, b.hydro_due
  from public.oxygen_bottles b
  left join public.locations l on l.id = b.location_id
  left join public.app_users u on u.id = b.updated_by
  where b.organization_id = public.current_org() and (p_location is null or b.location_id = p_location)
  order by b.size, b.number;
end $$;
revoke all on function public.oxygen_bottles(uuid) from public, anon, authenticated;
grant execute on function public.oxygen_bottles(uuid) to authenticated;

create function public.set_bottle_hydro(p_number text, p_last date, p_due date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := public._require_permission('admin.manage');
  b public.oxygen_bottles%rowtype;
begin
  if p_last is null or p_due is null or not isfinite(p_last) or not isfinite(p_due)
    or p_last > (now() at time zone 'America/New_York')::date or p_due <= p_last then
    raise exception 'Enter the last test date and a later due date.';
  end if;
  select * into b from public.oxygen_bottles
    where organization_id = public.current_org() and number = upper(trim(p_number)) for update;
  if not found then raise exception 'Bottle not found.'; end if;
  if b.hydro_last = p_last and b.hydro_due = p_due then return; end if;
  update public.oxygen_bottles set hydro_last = p_last, hydro_due = p_due where id = b.id;
  insert into public.config_changes (organization_id, changed_by, table_name, row_id, action, before, after)
    values (b.organization_id, actor_id, 'oxygen_bottles', b.number, 'set_hydro',
      jsonb_build_object('hydro_last', b.hydro_last, 'hydro_due', b.hydro_due),
      jsonb_build_object('hydro_last', p_last, 'hydro_due', p_due));
end $$;
revoke all on function public.set_bottle_hydro(text,date,date) from public, anon, authenticated;
grant execute on function public.set_bottle_hydro(text,date,date) to authenticated;
notify pgrst, 'reload schema';
