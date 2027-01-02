-- NOT APPLIED: owner approved building on demo/preview Jan 2 2027; apply to demo first, live only after owner yes.
-- Pack conversion can treat current stored numbers as single pieces (factor 1).
-- Unit, pack fields, and conversion happen in one call.
-- Deliveries may send exact pieces when a supplier box is not the saved pack size.
-- case_size is the usual case count in station units. It only prefills Receive.
-- Pieces in one box are stored as units_per_box, with pieces_per_unit left empty.
-- Formula PAR (par_per_ambulance, main_station_buffer) stays in station units.
-- Those two fields are not divided: _par_table rounds the formula up before multiplying by pack size,
-- so dividing them would change the piece count. The conversion result says they were left as entered.

create or replace function public.stock_events_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' and current_setting('restock.admin_delete', true) = 'on' then
    return old;
  end if;
  if tg_op = 'UPDATE' and current_setting('restock.pack_convert', true) = 'on'
     and new.pack_size_at_event is distinct from old.pack_size_at_event
     and new.id is not distinct from old.id
     and new.organization_id is not distinct from old.organization_id
     and new.event_type is not distinct from old.event_type
     and new.item_id is not distinct from old.item_id
     and new.location_id is not distinct from old.location_id
     and new.from_location_id is not distinct from old.from_location_id
     and new.quantity is not distinct from old.quantity
     and new.occurred_at is not distinct from old.occurred_at
     and new.recorded_at is not distinct from old.recorded_at
     and new.actor_user_id is not distinct from old.actor_user_id
     and new.batch_id is not distinct from old.batch_id
     and new.need_id is not distinct from old.need_id
     and new.corrects_event_id is not distinct from old.corrects_event_id
     and new.is_void is not distinct from old.is_void
     and new.expiry_date is not distinct from old.expiry_date
     and new.flagged is not distinct from old.flagged
     and new.flag_reason is not distinct from old.flag_reason
     and new.note is not distinct from old.note
     and new.device_label is not distinct from old.device_label then
    return new;
  end if;
  raise exception 'Stock history cannot be edited or deleted. Record a correction instead.'
    using errcode = 'P0001';
end $$;

alter table public.items
  add column if not exists case_size int;

alter table public.items
  drop constraint if exists items_case_size_check;
alter table public.items
  add constraint items_case_size_check check (case_size is null or case_size between 1 and 100000);

drop function if exists public.admin_convert_item_pack(uuid, int, int);
drop function if exists public.admin_convert_item_pack(uuid, int, int, boolean, text);

