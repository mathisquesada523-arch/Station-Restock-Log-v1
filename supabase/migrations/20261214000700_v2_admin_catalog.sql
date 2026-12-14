-- Restock v2: owner requests of Dec 14, 2026.
-- 1. West region: Station 12 is the main. Station 11 IS the hub ("Station 11 / Freehold").
--    The hub stays out of the EMT station list and is hidden from FTOs.
-- 2. Categories become a table (admins add, rename, delete; renames flow to every item).
-- 3. Admin functions for the supplies list and PAR per station.
-- 4. station_needs(): what each station needs (PAR minus on hand, or an open request).
-- 5. receive_delivery keeps a per-line note (the cases x boxes x each maths).

-- ---------------------------------------------------------------- 1. stations
do $$
declare
  v_org uuid := public.default_org();
  v_old uuid;
  v_hub uuid;
  v_12 uuid;
begin
  select l.id into v_hub from public.locations l where l.organization_id = v_org and l.type = 'hub' and l.active;
  select l.id into v_old from public.locations l where l.organization_id = v_org and l.station_number = 11 and l.type <> 'hub';
  select l.id into v_12 from public.locations l where l.organization_id = v_org and l.station_number = 12;

  if v_old is not null then
    -- Free the number and the "one active main per region" slot first.
    update public.locations set active = false, station_number = null, name = 'Station 11 (merged into hub)'
    where id = v_old;
  end if;

  if v_12 is not null then
    update public.locations set type = 'main', parent_location_id = null, unconfirmed = false where id = v_12;
  end if;
  update public.locations set parent_location_id = v_12 where parent_location_id = v_old and id <> v_12;

  if v_hub is not null then
    update public.locations set station_number = 11, name = 'Station 11 / Freehold', unconfirmed = false
    where id = v_hub;
  end if;

  -- Old Station 11 row: delete it if nothing points at it, otherwise leave it inactive.
  if v_old is not null
     and not exists (select 1 from public.stock_events e where e.location_id = v_old or e.from_location_id = v_old)
     and not exists (select 1 from public.batches b where b.location_id = v_old or b.from_location_id = v_old)
     and not exists (select 1 from public.needs n where n.location_id = v_old)
     and not exists (select 1 from public.par_overrides p where p.location_id = v_old)
     and not exists (select 1 from public.app_users u where u.home_location_id = v_old)
     and not exists (select 1 from public.locations l where l.parent_location_id = v_old) then
    delete from public.locations where id = v_old;
  end if;
end $$;

-- FTOs (and anyone without stock.read_all) no longer see the hub row.
drop policy "rostered users read locations" on public.locations;
create policy "rostered users read locations" on public.locations for select to authenticated
  using (organization_id = public.current_org()
    and (type <> 'hub' or public.has_permission('stock.read_all')));

-- ---------------------------------------------------------------- 2. categories
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  name text not null check (char_length(name) between 1 and 60),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);
create unique index categories_name_ci on public.categories (organization_id, lower(name));

insert into public.categories (organization_id, name, sort_order)
select i.organization_id, i.category, (row_number() over (partition by i.organization_id order by min(i.sort_order)))::int * 10
from public.items i
group by i.organization_id, i.category;

-- Renaming a category renames it on every item at once.
alter table public.items add constraint items_category_fk
  foreign key (organization_id, category) references public.categories (organization_id, name) on update cascade;

alter table public.categories enable row level security;
revoke all on public.categories from anon, authenticated;
grant select on public.categories to authenticated;
create policy "rostered users read categories" on public.categories for select to authenticated
  using (organization_id = public.current_org());

create trigger audit_categories after insert or update or delete on public.categories
  for each row execute function public.audit_config_change();

-- EMT picker follows the admin's category order.
create or replace function public.public_items()
returns table (id uuid, name text, category text, pack_note text, sort_order int)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.category, i.pack_note, i.sort_order
  from public.items i
  left join public.categories c on c.organization_id = i.organization_id and c.name = i.category
  where i.active and i.organization_id = public.default_org()
  order by c.sort_order nulls last, i.category, i.sort_order, i.name
$$;

