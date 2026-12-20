-- Oxygen bottles tracked by number (owner, Dec 20, 2026; plan in docs/move-and-oxygen-plan.md).
-- Portable (D) bottles D0001-D0326, main (M) bottles M001-M053. The vendor brings the same
-- bottles back. D4H is not reliable, so every bottle starts "not seen yet" and the app's own
-- records place them: supervisors mark what they see at a station, move bottles between
-- stations, and do the vendor swap at Station 32; crews type the bottle they took and the
-- empty they left when they log a tank used.
--
-- Status: unknown (not seen yet) | full | empty (both at a station) | truck (taken by a crew)
--         | vendor (out for fill).
-- Tank counts stay as they are: moves and the vendor swap also write the matching tank
-- transfers / delivery, so Needs, PAR and station counts keep working. Marking bottles at a
-- station and crew bottle numbers only change the bottle list (the crew log already counts).
-- Reversing a move in Activity fixes the tank counts only; fix the bottles with another move.

alter table public.items add column if not exists tank_size text check (tank_size is null or tank_size in ('D', 'M'));
update public.items set tank_size = 'D' where name in ('(D) Portable Tank', '(D) Portable Tank (empty)', 'D Tank (full)', 'D Tank (empty)');
update public.items set tank_size = 'M' where name in ('(M) Main Tank', '(M) Main Tank (empty)', 'M Tank (full)', 'M Tank (empty)');

create table public.oxygen_bottles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  number text not null check (number ~ '^(D[0-9]{4}|M[0-9]{3})$'),
  size text not null check (size in ('D', 'M')),
  status text not null default 'unknown' check (status in ('unknown', 'full', 'empty', 'truck', 'vendor')),
  location_id uuid references public.locations (id),
  updated_at timestamptz,
  updated_by uuid references public.app_users (id),
  unique (organization_id, number),
  check (left(number, 1) = size),
  check ((status in ('full', 'empty')) = (location_id is not null))
);

create table public.oxygen_bottle_moves (
  id bigint generated always as identity primary key,
  organization_id uuid not null default public.default_org() references public.organizations (id),
  bottle_id uuid not null references public.oxygen_bottles (id),
  at timestamptz not null default now(),
  actor_user_id uuid references public.app_users (id),
  kind text not null check (kind in ('seen', 'move', 'crew', 'vendor_out', 'vendor_back')),
  from_status text,
  from_location_id uuid references public.locations (id),
  to_status text not null,
  to_location_id uuid references public.locations (id),
  batch_id uuid references public.batches (id),
  note text check (note is null or char_length(note) <= 300)
);
create index oxygen_bottle_moves_bottle on public.oxygen_bottle_moves (bottle_id, at desc);

alter table public.oxygen_bottles enable row level security;
alter table public.oxygen_bottle_moves enable row level security;
revoke all on public.oxygen_bottles from public, anon, authenticated;
revoke all on public.oxygen_bottle_moves from public, anon, authenticated;

-- Seed every bottle (once).
insert into public.oxygen_bottles (organization_id, number, size)
select public.default_org(), 'D' || lpad(n::text, 4, '0'), 'D' from generate_series(1, 326) n
where public.default_org() is not null
on conflict do nothing;
insert into public.oxygen_bottles (organization_id, number, size)
select public.default_org(), 'M' || lpad(n::text, 3, '0'), 'M' from generate_series(1, 53) n
where public.default_org() is not null
on conflict do nothing;

-- "12", "d12", "D-0012" -> "D0012" (M: 3 digits). Null if it cannot be a bottle number.
create or replace function public._bottle_number(p_raw text, p_size text default null)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text := upper(regexp_replace(coalesce(p_raw, ''), '[^A-Za-z0-9]', '', 'g'));
  v_size text := upper(coalesce(p_size, ''));
  v_digits text;
  v_width int;
