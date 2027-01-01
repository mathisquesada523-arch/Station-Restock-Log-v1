-- NOT APPLIED: owner approved building on demo/preview Jan 1 2027; apply to demo first, live only after owner yes
-- Option B: bulk items keep items.unit as the station count unit (box/roll/each).
-- Nullable pack fields match the Freehold calculator: units_per_box and pieces_per_unit
-- (pieces_per_unit null/1 means the box holds pieces directly).
-- Storage: when pack fields are set, stock events and PAR are stored as whole pieces.
-- Existing integer ledger functions keep adding and subtracting. Items with empty pack
-- fields behave exactly as today. Existing quantities are not rewritten.

alter table public.items
  add column if not exists units_per_box int,
  add column if not exists pieces_per_unit int;

alter table public.items
  drop constraint if exists items_units_per_box_check,
  drop constraint if exists items_pieces_per_unit_check;

alter table public.items
  add constraint items_units_per_box_check check (units_per_box is null or units_per_box >= 1),
  add constraint items_pieces_per_unit_check check (pieces_per_unit is null or pieces_per_unit >= 1);

create or replace function public._pack_size(p_item public.items)
returns int language sql immutable set search_path = '' as $$
  select case
    when p_item.units_per_box is null and p_item.pieces_per_unit is null then null
    else greatest(coalesce(p_item.units_per_box, 1), 1) * greatest(coalesce(p_item.pieces_per_unit, 1), 1)
  end
$$;
revoke all on function public._pack_size(public.items) from public, anon, authenticated;

-- Station-unit quantities become pieces when pack fields are set. Piece quantities stay pieces.
create or replace function public._to_pieces(p_item public.items, p_qty bigint, p_as_pieces boolean default false)
returns int language plpgsql immutable set search_path = '' as $$
declare v_pack int := public._pack_size(p_item);
begin
  if p_qty is null then return null; end if;
  if v_pack is null or p_as_pieces then return p_qty::int; end if;
  return (p_qty * v_pack)::int;
end $$;
revoke all on function public._to_pieces(public.items, bigint, boolean) from public, anon, authenticated;