-- ---------------------------------------------------------------- 3. admin: supplies
create or replace function public.admin_save_category(p_id uuid, p_name text, p_sort_order int default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if char_length(v_name) not between 1 and 60 then
    raise exception 'Category name must be 1 to 60 characters.';
  end if;
  if p_sort_order is not null and p_sort_order not between 0 and 1000000 then
    raise exception 'Sort order is out of range.';
  end if;
  if exists (select 1 from public.categories c
             where c.organization_id = v_org and lower(c.name) = lower(v_name) and c.id is distinct from p_id) then
    raise exception 'There is already a category called %.', v_name;
  end if;

  if p_id is null then
    insert into public.categories (organization_id, name, sort_order)
    values (v_org, v_name, coalesce(p_sort_order,
      (select coalesce(max(c.sort_order), 0) + 10 from public.categories c where c.organization_id = v_org)))
    returning id into v_id;
  else
    update public.categories c set name = v_name, sort_order = coalesce(p_sort_order, c.sort_order)
    where c.id = p_id and c.organization_id = v_org
    returning c.id into v_id;
    if v_id is null then raise exception 'That category was not found.'; end if;
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_id, 'actor', v_actor);
end $$;

-- Delete a category. If it still holds items, they move to p_move_to first.
create or replace function public.admin_delete_category(p_id uuid, p_move_to uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_src public.categories%rowtype;
  v_dst public.categories%rowtype;
  v_n int;
begin
  select * into v_src from public.categories c where c.id = p_id and c.organization_id = v_org;
  if not found then raise exception 'That category was not found.'; end if;
  select count(*) into v_n from public.items i where i.organization_id = v_org and i.category = v_src.name;
  if v_n > 0 then
    if p_move_to is null then
      raise exception '% still has % item(s). Pick a category to move them to.', v_src.name, v_n;
    end if;
    select * into v_dst from public.categories c where c.id = p_move_to and c.organization_id = v_org;
    if not found or v_dst.id = v_src.id then raise exception 'Pick a different category to move the items to.'; end if;
    update public.items i set category = v_dst.name where i.organization_id = v_org and i.category = v_src.name;
  end if;
  delete from public.categories c where c.id = v_src.id;
  return jsonb_build_object('status', 'ok', 'moved', v_n, 'actor', v_actor);
end $$;

-- Add or edit one item. p_item: id (to edit), name, category_id, pack_note, unit,
-- tracks_expiry, par_per_ambulance, main_station_buffer, active. Missing keys keep the old value.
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
  v_par := case when p_item ? 'par_per_ambulance' then coalesce((p_item ->> 'par_per_ambulance')::numeric, 0)
                else coalesce(v_old.par_per_ambulance, 0) end;
  v_buf := case when p_item ? 'main_station_buffer' then coalesce((p_item ->> 'main_station_buffer')::numeric, 0)
                else coalesce(v_old.main_station_buffer, 0) end;
  if v_par < 0 or v_par > 100000 or v_buf < 0 or v_buf > 100000 then
    raise exception 'PAR numbers must be between 0 and 100000.';
  end if;

  if v_id is null then
    insert into public.items (organization_id, name, category, pack_note, unit, tracks_expiry,
      par_per_ambulance, main_station_buffer, active, sort_order)
    values (v_org, v_name, v_cat, v_pack, v_unit, v_expiry, v_par, v_buf, v_active,
      (select coalesce(max(i.sort_order), 0) + 10 from public.items i where i.organization_id = v_org and i.category = v_cat))
    returning id into v_id;
  else
    update public.items i set name = v_name, category = v_cat, pack_note = v_pack, unit = v_unit,
      tracks_expiry = v_expiry, par_per_ambulance = v_par, main_station_buffer = v_buf, active = v_active,
      sort_order = case when i.category = v_cat then i.sort_order else
        (select coalesce(max(x.sort_order), 0) + 10 from public.items x where x.organization_id = v_org and x.category = v_cat) end
    where i.id = v_id;
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_id, 'actor', v_actor);
end $$;

