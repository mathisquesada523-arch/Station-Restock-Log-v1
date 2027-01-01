-- NOT APPLIED
-- E bottles (E + digits; width 4 for now, change _bottle_number and BOTTLE_WIDTH together),
-- admin add/rename bottles, MOG fills for D/M/E, and optional multi-fill in one transaction.
-- Does not edit 20261231000100. Tank counts skip a size that has no tank item in Supplies.

-- Widths: D 4, M 3, E 4. Change the E branch here if E becomes 3 digits.
create or replace function public._bottle_number(p_raw text, p_size text default null)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text := upper(regexp_replace(coalesce(p_raw, ''), '[^A-Za-z0-9]', '', 'g'));
  v_size text := upper(coalesce(p_size, ''));
  v_digits text;
  v_width int;
begin
  if v ~ '^[DME][0-9]+$' then
    if v_size <> '' and v_size <> left(v, 1) then return null; end if;
    v_size := left(v, 1);
    v_digits := substr(v, 2);
  elsif v ~ '^[0-9]+$' then
    v_digits := v;
  else
    return null;
  end if;
  if v_size not in ('D', 'M', 'E') then return null; end if;
  v_digits := ltrim(v_digits, '0');
  v_width := case v_size when 'M' then 3 else 4 end; -- D and E: 4 digits
  if v_digits = '' or char_length(v_digits) > v_width then return null; end if;
  return v_size || lpad(v_digits, v_width, '0');
end $$;

create or replace function public._bottle_find(p_raw text, p_size text default null)
returns public.oxygen_bottles language plpgsql stable security definer set search_path = '' as $$
declare
  v_num text := public._bottle_number(p_raw, p_size);
  v_b public.oxygen_bottles%rowtype;
begin
  if v_num is null then raise exception '"%" is not a bottle number (D, M or E).', left(coalesce(p_raw, ''), 20); end if;
  select * into v_b from public.oxygen_bottles where organization_id = public.current_org() and number = v_num;
  if not found then raise exception 'Bottle % is not on the bottle list.', v_num; end if;
  return v_b;
end $$;

alter table public.oxygen_bottles drop constraint if exists oxygen_bottles_number_check;
alter table public.oxygen_bottles drop constraint if exists oxygen_bottles_size_check;
alter table public.oxygen_bottles drop constraint if exists oxygen_bottles_check;
alter table public.items drop constraint if exists items_tank_size_check;
alter table public.oxygen_bottle_moves drop constraint if exists oxygen_bottle_moves_kind_check;

alter table public.oxygen_bottles
  add constraint oxygen_bottles_number_check check (number ~ '^(D[0-9]{4}|M[0-9]{3}|E[0-9]{4})$'),
  add constraint oxygen_bottles_size_check check (size in ('D', 'M', 'E')),
  add constraint oxygen_bottles_number_size_check check (left(number, 1) = size);
alter table public.items
  add constraint items_tank_size_check check (tank_size is null or tank_size in ('D', 'M', 'E'));
alter table public.oxygen_bottle_moves
  add constraint oxygen_bottle_moves_kind_check
  check (kind in ('seen', 'move', 'crew', 'vendor_out', 'vendor_back', 'mog_fill', 'rename'));