create or replace function public.admin_save_item(p_item jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_old public.items%rowtype;
  v_id uuid := nullif(p_item ->> 'id', '')::uuid;
  v_name text;
  v_cat text;
  v_pack text;
  v_unit text;
  v_expiry boolean;
  v_par numeric;
  v_buf numeric;
  v_active boolean;
  v_hub_only boolean;
  v_tank text;
  v_empty_of uuid;
  v_full public.items%rowtype;
  v_units int;
  v_pieces int;
begin
  if p_item is null or jsonb_typeof(p_item) <> 'object' then raise exception 'Nothing to save.'; end if;
  if v_id is not null then
    select * into v_old from public.items i where i.id = v_id and i.organization_id = v_org;
    if not found then raise exception 'That item was not found.'; end if;
  end if;

  v_name := case when p_item ? 'name' then btrim(coalesce(p_item ->> 'name', '')) else v_old.name end;
  if v_name is null or char_length(v_name) not between 1 and 120 then
    raise exception 'Item name must be 1 to 120 characters.';
  end if;
  if exists (select 1 from public.items i where i.organization_id = v_org and lower(i.name) = lower(v_name)
             and i.id is distinct from v_id) then
    raise exception 'There is already an item called %.', v_name;
  end if;

  if p_item ? 'category_id' then
    select c.name into v_cat from public.categories c
    where c.id = nullif(p_item ->> 'category_id', '')::uuid and c.organization_id = v_org;
    if v_cat is null then raise exception 'Pick a category.'; end if;
  else
    v_cat := v_old.category;
    if v_cat is null then raise exception 'Pick a category.'; end if;
  end if;

  v_pack := case when p_item ? 'pack_note' then nullif(btrim(coalesce(p_item ->> 'pack_note', '')), '') else v_old.pack_note end;
  if v_pack is not null and char_length(v_pack) > 120 then raise exception 'Pack note is too long (120 max).'; end if;

  v_unit := case when p_item ? 'unit' then nullif(btrim(coalesce(p_item ->> 'unit', '')), '') else v_old.unit end;
  v_unit := coalesce(v_unit, 'each');
  if char_length(v_unit) > 20 then raise exception 'Unit is too long (20 max).'; end if;

  v_expiry := case when p_item ? 'tracks_expiry' then coalesce((p_item ->> 'tracks_expiry')::boolean, false)
                   else coalesce(v_old.tracks_expiry, false) end;
  v_active := case when p_item ? 'active' then coalesce((p_item ->> 'active')::boolean, true)
                   else coalesce(v_old.active, true) end;
  v_hub_only := case when p_item ? 'hub_only' then coalesce((p_item ->> 'hub_only')::boolean, false)
                     else coalesce(v_old.hub_only, false) end;
  v_par := case when p_item ? 'par_per_ambulance' then coalesce((p_item ->> 'par_per_ambulance')::numeric, 0)
                else coalesce(v_old.par_per_ambulance, 0) end;
  v_buf := case when p_item ? 'main_station_buffer' then coalesce((p_item ->> 'main_station_buffer')::numeric, 0)
                else coalesce(v_old.main_station_buffer, 0) end;
  if v_par < 0 or v_par > 100000 or v_buf < 0 or v_buf > 100000 then
    raise exception 'PAR numbers must be between 0 and 100000.';
  end if;

  v_tank := case when p_item ? 'tank_size' then nullif(upper(btrim(coalesce(p_item ->> 'tank_size', ''))), '')
                 else v_old.tank_size end;
  if v_tank is not null and v_tank not in ('D', 'M', 'E') then
    raise exception 'Oxygen tank size must be D, M or E.';
  end if;
  if p_item ? 'empty_of' then
    v_empty_of := nullif(p_item ->> 'empty_of', '')::uuid;
  else
    v_empty_of := v_old.empty_of;
  end if;
  if v_empty_of is not null then
    if v_tank is null then raise exception 'An empty tank needs a size.'; end if;
    if v_id is not null and v_empty_of = v_id then raise exception 'An empty tank cannot point at itself.'; end if;
    select * into v_full from public.items i where i.id = v_empty_of and i.organization_id = v_org;
    if not found or v_full.empty_of is not null or v_full.tank_size is distinct from v_tank then
      raise exception 'Pick the full tank of the same size.';
    end if;
    if exists (select 1 from public.items i where i.empty_of = v_empty_of and i.id is distinct from v_id) then
      raise exception 'That full tank already has an empty twin.';
    end if;
  end if;
  if v_tank is null then v_empty_of := null; end if;

  if p_item ? 'units_per_box' then
    v_units := nullif(p_item ->> 'units_per_box', '')::int;
  else
    v_units := v_old.units_per_box;
  end if;
  if p_item ? 'pieces_per_unit' then
    v_pieces := nullif(p_item ->> 'pieces_per_unit', '')::int;
  else
    v_pieces := v_old.pieces_per_unit;
  end if;
  if v_units is not null and (v_units < 1 or v_units > 100000) then
    raise exception 'Units per box must be a whole number from 1 to 100000.';
  end if;
  if v_pieces is not null and (v_pieces < 1 or v_pieces > 100000) then
    raise exception 'Items per unit must be a whole number from 1 to 100000.';
  end if;

  if v_id is null then
    insert into public.items (organization_id, name, category, pack_note, unit, tracks_expiry,
      par_per_ambulance, main_station_buffer, active, hub_only, tank_size, empty_of,
      units_per_box, pieces_per_unit, sort_order)
    values (v_org, v_name, v_cat, v_pack, v_unit, v_expiry, v_par, v_buf, v_active, v_hub_only, v_tank, v_empty_of,
      v_units, v_pieces,
      (select coalesce(max(i.sort_order), 0) + 10 from public.items i where i.organization_id = v_org and i.category = v_cat))
    returning id into v_id;
  else
    update public.items i set name = v_name, category = v_cat, pack_note = v_pack, unit = v_unit,
      tracks_expiry = v_expiry, par_per_ambulance = v_par, main_station_buffer = v_buf, active = v_active, hub_only = v_hub_only,
      tank_size = v_tank, empty_of = v_empty_of, units_per_box = v_units, pieces_per_unit = v_pieces,
      sort_order = case when i.category = v_cat then i.sort_order else
        (select coalesce(max(x.sort_order), 0) + 10 from public.items x where x.organization_id = v_org and x.category = v_cat) end
    where i.id = v_id;
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_id, 'actor', v_actor);
end $$;

