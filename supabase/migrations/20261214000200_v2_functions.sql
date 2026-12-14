-- Restock v2: functions.
-- Every function that changes data is SECURITY DEFINER with an empty search_path,
-- checks the caller's permission itself, and validates every input.

-- ---------------------------------------------------------------- identity
create or replace function public.current_app_user_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select u.id from public.app_users u where u.auth_user_id = auth.uid() and u.active limit 1
$$;

create or replace function public.current_org()
returns uuid language sql stable security definer set search_path = '' as $$
  select u.organization_id from public.app_users u where u.auth_user_id = auth.uid() and u.active limit 1
$$;

create or replace function public.has_permission(p_permission text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.app_users u
    join public.role_permissions rp on rp.role = u.role
    where u.auth_user_id = auth.uid() and u.active and rp.permission = p_permission
  )
$$;

create or replace function public.current_home_location()
returns uuid language sql stable security definer set search_path = '' as $$
  select u.home_location_id from public.app_users u where u.auth_user_id = auth.uid() and u.active limit 1
$$;

create or replace function public._require_permission(p_permission text)
returns uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission(p_permission) then
    raise exception 'You do not have access to do this.' using errcode = '42501';
  end if;
  return public.current_app_user_id();
end $$;

-- Start of the current 12-hour shift (07:00 or 19:00 local).
create or replace function public._shift_start(p_now timestamptz, p_tz text)
returns timestamptz language sql immutable set search_path = '' as $$
  select (case
    when extract(hour from (p_now at time zone p_tz)) >= 19 then date_trunc('day', p_now at time zone p_tz) + interval '19 hours'
    when extract(hour from (p_now at time zone p_tz)) >= 7 then date_trunc('day', p_now at time zone p_tz) + interval '7 hours'
    else date_trunc('day', p_now at time zone p_tz) - interval '5 hours'
  end) at time zone p_tz
$$;

-- ---------------------------------------------------------------- ledger maths
-- On-hand = latest count + every later event touching the location.
-- Voided events and the void entries themselves are left out entirely,
-- so a bad log disappears whether it came before or after the latest count.
create or replace function public._stock_rows(p_location uuid)
returns table (
  location_id uuid, item_id uuid, on_hand bigint,
  last_count_at timestamptz, last_count_by uuid,
  last_restock_at timestamptz, last_restock_by uuid, last_restock_qty int,
  last_activity_at timestamptz
)
language sql stable security definer set search_path = '' as $$
  with live as (
    select e.* from public.stock_events e
    where not e.is_void
      and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)
  ),
  ev as (
    select e.id, e.location_id as loc, e.item_id, e.occurred_at, e.event_type::text as kind, e.actor_user_id,
      case when e.event_type = 'usage' then -e.quantity else e.quantity end as delta, e.quantity
    from live e
    where p_location is null or e.location_id = p_location
    union all
    select e.id, e.from_location_id, e.item_id, e.occurred_at, 'transfer_out', e.actor_user_id, -e.quantity, e.quantity
    from live e
    where e.event_type = 'transfer' and (p_location is null or e.from_location_id = p_location)
  ),
  lc as (
    select distinct on (loc, item_id) loc, item_id, id, occurred_at, delta as qty, actor_user_id
    from ev where kind = 'count'
    order by loc, item_id, occurred_at desc, id desc
  ),
  lr as (
    select distinct on (loc, item_id) loc, item_id, occurred_at, actor_user_id, quantity
    from ev where kind = 'transfer'
    order by loc, item_id, occurred_at desc, id desc
  ),
  after_count as (
    select ev.loc, ev.item_id, sum(ev.delta) as s
    from ev left join lc on lc.loc = ev.loc and lc.item_id = ev.item_id
    where ev.kind <> 'count' and (lc.id is null or (ev.occurred_at, ev.id) > (lc.occurred_at, lc.id))
    group by ev.loc, ev.item_id
  ),
  keys as (select loc, item_id, max(occurred_at) as last_at from ev group by loc, item_id)
  select k.loc, k.item_id,
    coalesce(lc.qty, 0) + coalesce(ac.s, 0),
    lc.occurred_at, lc.actor_user_id,
    lr.occurred_at, lr.actor_user_id, lr.quantity,
    k.last_at
  from keys k
  left join lc on lc.loc = k.loc and lc.item_id = k.item_id
  left join lr on lr.loc = k.loc and lr.item_id = k.item_id
  left join after_count ac on ac.loc = k.loc and ac.item_id = k.item_id
$$;

