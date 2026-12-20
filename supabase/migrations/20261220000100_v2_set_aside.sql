-- Set aside + Add (owner, Dec 20, 2026).
-- Count only to PAR: extras found at a station are taken out and "set aside". The count
-- saves what stays on the shelf; the extras wait on a Set aside list (who, from where, when).
-- Add (any station): stock goes up, with where it came from:
--   set aside from a station -> the set-aside line is used up (partly or fully)
--   other / not sure        -> stock just goes up, with a note
-- (Freehold = the normal Restock screen, unchanged.)
-- An Add is saved as a delivery_received line at the station with a note starting "Added",
-- so Activity shows it and Reverse works; reversing (or deleting) an Add puts the amount
-- back on the Set aside list. Supervisors, admins and FTOs (report.submit) can do both.

create table public.set_asides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  from_location_id uuid not null references public.locations (id),
  item_id uuid not null references public.items (id),
  qty int not null check (qty between 1 and 100000),
  qty_left int not null check (qty_left >= 0),
  set_by uuid references public.app_users (id),
  set_at timestamptz not null default now(),
  client_submission_id text check (client_submission_id is null or char_length(client_submission_id) between 8 and 80),
  closed_at timestamptz,
  closed_by uuid references public.app_users (id),
  close_reason text check (close_reason is null or char_length(close_reason) <= 300),
  check (qty_left <= qty),
  unique (organization_id, client_submission_id, item_id)
);
create index set_asides_open on public.set_asides (organization_id, set_at desc) where qty_left > 0 and closed_at is null;

create table public.set_aside_adds (
  id bigint generated always as identity primary key,
  set_aside_id uuid not null references public.set_asides (id),
  event_id bigint not null unique references public.stock_events (id) on delete cascade,
  qty int not null check (qty > 0)
);

alter table public.set_asides enable row level security;
alter table public.set_aside_adds enable row level security;
revoke all on public.set_asides from public, anon, authenticated;
revoke all on public.set_aside_adds from public, anon, authenticated;

-- An Add link removed (the Add was reversed or deleted): the amount goes back on the list.
create or replace function public._set_aside_add_gone()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.set_asides s set qty_left = least(s.qty, s.qty_left + old.qty) where s.id = old.set_aside_id;
  return old;
end $$;
create trigger set_aside_adds_gone after delete on public.set_aside_adds
  for each row execute function public._set_aside_add_gone();

create or replace function public._set_aside_on_void()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.is_void and new.corrects_event_id is not null then
    delete from public.set_aside_adds a where a.event_id = new.corrects_event_id;
  end if;
  return new;
end $$;
create trigger stock_events_set_aside_void after insert on public.stock_events
  for each row execute function public._set_aside_on_void();

-- Oxygen tanks have their own screens (Oxygen swap); they are never set aside or added here.
create or replace function public._is_tank_item(p_item uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.items i where i.id = p_item and i.empty_of is not null)
      or exists (select 1 from public.items i where i.empty_of = p_item);
$$;

-- Lines: [{item_id, qty}] taken out at p_location_id. Saved after the count that left the
-- shelf at the lower number. Sending the same submission again changes nothing.
create or replace function public.record_set_aside(
  p_location_id uuid, p_lines jsonb, p_client_submission_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('report.submit');
  v_org uuid := public.current_org();
  v_line jsonb;
  v_item uuid;
  v_qty int;
  v_n int := 0;
begin
  if not exists (select 1 from public.locations where id = p_location_id and organization_id = v_org and active) then
    raise exception 'Pick a station.';
  end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Nothing to set aside.';
  end if;
  if jsonb_array_length(p_lines) > 300 then raise exception 'Too many lines.'; end if;
  for v_line in select * from jsonb_array_elements(p_lines) loop
    begin
      v_item := (v_line->>'item_id')::uuid;
      v_qty := (v_line->>'qty')::int;
    exception when others then
      raise exception 'Each line needs an item and a whole number.';
    end;
    if v_qty is null or v_qty < 1 or v_qty > 100000 then raise exception 'Set aside 1 or more.'; end if;
    if not exists (select 1 from public.items where id = v_item and organization_id = v_org) then
      raise exception 'Unknown item.';
    end if;
    if public._is_tank_item(v_item) then raise exception 'Oxygen tanks are moved with Oxygen swap, not set aside.'; end if;
    insert into public.set_asides (from_location_id, item_id, qty, qty_left, set_by, client_submission_id)
    values (p_location_id, v_item, v_qty, v_qty, v_actor, p_client_submission_id)
    on conflict (organization_id, client_submission_id, item_id) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return jsonb_build_object('status', 'ok', 'set_aside', v_n);
end $$;

-- What is waiting to be added somewhere (oldest first).
create or replace function public.set_aside_list()
returns table (
  id uuid, from_location_id uuid, from_location_name text, item_id uuid, item_name text,
  qty int, qty_left int, set_by_name text, set_by_me boolean, set_at timestamptz
) language sql stable security definer set search_path = '' as $$
  select s.id, s.from_location_id, l.name, s.item_id, i.name, s.qty, s.qty_left,
    u.display_name, s.set_by = public._require_permission('report.submit'), s.set_at
  from public.set_asides s
  join public.locations l on l.id = s.from_location_id
  join public.items i on i.id = s.item_id
  left join public.app_users u on u.id = s.set_by
  where s.organization_id = public.current_org() and s.qty_left > 0 and s.closed_at is null
  order by s.set_at, l.name, i.name;
$$;

-- Take something off the list without adding it anywhere (no stock change).
create or replace function public.close_set_aside(p_id uuid, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('report.submit');
begin
  update public.set_asides s set closed_at = now(), closed_by = v_actor,
    close_reason = coalesce(nullif(left(btrim(p_reason), 300), ''), 'Removed from the list')
  where s.id = p_id and s.organization_id = public.current_org() and s.closed_at is null;
  if not found then raise exception 'That set-aside line was not found.'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

-- Add items to a station. Lines: [{item_id, qty, set_aside_id?}].
-- With set_aside_id the line uses up that set-aside amount (same item, not more than is left).
-- Without it the note says where the items came from ("Other: ...").
create or replace function public.add_to_station(
  p_location_id uuid, p_lines jsonb, p_note text default null, p_client_submission_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('report.submit');
  v_org uuid := public.current_org();
  v_loc public.locations%rowtype;
  v_batch uuid;
  v_line jsonb;
  v_item uuid;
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
    if not exists (select 1 from public.items where id = v_item and organization_id = v_org) then
      raise exception 'Unknown item.';
    end if;
    if public._is_tank_item(v_item) then raise exception 'Oxygen tanks are moved with Oxygen swap.'; end if;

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

revoke all on function public._set_aside_add_gone() from public, anon, authenticated;
revoke all on function public._set_aside_on_void() from public, anon, authenticated;
revoke all on function public._is_tank_item(uuid) from public, anon, authenticated;
revoke all on function public.record_set_aside(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.record_set_aside(uuid, jsonb, text) to authenticated;
revoke all on function public.set_aside_list() from public, anon, authenticated;
grant execute on function public.set_aside_list() to authenticated;
revoke all on function public.close_set_aside(uuid, text) from public, anon, authenticated;
grant execute on function public.close_set_aside(uuid, text) to authenticated;
revoke all on function public.add_to_station(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.add_to_station(uuid, jsonb, text, text) to authenticated;
