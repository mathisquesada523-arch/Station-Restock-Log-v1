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
        'description', v_out -> 'missing' ->> 'damage', 'location', 'Reported on rig check', 'stage', 'New', 'source', 'Rig check', 'rig', v_id));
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
  v_suv boolean;
  v_damage uuid;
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
  select public._rig_suv(v.label, p.info) into v_suv
    from public.eom_vehicles v left join public.vpm_profiles p on p.vehicle = v.id
    where v.id = p_vehicle_id;
  if (c.answers ->> 'form') is distinct from (case when v_suv then 'suv' else 'ambulance' end) then
    raise exception 'This vehicle requires a different checklist. Start a new rig check.';
  end if;
  v_unit := public._rig_unit_label(u.organization_id, p_unit, v_suv);
  if v_unit is null then raise exception 'Pick a unit from the list.'; end if;
  if c.vehicle_id = p_vehicle_id and c.unit = v_unit then raise exception 'Nothing changed.'; end if;
  select label into v_old from public.eom_vehicles where id = c.vehicle_id;
  select label into v_new from public.eom_vehicles where id = p_vehicle_id;

  perform public._rig_set_unit(u.organization_id, p_vehicle_id, v_unit, u.id, u.display_name,
    'Rig check reassigned from ' || v_old || ' (' || c.unit || ').');
  v_problems := c.problems;
  if c.vehicle_id <> p_vehicle_id then
    -- Keep the original damage ID, photos and subsequent staff updates together.
    if c.answers ->> 'damage' = 'true' then
      select id into v_damage from public.vpm_events
        where vehicle = c.vehicle_id and kind = 'Damage' and details ->> 'rig' = c.id::text for update;
      if not found then
        raise exception 'The damage report is not linked. Verify it before moving this check.';
      end if;
      update public.vpm_events set vehicle = p_vehicle_id
        where vehicle = c.vehicle_id and (id = v_damage or
          (kind = 'Damage update' and details ->> 'damage' = v_damage::text));
    end if;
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

create or replace function public.rig_checks_list(p_day date, p_night boolean) returns jsonb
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
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'unit', public._rig_unit_of(p.info),
        'suv', public._rig_suv(v.label, p.info))
        order by v.sort_order, v.label)
      from public.eom_vehicles v left join public.vpm_profiles p on p.vehicle = v.id
      where v.organization_id = u.organization_id and v.active), '[]'::jsonb),
    'kits', coalesce((select jsonb_agg(k.label order by k.label) from public.eom_kits k
      where k.organization_id = u.organization_id and k.active), '[]'::jsonb),
    'units', coalesce((select jsonb_agg(x order by x) from (select k.label x from public.eom_kits k
        where k.organization_id = u.organization_id and k.active
      union select t.x from public.rig_lists l cross join jsonb_array_elements_text(l.items) t(x)
        where l.organization_id = u.organization_id and l.list in ('sup_units', 'fto_units')) w), '[]'::jsonb),
    'lists', coalesce((select jsonb_object_agg(list, items) from public.rig_lists where organization_id = u.organization_id), '{}'::jsonb));
end $$;

create or replace function public.void_event(p_event_id bigint, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('events.void');
  v_org uuid := public.current_org();
  v_e public.stock_events%rowtype;
  v_batch uuid;
  v_new bigint;
  m public.oxygen_bottle_moves%rowtype;
  v_restored int := 0;
  v_kept int := 0;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Say briefly why this entry is being voided.';
  end if;
  select * into v_e from public.stock_events e where e.id = p_event_id and e.organization_id = v_org for update;
  if not found then raise exception 'That entry was not found.'; end if;
  if v_e.is_void or v_e.event_type not in ('usage', 'transfer', 'delivery_received') then
    raise exception 'Only usage, restock and delivery entries can be voided. Fix a count by counting again.';
  end if;
  if exists (select 1 from public.stock_events v where v.corrects_event_id = v_e.id and v.is_void) then
    raise exception 'This entry was already voided.';
  end if;

  insert into public.batches (type, location_id, actor_user_id, note, finished_at)
  values ('void', v_e.location_id, v_actor, left(btrim(p_reason), 500), now())
  returning id into v_batch;

  if v_e.event_type = 'transfer' then
    insert into public.stock_events (event_type, item_id, location_id, from_location_id, quantity, actor_user_id,
      batch_id, corrects_event_id, is_void, note)
    values ('transfer', v_e.item_id, v_e.from_location_id, v_e.location_id, v_e.quantity, v_actor,
      v_batch, v_e.id, true, left(btrim(p_reason), 500))
    returning id into v_new;
  else
    insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id,
      batch_id, corrects_event_id, is_void, note)
    values ('adjustment', v_e.item_id, v_e.location_id,
      case when v_e.event_type = 'usage' then v_e.quantity else -v_e.quantity end,
      v_actor, v_batch, v_e.id, true, left(btrim(p_reason), 500))
    returning id into v_new;
  end if;

  -- A crew usage line covers both full and empty bottles of its size.
  -- A transfer line covers only one size, destination and fill state.
  for m in
    select h.* from public.oxygen_bottle_moves h
    join public.oxygen_bottles b on b.id = h.bottle_id
    join public.items i on i.id = v_e.item_id and i.tank_size = b.size
    where h.organization_id = v_org and h.batch_id = v_e.batch_id and (
      (v_e.event_type = 'usage' and h.kind = 'crew')
      or (v_e.event_type = 'transfer' and h.kind = 'move' and h.to_location_id = v_e.location_id
          and h.to_status = case when i.empty_of is null then 'full' else 'empty' end)
      or (v_e.event_type = 'delivery_received' and h.kind = 'vendor_back'))
    order by b.id, h.id for update of b
  loop
    if exists (select 1 from public.oxygen_bottle_moves later
               where later.bottle_id = m.bottle_id and later.id > m.id) then
      v_kept := v_kept + 1;
    else
      perform public._bottle_set(m.bottle_id, m.from_status, m.from_location_id, v_actor,
        'seen', v_batch, 'Reversed: ' || btrim(p_reason));
      v_restored := v_restored + 1;
    end if;
  end loop;
  return jsonb_build_object('status', 'ok', 'void_event_id', v_new,
    'bottles_back', v_restored, 'bottles_kept', v_kept);
end $$;

-- Reviews apply to the month and the equipment owning the changed piece.
create function public._eom_invalidate_review() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c public.eom_checks%rowtype;
begin
  if tg_op = 'DELETE' then c := old; else c := new; end if;
  delete from public.eom_reviews r
    where r.organization_id = c.organization_id and r.month = c.month
      and case when c.piece in ('unitized','oxygen_bag','jump_bag')
        then r.kit_id = c.kit_id else r.vehicle_id = c.vehicle_id end;
  return null;
end $$;
revoke all on function public._eom_invalidate_review() from public, anon, authenticated;
create trigger eom_check_review_changed after insert or delete on public.eom_checks
  for each row execute function public._eom_invalidate_review();