drop function if exists public.public_items();
create function public.public_items()
returns table (id uuid, name text, category text, pack_note text, sort_order int, unit text, tank_size text, logs_pieces boolean)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.category, i.pack_note, i.sort_order, i.unit, i.tank_size,
    (public._pack_size(i) is not null and i.unit is distinct from 'each') as logs_pieces
  from public.items i
  left join public.categories c on c.organization_id = i.organization_id and c.name = i.category
  where i.active and not i.hub_only and i.empty_of is null and i.organization_id = public.default_org()
  order by c.sort_order nulls last, i.category, i.sort_order, i.name
$$;
revoke all on function public.public_items() from public, anon, authenticated;
grant execute on function public.public_items() to anon, authenticated;

create or replace function public._submit_usage(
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
  v_qty int;
  v_as_pieces boolean;
begin
  if p_client_submission_id is null or char_length(p_client_submission_id) not between 8 and 80 then
    raise exception 'Missing submission id. Reload the page and try again.';
  end if;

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
    select (x ->> 'item_id')::uuid as item_id,
      sum((x ->> 'qty')::int) as qty,
      bool_or(coalesce(x ->> 'qty_unit', '') in ('piece', 'pieces', 'each')) as as_pieces,
      bool_or(coalesce(x ->> 'qty_unit', '') not in ('', 'piece', 'pieces', 'each')) as as_unit
    from jsonb_array_elements(p_lines) x
    group by 1
  loop
    select * into v_item from public.items i
    where i.id = v_line.item_id and i.organization_id = v_org and i.active and not i.hub_only;
    if not found then
      raise exception 'One of the items is no longer available. Reload and try again.';
    end if;
    if v_line.qty is null or v_line.qty < 1 or v_line.qty > v_set.usage_hard_max_per_line then
      raise exception 'Quantity for % must be between 1 and %.', v_item.name, v_set.usage_hard_max_per_line;
    end if;
    -- Packed bulk items: crews log pieces by default. qty_unit matching the station unit
    -- (or "unit") means whole boxes/rolls. Unpacked items ignore qty_unit.
    v_as_pieces := public._pack_size(v_item) is not null and v_item.unit is distinct from 'each'
      and not coalesce(v_line.as_unit, false);
    v_qty := public._to_pieces(v_item, v_line.qty, v_as_pieces or public._pack_size(v_item) is null);

    insert into public.stock_events (event_type, item_id, location_id, quantity, occurred_at, actor_user_id,
      batch_id, flagged, flag_reason, device_label)
    values ('usage', v_item.id, p_location_id, v_qty, v_when, v_user.id, v_batch,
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
  v_loose int;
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
      v_loose := coalesce(nullif(v_line ->> 'loose', '')::int, 0);
      if v_loose < 0 or v_loose > 100000 then raise exception 'Loose pieces for % must be 0 or more.', v_item.name; end if;
      v_count := public._to_pieces(v_item, v_count, false) + case when public._pack_size(v_item) is null then 0 else v_loose end;
      insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, expiry_date)
      values ('count', v_item.id, p_location_id, v_count, v_actor, v_batch,
        case when v_item.tracks_expiry then nullif(v_line ->> 'expiry', '')::date end);
      v_counts := v_counts + 1;
    end if;

    if jsonb_typeof(v_line -> 'need') = 'number' then
      v_need := (v_line ->> 'need')::int;
      if v_need < 0 or v_need > 100000 then raise exception 'Need for % must be 0 or more.', v_item.name; end if;
      v_need := public._to_pieces(v_item, v_need, false);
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

  perform pg_advisory_xact_lock(hashtextextended(p_to_location_id::text, 0));
  if p_client_submission_id is not null then
    select b.id into v_batch from public.batches b
    where b.organization_id = v_org and b.client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'duplicate', true); end if;
  end if;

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
    v_qty := public._to_pieces(v_item, v_qty, false);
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

  select coalesce(jsonb_agg(jsonb_build_object('item_id', s.item_id, 'name', i.name, 'on_hand', s.on_hand)), '[]'::jsonb)
  into v_negative
  from public._stock_rows(p_from_location_id) s join public.items i on i.id = s.item_id
  where s.location_id = p_from_location_id and s.item_id = any (v_items) and s.on_hand < 0;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'lines', v_lines, 'source_negative', v_negative);