create or replace function public.admin_move_items(p_item_ids uuid[], p_category_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_cat text;
  v_n int;
begin
  if p_item_ids is null or cardinality(p_item_ids) = 0 then raise exception 'Pick at least one item.'; end if;
  if cardinality(p_item_ids) > 500 then raise exception 'Too many items at once (500 max).'; end if;
  select c.name into v_cat from public.categories c where c.id = p_category_id and c.organization_id = v_org;
  if v_cat is null then raise exception 'Pick a category.'; end if;
  update public.items i set category = v_cat,
    sort_order = (select coalesce(max(x.sort_order), 0) from public.items x where x.organization_id = v_org and x.category = v_cat)
      + 10 * (array_position(p_item_ids, i.id))
  where i.organization_id = v_org and i.id = any (p_item_ids) and i.category <> v_cat;
  get diagnostics v_n = row_count;
  return jsonb_build_object('status', 'ok', 'moved', v_n, 'actor', v_actor);
end $$;

-- Remove an item for good. Only possible when it has no stock history; otherwise deactivate it.
create or replace function public.admin_delete_item(p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
begin
  perform 1 from public.items i where i.id = p_id and i.organization_id = v_org;
  if not found then raise exception 'That item was not found.'; end if;
  if exists (select 1 from public.stock_events e where e.item_id = p_id)
     or exists (select 1 from public.needs n where n.item_id = p_id) then
    raise exception 'This item has stock history, so it cannot be removed. Deactivate it instead.';
  end if;
  delete from public.par_overrides p where p.item_id = p_id;
  delete from public.items i where i.id = p_id;
  return jsonb_build_object('status', 'ok', 'actor', v_actor);
end $$;

-- PAR per item at one station. Lines: [{item_id, par}] where par null = back to the default.
create or replace function public.admin_set_par(p_location_id uuid, p_lines jsonb)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_line jsonb;
  v_item uuid;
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
    perform 1 from public.items i where i.id = v_item and i.organization_id = v_org;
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

-- ---------------------------------------------------------------- 4. needs by station
-- One row per station item that needs something: PAR minus on hand (when PAR is set),
-- or what is still open from a walkthrough request, whichever is larger.
-- Items below zero (used since the last count) are included so a supervisor sees them.
create or replace function public.station_needs()
returns table (
  location_id uuid, location_name text, location_type public.location_type, station_number int,
  location_sort int, region_name text, region_sort int,
  item_id uuid, item_name text, category text, category_sort int, item_sort int, pack_note text,
  on_hand int, par int, par_set boolean, shortfall int, requested int, needed int, check_flag boolean
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('stock.read_all') then
    raise exception 'You do not have access to station needs.' using errcode = '42501';
  end if;
  return query
  with req as (
    select n.location_id as loc, n.item_id as item,
      sum(greatest(n.quantity_needed - coalesce((select sum(e.quantity) from public.stock_events e
        where e.need_id = n.id and not e.is_void
          and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)), 0), 0))::int as qty
    from public.needs n
    where n.cancelled_at is null and n.organization_id = public.current_org()
    group by n.location_id, n.item_id
  ),
  base as (
    select l.id as lid, l.name as lname, l.type as ltype, l.station_number as lnum, l.sort_order as lsort,
      r.name as rname, r.sort_order as rsort,
      i.id as iid, i.name as iname, i.category as icat, c.sort_order as csort, i.sort_order as isort, i.pack_note as ipack,
      coalesce(s.on_hand, 0)::int as oh, p.par as ppar, p.par_set as pset,
      case when p.par_set then greatest(p.par - coalesce(s.on_hand, 0)::int, 0) else 0 end as short,
      coalesce(q.qty, 0) as rq
    from public._par_table(null) p
    join public.locations l on l.id = p.location_id
    join public.items i on i.id = p.item_id
    left join public.categories c on c.organization_id = i.organization_id and c.name = i.category
    left join public.regions r on r.id = l.region_id
    left join public._stock_rows(null) s on s.location_id = p.location_id and s.item_id = p.item_id
    left join req q on q.loc = p.location_id and q.item = p.item_id
    where l.type <> 'hub' and l.organization_id = public.current_org()
  )
  select b.lid, b.lname, b.ltype, b.lnum, b.lsort, b.rname, b.rsort,
    b.iid, b.iname, b.icat, b.csort, b.isort, b.ipack,
    b.oh, b.ppar, b.pset, b.short, b.rq, greatest(b.short, b.rq), b.oh < 0
  from base b
  where greatest(b.short, b.rq) > 0 or b.oh < 0
  order by b.rsort nulls last, b.lsort, b.lnum, b.csort nulls last, b.icat, b.isort, b.iname;
end $$;

-- ---------------------------------------------------------------- 5. deliveries keep the maths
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
      case when v_item.tracks_expiry then nullif(v_line ->> 'expiry', '')::date end,
      left(coalesce(nullif(btrim(coalesce(v_line ->> 'note', '')), ''), p_note), 500));
    v_lines := v_lines + 1;
  end loop;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'lines', v_lines);
end $$;

-- ---------------------------------------------------------------- grants
revoke execute on function
  public.admin_save_category(uuid, text, int), public.admin_delete_category(uuid, uuid),
  public.admin_save_item(jsonb), public.admin_move_items(uuid[], uuid), public.admin_delete_item(uuid),
  public.admin_set_par(uuid, jsonb), public.station_needs()
  from public, anon;
grant execute on function
  public.admin_save_category(uuid, text, int), public.admin_delete_category(uuid, uuid),
  public.admin_save_item(jsonb), public.admin_move_items(uuid[], uuid), public.admin_delete_item(uuid),
  public.admin_set_par(uuid, jsonb), public.station_needs()
  to authenticated;
