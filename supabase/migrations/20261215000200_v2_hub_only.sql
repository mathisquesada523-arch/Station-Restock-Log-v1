-- "Freehold only" items (owner request, Dec 15, 2026). Some supplies are kept and counted
-- only at the Freehold hub (jump bags, extrication tools, spare regulators...). A Freehold-only
-- item stays active: it shows at Freehold (count, PAR, receiving, templates) but not in the
-- crew log or on station stock, counts, PAR and needs.
-- Default false, so nothing changes until an admin marks items.

alter table public.items add column hub_only boolean not null default false;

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
    where l.active and i.active and not i.hub_only and l.type <> 'hub'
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

create or replace function public.public_items()
returns table (id uuid, name text, category text, pack_note text, sort_order int)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.category, i.pack_note, i.sort_order
  from public.items i
  left join public.categories c on c.organization_id = i.organization_id and c.name = i.category
  where i.active and not i.hub_only and i.organization_id = public.default_org()
  order by c.sort_order nulls last, i.category, i.sort_order, i.name
$$;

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
    where i.id = v_line.item_id and i.organization_id = v_org and i.active and not i.hub_only;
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

  if v_id is null then
    insert into public.items (organization_id, name, category, pack_note, unit, tracks_expiry,
      par_per_ambulance, main_station_buffer, active, hub_only, sort_order)
    values (v_org, v_name, v_cat, v_pack, v_unit, v_expiry, v_par, v_buf, v_active, v_hub_only,
      (select coalesce(max(i.sort_order), 0) + 10 from public.items i where i.organization_id = v_org and i.category = v_cat))
    returning id into v_id;
  else
    update public.items i set name = v_name, category = v_cat, pack_note = v_pack, unit = v_unit,
      tracks_expiry = v_expiry, par_per_ambulance = v_par, main_station_buffer = v_buf, active = v_active, hub_only = v_hub_only,
      sort_order = case when i.category = v_cat then i.sort_order else
        (select coalesce(max(x.sort_order), 0) + 10 from public.items x where x.organization_id = v_org and x.category = v_cat) end
    where i.id = v_id;
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_id, 'actor', v_actor);
end $$;

-- Mark or unmark several items at once (Supplies > select > Freehold only).
create or replace function public.admin_set_items_hub_only(p_item_ids uuid[], p_hub_only boolean)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_n int;
begin
  if p_item_ids is null or cardinality(p_item_ids) = 0 then raise exception 'Select at least one item.'; end if;
  update public.items i set hub_only = coalesce(p_hub_only, false)
  where i.id = any (p_item_ids) and i.organization_id = public.current_org()
    and i.hub_only is distinct from coalesce(p_hub_only, false);
  get diagnostics v_n = row_count;
  return jsonb_build_object('status', 'ok', 'changed', v_n, 'actor', v_actor);
end $$;
revoke all on function public.admin_set_items_hub_only(uuid[], boolean) from public, anon, authenticated;
grant execute on function public.admin_set_items_hub_only(uuid[], boolean) to authenticated;
