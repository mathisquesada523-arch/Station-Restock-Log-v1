-- EOM key dates (Dec 20, 2026, owner):
-- 1. Registration and inspection can be marked MISSING on the Key dates page, like the
--    insurance card. Stored as value_bool = false with no month.
-- 2. New unit kit dates: Narcan (2), Oral Glucose (1) and (2), Aspirin.
-- 3. New kit piece 'unitized' (the whole Unitized items set: AED, Getac, red bag, ...).
-- submit_eom_check is re-created from 20261219000200; only the piece lists, the kit key
-- list and the two date columns in the eom_dates insert change.
alter table public.eom_checks drop constraint eom_checks_piece_check;
alter table public.eom_checks add constraint eom_checks_piece_check check (piece in
  ('unitized', 'oxygen_bag', 'jump_bag', 'driver_ext', 'driver_int', 'passenger_ext', 'passenger_int'));
alter table public.eom_checks drop constraint eom_checks_check;
alter table public.eom_checks add constraint eom_checks_check check (
  case when piece in ('unitized', 'oxygen_bag', 'jump_bag') then kit_id is not null else vehicle_id is not null end);
alter table public.eom_dates drop constraint eom_dates_key_check;
alter table public.eom_dates add constraint eom_dates_key_check check (key in (
  'registration', 'inspection', 'insurance_card', 'ob_kit',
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
  v_vehicle_keys text[] := array['registration', 'inspection', 'insurance_card', 'ob_kit'];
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
    insert into public.eom_dates as d (organization_id, month, vehicle_id, kit_id, key, value_month, value_bool, set_by, set_at)
      values (v_org, v_month,
        case when v_key = any (v_vehicle_keys) then p_vehicle_id end,
        case when v_key = any (v_kit_keys) then p_kit_id end,
        v_key,
        case when v_key = 'insurance_card' or (v_x ->> 'present') = 'false' then null
          else public._eom_parse_month(v_x ->> 'month') end,
        case when v_key = 'insurance_card' then (v_x ->> 'present')::boolean
          when v_key in ('registration', 'inspection') and (v_x ->> 'present') = 'false' then false end,
        v_user.id, now())
      on conflict (organization_id, month, coalesce(vehicle_id, kit_id), key)
      do update set value_month = excluded.value_month, value_bool = excluded.value_bool, set_by = excluded.set_by, set_at = now();
    v_dates := v_dates + 1;
  end loop;

  return jsonb_build_object('id', v_id, 'duplicate', false, 'findings', v_findings, 'used', v_used,
    'dates', v_dates, 'name', v_user.display_name, 'month', v_month);
end $$;
