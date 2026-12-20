-- Functions only. Existing reports and inventory stay unchanged.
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
  v_remaining int;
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

  -- Serialize transfers into this destination before checking duplicates and outstanding needs.
  perform pg_advisory_xact_lock(hashtextextended(p_to_location_id::text, 0));
  if p_client_submission_id is not null then
    select b.id into v_batch from public.batches b
    where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'duplicate', true); end if;
  end if;

  -- Check PAR suggestions against the pre-transfer snapshot, before any request lines are filled.
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    left join public._stock_rows(p_to_location_id) s on s.item_id = (x->>'item_id')::uuid
    where x ? 'expected_on_hand' and (x->>'expected_on_hand')::int <> coalesce(s.on_hand, 0)
  ) then raise exception 'Stock changed. Reload this restock and check the quantities.'; end if;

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
      select * into v_need from public.needs n where n.id = v_need_id and n.cancelled_at is null for update;
      if not found or v_need.location_id <> p_to_location_id or v_need.item_id <> v_item.id then
        raise exception 'The need for % does not match this restock. Reload and try again.', v_item.name;
      end if;
      v_remaining := v_need.quantity_needed - coalesce((
        select sum(e.quantity) from public.stock_events e
        where e.need_id = v_need_id and not e.is_void
          and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)
      ), 0);
      -- More than requested is allowed when deliberate, never on a stale form.
      if v_remaining <= 0 or (v_line ? 'expected_remaining' and
          (v_line->>'expected_remaining')::int is distinct from v_remaining)
          or (not (v_line ? 'expected_remaining') and v_remaining < v_need.quantity_needed and v_qty > v_remaining) then
        raise exception 'The request for % is already filled or has changed. Reload this restock.', v_item.name;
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