-- PAR: override, else par_per_ambulance x ambulances (+ buffer at a main).
-- Hub: override, else the sum of every active station's PAR.
create or replace function public._par_table(p_location uuid)
returns table (location_id uuid, item_id uuid, par int, par_is_override boolean, par_set boolean)
language sql stable security definer set search_path = '' as $$
  with station as (
    select l.id as location_id, i.id as item_id, l.type, l.organization_id,
      coalesce(po.par, ceil(i.par_per_ambulance * l.ambulance_count
        + case when l.type = 'main' then i.main_station_buffer else 0 end)::int) as par,
      po.par is not null as ovr,
      (po.par is not null or i.par_per_ambulance > 0 or (l.type = 'main' and i.main_station_buffer > 0)) as par_set
    from public.locations l
    join public.items i on i.organization_id = l.organization_id
    left join public.par_overrides po on po.location_id = l.id and po.item_id = i.id
    where l.active and i.active and l.type <> 'hub'
  ),
  hub as (
    select h.id as location_id, i.id as item_id,
      coalesce(po.par, (select coalesce(sum(s.par), 0) from station s
        where s.item_id = i.id and s.organization_id = h.organization_id))::int as par,
      po.par is not null as ovr,
      (po.par is not null or exists (select 1 from station s where s.item_id = i.id and s.par_set)) as par_set
    from public.locations h
    join public.items i on i.organization_id = h.organization_id
    left join public.par_overrides po on po.location_id = h.id and po.item_id = i.id
    where h.type = 'hub' and h.active and i.active
  )
  select location_id, item_id, par, ovr, par_set from station where p_location is null or location_id = p_location
  union all
  select location_id, item_id, par, ovr, par_set from hub where p_location is null or location_id = p_location
$$;

-- Stock screen data. FTOs see their home station only; supervisors and up see all.
create or replace function public.stock_levels(p_location uuid default null)
returns table (
  location_id uuid, location_name text, location_type public.location_type, station_number int,
  item_id uuid, item_name text, category text, pack_note text, tracks_expiry boolean, item_sort int,
  on_hand int, par int, par_set boolean, shortfall int, check_flag boolean,
  last_count_at timestamptz, last_count_by_name text,
  last_restock_at timestamptz, last_restock_by_name text, last_restock_qty int,
  last_activity_at timestamptz
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_scope uuid;
  v_home uuid;
begin
  if public.has_permission('stock.read_all') then
    v_scope := p_location;
  elsif public.has_permission('stock.read_home') then
    v_home := public.current_home_location();
    if v_home is null then
      raise exception 'No home station is set for you. Ask an admin.' using errcode = '42501';
    end if;
    if p_location is not null and p_location <> v_home then
      raise exception 'You can only see your home station.' using errcode = '42501';
    end if;
    v_scope := v_home;
  else
    raise exception 'You do not have access to stock levels.' using errcode = '42501';
  end if;

  return query
  select l.id, l.name, l.type, l.station_number,
    i.id, i.name, i.category, i.pack_note, i.tracks_expiry, i.sort_order,
    coalesce(s.on_hand, 0)::int, p.par, p.par_set,
    greatest(p.par - coalesce(s.on_hand, 0)::int, 0),
    coalesce(s.on_hand, 0) < 0,
    s.last_count_at, cu.display_name,
    s.last_restock_at, ru.display_name, s.last_restock_qty,
    s.last_activity_at
  from public._par_table(v_scope) p
  join public.locations l on l.id = p.location_id
  join public.items i on i.id = p.item_id
  left join public._stock_rows(v_scope) s on s.location_id = p.location_id and s.item_id = p.item_id
  left join public.app_users cu on cu.id = s.last_count_by
  left join public.app_users ru on ru.id = s.last_restock_by
  where l.organization_id = public.current_org()
  order by l.sort_order, i.category, i.sort_order, i.name;
end $$;

-- One row per location: last count, last restock, open needs.
create or replace function public.location_summary()
returns table (
  location_id uuid, name text, type public.location_type, station_number int, region_name text,
  parent_location_id uuid, ambulance_count int, unconfirmed boolean, sort_order int,
  last_count_at timestamptz, last_count_by_name text,
  last_restock_at timestamptz, last_restock_by_name text,
  last_delivery_at timestamptz, open_needs int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_home uuid;
  v_all boolean := public.has_permission('stock.read_all');
begin
  if not v_all then
    if not public.has_permission('stock.read_home') then
      raise exception 'You do not have access to stock levels.' using errcode = '42501';
    end if;
    v_home := public.current_home_location();
  end if;

  return query
  select l.id, l.name, l.type, l.station_number, r.name, l.parent_location_id, l.ambulance_count, l.unconfirmed, l.sort_order,
    c.occurred_at, cu.display_name,
    t.occurred_at, tu.display_name,
    (select max(d.occurred_at) from public.stock_events d where d.location_id = l.id and d.event_type = 'delivery_received'),
    (select count(*)::int from public.needs n where n.location_id = l.id and n.cancelled_at is null
       and n.quantity_needed > coalesce((select sum(e.quantity) from public.stock_events e
         where e.need_id = n.id and not e.is_void
           and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)), 0))
  from public.locations l
  left join public.regions r on r.id = l.region_id
  left join lateral (
    select e.occurred_at, e.actor_user_id from public.stock_events e
    where e.location_id = l.id and e.event_type = 'count'
    order by e.occurred_at desc, e.id desc limit 1
  ) c on true
  left join public.app_users cu on cu.id = c.actor_user_id
  left join lateral (
    select e.occurred_at, e.actor_user_id from public.stock_events e
    where e.location_id = l.id and e.event_type = 'transfer' and not e.is_void
    order by e.occurred_at desc, e.id desc limit 1
  ) t on true
  left join public.app_users tu on tu.id = t.actor_user_id
  where l.active and l.organization_id = public.current_org()
    and (v_all or l.id = v_home)
  order by l.sort_order;
end $$;

-- Open station needs: needed, filled so far, remaining, and age.
create or replace function public.open_needs(p_location uuid default null)
returns table (
  need_id uuid, location_id uuid, location_name text, item_id uuid, item_name text, category text, pack_note text,
  quantity_needed int, filled int, remaining int, created_at timestamptz, created_by_name text, source text
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.has_permission('logs.read_all') or public.has_permission('walkthrough.write')) then
    raise exception 'You do not have access to station needs.' using errcode = '42501';
  end if;
  return query
  with f as (
    select n.id, coalesce((select sum(e.quantity) from public.stock_events e
      where e.need_id = n.id and not e.is_void
        and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)), 0)::int as filled
    from public.needs n
    where n.cancelled_at is null and (p_location is null or n.location_id = p_location)
  )
  select n.id, n.location_id, l.name, n.item_id, i.name, i.category, i.pack_note,
    n.quantity_needed, f.filled, greatest(n.quantity_needed - f.filled, 0), n.created_at, u.display_name, n.source
  from public.needs n
  join f on f.id = n.id
  join public.locations l on l.id = n.location_id
  join public.items i on i.id = n.item_id
  left join public.app_users u on u.id = n.created_by
  where f.filled < n.quantity_needed and l.organization_id = public.current_org()
  order by l.sort_order, i.category, i.sort_order, i.name;
