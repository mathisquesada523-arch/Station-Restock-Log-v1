-- Undo for examples and mistakes (Dec 15, 2026).
-- 1. location_summary: a reversed restock or an undone count no longer shows as
--    "Last restocked" / "Last counted". (The originals stay is_void = false; the
--    correction row points at them, so we skip anything that has a correction.)
-- 2. record_walkthrough: the "counted recently, count again?" check ignores undone counts.
-- 3. cancel_station_needs: remove the open needs for one item at one station.
-- 4. recent_counts + undo_count: list recent counts and take a whole count back
--    (its counts stop counting, and the needs it created are closed).
-- Nothing is deleted: the ledger stays append-only and every undo is recorded.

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
    where e.location_id = l.id and e.event_type = 'count' and not e.is_void
      and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)
    order by e.occurred_at desc, e.id desc limit 1
  ) c on true
  left join public.app_users cu on cu.id = c.actor_user_id
  left join lateral (
    select e.occurred_at, e.actor_user_id from public.stock_events e
    where e.location_id = l.id and e.event_type = 'transfer' and not e.is_void
      and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)
    order by e.occurred_at desc, e.id desc limit 1
  ) t on true
  left join public.app_users tu on tu.id = t.actor_user_id
  where l.active and l.organization_id = public.current_org()
    and (v_all or l.id = v_home)
  order by l.sort_order;
end $$;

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
    where e.location_id = p_location_id and e.event_type = 'count' and not e.is_void
      and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)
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

-- ---------------------------------------------------------------- remove open needs
create or replace function public.cancel_station_needs(p_location_id uuid, p_item_id uuid, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_n int;
begin
  update public.needs n set cancelled_at = now(), cancelled_by = v_actor,
    cancel_reason = coalesce(nullif(left(btrim(p_reason), 300), ''), 'Removed')
  where n.location_id = p_location_id and n.item_id = p_item_id and n.cancelled_at is null
    and n.organization_id = public.current_org();
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'There is no open need for that item here.'; end if;
  return jsonb_build_object('status', 'ok', 'cancelled', v_n);
end $$;
revoke all on function public.cancel_station_needs(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_station_needs(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------- recent counts
create or replace function public.recent_counts(p_days int default 14)
returns table (
  batch_id uuid, location_id uuid, location_name text, counted_at timestamptz, counted_by_name text,
  count_lines int, need_lines int, open_needs int, undone boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.has_permission('events.void') or public.has_permission('walkthrough.write')) then
    raise exception 'You do not have access to counts.' using errcode = '42501';
  end if;
  return query
  select b.id, b.location_id, l.name, b.started_at, u.display_name,
    (select count(*)::int from public.stock_events e where e.batch_id = b.id and e.event_type = 'count' and not e.is_void),
    (select count(*)::int from public.needs n where n.batch_id = b.id),
    (select count(*)::int from public.needs n where n.batch_id = b.id and n.cancelled_at is null),
    (exists (select 1 from public.stock_events e where e.batch_id = b.id and e.event_type = 'count' and not e.is_void)
      and not exists (select 1 from public.stock_events e where e.batch_id = b.id and e.event_type = 'count' and not e.is_void
        and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)))
    or (not exists (select 1 from public.stock_events e where e.batch_id = b.id and e.event_type = 'count')
      and exists (select 1 from public.needs n where n.batch_id = b.id)
      and not exists (select 1 from public.needs n where n.batch_id = b.id and n.cancelled_at is null)
      and exists (select 1 from public.needs n where n.batch_id = b.id and n.cancel_reason like 'Count undone%'))
  from public.batches b
  join public.locations l on l.id = b.location_id
  left join public.app_users u on u.id = b.actor_user_id
  where b.type in ('walkthrough', 'hub_count') and b.organization_id = public.current_org()
    and b.started_at > now() - make_interval(days => greatest(coalesce(p_days, 14), 1))
  order by b.started_at desc
  limit 200;
end $$;
revoke all on function public.recent_counts(int) from public, anon, authenticated;
grant execute on function public.recent_counts(int) to authenticated;

-- ---------------------------------------------------------------- undo a count
create or replace function public.undo_count(p_batch_id uuid, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('events.void');
  v_org uuid := public.current_org();
  v_b public.batches%rowtype;
  v_void uuid;
  v_counts int := 0;
  v_needs int := 0;
  v_reason text := left(btrim(coalesce(p_reason, '')), 300);
begin
  if char_length(v_reason) < 3 then raise exception 'Say briefly why this count is being undone.'; end if;
  select * into v_b from public.batches b where b.id = p_batch_id and b.organization_id = v_org;
  if not found or v_b.type not in ('walkthrough', 'hub_count') then raise exception 'That count was not found.'; end if;

  insert into public.batches (type, location_id, actor_user_id, note, finished_at)
  values ('void', v_b.location_id, v_actor, 'Count undone: ' || v_reason, now())
  returning id into v_void;

  -- A correction row for each count line. The stock math skips any event that has one,
  -- so on-hand goes back to what it was before this count.
  insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id,
    corrects_event_id, is_void, note)
  select 'count', e.item_id, e.location_id, e.quantity, v_actor, v_void, e.id, true, left('Count undone: ' || v_reason, 500)
  from public.stock_events e
  where e.batch_id = v_b.id and e.event_type = 'count' and not e.is_void
    and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void);
  get diagnostics v_counts = row_count;

  update public.needs n set cancelled_at = now(), cancelled_by = v_actor, cancel_reason = left('Count undone: ' || v_reason, 300)
  where n.batch_id = v_b.id and n.cancelled_at is null;
  get diagnostics v_needs = row_count;

  if v_counts = 0 and v_needs = 0 then raise exception 'This count was already undone.'; end if;
  return jsonb_build_object('status', 'ok', 'counts', v_counts, 'needs', v_needs);
end $$;
revoke all on function public.undo_count(uuid, text) from public, anon, authenticated;
grant execute on function public.undo_count(uuid, text) to authenticated;