begin
  if v ~ '^[DM][0-9]+$' then
    if v_size <> '' and v_size <> left(v, 1) then return null; end if;
    v_size := left(v, 1);
    v_digits := substr(v, 2);
  elsif v ~ '^[0-9]+$' then
    v_digits := v;
  else
    return null;
  end if;
  if v_size not in ('D', 'M') then return null; end if;
  v_digits := ltrim(v_digits, '0');
  v_width := case v_size when 'D' then 4 else 3 end;
  if v_digits = '' or char_length(v_digits) > v_width then return null; end if;
  return v_size || lpad(v_digits, v_width, '0');
end $$;

-- Change one bottle and keep the history row.
create or replace function public._bottle_set(
  p_bottle uuid, p_status text, p_location uuid, p_actor uuid, p_kind text, p_batch uuid default null, p_note text default null
) returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_b public.oxygen_bottles%rowtype;
begin
  select * into v_b from public.oxygen_bottles where id = p_bottle for update;
  insert into public.oxygen_bottle_moves (organization_id, bottle_id, actor_user_id, kind, from_status, from_location_id,
    to_status, to_location_id, batch_id, note)
  values (v_b.organization_id, p_bottle, p_actor, p_kind, v_b.status, v_b.location_id, p_status, p_location, p_batch,
    nullif(left(btrim(coalesce(p_note, '')), 300), ''));
  update public.oxygen_bottles set status = p_status, location_id = p_location, updated_at = now(), updated_by = p_actor
  where id = p_bottle;
end $$;

-- Looks up a typed bottle number. Raises a plain message when it is not on the list.
create or replace function public._bottle_find(p_raw text, p_size text default null)
returns public.oxygen_bottles language plpgsql stable security definer set search_path = '' as $$
declare
  v_num text := public._bottle_number(p_raw, p_size);
  v_b public.oxygen_bottles%rowtype;
begin
  if v_num is null then raise exception '"%" is not a bottle number (D0001-D0326 or M001-M053).', left(coalesce(p_raw, ''), 20); end if;
  select * into v_b from public.oxygen_bottles where organization_id = public.current_org() and number = v_num;
  if not found then raise exception 'Bottle % is not on the bottle list.', v_num; end if;
  return v_b;
end $$;

-- The bottle list (supervisors, directors, admins).
create or replace function public.oxygen_bottles(p_location uuid default null)
returns table (
  id uuid, number text, size text, status text, location_id uuid, location_name text, station_number int,
  updated_at timestamptz, updated_by_name text, last_kind text
) language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('stock.read_all') then
    raise exception 'You do not have access to stock levels.' using errcode = '42501';
  end if;
  return query
  select b.id, b.number, b.size, b.status, b.location_id, l.name, l.station_number, b.updated_at, u.display_name,
    (select m.kind from public.oxygen_bottle_moves m where m.bottle_id = b.id order by m.at desc, m.id desc limit 1)
  from public.oxygen_bottles b
  left join public.locations l on l.id = b.location_id
  left join public.app_users u on u.id = b.updated_by
  where b.organization_id = public.current_org() and (p_location is null or b.location_id = p_location)
  order by b.size, b.number;
end $$;

-- One bottle's history, newest first.
create or replace function public.oxygen_bottle_history(p_number text)
returns table (
  at timestamptz, kind text, from_status text, from_name text, to_status text, to_name text, actor_name text, note text
) language plpgsql stable security definer set search_path = '' as $$
declare
  v_b public.oxygen_bottles%rowtype;
begin
  if not public.has_permission('stock.read_all') then
    raise exception 'You do not have access to stock levels.' using errcode = '42501';
  end if;
  v_b := public._bottle_find(p_number);
  return query
  select m.at, m.kind, m.from_status, fl.name, m.to_status, tl.name, u.display_name, m.note
  from public.oxygen_bottle_moves m
  left join public.locations fl on fl.id = m.from_location_id
  left join public.locations tl on tl.id = m.to_location_id
  left join public.app_users u on u.id = m.actor_user_id
  where m.bottle_id = v_b.id
  order by m.at desc, m.id desc
  limit 100;
end $$;