create function public.admin_convert_item_pack(
  p_item_id uuid,
  p_units_per_box int,
  p_pieces_per_unit int,
  p_current_numbers_are_pieces boolean default false,
  p_unit text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_item public.items%rowtype;
  v_old bigint;
  v_new bigint;
  v_loc record;
  v_need record;
  v_hand bigint;
  v_next bigint;
  v_remain bigint;
  v_bad text := '';
  v_unit text;
  v_note text := null;
begin
  select * into v_item from public.items where id = p_item_id and organization_id = v_org for update;
  if not found then raise exception 'That item was not found.'; end if;

  v_unit := lower(btrim(coalesce(p_unit, v_item.unit, 'each')));
  if v_unit = '' then v_unit := 'each'; end if;

  if p_units_per_box is not distinct from v_item.units_per_box
     and p_pieces_per_unit is not distinct from v_item.pieces_per_unit
     and v_unit is not distinct from v_item.unit then
    return jsonb_build_object('status', 'ok', 'id', p_item_id, 'unchanged', true);
  end if;

  if v_unit = 'each' and (p_units_per_box is not null or p_pieces_per_unit is not null) then
    raise exception 'Pack fields are only for items counted in a box, roll, or other pack unit.';
  end if;
  if p_units_per_box is not null and (p_units_per_box < 1 or p_units_per_box > 100000) then
    raise exception 'Units per box must be a whole number from 1 to 100000.';
  end if;
  if p_pieces_per_unit is not null and (p_pieces_per_unit < 1 or p_pieces_per_unit > 100000) then
    raise exception 'Items per unit must be a whole number from 1 to 100000.';
  end if;

  -- Singles path: stored numbers are already pieces, so the scale factor is 1.
  -- Boxes path: stored numbers are in the old station unit (or old pack size).
  if p_units_per_box is null and p_pieces_per_unit is null then
    v_new := 1;
  else
    v_new := greatest(coalesce(p_units_per_box, 1), 1)::bigint * greatest(coalesce(p_pieces_per_unit, 1), 1)::bigint;
  end if;
  if p_current_numbers_are_pieces then
    if coalesce(public._pack_size(v_item), 1) > 1 or v_new <= 1 then
      raise exception 'Single-piece conversion is only for items that are not packed yet, and only when adding a pack size.';
    end if;
    v_old := 1;
  else
    v_old := coalesce(public._pack_size(v_item), 1);
  end if;
  if v_new > 100000 then raise exception 'Pieces in one station unit must be 100000 or less.'; end if;

  if not p_current_numbers_are_pieces then
    if exists (
      select 1 from public.par_overrides
      where item_id = p_item_id and ((par::bigint * v_new) % v_old <> 0 or abs(par::bigint * v_new / v_old) > 2147483647)
    ) then v_bad := v_bad || ' PAR'; end if;
    if exists (
      select 1 from public.set_asides
      where item_id = p_item_id and closed_at is null
        and (((qty::bigint * v_new) % v_old <> 0 or abs(qty::bigint * v_new / v_old) > 2147483647)
          or ((qty_left::bigint * v_new) % v_old <> 0 or abs(qty_left::bigint * v_new / v_old) > 2147483647))
    ) then v_bad := v_bad || ' set-aside'; end if;

    for v_need in
      select n.id, n.quantity_needed,
        coalesce((select sum(e.quantity) from public.stock_events e
          where e.need_id = n.id and not e.is_void
            and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)), 0) as filled
      from public.needs n
      where n.item_id = p_item_id and n.cancelled_at is null
    loop
      v_remain := v_need.quantity_needed - v_need.filled;
      if v_remain > 0 and ((v_remain * v_new) % v_old <> 0 or abs(v_remain * v_new / v_old) > 2147483647) then
        v_bad := v_bad || ' open need';
        exit;
      end if;
    end loop;

    for v_loc in select id, name from public.locations where organization_id = v_org loop
      select on_hand into v_hand from public._stock_rows(v_loc.id) where item_id = p_item_id;
      if v_hand is null then continue; end if;
      if (v_hand * v_new) % v_old <> 0 or abs(v_hand * v_new / v_old) > 2147483647 then
        v_bad := v_bad || ' on-hand at ' || v_loc.name;
      end if;
    end loop;
    if v_bad <> '' then
      raise exception 'Recount before converting:% .', v_bad;
    end if;

    update public.par_overrides set par = (par::bigint * v_new / v_old)::int, updated_by = v_actor, updated_at = now()
      where item_id = p_item_id;
    update public.set_asides set qty = (qty::bigint * v_new / v_old)::int, qty_left = (qty_left::bigint * v_new / v_old)::int
      where item_id = p_item_id and closed_at is null;

    for v_need in
      select n.*,
        coalesce((select sum(e.quantity) from public.stock_events e
          where e.need_id = n.id and not e.is_void
            and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)), 0) as filled
      from public.needs n
      where n.item_id = p_item_id and n.cancelled_at is null
    loop
      v_remain := greatest(v_need.quantity_needed - v_need.filled, 0);
      update public.needs set cancelled_at = now(), cancelled_by = v_actor, cancel_reason = 'Pack conversion'
        where id = v_need.id;
      if v_remain > 0 then
        insert into public.needs (location_id, item_id, quantity_needed, source, created_by)
        values (v_need.location_id, p_item_id, (v_remain * v_new / v_old)::int, v_need.source, v_actor);
      end if;
    end loop;
  end if;

  if p_current_numbers_are_pieces and (coalesce(v_item.par_per_ambulance, 0) > 0 or coalesce(v_item.main_station_buffer, 0) > 0) then
    v_note := 'Formula PAR was left as entered. It is counted in station units and multiplied by the new pack size.';
  end if;

  update public.items
    set unit = v_unit, units_per_box = p_units_per_box, pieces_per_unit = p_pieces_per_unit
    where id = p_item_id;

  -- Old rows were saved before pack size existed. Mark them as pieces so Activity
  -- and last restock read 200 pads as 2 boxes, not 200 boxes.
  if p_current_numbers_are_pieces then
    perform set_config('restock.pack_convert', 'on', true);
    update public.stock_events
      set pack_size_at_event = v_new::int
      where item_id = p_item_id and pack_size_at_event is null;
    perform set_config('restock.pack_convert', 'off', true);
  end if;

  if not p_current_numbers_are_pieces then
    for v_loc in select id from public.locations where organization_id = v_org loop
      select on_hand into v_hand from public._stock_rows(v_loc.id) where item_id = p_item_id;
      if v_hand is null then continue; end if;
      v_next := v_hand * v_new / v_old;
      if v_next <> v_hand then
        insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, note, pack_size_at_event)
        values ('adjustment', p_item_id, v_loc.id, (v_next - v_hand)::int, v_actor, 'Pack conversion',
          case when p_units_per_box is null and p_pieces_per_unit is null then null else v_new::int end);
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'status', 'ok', 'id', p_item_id, 'from', v_old, 'to', v_new,
    'pieces', p_current_numbers_are_pieces, 'formula_note', v_note
  );
