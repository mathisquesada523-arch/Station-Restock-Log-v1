-- NOT APPLIED
-- MOG (Mobile Oxygen Generator): supervisors refill D bottles in-house. Vendor swap stays.
-- One fill at a time: start PSI, end PSI, optional note. Date/time and who filled are server-side.
-- Expired hydro is blocked. End PSI must be above start and within 0-3000. End below 1800 is allowed.
-- The bottle becomes full at the MOG station. Tank counts follow the bottle, like a move or vendor swap.
-- Reversing the fill's stock line in Activity puts the bottle back if it has not moved since.

alter table public.oxygen_bottle_moves drop constraint if exists oxygen_bottle_moves_kind_check;
alter table public.oxygen_bottle_moves
  add constraint oxygen_bottle_moves_kind_check
  check (kind in ('seen', 'move', 'crew', 'vendor_out', 'vendor_back', 'mog_fill'));

create table public.oxygen_bottle_fills (
  id bigint generated always as identity primary key,
  organization_id uuid not null default public.default_org() references public.organizations (id),
  bottle_id uuid not null references public.oxygen_bottles (id),
  location_id uuid not null references public.locations (id),
  start_psi int not null check (start_psi >= 0 and start_psi <= 3000),
  end_psi int not null check (end_psi >= 0 and end_psi <= 3000),
  note text check (note is null or char_length(note) <= 300),
  filled_by uuid references public.app_users (id),
  filled_at timestamptz not null default now(),
  batch_id uuid references public.batches (id),
  check (end_psi > start_psi)
);
create index oxygen_bottle_fills_at on public.oxygen_bottle_fills (organization_id, filled_at desc, id desc);
create index oxygen_bottle_fills_bottle on public.oxygen_bottle_fills (bottle_id, filled_at desc);

alter table public.oxygen_bottle_fills enable row level security;
revoke all on public.oxygen_bottle_fills from public, anon, authenticated;

-- Fill one D bottle on the MOG. Supervisors and admins only (walkthrough.write).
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

  v_b := public._bottle_find(p_number, 'D');
  if v_b.size <> 'D' then
    raise exception 'The MOG fills D bottles for now.';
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
    where i.organization_id = v_org and i.tank_size = 'D' and i.empty_of is null and i.active limit 1;
  select i.id into v_empty from public.items i
    where i.organization_id = v_org and i.tank_size = 'D' and i.empty_of is not null and i.active limit 1;

  -- Tank counts: empty at a station loses one empty; a full already at this station (top-off) stays;
  -- a full at another station moves; unknown / truck / vendor adds one full here.
  if v_from_status = 'empty' and v_from_loc is not null and v_empty is not null then
    insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, note)
    values ('adjustment', v_empty, v_from_loc, -1, v_actor, v_batch, left('MOG fill (empty): ' || v_b.number, 500));
  end if;

  if v_from_status = 'full' and v_from_loc is not distinct from p_location_id then
    null; -- top-off: tank counts stay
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

-- Fill history, newest first. Supervisors and admins. p_before is the filled_at of the last row already shown.
create or replace function public.mog_fills(
  p_limit int default 50, p_before timestamptz default null, p_number text default null
) returns table (
  id bigint, filled_at timestamptz, number text, start_psi int, end_psi int,
  location_id uuid, location_name text, filled_by_name text, note text
) language plpgsql stable security definer set search_path = '' as $$
declare
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 50));
  v_num text;
begin
  if not public.has_permission('walkthrough.write') then
    raise exception 'You do not have access to do this.' using errcode = '42501';
  end if;
  if nullif(btrim(coalesce(p_number, '')), '') is not null then
    v_num := public._bottle_number(p_number, 'D');
    if v_num is null then
      return;
    end if;
  end if;
  return query
  select f.id, f.filled_at, b.number, f.start_psi, f.end_psi, f.location_id, l.name, u.display_name, f.note
  from public.oxygen_bottle_fills f
  join public.oxygen_bottles b on b.id = f.bottle_id
  left join public.locations l on l.id = f.location_id
  left join public.app_users u on u.id = f.filled_by
  where f.organization_id = public.current_org()
    and (p_before is null or f.filled_at < p_before)
    and (v_num is null or b.number = v_num)
  order by f.filled_at desc, f.id desc
  limit v_limit;