-- "I see these bottles here": places bottles at a station, full or empty. No tank counts change.
-- p_bottles: [{number, status: 'full'|'empty'}]. Returns bottles that were recorded elsewhere.
create or replace function public.mark_oxygen_bottles(p_location_id uuid, p_bottles jsonb, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_line jsonb;
  v_b public.oxygen_bottles%rowtype;
  v_status text;
  v_seen text[] := '{}';
  v_moved jsonb := '[]'::jsonb;
begin
  perform 1 from public.locations l where l.id = p_location_id and l.organization_id = v_org and l.active and l.type <> 'hub';
  if not found then raise exception 'Pick a station.'; end if;
  if p_bottles is null or jsonb_typeof(p_bottles) <> 'array' or jsonb_array_length(p_bottles) = 0 then
    raise exception 'Type at least one bottle number.';
  end if;
  if jsonb_array_length(p_bottles) > 200 then raise exception 'Too many bottles in one save.'; end if;
  for v_line in select x from jsonb_array_elements(p_bottles) x loop
    v_status := v_line ->> 'status';
    if v_status not in ('full', 'empty') then raise exception 'Each bottle is full or empty.'; end if;
    v_b := public._bottle_find(v_line ->> 'number', v_line ->> 'size');
    if v_b.number = any (v_seen) then raise exception 'Bottle % is typed twice.', v_b.number; end if;
    v_seen := v_seen || v_b.number;
    if v_b.location_id is distinct from p_location_id and v_b.status <> 'unknown' then
      v_moved := v_moved || jsonb_build_object('number', v_b.number, 'was_status', v_b.status,
        'was', (select l.name from public.locations l where l.id = v_b.location_id));
    end if;
    perform public._bottle_set(v_b.id, v_status, p_location_id, v_actor, 'seen', null, p_note);
  end loop;
  return jsonb_build_object('status', 'ok', 'marked', cardinality(v_seen), 'was_elsewhere', v_moved);
end $$;

-- A supervisor moves bottles between stations (one trip, one save).
-- p_moves: [{number, status: 'full'|'empty', from_location_id, to_location_id}].
-- Also moves the tank counts (full or empty tank item) so Needs and PAR stay right.
create or replace function public.move_oxygen_bottles(p_moves jsonb, p_note text default null, p_client_submission_id text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_line jsonb;
  v_b public.oxygen_bottles%rowtype;
  v_status text;
  v_from uuid;
  v_to uuid;
  v_batch uuid;
  v_seen text[] := '{}';
  v_moved jsonb := '[]'::jsonb;
  v_grp record;
  v_item uuid;
  v_acc jsonb := '[]'::jsonb;
begin
  if p_moves is null or jsonb_typeof(p_moves) <> 'array' or jsonb_array_length(p_moves) = 0 then
    raise exception 'Type at least one bottle number.';
  end if;
  if jsonb_array_length(p_moves) > 200 then raise exception 'Too many bottles in one save.'; end if;
  if p_client_submission_id is not null then
    select b.id into v_batch from public.batches b where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'duplicate', true, 'batch_id', v_batch); end if;
  end if;

  for v_line in select x from jsonb_array_elements(p_moves) x loop
    v_status := v_line ->> 'status';
    if v_status not in ('full', 'empty') then raise exception 'Each bottle is full or empty.'; end if;
    begin
      v_from := (v_line ->> 'from_location_id')::uuid;
      v_to := (v_line ->> 'to_location_id')::uuid;
    exception when others then
      raise exception 'Each bottle needs a from and a to station.';
    end;
    if v_from is null or v_to is null then raise exception 'Each bottle needs a from and a to station.'; end if;
    if v_from = v_to then raise exception 'From and to are the same station.'; end if;
    perform 1 from public.locations l where l.id in (v_from, v_to) and l.organization_id = v_org and l.active and l.type <> 'hub'
      having count(*) = 2;
    if not found then raise exception 'Pick two stations (not Freehold).'; end if;
    v_b := public._bottle_find(v_line ->> 'number', v_line ->> 'size');
    if v_b.number = any (v_seen) then raise exception 'Bottle % is typed twice.', v_b.number; end if;
    v_seen := v_seen || v_b.number;
    if v_b.status <> 'unknown' and v_b.location_id is distinct from v_from then
      v_moved := v_moved || jsonb_build_object('number', v_b.number, 'was_status', v_b.status,
        'was', (select l.name from public.locations l where l.id = v_b.location_id));
    end if;
    if v_batch is null then
      insert into public.batches (type, location_id, from_location_id, actor_user_id, client_submission_id, note, finished_at)
      values ('transfer', v_to, v_from, v_actor, p_client_submission_id,
        coalesce('Oxygen move: ' || nullif(left(btrim(coalesce(p_note, '')), 480), ''), 'Oxygen move'), now())
      returning id into v_batch;
    end if;
    perform public._bottle_set(v_b.id, v_status, v_to, v_actor, 'move', v_batch, p_note);
    v_acc := v_acc || jsonb_build_object('size', v_b.size, 'status', v_status, 'from_id', v_from, 'to_id', v_to, 'number', v_b.number);
  end loop;

  -- Tank counts: one transfer per size, full/empty and from -> to.
  for v_grp in
    select t.size, t.status, t.from_id, t.to_id, count(*)::int as n, string_agg(t.number, ', ' order by t.number) as nums
    from jsonb_to_recordset(v_acc) as t (size text, status text, from_id uuid, to_id uuid, number text) group by 1, 2, 3, 4
  loop
    if v_grp.status = 'full' then
      select i.id into v_item from public.items i
      where i.organization_id = v_org and i.tank_size = v_grp.size and i.empty_of is null and i.active limit 1;
    else
      select i.id into v_item from public.items i
      where i.organization_id = v_org and i.tank_size = v_grp.size and i.empty_of is not null and i.active limit 1;
    end if;
    if v_item is not null then
      insert into public.stock_events (event_type, item_id, location_id, from_location_id, quantity, actor_user_id, batch_id, note)
      values ('transfer', v_item, v_grp.to_id, v_grp.from_id, v_grp.n, v_actor, v_batch,
        left('Oxygen move (' || v_grp.status || '): ' || v_grp.nums, 500));
    end if;
  end loop;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'moved', cardinality(v_seen), 'was_elsewhere', v_moved);
