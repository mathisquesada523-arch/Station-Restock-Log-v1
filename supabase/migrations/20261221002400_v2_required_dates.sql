-- Keep existing ob_kit as kit 1. No historical dates are guessed or rewritten.
-- Based on 20261220000300 and 20261221002300. Existing grants stay in place.
alter table public.eom_dates drop constraint eom_dates_key_check;
alter table public.eom_dates add constraint eom_dates_key_check check (key in (
  'registration', 'inspection', 'insurance_card', 'ob_kit', 'ob_kit_2',
  'narcan', 'narcan_2', 'epi_adult', 'epi_pedi', 'albuterol', 'glucose_1', 'glucose_2', 'aspirin',
  'leave_behind', 'aed_pads_1', 'aed_pads_2', 'aed_pads_3'));

create or replace function public.submit_eom_check(
  p_badge text, p_piece text, p_vehicle_id uuid, p_kit_id uuid,
  p_sections jsonb, p_findings jsonb default '[]'::jsonb, p_dates jsonb default '[]'::jsonb,
  p_note text default null, p_client_submission_id text default null, p_device_label text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := public.default_org();
  v_month date := public._eom_month();
  v_user public.app_users%rowtype;
  v_badge text := left(btrim(coalesce(p_badge, '')), 20);
  v_device text := nullif(left(btrim(coalesce(p_device_label, '')), 300), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_kit_piece boolean := p_piece in ('unitized', 'oxygen_bag', 'jump_bag');
  v_id uuid;
  v_x jsonb;
  v_ok boolean := true;
  v_sections jsonb := '[]'::jsonb;
  v_keys text[] := '{}';
  v_key text;
  v_item_id uuid;
  v_from uuid;
  v_replaced boolean;
  v_sup boolean;
  v_qty int;
  v_batch uuid;
  v_n int;
  v_findings int := 0;
  v_used int := 0;
  v_dates int := 0;
  v_missing int := 0;
  v_required text[] := '{}';
  v_labels constant jsonb := '{
    "registration":"Registration","inspection":"Inspection sticker","insurance_card":"Insurance card",
    "ob_kit":"OB kit 1","ob_kit_2":"OB kit 2","narcan":"Narcan (1)","narcan_2":"Narcan (2)",
    "epi_adult":"Adult Epi Pen","epi_pedi":"Pediatric Epi Pen","albuterol":"Albuterol",
    "glucose_1":"Oral Glucose (1)","glucose_2":"Oral Glucose (2)","aspirin":"Aspirin",
    "leave_behind":"Narcan Leave Behind Kit","aed_pads_1":"AED pads (on the AED)",
    "aed_pads_2":"AED pads (adult spare)","aed_pads_3":"AED pads (pediatric)"
  }'::jsonb;
  v_vehicle_keys text[] := array['registration', 'inspection', 'insurance_card', 'ob_kit', 'ob_kit_2'];
  v_kit_keys text[] := array['narcan', 'narcan_2', 'epi_adult', 'epi_pedi', 'albuterol', 'glucose_1', 'glucose_2',
    'aspirin', 'leave_behind', 'aed_pads_1', 'aed_pads_2', 'aed_pads_3'];
begin
  if p_client_submission_id is null or char_length(p_client_submission_id) not between 8 and 80 then
    raise exception 'Missing submission id. Reload the page and try again.';
  end if;
  select id into v_id from public.eom_checks where organization_id = v_org and client_submission_id = p_client_submission_id;
  if found then return jsonb_build_object('id', v_id, 'duplicate', true); end if;

  select * into v_user from public.app_users u where u.organization_id = v_org and u.badge = v_badge and u.active;
  if not found then
    raise exception 'Badge % is not on the active roster. Check the number or ask a supervisor.', v_badge;
  end if;

  if p_piece is null or p_piece not in ('unitized', 'oxygen_bag', 'jump_bag', 'driver_ext', 'driver_int', 'passenger_ext', 'passenger_int') then
    raise exception 'Pick what you checked.';
  end if;
  if p_vehicle_id is null and p_kit_id is null then raise exception 'Pick a vehicle or a unit kit.'; end if;
  if v_kit_piece and p_kit_id is null then raise exception 'The oxygen bag and jump bag belong to a unit kit. Pick the kit.'; end if;
  if not v_kit_piece and p_vehicle_id is null then raise exception 'This part is on the vehicle. Pick the vehicle.'; end if;
  if p_vehicle_id is not null and not exists (select 1 from public.eom_vehicles where id = p_vehicle_id and organization_id = v_org and active) then
    raise exception 'That vehicle is not on the list. Reload and try again.';
  end if;
  if p_kit_id is not null and not exists (select 1 from public.eom_kits where id = p_kit_id and organization_id = v_org and active) then
    raise exception 'That unit kit is not on the list. Reload and try again.';
  end if;

  -- Rate limit (shared guard table with crew logging; own name and a higher cap).
  select count(*) into v_n from public.submission_guard g
    where g.fn = 'submit_eom' and g.badge = v_badge and g.created_at > now() - interval '1 hour';
  if v_n >= 60 then raise exception 'Too many checks for badge % in the last hour. Ask a supervisor.', v_badge; end if;
  insert into public.submission_guard (fn, badge, device_label) values ('submit_eom', v_badge, v_device);

  -- Sections: every one answered, All good (ok true) or Found something (ok false).
  if p_sections is null or jsonb_typeof(p_sections) <> 'array' or jsonb_array_length(p_sections) = 0 then
    raise exception 'Answer every section.';
  end if;
  if jsonb_array_length(p_sections) > 40 then raise exception 'Too many sections.'; end if;
  for v_x in select x from jsonb_array_elements(p_sections) x loop
    v_key := left(btrim(coalesce(v_x ->> 'key', '')), 60);
    if v_key = '' or jsonb_typeof(v_x -> 'ok') <> 'boolean' then raise exception 'Answer every section.'; end if;
    if v_key = any (v_keys) then raise exception 'A section is listed twice.'; end if;
    v_keys := v_keys || v_key;
    if not (v_x ->> 'ok')::boolean then v_ok := false; end if;
    v_sections := v_sections || jsonb_build_array(jsonb_build_object('key', v_key, 'ok', (v_x ->> 'ok')::boolean));
  end loop;

  if p_findings is null or jsonb_typeof(p_findings) <> 'array' then p_findings := '[]'::jsonb; end if;
  if jsonb_array_length(p_findings) > 40 then raise exception 'Too many items found in one check.'; end if;
  if p_dates is null or jsonb_typeof(p_dates) <> 'array' then p_dates := '[]'::jsonb; end if;
  if jsonb_array_length(p_dates) > 20 then raise exception 'Too many dates.'; end if;

  insert into public.eom_checks (organization_id, month, piece, vehicle_id, kit_id, user_id, badge, sections, all_ok,
      note, client_submission_id, device_label)
    values (v_org, v_month, p_piece, p_vehicle_id, p_kit_id, v_user.id, v_badge, v_sections,
      v_ok and jsonb_array_length(p_findings) = 0, left(v_note, 1000), p_client_submission_id, v_device)
    returning id into v_id;

  for v_x in select x from jsonb_array_elements(p_findings) x loop
    if char_length(btrim(coalesce(v_x ->> 'item', ''))) not between 1 and 120 then
      raise exception 'Name each item you found.';
    end if;
    v_item_id := nullif(v_x ->> 'item_id', '')::uuid;
    if v_item_id is not null and not exists (select 1 from public.items where id = v_item_id and organization_id = v_org and active
        and not hub_only and empty_of is null) then
      raise exception 'An item you picked is no longer in Supplies. Reload and try again.';
    end if;
    v_qty := coalesce(nullif(v_x ->> 'qty', '')::int, 1);
    if v_qty not between 1 and 50 then raise exception 'How many must be 1 to 50.'; end if;
    v_replaced := coalesce((v_x ->> 'replaced')::boolean, false);
    v_sup := coalesce((v_x ->> 'needs_supervisor')::boolean, false);
    v_from := nullif(v_x ->> 'from_location_id', '')::uuid;
    if v_sup then v_replaced := false; v_from := null; end if;
    if v_replaced and v_from is null then raise exception 'Say where the replacement came from.'; end if;
    if v_from is not null and not exists (select 1 from public.locations where id = v_from and organization_id = v_org and active
        and type <> 'hub') then
      raise exception 'Pick a station for the replacement.';
    end if;
    v_batch := null;
    if v_replaced and v_item_id is not null then
      insert into public.batches (type, location_id, actor_user_id, client_submission_id, device_label, finished_at, note)
        values ('usage', v_from, v_user.id, 'eom-' || v_id::text || '-' || v_findings, v_device, now(),
          'EOM replacement')
        returning id into v_batch;
      insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, device_label, note)
        values ('usage', v_item_id, v_from, v_qty, v_user.id, v_batch, v_device, 'EOM replacement');
      v_used := v_used + 1;
    end if;
    insert into public.eom_findings (organization_id, check_id, month, vehicle_id, kit_id, item, item_id, qty, exp_month,
        replaced, from_location_id, needs_supervisor, batch_id)
      values (v_org, v_id, v_month, p_vehicle_id, p_kit_id, left(btrim(v_x ->> 'item'), 120), v_item_id, v_qty,
        public._eom_parse_month(v_x ->> 'exp'), v_replaced, v_from, v_sup, v_batch);
    v_findings := v_findings + 1;
  end loop;

  v_keys := '{}';
  for v_x in select x from jsonb_array_elements(p_dates) x loop
    v_key := v_x ->> 'key';
    if v_key = any (v_keys) then raise exception 'A date is listed twice.'; end if;
    v_keys := v_keys || v_key;
    if v_key = any (v_vehicle_keys) then
      if p_vehicle_id is null then raise exception 'Vehicle dates need a vehicle.'; end if;
    elsif v_key = any (v_kit_keys) then
      if p_kit_id is null then raise exception 'Unit kit dates need a unit kit.'; end if;
    else
      raise exception 'Unknown date.';
    end if;
    if v_key = 'insurance_card' then
      if jsonb_typeof(v_x->'present') is distinct from 'boolean' then raise exception 'Answer the insurance card question.'; end if;
    elsif (v_x->'present') is distinct from 'false'::jsonb and public._eom_parse_month(v_x->>'month') is null then
      raise exception 'Enter an expiration or choose Missing for %.', v_labels->>v_key;
    end if;
    if v_x ? 'present' and jsonb_typeof(v_x->'present') <> 'boolean' then raise exception 'Invalid date answer.'; end if;
    if v_x->'present' = 'false'::jsonb then
      -- A missing item is a supervisor finding, never a stock movement.
      insert into public.eom_findings(organization_id,check_id,month,vehicle_id,kit_id,item,needs_supervisor)
        values(v_org,v_id,v_month,
          case when v_key = any(v_vehicle_keys) then p_vehicle_id end,
          case when v_key = any(v_kit_keys) then p_kit_id end,
          'Missing: ' || (v_labels->>v_key),true);
      v_missing := v_missing + 1;
    end if;
    insert into public.eom_dates as d (organization_id, month, vehicle_id, kit_id, key, value_month, value_bool, set_by, set_at)
      values (v_org, v_month,
        case when v_key = any (v_vehicle_keys) then p_vehicle_id end,
        case when v_key = any (v_kit_keys) then p_kit_id end,
        v_key,
        case when v_key = 'insurance_card' or (v_x ->> 'present') = 'false' then null
          else public._eom_parse_month(v_x ->> 'month') end,
        case when v_key = 'insurance_card' then (v_x ->> 'present')::boolean
          when (v_x ->> 'present') = 'false' then false end,
        v_user.id, now())
      on conflict (organization_id, month, coalesce(vehicle_id, kit_id), key)
      do update set value_month = excluded.value_month, value_bool = excluded.value_bool, set_by = excluded.set_by, set_at = now();
    v_dates := v_dates + 1;
  end loop;

  -- Documents are shared for the month. Each checked piece needs its own answers.
  if p_vehicle_id is not null then
    foreach v_key in array array['registration','inspection','insurance_card'] loop
      if not exists (select from public.eom_dates d where d.organization_id=v_org and d.vehicle_id=p_vehicle_id
        and d.month=v_month and d.key=v_key and (d.value_month is not null or d.value_bool is not null)) then
        raise exception 'Complete vehicle key dates first: %.', v_labels->>v_key;
      end if;
    end loop;
  end if;
  if p_piece = 'driver_int' then v_required := array['ob_kit','ob_kit_2'];
  elsif p_piece = 'unitized' then v_required := array['aed_pads_1','aed_pads_2','aed_pads_3'];
  elsif p_piece = 'jump_bag' then v_required := array['narcan','narcan_2','epi_adult','epi_pedi','albuterol',
    'glucose_1','glucose_2','aspirin','leave_behind'];
  end if;
  foreach v_key in array v_required loop
    if not (v_key = any(v_keys)) then raise exception 'Enter an expiration or choose Missing for %.', v_labels->>v_key; end if;
  end loop;
  if v_missing > 0 then update public.eom_checks set all_ok=false where id=v_id; end if;
  return jsonb_build_object('id', v_id, 'duplicate', false, 'findings', v_findings + v_missing, 'missing_dates', v_missing, 'used', v_used,
    'dates', v_dates, 'name', v_user.display_name, 'month', v_month);
end $$;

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

  -- Keep detailed ranges in the supervisor record. Crew only receives a warning after saving.
  select coalesce(jsonb_agg(case when problem like 'Glucometer control % out of range:%'
    then split_part(problem,' out of range:',1) || ' out of range' else problem end order by ord),'[]'::jsonb)
    into v_problems from jsonb_array_elements_text(v_problems) with ordinality x(problem,ord);
  return jsonb_build_object('id', v_id, 'problems', v_problems, 'reading', v_reading.event is not null);
end $$;

notify pgrst, 'reload schema';