end $$;

revoke all on function public.admin_convert_item_pack(uuid, int, int, boolean, text) from public, anon, authenticated;
grant execute on function public.admin_convert_item_pack(uuid, int, int, boolean, text) to authenticated;

-- One save: unit, pack fields, and number conversion commit or roll back together.
drop function if exists public.admin_save_packed_supply(jsonb, uuid, text[], boolean);

create function public.admin_save_packed_supply(
  p_item jsonb, p_source uuid, p_aliases text[], p_current_numbers_are_pieces boolean default false
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p_item->>'id', '')::uuid;
  v_units int := nullif(p_item->>'units_per_box', '')::int;
  v_pieces int := nullif(p_item->>'pieces_per_unit', '')::int;
  v_unit text := lower(btrim(coalesce(p_item->>'unit', 'each')));
  v_conv jsonb;
  v_saved jsonb;
begin
  perform public._require_permission('admin.manage');
  if v_id is null then
    return public.admin_save_supply(p_item, p_source, p_aliases);
  end if;
  v_conv := public.admin_convert_item_pack(v_id, v_units, v_pieces, p_current_numbers_are_pieces, v_unit);
  v_saved := public.admin_save_supply(p_item, p_source, p_aliases);
  return v_saved || jsonb_build_object('conversion', v_conv);
end $$;

revoke all on function public.admin_save_packed_supply(jsonb, uuid, text[], boolean) from public, anon, authenticated;
grant execute on function public.admin_save_packed_supply(jsonb, uuid, text[], boolean) to authenticated;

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
    if v_line ? 'pieces' and jsonb_typeof(v_line -> 'pieces') <> 'null' then
      v_qty := (v_line ->> 'pieces')::int;
      if v_qty is null or v_qty < 1 or v_qty > 1000000 then
        raise exception 'Piece quantity for % must be 1 or more.', v_item.name;
      end if;
    else
      v_qty := (v_line ->> 'qty')::int;
      if v_qty is null or v_qty < 1 or v_qty > 1000000 then
        raise exception 'Quantity for % must be 1 or more.', v_item.name;
      end if;
      v_qty := public._to_pieces(v_item, v_qty, false);
    end if;
    insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, expiry_date, note)
    values ('delivery_received', v_item.id, v_loc, v_qty, v_actor, v_batch,
      case when v_item.tracks_expiry then nullif(v_line ->> 'expiry', '')::date end,
      left(coalesce(nullif(btrim(coalesce(v_line ->> 'note', '')), ''), p_note), 500));
    v_lines := v_lines + 1;
  end loop;

  return jsonb_build_object('status', 'ok', 'batch_id', v_batch, 'lines', v_lines);