end $$;

-- Vendor swap at the oxygen station (Station 32): empties go out for fill, the bottles from
-- the last pickup come back full. p_out / p_back: arrays of bottle numbers.
-- Full bottles back are saved as an oxygen delivery at the station (use this instead of
-- Receive oxygen); empties out leave the station's empty count.
create or replace function public.oxygen_vendor_swap(
  p_location_id uuid, p_out jsonb, p_back jsonb, p_client_submission_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_batch uuid;
  v_raw text;
  v_b public.oxygen_bottles%rowtype;
  v_seen text[] := '{}';
  v_grp record;
  v_item uuid;
  v_n_out int := 0;
  v_n_back int := 0;
  v_acc jsonb := '[]'::jsonb;
begin
  perform 1 from public.items i where i.supply_location_id = p_location_id and i.tank_size is not null and i.organization_id = v_org;
  if not found then raise exception 'The vendor swap is done at the oxygen station (Station 32).'; end if;
  if coalesce(jsonb_array_length(case when jsonb_typeof(p_out) = 'array' then p_out end), 0)
     + coalesce(jsonb_array_length(case when jsonb_typeof(p_back) = 'array' then p_back end), 0) = 0 then
    raise exception 'Type at least one bottle number.';
  end if;
  if p_client_submission_id is not null then
    select b.id into v_batch from public.batches b where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'duplicate', true, 'batch_id', v_batch); end if;
  end if;
  insert into public.batches (type, location_id, actor_user_id, client_submission_id, note, finished_at)
  values ('delivery', p_location_id, v_actor, p_client_submission_id, 'Oxygen vendor swap', now())
  returning id into v_batch;

  for v_raw in select jsonb_array_elements_text(coalesce(case when jsonb_typeof(p_out) = 'array' then p_out end, '[]')) loop
    v_b := public._bottle_find(v_raw);
    if v_b.number = any (v_seen) then raise exception 'Bottle % is typed twice.', v_b.number; end if;
    v_seen := v_seen || v_b.number;
    perform public._bottle_set(v_b.id, 'vendor', null, v_actor, 'vendor_out', v_batch, null);
    v_acc := v_acc || jsonb_build_object('dir', 'out', 'size', v_b.size, 'number', v_b.number);
    v_n_out := v_n_out + 1;
  end loop;
  for v_raw in select jsonb_array_elements_text(coalesce(case when jsonb_typeof(p_back) = 'array' then p_back end, '[]')) loop
    v_b := public._bottle_find(v_raw);
    if v_b.number = any (v_seen) then raise exception 'Bottle % is typed twice.', v_b.number; end if;
    v_seen := v_seen || v_b.number;
    perform public._bottle_set(v_b.id, 'full', p_location_id, v_actor, 'vendor_back', v_batch, null);
    v_acc := v_acc || jsonb_build_object('dir', 'back', 'size', v_b.size, 'number', v_b.number);
    v_n_back := v_n_back + 1;
  end loop;

  for v_grp in
    select t.dir, t.size, count(*)::int as n, string_agg(t.number, ', ' order by t.number) as nums
    from jsonb_to_recordset(v_acc) as t (dir text, size text, number text) group by 1, 2
  loop
    if v_grp.dir = 'back' then
      select i.id into v_item from public.items i
      where i.organization_id = v_org and i.tank_size = v_grp.size and i.empty_of is null and i.active limit 1;
      if v_item is not null then
        insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
        values ('delivery_received', v_item, p_location_id, v_grp.n, v_actor, v_batch, left('Back from the vendor: ' || v_grp.nums, 500));
      end if;
    else
      select i.id into v_item from public.items i
      where i.organization_id = v_org and i.tank_size = v_grp.size and i.empty_of is not null and i.active limit 1;
      if v_item is not null then
        insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
        values ('adjustment', v_item, p_location_id, -v_grp.n, v_actor, v_batch, left('Out for fill: ' || v_grp.nums, 500));
      end if;
    end if;
  end loop;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'out', v_n_out, 'back', v_n_back);