end $$;

-- ---------------------------------------------------------------- public pickers (anon)
create or replace function public.public_locations()
returns table (id uuid, name text, type public.location_type, station_number int, region_name text, region_code int, sort_order int)
language sql stable security definer set search_path = '' as $$
  select l.id, l.name, l.type, l.station_number, r.name, r.code, l.sort_order
  from public.locations l left join public.regions r on r.id = l.region_id
  where l.active and l.type <> 'hub' and l.organization_id = public.default_org()
  order by l.sort_order, l.station_number
$$;

create or replace function public.public_items()
returns table (id uuid, name text, category text, pack_note text, sort_order int)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.category, i.pack_note, i.sort_order
  from public.items i
  where i.active and i.organization_id = public.default_org()
  order by i.category, i.sort_order, i.name
$$;

-- ---------------------------------------------------------------- EMT usage (anon)
create or replace function public.submit_usage(
  p_badge text, p_location_id uuid, p_lines jsonb, p_client_submission_id text,
  p_device_label text default null, p_used_earlier boolean default false
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := public.default_org();
  v_set public.app_settings%rowtype;
  v_user public.app_users%rowtype;
  v_item public.items%rowtype;
  v_existing public.batches%rowtype;
  v_batch uuid;
  v_when timestamptz := now();
  v_line record;
  v_lines int := 0;
  v_flagged int := 0;
  v_limit int;
  v_device text := nullif(left(btrim(coalesce(p_device_label, '')), 300), '');
  v_badge text := left(btrim(coalesce(p_badge, '')), 20);
begin
  if p_client_submission_id is null or char_length(p_client_submission_id) not between 8 and 80 then
    raise exception 'Missing submission id. Reload the page and try again.';
  end if;

  -- Same submission sent twice (flaky signal): return the first receipt.
  select * into v_existing from public.batches b
  where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
  if found then
    return jsonb_build_object(
      'batch_id', v_existing.id, 'duplicate', true, 'recorded_at', v_existing.started_at,
      'lines', (select count(*) from public.stock_events e where e.batch_id = v_existing.id),
      'flagged', (select count(*) from public.stock_events e where e.batch_id = v_existing.id and e.flagged));
  end if;

  select * into v_set from public.app_settings s where s.organization_id = v_org;

  select * into v_user from public.app_users u
  where u.organization_id = v_org and u.badge = v_badge and u.active;
  if not found then
    raise exception 'Badge % is not on the active roster. Check the number or ask a supervisor.', v_badge;
  end if;

  perform 1 from public.locations l
  where l.id = p_location_id and l.organization_id = v_org and l.active and l.type <> 'hub';
  if not found then
    raise exception 'That station is not available. Pick another station.';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one item.';
  end if;
  if jsonb_array_length(p_lines) > 40 then
    raise exception 'Too many lines in one entry (40 max). Split it into two entries.';
  end if;

  select count(*) into v_limit from public.submission_guard g
  where g.fn = 'submit_usage' and g.badge = v_badge and g.created_at > now() - interval '1 hour';
  if v_limit >= v_set.max_submissions_per_badge_per_hour then
    raise exception 'Too many entries for badge % in the last hour. Ask a supervisor.', v_badge;
  end if;
  if v_device is not null then
    select count(*) into v_limit from public.submission_guard g
    where g.fn = 'submit_usage' and g.device_label = v_device and g.created_at > now() - interval '1 hour';
    if v_limit >= v_set.max_submissions_per_device_per_hour then
      raise exception 'Too many entries from this device in the last hour. Ask a supervisor.';
    end if;
  end if;
  insert into public.submission_guard (fn, badge, device_label) values ('submit_usage', v_badge, v_device);
  delete from public.submission_guard g where g.created_at < now() - interval '1 day';

  if p_used_earlier then
    v_when := public._shift_start(now(), v_set.timezone);
  end if;

  insert into public.batches (type, location_id, actor_user_id, client_submission_id, device_label, finished_at)
  values ('usage', p_location_id, v_user.id, p_client_submission_id, v_device, now())
  returning id into v_batch;

  for v_line in
    select (x ->> 'item_id')::uuid as item_id, sum((x ->> 'qty')::int) as qty
    from jsonb_array_elements(p_lines) x
    group by 1
  loop
    select * into v_item from public.items i
    where i.id = v_line.item_id and i.organization_id = v_org and i.active;
    if not found then
      raise exception 'One of the items is no longer available. Reload and try again.';
    end if;
    if v_line.qty is null or v_line.qty < 1 or v_line.qty > v_set.usage_hard_max_per_line then
      raise exception 'Quantity for % must be between 1 and %.', v_item.name, v_set.usage_hard_max_per_line;
    end if;

    insert into public.stock_events (event_type, item_id, location_id, quantity, occurred_at, actor_user_id,
      batch_id, flagged, flag_reason, device_label)
    values ('usage', v_item.id, p_location_id, v_line.qty, v_when, v_user.id, v_batch,
      v_line.qty > coalesce(v_item.usage_flag_qty, v_set.default_usage_flag_qty),
      case when v_line.qty > coalesce(v_item.usage_flag_qty, v_set.default_usage_flag_qty)
        then 'Unusually high quantity' end,
      v_device);

    v_lines := v_lines + 1;
    if v_line.qty > coalesce(v_item.usage_flag_qty, v_set.default_usage_flag_qty) then
      v_flagged := v_flagged + 1;
    end if;
  end loop;

  return jsonb_build_object('batch_id', v_batch, 'duplicate', false, 'recorded_at', now(),
    'lines', v_lines, 'flagged', v_flagged, 'name', v_user.display_name);
end $$;

-- ---------------------------------------------------------------- supervisor work
-- Counts and/or needs at one location. Recently counted? Ask first, write nothing.
create or replace function public.record_walkthrough(
  p_location_id uuid, p_lines jsonb, p_confirm_recount boolean default false,
  p_client_submission_id text default null, p_note text default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_loc public.locations%rowtype;
  v_item public.items%rowtype;
  v_set public.app_settings%rowtype;
  v_batch uuid;
  v_last_at timestamptz;
  v_last_by text;
  v_line jsonb;
  v_count int;
  v_need int;
  v_counts int := 0;
  v_needs int := 0;
  v_replaced int := 0;
  v_seen uuid[] := '{}';
  v_item_id uuid;
begin
  select * into v_loc from public.locations l where l.id = p_location_id and l.organization_id = v_org and l.active;
  if not found then raise exception 'That location is not available.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Enter at least one count or need.';
  end if;

  if p_client_submission_id is not null then
    select b.id into v_batch from public.batches b
    where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'duplicate', true); end if;
  end if;

  select * into v_set from public.app_settings s where s.organization_id = v_org;

  if exists (select 1 from jsonb_array_elements(p_lines) x where x ? 'count' and jsonb_typeof(x -> 'count') = 'number') then
    select e.occurred_at, u.display_name into v_last_at, v_last_by
    from public.stock_events e left join public.app_users u on u.id = e.actor_user_id
    where e.location_id = p_location_id and e.event_type = 'count'
    order by e.occurred_at desc, e.id desc limit 1;
    if v_last_at is not null and v_last_at > now() - make_interval(hours => v_set.recount_warning_hours)
       and not coalesce(p_confirm_recount, false) then
      return jsonb_build_object('status', 'confirm_needed', 'location_name', v_loc.name,
        'last_count_at', v_last_at, 'last_count_by', v_last_by);
    end if;
  end if;

  insert into public.batches (type, location_id, actor_user_id, client_submission_id, note, finished_at)
  values (case when v_loc.type = 'hub' then 'hub_count'::public.batch_type else 'walkthrough'::public.batch_type end,
    p_location_id, v_actor, p_client_submission_id, left(p_note, 500), now())
  returning id into v_batch;

  for v_line in select x from jsonb_array_elements(p_lines) x loop
    v_item_id := (v_line ->> 'item_id')::uuid;
    if v_item_id = any (v_seen) then raise exception 'An item is listed twice. Combine the lines.'; end if;
    v_seen := v_seen || v_item_id;
    select * into v_item from public.items i where i.id = v_item_id and i.organization_id = v_org and i.active;
    if not found then raise exception 'One of the items is no longer available. Reload and try again.'; end if;

    if jsonb_typeof(v_line -> 'count') = 'number' then
      v_count := (v_line ->> 'count')::int;
      if v_count < 0 or v_count > 100000 then raise exception 'Count for % must be 0 or more.', v_item.name; end if;
      insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, expiry_date)
      values ('count', v_item.id, p_location_id, v_count, v_actor, v_batch,
        case when v_item.tracks_expiry then nullif(v_line ->> 'expiry', '')::date end);
      v_counts := v_counts + 1;
    end if;

    if jsonb_typeof(v_line -> 'need') = 'number' then
      v_need := (v_line ->> 'need')::int;
      if v_need < 0 or v_need > 100000 then raise exception 'Need for % must be 0 or more.', v_item.name; end if;
      -- A new need replaces any older open need for the same item (visible, not silent).
      update public.needs n set cancelled_at = now(), cancelled_by = v_actor, cancel_reason = 'Replaced by a newer need'
      where n.location_id = p_location_id and n.item_id = v_item.id and n.cancelled_at is null;
      get diagnostics v_count = row_count;
      v_replaced := v_replaced + v_count;
      if v_need > 0 then
        insert into public.needs (location_id, item_id, quantity_needed, source, batch_id, created_by)
        values (p_location_id, v_item.id, v_need, coalesce(nullif(v_line ->> 'source', ''), 'entered'), v_batch, v_actor);
        v_needs := v_needs + 1;
      end if;
    end if;
  end loop;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'counts', v_counts, 'needs', v_needs, 'replaced', v_replaced);