end $$;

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
    v_qty := public._to_pieces(v_item, v_qty, false);
    insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, expiry_date, note)
    values ('delivery_received', v_item.id, v_loc, v_qty, v_actor, v_batch,
      case when v_item.tracks_expiry then nullif(v_line ->> 'expiry', '')::date end,
      left(coalesce(nullif(btrim(coalesce(v_line ->> 'note', '')), ''), p_note), 500));
    v_lines := v_lines + 1;
  end loop;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'lines', v_lines);
end $$;

create or replace function public.admin_set_par(p_location_id uuid, p_lines jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_line jsonb;
  v_item uuid;
  v_row public.items%rowtype;
  v_par int;
  v_set int := 0;
  v_cleared int := 0;
  v_seen uuid[] := '{}';
begin
  perform 1 from public.locations l where l.id = p_location_id and l.organization_id = v_org and l.active;
  if not found then raise exception 'That location is not available.'; end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'No PAR changes to save.';
  end if;
  if jsonb_array_length(p_lines) > 1000 then raise exception 'Too many lines (1000 max).'; end if;

  for v_line in select x from jsonb_array_elements(p_lines) x loop
    v_item := nullif(v_line ->> 'item_id', '')::uuid;
    select * into v_row from public.items i where i.id = v_item and i.organization_id = v_org;
    if not found then raise exception 'One of the items was not found. Reload and try again.'; end if;
    if v_item = any (v_seen) then raise exception 'An item is listed twice.'; end if;
    v_seen := v_seen || v_item;

    if v_line -> 'par' is null or jsonb_typeof(v_line -> 'par') = 'null' then
      delete from public.par_overrides p where p.location_id = p_location_id and p.item_id = v_item;
      if found then v_cleared := v_cleared + 1; end if;
    else
      if jsonb_typeof(v_line -> 'par') <> 'number' then raise exception 'PAR must be a whole number.'; end if;
      v_par := (v_line ->> 'par')::numeric;
      if v_par < 0 or v_par > 100000 or v_par <> (v_line ->> 'par')::numeric then
        raise exception 'PAR must be a whole number from 0 to 100000.';
      end if;
      v_par := public._to_pieces(v_row, v_par, false);
      insert into public.par_overrides (location_id, item_id, organization_id, par, updated_by, updated_at)
      values (p_location_id, v_item, v_org, v_par, v_actor, now())
      on conflict (location_id, item_id) do update
        set par = excluded.par, updated_by = excluded.updated_by, updated_at = now()
        where public.par_overrides.par is distinct from excluded.par;
      v_set := v_set + 1;
    end if;
  end loop;
  return jsonb_build_object('status', 'ok', 'set', v_set, 'cleared', v_cleared);
end $$;

create or replace function public.add_to_station(
  p_location_id uuid, p_lines jsonb, p_note text default null, p_client_submission_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_loc public.locations%rowtype;
  v_batch uuid;
  v_line jsonb;
  v_item uuid;
  v_row public.items%rowtype;
  v_qty int;
  v_sa uuid;
  v_s public.set_asides%rowtype;
  v_from text;
  v_by text;
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 300), '');
  v_ev bigint;
  v_n int := 0;