end $$;

revoke all on function public.receive_delivery(jsonb, text, text, uuid) from public, anon, authenticated;
grant execute on function public.receive_delivery(jsonb, text, text, uuid) to authenticated;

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
  v_case int;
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
  if p_item ? 'case_size' then
    v_case := nullif(p_item ->> 'case_size', '')::int;
  else
    v_case := v_old.case_size;
  end if;
  if v_units is not null and (v_units < 1 or v_units > 100000) then
    raise exception 'Pieces in one box must be a whole number from 1 to 100000.';
  end if;
  if v_pieces is not null and (v_pieces < 1 or v_pieces > 100000) then
    raise exception 'Items per unit must be a whole number from 1 to 100000.';
  end if;
  if v_case is not null and (v_case < 1 or v_case > 100000) then
    raise exception 'Case size must be a whole number from 1 to 100000.';
  end if;
  if v_unit = 'each' and (v_units is not null or v_pieces is not null) then
    raise exception 'Pack fields are only for items counted in a box, roll, or other pack unit.';
  end if;
  if v_units is not null or v_pieces is not null then
    if (greatest(coalesce(v_units, 1), 1)::bigint * greatest(coalesce(v_pieces, 1), 1)::bigint) > 100000 then
      raise exception 'Pieces in one station unit must be 100000 or less.';
    end if;
  end if;
  if v_id is not null and (v_units is distinct from v_old.units_per_box or v_pieces is distinct from v_old.pieces_per_unit) then
    if exists (select 1 from public.stock_events e where e.item_id = v_id and not e.is_void)
       or exists (select 1 from public.par_overrides p where p.item_id = v_id)
       or exists (select 1 from public.needs n where n.item_id = v_id and n.cancelled_at is null)
       or exists (select 1 from public.set_asides s where s.item_id = v_id and s.closed_at is null) then
      raise exception 'This item has history. Convert the pack so stored numbers stay in the same meaning, then recount if needed.';
    end if;
  end if;

  if v_id is null then
    insert into public.items (organization_id, name, category, pack_note, unit, tracks_expiry,
      par_per_ambulance, main_station_buffer, active, hub_only, tank_size, empty_of,
      units_per_box, pieces_per_unit, case_size, sort_order)
    values (v_org, v_name, v_cat, v_pack, v_unit, v_expiry, v_par, v_buf, v_active, v_hub_only, v_tank, v_empty_of,
      v_units, v_pieces, v_case,
      (select coalesce(max(i.sort_order), 0) + 10 from public.items i where i.organization_id = v_org and i.category = v_cat))
    returning id into v_id;
  else
    update public.items i set name = v_name, category = v_cat, pack_note = v_pack, unit = v_unit,
      tracks_expiry = v_expiry, par_per_ambulance = v_par, main_station_buffer = v_buf, active = v_active, hub_only = v_hub_only,
      tank_size = v_tank, empty_of = v_empty_of, units_per_box = v_units, pieces_per_unit = v_pieces, case_size = v_case,
      sort_order = case when i.category = v_cat then i.sort_order else
        (select coalesce(max(x.sort_order), 0) + 10 from public.items x where x.organization_id = v_org and x.category = v_cat) end
    where i.id = v_id;
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_id, 'actor', v_actor);
end $$;