end $$;

-- Move stock from one location to another, optionally filling needs (full or partial).
create or replace function public.record_transfer(
  p_from_location_id uuid, p_to_location_id uuid, p_lines jsonb,
  p_client_submission_id text default null, p_note text default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_item public.items%rowtype;
  v_need public.needs%rowtype;
  v_batch uuid;
  v_line jsonb;
  v_qty int;
  v_need_id uuid;
  v_lines int := 0;
  v_items uuid[] := '{}';
  v_negative jsonb;
begin
  if p_from_location_id = p_to_location_id then raise exception 'Pick two different locations.'; end if;
  perform 1 from public.locations l where l.id = p_from_location_id and l.organization_id = v_org and l.active;
  if not found then raise exception 'The source location is not available.'; end if;
  perform 1 from public.locations l where l.id = p_to_location_id and l.organization_id = v_org and l.active;
  if not found then raise exception 'The destination location is not available.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one item.';
  end if;

  if p_client_submission_id is not null then
    select b.id into v_batch from public.batches b
    where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'duplicate', true); end if;
  end if;

  insert into public.batches (type, location_id, from_location_id, actor_user_id, client_submission_id, note, finished_at)
  values ('transfer', p_to_location_id, p_from_location_id, v_actor, p_client_submission_id, left(p_note, 500), now())
  returning id into v_batch;

  for v_line in select x from jsonb_array_elements(p_lines) x loop
    select * into v_item from public.items i
    where i.id = (v_line ->> 'item_id')::uuid and i.organization_id = v_org and i.active;
    if not found then raise exception 'One of the items is no longer available. Reload and try again.'; end if;
    v_qty := (v_line ->> 'qty')::int;
    if v_qty is null or v_qty < 1 or v_qty > 100000 then
      raise exception 'Quantity for % must be 1 or more.', v_item.name;
    end if;
    v_need_id := nullif(v_line ->> 'need_id', '')::uuid;
    if v_need_id is not null then
      select * into v_need from public.needs n where n.id = v_need_id and n.cancelled_at is null;
      if not found or v_need.location_id <> p_to_location_id or v_need.item_id <> v_item.id then
        raise exception 'The need for % does not match this restock. Reload and try again.', v_item.name;
      end if;
    end if;

    insert into public.stock_events (event_type, item_id, location_id, from_location_id, quantity, actor_user_id, batch_id, need_id, note)
    values ('transfer', v_item.id, p_to_location_id, p_from_location_id, v_qty, v_actor, v_batch, v_need_id, left(p_note, 500));
    v_lines := v_lines + 1;
    v_items := v_items || v_item.id;
  end loop;

  -- Never block: report any item the source now shows below zero.
  select coalesce(jsonb_agg(jsonb_build_object('item_id', s.item_id, 'name', i.name, 'on_hand', s.on_hand)), '[]'::jsonb)
  into v_negative
  from public._stock_rows(p_from_location_id) s join public.items i on i.id = s.item_id
  where s.location_id = p_from_location_id and s.item_id = any (v_items) and s.on_hand < 0;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'lines', v_lines, 'source_negative', v_negative);