end $$;

-- Crew, no sign-in: right after logging a tank used, the bottle they took (now on the truck)
-- and the empty they left at the station. Only for that crew member's own log from the last
-- 3 hours that has a tank of that size. Unknown numbers are returned, never block the crew.
-- p_lines: [{size: 'D'|'M', full: '12', empty: '345'}] (either number may be left out).
create or replace function public.crew_bottle_numbers(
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
  if jsonb_array_length(p_lines) > 4 then raise exception 'Too many bottle lines.'; end if;

  if (select count(*) from public.submission_guard g
      where g.fn = 'crew_bottle_numbers' and g.badge = v_badge and g.created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Too many bottle entries for badge % in the last hour. Ask a supervisor.', v_badge;
  end if;
  insert into public.submission_guard (fn, badge, device_label) values ('crew_bottle_numbers', v_badge, v_device);

  for v_line in select x from jsonb_array_elements(p_lines) x loop
    v_size := upper(coalesce(v_line ->> 'size', ''));
    if v_size not in ('D', 'M') then continue; end if;
    -- Only sizes this log actually used.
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
revoke all on function public._bottle_set(uuid, text, uuid, uuid, text, uuid, text) from public, anon, authenticated;
revoke all on function public._bottle_find(text, text) from public, anon, authenticated;
revoke all on function public.oxygen_bottles(uuid) from public, anon, authenticated;
grant execute on function public.oxygen_bottles(uuid) to authenticated;
revoke all on function public.oxygen_bottle_history(text) from public, anon, authenticated;
grant execute on function public.oxygen_bottle_history(text) to authenticated;
revoke all on function public.mark_oxygen_bottles(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.mark_oxygen_bottles(uuid, jsonb, text) to authenticated;
revoke all on function public.move_oxygen_bottles(jsonb, text, text) from public, anon, authenticated;
grant execute on function public.move_oxygen_bottles(jsonb, text, text) to authenticated;
revoke all on function public.oxygen_vendor_swap(uuid, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.oxygen_vendor_swap(uuid, jsonb, jsonb, text) to authenticated;
revoke all on function public.crew_bottle_numbers(text, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.crew_bottle_numbers(text, text, jsonb, text) to anon, authenticated;