create or replace function public.submit_fto_report(
  p_location_id uuid, p_lines jsonb, p_note text default null, p_client_submission_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('report.submit');
  v_org uuid := public.current_org();
  v_loc public.locations%rowtype;
  v_line jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_out jsonb;
  v_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_seen uuid[] := '{}';
  v_total int;
  v_required jsonb;
  v_item uuid;
  v_has_count boolean;
  v_has_empty boolean;
begin
  select * into v_loc from public.locations where id = p_location_id and organization_id = v_org and active;
  if not found then raise exception 'Pick a station.'; end if;
  if v_loc.type = 'hub' then raise exception 'Freehold is counted by supervisors.'; end if;
  if p_client_submission_id is not null then
    select id into v_id from public.fto_reports where organization_id = v_org and client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then p_lines := '[]'::jsonb; end if;
  if jsonb_array_length(p_lines) > 1000 then raise exception 'Too many lines.'; end if;
  for v_line in select x from jsonb_array_elements(p_lines) x loop
    v_item := (v_line ->> 'item_id')::uuid;
    if not exists (select 1 from public.items i where i.id = v_item and i.organization_id = v_org and i.active) then
      raise exception 'An item in this report was not found. Reload and try again.';
    end if;
    if v_item = any (v_seen) then raise exception 'An item is listed twice.'; end if;
    v_seen := v_seen || v_item;
    if (v_line ? 'count' and jsonb_typeof(v_line -> 'count') <> 'null'
          and (jsonb_typeof(v_line -> 'count') <> 'number' or (v_line ->> 'count')::numeric not between 0 and 100000 or (v_line ->> 'count')::numeric % 1 <> 0))
       then
      raise exception 'Counts must be whole numbers from 0 to 100,000.';
    end if;
    if coalesce(jsonb_typeof(v_line -> 'need'), 'null') <> 'null' then
      raise exception 'FTO reports are on-hand counts only.';
    end if;
    v_has_count := coalesce(jsonb_typeof(v_line -> 'count'), 'null') <> 'null';
    -- (h) empty tanks, only for a tank tracked at this station
    v_has_empty := coalesce(jsonb_typeof(v_line -> 'empty'), 'null') <> 'null';
    if v_has_empty then
      if jsonb_typeof(v_line -> 'empty') <> 'number' or (v_line ->> 'empty')::numeric not between 0 and 1000
         or (v_line ->> 'empty')::numeric % 1 <> 0 then
        raise exception 'Empty tanks must be whole numbers from 0 to 1,000.';
      end if;
      if not exists (select 1 from public.items i where i.id = v_item
                           and exists (select 1 from public.items e where e.empty_of = i.id and e.active)
                           and i.supply_location_id is distinct from p_location_id) then
        raise exception 'Empty tanks can only be entered for oxygen tanks.';
      end if;
    end if;
    if not v_has_count and not v_has_empty then
      continue;
    end if;
    v_out := jsonb_build_object('item_id', v_line ->> 'item_id');
    if v_has_count then v_out := v_out || jsonb_build_object('count', v_line -> 'count'); end if;
    if v_has_empty then v_out := v_out || jsonb_build_object('empty', v_line -> 'empty'); end if;
    v_clean := v_clean || jsonb_build_array(v_out);
  end loop;
  if jsonb_array_length(v_clean) = 0 and v_note is null then
    raise exception 'Enter a count or a note.';
  end if;
  -- (f) Full vs partial: items kept here or with stock here; no such items = every item.
  -- Freeze coverage at submission so future stock or PAR changes cannot reclassify a report.
  select count(*), jsonb_object_agg(item_id::text, tank)
    into v_total, v_required from public._fto_report_items(p_location_id);
  if v_total = 0 then
    select count(*), jsonb_object_agg(id::text, false)
      into v_total, v_required from public.public_items();
  end if;
  select coalesce(jsonb_agg(x || jsonb_build_object('covered',
    v_required ? (x->>'item_id') and x ? 'count'
    and (not (v_required->>(x->>'item_id'))::boolean or x ? 'empty')
  ) order by ord), '[]'::jsonb) into v_clean
  from jsonb_array_elements(v_clean) with ordinality a(x, ord);
  insert into public.fto_reports (organization_id, location_id, submitted_by, client_submission_id, note, lines, items_total)
    values (v_org, p_location_id, v_actor, p_client_submission_id, left(v_note, 1000), v_clean, v_total)
    returning id into v_id;
  return jsonb_build_object('id', v_id, 'duplicate', false, 'lines', jsonb_array_length(v_clean));
end $$;

create or replace function public.review_fto_report(p_id uuid, p_action text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_r public.fto_reports%rowtype;
  v_name text;
  v_result jsonb := null;
  v_lines jsonb;
  v_tz text;
  v_line jsonb;
  v_empty uuid;
  v_empties int := 0;
begin
  if p_action not in ('accept', 'dismiss') then raise exception 'Unknown action.'; end if;
  select * into v_r from public.fto_reports where id = p_id and organization_id = v_org for update;
  if not found then raise exception 'Report not found.'; end if;
  if v_r.status <> 'open' then raise exception 'This report was already reviewed.'; end if;
  if p_action = 'accept' then
    -- One batch for every count, including empty-only lines, so Undo is atomic.
    perform pg_advisory_xact_lock(hashtextextended(v_r.location_id::text, 0));
    select coalesce(jsonb_agg(jsonb_build_object('item_id', x->>'item_id', 'count', x->'count', 'source', 'entered'))
      filter (where x->>'count' is not null), '[]'::jsonb)
      into v_lines from jsonb_array_elements(v_r.lines) x;
    for v_line in select x from jsonb_array_elements(v_r.lines) x where x->>'empty' is not null loop
      select id into v_empty from public.items
        where empty_of = (v_line->>'item_id')::uuid and organization_id = v_org and active;
      if not found then raise exception 'That tank was not found.'; end if;
      v_lines := v_lines || jsonb_build_array(jsonb_build_object('item_id', v_empty,
        'count', v_line->'empty', 'source', 'entered'));
      v_empties := v_empties + 1;
    end loop;
    if jsonb_array_length(v_lines) = 0 then raise exception 'This report has only a note. Press Mark read instead.'; end if;
    if exists (
      select 1 from public.stock_events e
      where (e.location_id = v_r.location_id or e.from_location_id = v_r.location_id)
        and e.recorded_at > v_r.submitted_at
        and e.item_id in (select (x->>'item_id')::uuid from jsonb_array_elements(v_lines) x)
    ) then
      raise exception 'Stock changed after this report was sent. Check the affected items and request a new count.';
    end if;
    select display_name into v_name from public.app_users where id = v_r.submitted_by;
    select timezone into v_tz from public.app_settings where organization_id = v_org;
    if jsonb_array_length(v_lines) > 0 then
      v_result := public.record_walkthrough(v_r.location_id, v_lines, true, 'fto-report-' || v_r.id::text,
        left(format('FTO report from %s, sent %s.%s', coalesce(v_name, 'an FTO'),
          to_char(v_r.submitted_at at time zone coalesce(v_tz, 'America/New_York'), 'Mon DD HH24:MI'),
          coalesce(' ' || v_r.note, '')), 500));
    end if;
  end if;
  update public.fto_reports set status = case when p_action = 'accept' then 'accepted' else 'dismissed' end,
    reviewed_by = v_actor, reviewed_at = now(), review_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500)
    where id = p_id;
  return jsonb_build_object('status', p_action, 'walkthrough', v_result, 'empties', v_empties);
end $$;

create or replace function public.my_home_count()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('stock.read_home');
begin
  return (
    select jsonb_build_object('submitted_at', r.submitted_at,
      'counted', case when r.lines->0 ? 'covered'
        then (select count(*) from jsonb_array_elements(r.lines) x where x->>'covered' = 'true')
        else jsonb_array_length(r.lines) end, 'total', r.items_total)
    from public.fto_reports r
    where r.organization_id = public.current_org()
      and r.submitted_by = v_actor
      and r.location_id = public.current_home_location()
      and jsonb_array_length(r.lines) > 0
    order by r.submitted_at desc, r.id desc limit 1
  );
end;
$$;