end $$;

-- Deliveries arrive at the hub (or a named location).
create or replace function public.receive_delivery(
  p_lines jsonb, p_note text default null, p_client_submission_id text default null, p_location_id uuid default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_loc uuid := p_location_id;
  v_item public.items%rowtype;
  v_batch uuid;
  v_line jsonb;
  v_qty int;
  v_lines int := 0;
begin
  if v_loc is null then
    select l.id into v_loc from public.locations l where l.organization_id = v_org and l.type = 'hub' and l.active;
  end if;
  perform 1 from public.locations l where l.id = v_loc and l.organization_id = v_org and l.active;
  if not found then raise exception 'No active hub to receive into.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Add at least one item.';
  end if;
  if p_client_submission_id is not null then
    select b.id into v_batch from public.batches b
    where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'duplicate', true); end if;
  end if;

  insert into public.batches (type, location_id, actor_user_id, client_submission_id, note, finished_at)
  values ('delivery', v_loc, v_actor, p_client_submission_id, left(p_note, 500), now())
  returning id into v_batch;

  for v_line in select x from jsonb_array_elements(p_lines) x loop
    select * into v_item from public.items i
    where i.id = (v_line ->> 'item_id')::uuid and i.organization_id = v_org and i.active;
    if not found then raise exception 'One of the items is no longer available. Reload and try again.'; end if;
    v_qty := (v_line ->> 'qty')::int;
    if v_qty is null or v_qty < 1 or v_qty > 1000000 then
      raise exception 'Quantity for % must be 1 or more.', v_item.name;
    end if;
    insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, expiry_date, note)
    values ('delivery_received', v_item.id, v_loc, v_qty, v_actor, v_batch,
      case when v_item.tracks_expiry then nullif(v_line ->> 'expiry', '')::date end, left(p_note, 500));
    v_lines := v_lines + 1;
  end loop;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'lines', v_lines);