end $$;

-- Same as 20261221002200, plus MOG fills: reversing the full-tank line puts the bottle back
-- and restores an empty that this fill removed, if the bottle has not moved since.
create or replace function public.void_event(p_event_id bigint, p_reason text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('events.void');
  v_org uuid := public.current_org();
  v_e public.stock_events%rowtype;
  v_batch uuid;
  v_new bigint;
  m public.oxygen_bottle_moves%rowtype;
  v_restored int := 0;
  v_kept int := 0;
  v_empty uuid;
  v_adj public.stock_events%rowtype;
begin
  if p_reason is null or char_length(btrim(p_reason)) < 3 then
    raise exception 'Say briefly why this entry is being voided.';
  end if;
  select * into v_e from public.stock_events e where e.id = p_event_id and e.organization_id = v_org for update;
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

  -- A crew usage line covers both full and empty bottles of its size.
  -- A transfer line covers only one size, destination and fill state.
  for m in
    select h.* from public.oxygen_bottle_moves h
    join public.oxygen_bottles b on b.id = h.bottle_id
    join public.items i on i.id = v_e.item_id and i.tank_size = b.size
    where h.organization_id = v_org and h.batch_id = v_e.batch_id and (
      (v_e.event_type = 'usage' and h.kind = 'crew')
      or (v_e.event_type = 'transfer' and h.kind = 'move' and h.to_location_id = v_e.location_id
          and h.to_status = case when i.empty_of is null then 'full' else 'empty' end)
      or (v_e.event_type = 'delivery_received' and h.kind = 'vendor_back')
      or (h.kind = 'mog_fill' and i.empty_of is null and (
            (v_e.event_type = 'delivery_received' and h.to_location_id = v_e.location_id)
            or (v_e.event_type = 'transfer' and h.to_location_id = v_e.location_id and h.to_status = 'full'))))
    order by b.id, h.id for update of b
  loop
    if exists (select 1 from public.oxygen_bottle_moves later
               where later.bottle_id = m.bottle_id and later.id > m.id) then
      v_kept := v_kept + 1;
    else
      perform public._bottle_set(m.bottle_id, m.from_status, m.from_location_id, v_actor,
        'seen', v_batch, 'Reversed: ' || btrim(p_reason));
      v_restored := v_restored + 1;
      if m.kind = 'mog_fill' and m.from_status = 'empty' and m.from_location_id is not null then
        select i.id into v_empty from public.items i
          where i.organization_id = v_org and i.tank_size = (
            select b.size from public.oxygen_bottles b where b.id = m.bottle_id
          ) and i.empty_of is not null and i.active limit 1;
        if v_empty is not null then
          for v_adj in
            select e.* from public.stock_events e
            where e.batch_id = v_e.batch_id and e.event_type = 'adjustment' and e.item_id = v_empty
              and e.location_id = m.from_location_id and e.quantity < 0 and not e.is_void
              and not exists (select 1 from public.stock_events v where v.corrects_event_id = e.id and v.is_void)
          loop
            insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id,
              batch_id, corrects_event_id, is_void, note)
            values ('adjustment', v_adj.item_id, v_adj.location_id, -v_adj.quantity, v_actor,
              v_batch, v_adj.id, true, left(btrim(p_reason), 500));
          end loop;
        end if;
      end if;
    end if;
  end loop;
  return jsonb_build_object('status', 'ok', 'void_event_id', v_new,
    'bottles_back', v_restored, 'bottles_kept', v_kept);
end $$;

revoke all on function public.mog_fill(text, uuid, int, int, text) from public, anon, authenticated;
grant execute on function public.mog_fill(text, uuid, int, int, text) to authenticated;
revoke all on function public.mog_fills(int, timestamptz, text) from public, anon, authenticated;
grant execute on function public.mog_fills(int, timestamptz, text) to authenticated;
revoke all on function public.void_event(bigint, text) from public, anon, authenticated;
grant execute on function public.void_event(bigint, text) to authenticated;

notify pgrst, 'reload schema';