-- Admin: add bottles by typed numbers or a range. Existing numbers are skipped and reported.
create or replace function public.add_oxygen_bottles(p_numbers text, p_size text, p_material text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_size text := upper(btrim(coalesce(p_size, '')));
  v_material text := nullif(lower(btrim(coalesce(p_material, ''))), '');
  v_raw text := btrim(coalesce(p_numbers, ''));
  v_range text[];
  v_from int;
  v_to int;
  v_n int;
  v_num text;
  v_token text;
  v_added text[] := '{}';
  v_skipped text[] := '{}';
  v_bad text[] := '{}';
begin
  if v_size not in ('D', 'M', 'E') then raise exception 'Pick D, M or E.'; end if;
  if v_material is not null and v_material not in ('steel', 'aluminum') then
    raise exception 'Type must be steel, aluminum or not set.';
  end if;
  if v_raw = '' then raise exception 'Type bottle numbers or a range such as E1-E40.'; end if;

  v_range := regexp_match(v_raw, '^([DME]?)([0-9]+)\s*[-–]\s*([DME]?)([0-9]+)$', 'i');
  if v_range is not null then
    if coalesce(nullif(upper(v_range[1]), ''), v_size) <> v_size
       or coalesce(nullif(upper(v_range[3]), ''), v_size) <> v_size then
      raise exception 'The range must match the chosen size.';
    end if;
    v_from := v_range[2]::int;
    v_to := v_range[4]::int;
    if v_from < 1 or v_to < v_from or v_to - v_from > 400 then raise exception 'Enter a range of up to 400 bottles.'; end if;
    for v_n in v_from..v_to loop
      v_num := public._bottle_number(v_n::text, v_size);
      if v_num is null then
        v_bad := v_bad || v_n::text;
      elsif exists (select 1 from public.oxygen_bottles b where b.organization_id = v_org and b.number = v_num) then
        v_skipped := v_skipped || v_num;
      else
        insert into public.oxygen_bottles (organization_id, number, size, material)
        values (v_org, v_num, v_size, v_material);
        v_added := v_added || v_num;
      end if;
    end loop;
  else
    foreach v_token in array regexp_split_to_array(v_raw, '[\s,;]+') loop
      if v_token = '' then continue; end if;
      v_num := public._bottle_number(v_token, case when v_token ~ '^[A-Za-z]' then null else v_size end);
      if v_num is null or left(v_num, 1) <> v_size then
        v_bad := v_bad || v_token;
      elsif exists (select 1 from public.oxygen_bottles b where b.organization_id = v_org and b.number = v_num) then
        v_skipped := v_skipped || v_num;
      else
        insert into public.oxygen_bottles (organization_id, number, size, material)
        values (v_org, v_num, v_size, v_material);
        v_added := v_added || v_num;
      end if;
    end loop;
  end if;

  insert into public.config_changes (organization_id, changed_by, table_name, row_id, action, before, after)
  values (v_org, v_actor, 'oxygen_bottles', v_size, 'add_bottles', '{}'::jsonb,
    jsonb_build_object('added', to_jsonb(v_added), 'skipped', to_jsonb(v_skipped), 'bad', to_jsonb(v_bad)));
  return jsonb_build_object('status', 'ok', 'added', to_jsonb(v_added), 'skipped', to_jsonb(v_skipped), 'bad', to_jsonb(v_bad));
end $$;

-- Admin: change a bottle number. History stays on the same bottle id.
create or replace function public.rename_bottle(p_old text, p_new text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_b public.oxygen_bottles%rowtype;
  v_new text;
begin
  v_b := public._bottle_find(p_old);
  v_new := public._bottle_number(p_new);
  if v_new is null then
    v_new := public._bottle_number(p_new, v_b.size);
  end if;
  if v_new is null then raise exception '"%" is not a bottle number (D, M or E).', left(coalesce(p_new, ''), 20); end if;
  if v_new = v_b.number then raise exception 'That is already this bottle''s number.'; end if;
  if exists (select 1 from public.oxygen_bottles o where o.organization_id = v_org and o.number = v_new) then
    raise exception 'Bottle % is already on the list.', v_new;
  end if;
  update public.oxygen_bottles set number = v_new, size = left(v_new, 1), updated_at = now(), updated_by = v_actor
  where id = v_b.id;
  insert into public.oxygen_bottle_moves (organization_id, bottle_id, actor_user_id, kind, from_status, from_location_id,
    to_status, to_location_id, note)
  values (v_org, v_b.id, v_actor, 'rename', v_b.status, v_b.location_id, v_b.status, v_b.location_id,
    left(v_b.number || ' → ' || v_new, 300));
  insert into public.config_changes (organization_id, changed_by, table_name, row_id, action, before, after)
  values (v_org, v_actor, 'oxygen_bottles', v_b.id::text, 'rename_bottle',
    jsonb_build_object('number', v_b.number), jsonb_build_object('number', v_new));
  return jsonb_build_object('status', 'ok', 'old', v_b.number, 'number', v_new);
end $$;

-- Same as 20261231000100, plus D/M/E and tank items looked up by the bottle's size.
create or replace function public.mog_fill(
  p_number text, p_location_id uuid, p_start_psi int, p_end_psi int, p_note text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_b public.oxygen_bottles%rowtype;
  v_today date := (now() at time zone 'America/New_York')::date;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_batch uuid;
  v_full uuid;
  v_empty uuid;
  v_from_status text;
  v_from_loc uuid;
  v_loc_name text;
begin
  if p_start_psi is null or p_end_psi is null then
    raise exception 'Enter the starting PSI and the ending PSI.';
  end if;
  if p_start_psi < 0 or p_start_psi > 3000 or p_end_psi < 0 or p_end_psi > 3000 then
    raise exception 'PSI must be from 0 to 3000.';
  end if;
  if p_end_psi <= p_start_psi then
    raise exception 'Ending PSI must be higher than starting PSI.';
  end if;

  perform 1 from public.locations l
    where l.id = p_location_id and l.organization_id = v_org and l.active and l.type <> 'hub';
  if not found then raise exception 'Pick a station.'; end if;
  select l.name into v_loc_name from public.locations l where l.id = p_location_id;

  if public._bottle_number(p_number) is not null then
    v_b := public._bottle_find(p_number);
  else
    -- Bare digits: use the one matching bottle on the list, or D if several sizes share the digits.
    select * into v_b from public.oxygen_bottles b
    where b.organization_id = v_org and b.number in (
      public._bottle_number(p_number, 'D'), public._bottle_number(p_number, 'M'), public._bottle_number(p_number, 'E')
    )
    order by case when b.size = 'D' then 0 else 1 end, b.number
    limit 1;
    if not found then raise exception '"%" is not a bottle number (D, M or E).', left(coalesce(p_number, ''), 20); end if;
  end if;
  if v_b.hydro_due is not null and v_b.hydro_due < v_today then
    raise exception 'Bottle % has an expired hydrostatic test and cannot be filled.', v_b.number;
  end if;

  v_from_status := v_b.status;
  v_from_loc := v_b.location_id;

  insert into public.batches (type, location_id, from_location_id, actor_user_id, note, finished_at)
  values (
    case when v_from_status = 'full' and v_from_loc is not null and v_from_loc is distinct from p_location_id
      then 'transfer'::public.batch_type else 'delivery'::public.batch_type end,
    p_location_id,
    case when v_from_status = 'full' and v_from_loc is distinct from p_location_id then v_from_loc else null end,
    v_actor,
    left('MOG fill: ' || v_b.number || coalesce(' · ' || v_note, ''), 500),
    now()
  ) returning id into v_batch;

  insert into public.oxygen_bottle_fills (
    organization_id, bottle_id, location_id, start_psi, end_psi, note, filled_by, batch_id
  ) values (v_org, v_b.id, p_location_id, p_start_psi, p_end_psi, v_note, v_actor, v_batch);

  perform public._bottle_set(v_b.id, 'full', p_location_id, v_actor, 'mog_fill', v_batch, v_note);

  select i.id into v_full from public.items i
    where i.organization_id = v_org and i.tank_size = v_b.size and i.empty_of is null and i.active limit 1;
  select i.id into v_empty from public.items i
    where i.organization_id = v_org and i.tank_size = v_b.size and i.empty_of is not null and i.active limit 1;

  if v_from_status = 'empty' and v_from_loc is not null and v_empty is not null then
    insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
    values ('adjustment', v_empty, v_from_loc, -1, v_actor, v_batch, left('MOG fill (empty): ' || v_b.number, 500));
  end if;

  if v_from_status = 'full' and v_from_loc is not distinct from p_location_id then
    null;
  elsif v_from_status = 'full' and v_from_loc is not null and v_full is not null then
    insert into public.stock_events (event_type, item_id, location_id, from_location_id, quantity, actor_user_id, batch_id, note)
    values ('transfer', v_full, p_location_id, v_from_loc, 1, v_actor, v_batch, left('MOG fill (moved full): ' || v_b.number, 500));
  elsif v_full is not null then
    insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
    values ('delivery_received', v_full, p_location_id, 1, v_actor, v_batch, left('MOG fill: ' || v_b.number, 500));
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'number', v_b.number,
    'location_id', p_location_id,
    'location_name', v_loc_name,
    'start_psi', p_start_psi,
    'end_psi', p_end_psi,
    'low_end', p_end_psi < 1800,
    'batch_id', v_batch
  );
end $$;

-- Several fills, one location and note. All rows are checked first; if any row fails, nothing is saved.
create or replace function public.mog_fill_many(p_location_id uuid, p_rows jsonb, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_today date := (now() at time zone 'America/New_York')::date;
  v_line jsonb;
  v_b public.oxygen_bottles%rowtype;
  v_start int;
  v_end int;
  v_seen text[] := '{}';
  v_results jsonb := '[]'::jsonb;
  v_ok boolean := true;
  v_err text;
  v_saved jsonb := '[]'::jsonb;
  v_one jsonb;
begin
  perform 1 from public.locations l
    where l.id = p_location_id and l.organization_id = public.current_org() and l.active and l.type <> 'hub';
  if not found then raise exception 'Pick a station.'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'Add at least one bottle.';
  end if;
  if jsonb_array_length(p_rows) > 20 then raise exception 'Fill at most 20 bottles at once.'; end if;

  for v_line in select x from jsonb_array_elements(p_rows) x loop
    v_err := null;
    begin
      v_start := (v_line ->> 'start_psi')::int;
      v_end := (v_line ->> 'end_psi')::int;
    exception when others then
      v_start := null; v_end := null;
    end;
    begin
      if public._bottle_number(v_line ->> 'number') is not null then
        v_b := public._bottle_find(v_line ->> 'number');
      else
        select * into v_b from public.oxygen_bottles b
        where b.organization_id = public.current_org() and b.number in (
          public._bottle_number(v_line ->> 'number', 'D'),
          public._bottle_number(v_line ->> 'number', 'M'),
          public._bottle_number(v_line ->> 'number', 'E')
        )
        order by case when b.size = 'D' then 0 else 1 end, b.number
        limit 1;
        if not found then raise exception '"%" is not a bottle number (D, M or E).', left(coalesce(v_line ->> 'number', ''), 20); end if;
      end if;
    exception when others then
      v_b := null;
      v_err := SQLERRM;
    end;
    if v_err is null and v_b.number = any (v_seen) then v_err := 'Bottle ' || v_b.number || ' is typed twice.'; end if;
    if v_err is null and v_b.hydro_due is not null and v_b.hydro_due < v_today then
      v_err := 'Bottle ' || v_b.number || ' has an expired hydrostatic test and cannot be filled.';
    end if;
    if v_err is null and (v_start is null or v_end is null) then v_err := 'Enter the starting PSI and the ending PSI.'; end if;
    if v_err is null and (v_start < 0 or v_start > 3000 or v_end < 0 or v_end > 3000) then v_err := 'PSI must be from 0 to 3000.'; end if;
    if v_err is null and v_end <= v_start then v_err := 'Ending PSI must be higher than starting PSI.'; end if;
    if v_b.number is not null then v_seen := v_seen || v_b.number; end if;
    if v_err is not null then v_ok := false; end if;
    v_results := v_results || jsonb_build_object(
      'number', coalesce(v_b.number, v_line ->> 'number'),
      'ok', v_err is null,
      'error', v_err,
      'start_psi', v_start,
      'end_psi', v_end,
      'low_end', v_end is not null and v_end < 1800
    );
  end loop;

  if not v_ok then
    return jsonb_build_object('status', 'error', 'saved', false, 'rows', v_results);
  end if;

  for v_line in select x from jsonb_array_elements(p_rows) x loop
    v_one := public.mog_fill(v_line ->> 'number', p_location_id, (v_line ->> 'start_psi')::int, (v_line ->> 'end_psi')::int, p_note);
    v_saved := v_saved || v_one;
  end loop;
  return jsonb_build_object('status', 'ok', 'saved', true, 'rows', v_saved);
end $$;

create or replace function public.mog_fills(
  p_limit int default 50, p_before timestamptz default null, p_number text default null
) returns table (
  id bigint, filled_at timestamptz, number text, start_psi int, end_psi int,
  location_id uuid, location_name text, filled_by_name text, note text
) language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 50));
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

-- Crew bottle numbers: D, M and E.
create or replace function public._crew_bottle_numbers(
  p_badge text, p_client_submission_id text, p_lines jsonb, p_device_label text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := public.default_org();
  v_badge text := left(btrim(coalesce(p_badge, '')), 20);
  v_batch public.batches%rowtype;
  v_user public.app_users%rowtype;
  v_line jsonb;
  v_size text;
  v_key text;
  v_num text;
  v_bid uuid;
  v_saved int := 0;
  v_unknown jsonb := '[]'::jsonb;
  v_device text := nullif(left(btrim(coalesce(p_device_label, '')), 300), '');
begin
  select * into v_user from public.app_users u where u.organization_id = v_org and u.badge = v_badge and u.active;
  if not found then raise exception 'Badge % is not on the active roster.', v_badge; end if;
  select * into v_batch from public.batches b
  where b.organization_id = v_org and b.client_submission_id = p_client_submission_id and b.type = 'usage'
    and b.actor_user_id = v_user.id and b.started_at > now() - interval '3 hours';
  if not found then raise exception 'That supply log was not found. Ask a supervisor to fix the bottle numbers.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    return jsonb_build_object('status', 'ok', 'saved', 0, 'unknown', v_unknown);
  end if;
  if jsonb_array_length(p_lines) > 6 then raise exception 'Too many bottle lines.'; end if;

  if (select count(*) from public.submission_guard g
      where g.fn = 'crew_bottle_numbers' and g.badge = v_badge and g.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many bottle entries for badge % in the last hour. Ask a supervisor.', v_badge;
  end if;
  insert into public.submission_guard (fn, badge, device_label) values ('crew_bottle_numbers', v_badge, v_device);

  for v_line in select x from jsonb_array_elements(p_lines) x loop
    v_size := upper(coalesce(v_line ->> 'size', ''));
    if v_size not in ('D', 'M', 'E') then continue; end if;
    perform 1 from public.stock_events e join public.items i on i.id = e.item_id
    where e.batch_id = v_batch.id and e.event_type = 'usage' and not e.is_void and i.tank_size = v_size and i.empty_of is null;
    if not found then continue; end if;
    foreach v_key in array array['full', 'empty'] loop
      if nullif(btrim(coalesce(v_line ->> v_key, '')), '') is null then continue; end if;
      v_num := public._bottle_number(v_line ->> v_key, v_size);
      v_bid := null;
      if v_num is not null then
        select b.id into v_bid from public.oxygen_bottles b where b.organization_id = v_org and b.number = v_num;
      end if;
      if v_bid is null then
        v_unknown := v_unknown || to_jsonb(coalesce(v_num, left(v_line ->> v_key, 20)));
        continue;
      end if;
      if v_key = 'full' then
        perform public._bottle_set(v_bid, 'truck', null, v_user.id, 'crew', v_batch.id, 'Taken by a crew');
      else
        perform public._bottle_set(v_bid, 'empty', v_batch.location_id, v_user.id, 'crew', v_batch.id, 'Empty left by a crew');
      end if;
      v_saved := v_saved + 1;
    end loop;
  end loop;
  return jsonb_build_object('status', 'ok', 'saved', v_saved, 'unknown', v_unknown);
end $$;

revoke all on function public._bottle_number(text, text) from public, anon, authenticated;
revoke all on function public._bottle_find(text, text) from public, anon, authenticated;
revoke all on function public._crew_bottle_numbers(text, text, jsonb, text) from public, anon, authenticated;
revoke all on function public.add_oxygen_bottles(text, text, text) from public, anon, authenticated;
grant execute on function public.add_oxygen_bottles(text, text, text) to authenticated;
revoke all on function public.rename_bottle(text, text) from public, anon, authenticated;
grant execute on function public.rename_bottle(text, text) to authenticated;
revoke all on function public.mog_fill(text, uuid, int, int, text) from public, anon, authenticated;
grant execute on function public.mog_fill(text, uuid, int, int, text) to authenticated;
revoke all on function public.mog_fill_many(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.mog_fill_many(uuid, jsonb, text) to authenticated;
revoke all on function public.mog_fills(int, timestamptz, text) from public, anon, authenticated;
grant execute on function public.mog_fills(int, timestamptz, text) to authenticated;

notify pgrst, 'reload schema';