begin
  select * into v_loc from public.locations where id = p_location_id and organization_id = v_org and active;
  if not found then raise exception 'Pick a station.'; end if;
  if v_loc.type = 'hub' then raise exception 'Freehold gets stock with Receive delivery.'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Nothing to add.'; end if;
  if jsonb_array_length(p_lines) > 300 then raise exception 'Too many lines.'; end if;
  if p_client_submission_id is not null then
    select id into v_batch from public.batches where organization_id = v_org and client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('status', 'ok', 'duplicate', true, 'batch_id', v_batch); end if;
  end if;

  insert into public.batches (type, location_id, actor_user_id, client_submission_id, note, finished_at)
  values ('delivery', p_location_id, v_actor, p_client_submission_id, coalesce('Added: ' || v_note, 'Added'), now())
  returning id into v_batch;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    begin
      v_item := (v_line->>'item_id')::uuid;
      v_qty := (v_line->>'qty')::int;
      v_sa := nullif(v_line->>'set_aside_id', '')::uuid;
    exception when others then
      raise exception 'Each line needs an item and a whole number.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 100000 then raise exception 'Add 1 or more.'; end if;
    select * into v_row from public.items where id = v_item and organization_id = v_org;
    if not found then raise exception 'Unknown item.'; end if;
    if public._is_tank_item(v_item) then raise exception 'Oxygen tanks are moved with Oxygen swap.'; end if;
    v_qty := public._to_pieces(v_row, v_qty, false);

    if v_sa is not null then
      select * into v_s from public.set_asides s
      where s.id = v_sa and s.organization_id = v_org and s.closed_at is null for update;
      if not found then raise exception 'That set-aside line is no longer on the list.'; end if;
      if v_s.item_id <> v_item then raise exception 'The set-aside line is for a different item.'; end if;
      if v_qty > v_s.qty_left then
        raise exception 'Only % left from that set-aside line.', v_s.qty_left;
      end if;
      select name into v_from from public.locations where id = v_s.from_location_id;
      select display_name into v_by from public.app_users where id = v_s.set_by;
      insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
      values ('delivery_received', v_item, p_location_id, v_qty, v_actor, v_batch,
        left('Added: set aside from ' || v_from || coalesce(' by ' || v_by, '')
          || ' (' || to_char(v_s.set_at at time zone 'America/New_York', 'Mon DD') || ')'
          || coalesce('. ' || v_note, ''), 500))
      returning id into v_ev;
      update public.set_asides set qty_left = qty_left - v_qty where id = v_s.id;
      insert into public.set_aside_adds (set_aside_id, event_id, qty) values (v_s.id, v_ev, v_qty);
    else
      insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
      values ('delivery_received', v_item, p_location_id, v_qty, v_actor, v_batch,
        left('Added: other' || coalesce(' - ' || v_note, ' (no note)'), 500));
    end if;
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('status', 'ok', 'lines', v_n, 'batch_id', v_batch);
end $$;

-- Template lines stay in the station unit (boxes/rolls). Followers store pieces.
create or replace function public.admin_update_par_template(p_id uuid, p_name text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_old jsonb;
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 60 then
    raise exception 'Enter a template name of 1 to 60 characters.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'Enter at least one stock target.';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 1000 then
    raise exception 'Enter between 1 and 1000 stock targets.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) l
    where not exists (
      select 1 from public.items i
      where i.id::text = l->>'item_id' and i.organization_id = v_org and i.empty_of is null
    )
    or case when jsonb_typeof(l->'par') = 'number'
      then (l->>'par')::numeric not between 0 and 100000 or trunc((l->>'par')::numeric) <> (l->>'par')::numeric
      else true end
  ) or (select count(distinct l->>'item_id') from jsonb_array_elements(p_lines) l) <> jsonb_array_length(p_lines) then
    raise exception 'Template targets must be unique items with whole numbers from 0 to 100000.';
  end if;

  select t.lines into v_old from public.par_templates t where t.id = p_id and t.organization_id = v_org for update;
  if not found then raise exception 'That template was not found.'; end if;

  update public.par_templates set name = btrim(p_name), lines = p_lines
    where id = p_id and organization_id = v_org;

  insert into public.par_overrides (location_id, item_id, organization_id, par, updated_by, updated_at)
  select l.id, i.id, v_org, public._to_pieces(i, (n ->> 'par')::int, false), v_actor, now()
  from public.locations l
  cross join jsonb_array_elements(p_lines) n
  join public.items i on i.id = (n ->> 'item_id')::uuid and i.organization_id = v_org
  where l.par_template_id = p_id and l.organization_id = v_org and l.active
    and i.empty_of is null
    and case when l.type = 'hub' then i.supply_location_id is null else not i.hub_only end
    and not exists (select 1 from jsonb_array_elements(v_old) o
                    where o ->> 'item_id' = n ->> 'item_id' and (o ->> 'par')::numeric = (n ->> 'par')::numeric)
  on conflict (location_id, item_id) do update
    set par = excluded.par, updated_by = excluded.updated_by, updated_at = now()
    where public.par_overrides.par is distinct from excluded.par;

  delete from public.par_overrides p
  using public.locations l, jsonb_array_elements(v_old) o
  where l.par_template_id = p_id and l.organization_id = v_org and l.active
    and exists (select 1 from public.items i where i.id = (o ->> 'item_id')::uuid
      and i.organization_id = v_org and i.empty_of is null
      and case when l.type = 'hub' then i.supply_location_id is null else not i.hub_only end)
    and p.location_id = l.id and p.item_id = (o ->> 'item_id')::uuid
    and not exists (select 1 from jsonb_array_elements(p_lines) n where n ->> 'item_id' = o ->> 'item_id');

  return p_id;
exception when unique_violation then
  raise exception 'A template with that name already exists.';
end $$;