end $$;

-- Void a bad usage / restock / delivery by writing its reversal. Counts are fixed by recounting.
create or replace function public.void_event(p_event_id bigint, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('events.void');
  v_org uuid := public.current_org();
  v_e public.stock_events%rowtype;
  v_batch uuid;
  v_new bigint;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Say briefly why this entry is being voided.';
  end if;
  select * into v_e from public.stock_events e where e.id = p_event_id and e.organization_id = v_org;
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

  return jsonb_build_object('status', 'ok', 'void_event_id', v_new);
end $$;

create or replace function public.cancel_need(p_need_id uuid, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
begin
  update public.needs n set cancelled_at = now(), cancelled_by = v_actor,
    cancel_reason = coalesce(nullif(left(btrim(p_reason), 300), ''), 'Cancelled')
  where n.id = p_need_id and n.cancelled_at is null and n.organization_id = public.current_org();
  if not found then raise exception 'That need is not open.'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

-- ---------------------------------------------------------------- feedback
create or replace function public.submit_feedback(
  p_message text, p_category text default 'problem', p_page text default null,
  p_device_info text default null, p_badge text default null, p_device_label text default null
)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_device text := nullif(left(btrim(coalesce(p_device_label, '')), 300), '');
  v_id uuid;
begin
  if p_message is null or char_length(btrim(p_message)) < 3 then
    raise exception 'Please write a few words.';
  end if;
  if (select count(*) from public.submission_guard g
      where g.fn = 'submit_feedback' and g.created_at > now() - interval '1 hour'
        and (g.device_label = v_device or (v_device is null and g.device_label is null))) >= 10 then
    raise exception 'Thanks! That is a lot of feedback in one hour. Please try again later.';
  end if;
  insert into public.submission_guard (fn, badge, device_label) values ('submit_feedback', left(p_badge, 20), v_device);

  insert into public.feedback (message, category, page, device_info, badge, user_id)
  values (left(btrim(p_message), 2000),
    case when p_category = 'idea' then 'idea' else 'problem' end,
    left(p_page, 200), left(p_device_info, 500), nullif(left(btrim(coalesce(p_badge, '')), 20), ''),
    public.current_app_user_id())
  returning id into v_id;
  return jsonb_build_object('status', 'ok', 'id', v_id);
end $$;

create or replace function public.set_feedback_status(p_id uuid, p_status text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('feedback.manage');
begin
  if p_status not in ('new', 'seen', 'fixed') then raise exception 'Unknown status.'; end if;
  update public.feedback f set status = p_status, status_changed_by = v_actor, status_changed_at = now()
  where f.id = p_id and f.organization_id = public.current_org();
  if not found then raise exception 'Feedback not found.'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

-- ---------------------------------------------------------------- people
create or replace function public.my_profile()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', u.id, 'badge', u.badge, 'display_name', u.display_name, 'role', u.role,
    'home_location_id', u.home_location_id, 'home_location_name', l.name,
    'must_change_password', u.must_change_password,
    'permissions', coalesce((select jsonb_agg(rp.permission order by rp.permission)
      from public.role_permissions rp where rp.role = u.role), '[]'::jsonb))
  from public.app_users u left join public.locations l on l.id = u.home_location_id
  where u.auth_user_id = auth.uid() and u.active
$$;

create or replace function public.clear_password_flag()
returns void language sql volatile security definer set search_path = '' as $$
  update public.app_users set must_change_password = false where auth_user_id = auth.uid()
$$;

-- All-or-nothing roster import. Rows: badge, name, role, email, home_station.
create or replace function public.import_roster(p_rows jsonb, p_deactivate_missing boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_errors jsonb := '[]'::jsonb;
  v_row record;
  v_inserted int := 0;
  v_updated int := 0;
  v_deactivated int := 0;
  v_was_insert boolean;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no rows.';
  end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Too many rows (2000 max).'; end if;

  drop table if exists pg_temp._roster;
  create temp table _roster on commit drop as
  select n::int as row_no,
    left(btrim(coalesce(x ->> 'badge', '')), 20) as badge,
    left(btrim(coalesce(x ->> 'name', '')), 100) as name,
    lower(btrim(coalesce(nullif(x ->> 'role', ''), 'emt'))) as role,
    nullif(lower(btrim(coalesce(x ->> 'email', ''))), '') as email,
    nullif(btrim(coalesce(x ->> 'home_station', '')), '') as home_station,
    null::uuid as home_id
  from jsonb_array_elements(p_rows) with ordinality as t (x, n);

  update _roster r set home_id = l.id from public.locations l
  where l.organization_id = v_org and r.home_station is not null
    and (l.station_number::text = r.home_station or lower(l.name) = lower(r.home_station));

  select coalesce(jsonb_agg(jsonb_build_object('row', row_no, 'message', msg) order by row_no), '[]'::jsonb) into v_errors
  from (
    select row_no, 'Badge is missing' as msg from _roster where badge = ''
    union all select row_no, 'Name is missing' from _roster where name = ''
    union all select row_no, 'Role must be emt, fto, supervisor, admin or director'
      from _roster where role not in ('emt', 'fto', 'supervisor', 'admin', 'director')
    union all select row_no, 'Email is required for supervisors, admins and directors'
      from _roster where role in ('supervisor', 'admin', 'director') and email is null
    union all select row_no, 'Email looks wrong' from _roster where email is not null and email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    union all select row_no, 'Home station not found' from _roster where home_station is not null and home_id is null
    union all select r.row_no, 'Badge appears twice in the file' from _roster r
      where r.badge <> '' and (select count(*) from _roster r2 where r2.badge = r.badge) > 1
    union all select r.row_no, 'Email appears twice in the file' from _roster r
      where r.email is not null and (select count(*) from _roster r2 where r2.email = r.email) > 1
    union all select r.row_no, 'Email already belongs to badge ' || u.badge from _roster r
      join public.app_users u on u.organization_id = v_org and lower(u.email) = r.email and u.badge <> r.badge
  ) e;

  if jsonb_array_length(v_errors) > 0 then
    return jsonb_build_object('ok', false, 'errors', v_errors);
  end if;

  for v_row in select * from _roster order by row_no loop
    insert into public.app_users (organization_id, badge, display_name, role, email, home_location_id, active, deactivated_at, auth_user_id)
    values (v_org, v_row.badge, v_row.name, v_row.role::public.app_role, v_row.email, v_row.home_id, true, null,
      (select au.id from auth.users au where v_row.email is not null and lower(au.email) = v_row.email limit 1))
    on conflict (organization_id, badge) do update set
      display_name = excluded.display_name, role = excluded.role, email = excluded.email,
      home_location_id = excluded.home_location_id, active = true, deactivated_at = null,
      auth_user_id = coalesce(public.app_users.auth_user_id, excluded.auth_user_id)
    returning (xmax = 0) into v_was_insert;
    if v_was_insert then v_inserted := v_inserted + 1; else v_updated := v_updated + 1; end if;
  end loop;

  if p_deactivate_missing then
    update public.app_users u set active = false, deactivated_at = now()
    where u.organization_id = v_org and u.active and u.id <> v_actor
      and not exists (select 1 from _roster r where r.badge = u.badge);
    get diagnostics v_deactivated = row_count;
  end if;

  return jsonb_build_object('ok', true, 'inserted', v_inserted, 'updated', v_updated, 'deactivated', v_deactivated);
end $$;

create or replace function public.admin_set_user_active(p_user_id uuid, p_active boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
begin
  if p_user_id = v_actor and not p_active then raise exception 'You cannot deactivate yourself.'; end if;
  update public.app_users u set active = p_active, deactivated_at = case when p_active then null else now() end
  where u.id = p_user_id and u.organization_id = public.current_org();
  if not found then raise exception 'User not found.'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

-- One-time setup, run by the owner in the Supabase SQL editor only (no API access).
create or replace function public.bootstrap_first_admin(p_email text, p_name text, p_badge text default 'ADMIN-1')
returns text language plpgsql volatile security definer set search_path = '' as $$
begin
  if exists (select 1 from public.app_users u where u.role = 'admin' and u.active) then
    return 'An admin already exists. Add people from the app instead.';
  end if;
  insert into public.app_users (badge, display_name, role, email, auth_user_id)
  values (p_badge, p_name, 'admin', lower(btrim(p_email)),
    (select au.id from auth.users au where lower(au.email) = lower(btrim(p_email)) limit 1));
  return 'Admin created. Sign in with that email.';
end $$;

-- ---------------------------------------------------------------- triggers
-- Link a Supabase sign-in to its roster row by email.
create or replace function public.link_auth_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.app_users u set auth_user_id = new.id
  where u.auth_user_id is null and u.email is not null and lower(u.email) = lower(new.email);
  return new;
end $$;
create trigger on_auth_user_linked after insert or update of email on auth.users
  for each row execute function public.link_auth_user();

-- Audit trail for configuration tables.
create or replace function public.audit_config_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.config_changes (changed_by, table_name, row_id, action, before, after)
  values (public.current_app_user_id(), tg_table_name,
    coalesce(case when tg_op = 'DELETE' then to_jsonb(old) ->> 'id' else to_jsonb(new) ->> 'id' end, ''),
    lower(tg_op),
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end);
  return coalesce(new, old);
end $$;

create trigger audit_items after insert or update or delete on public.items for each row execute function public.audit_config_change();
create trigger audit_locations after insert or update or delete on public.locations for each row execute function public.audit_config_change();
create trigger audit_regions after insert or update or delete on public.regions for each row execute function public.audit_config_change();
create trigger audit_par after insert or update or delete on public.par_overrides for each row execute function public.audit_config_change();
create trigger audit_settings after insert or update or delete on public.app_settings for each row execute function public.audit_config_change();
create trigger audit_permissions after insert or update or delete on public.role_permissions for each row execute function public.audit_config_change();
create trigger audit_users after insert or update or delete on public.app_users for each row execute function public.audit_config_change();
