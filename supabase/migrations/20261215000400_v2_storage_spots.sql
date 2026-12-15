-- Storage spots (owner + supervisors, Dec 15, 2026). Freehold supervisors count by where
-- things sit ("Front Closet: Child Restraints, AED pads, AEDs, T-Pod Binder, Masimo...")
-- as well as by category. A spot belongs to one location; an item sits in at most one spot
-- per location. Counts are still saved per item, so switching between "by category" and
-- "by storage spot" never loses or double-counts anything. Items in no spot are listed
-- under "Not in a spot yet" on the count page.
-- Supervisors and up (walkthrough.write) can set spots up; every change is audited.

create table public.storage_spots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  location_id uuid not null references public.locations (id),
  name text not null check (char_length(name) between 1 and 60),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create unique index storage_spots_loc_name on public.storage_spots (location_id, lower(name));

create table public.storage_spot_items (
  location_id uuid not null references public.locations (id),
  item_id uuid not null references public.items (id),
  spot_id uuid not null references public.storage_spots (id) on delete cascade,
  organization_id uuid not null default public.default_org() references public.organizations (id),
  sort_order int not null default 0,
  primary key (location_id, item_id)
);
create index storage_spot_items_spot on public.storage_spot_items (spot_id);

alter table public.storage_spots enable row level security;
alter table public.storage_spot_items enable row level security;
revoke all on public.storage_spots, public.storage_spot_items from public, anon, authenticated;
grant select on public.storage_spots, public.storage_spot_items to authenticated;
create policy storage_spots_read on public.storage_spots for select to authenticated
  using (organization_id = public.current_org() and public.has_permission('stock.read_all'));
create policy storage_spot_items_read on public.storage_spot_items for select to authenticated
  using (organization_id = public.current_org() and public.has_permission('stock.read_all'));

create trigger audit_storage_spots after insert or update or delete on public.storage_spots
  for each row execute function public.audit_config_change();
create trigger audit_storage_spot_items after insert or update or delete on public.storage_spot_items
  for each row execute function public.audit_config_change();

-- Spots for one location, in walking order, each with its items in shelf order.
create or replace function public.storage_layout(p_location_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_permission('stock.read_all') then
    raise exception 'You do not have access to stock levels.' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id, 'name', s.name, 'sort_order', s.sort_order,
      'item_ids', coalesce((select jsonb_agg(si.item_id order by si.sort_order, si.item_id)
        from public.storage_spot_items si where si.spot_id = s.id), '[]'::jsonb))
      order by s.sort_order, s.name)
    from public.storage_spots s
    where s.location_id = p_location_id and s.organization_id = public.current_org()
  ), '[]'::jsonb);
end $$;
revoke all on function public.storage_layout(uuid) from public, anon, authenticated;
grant execute on function public.storage_layout(uuid) to authenticated;

-- Add or rename a spot, or move it (p_sort_order). New spots go last.
create or replace function public.save_storage_spot(p_id uuid, p_location_id uuid, p_name text, p_sort_order int default null)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if char_length(v_name) not between 1 and 60 then raise exception 'Give the spot a name of 1 to 60 characters.'; end if;
  if p_id is null then
    perform 1 from public.locations l where l.id = p_location_id and l.organization_id = v_org and l.active;
    if not found then raise exception 'That location is not available.'; end if;
    insert into public.storage_spots (organization_id, location_id, name, sort_order)
    values (v_org, p_location_id, v_name, coalesce(p_sort_order,
      (select coalesce(max(s.sort_order), 0) + 10 from public.storage_spots s where s.location_id = p_location_id)))
    returning id into v_id;
  else
    update public.storage_spots s set name = v_name, sort_order = coalesce(p_sort_order, s.sort_order)
    where s.id = p_id and s.organization_id = v_org
    returning id into v_id;
    if v_id is null then raise exception 'That spot was not found.'; end if;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'There is already a spot called % here.', v_name;
end $$;
revoke all on function public.save_storage_spot(uuid, uuid, text, int) from public, anon, authenticated;
grant execute on function public.save_storage_spot(uuid, uuid, text, int) to authenticated;

-- Delete a spot. Its items are not deleted: they go back to "Not in a spot yet".
create or replace function public.delete_storage_spot(p_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_n int;
begin
  select count(*) into v_n from public.storage_spot_items si where si.spot_id = p_id;
  delete from public.storage_spots s where s.id = p_id and s.organization_id = public.current_org();
  if not found then raise exception 'That spot was not found.'; end if;
  return jsonb_build_object('status', 'ok', 'unplaced', v_n, 'actor', v_actor);
end $$;
revoke all on function public.delete_storage_spot(uuid) from public, anon, authenticated;
grant execute on function public.delete_storage_spot(uuid) to authenticated;

-- Set exactly which items are in a spot, in shelf order. Listed items move here from any
-- other spot at the same location; items no longer listed go back to "Not in a spot yet".
create or replace function public.set_storage_spot_items(p_spot_id uuid, p_item_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_spot public.storage_spots%rowtype;
  v_ids uuid[] := coalesce(p_item_ids, '{}');
begin
  select * into v_spot from public.storage_spots s where s.id = p_spot_id and s.organization_id = v_org;
  if not found then raise exception 'That spot was not found.'; end if;
  if cardinality(v_ids) > 1000 then raise exception 'Too many items (1000 max).'; end if;
  if (select count(distinct x) from unnest(v_ids) x) <> cardinality(v_ids) then raise exception 'An item is listed twice.'; end if;
  if exists (select 1 from unnest(v_ids) x where not exists (
      select 1 from public.items i where i.id = x and i.organization_id = v_org)) then
    raise exception 'One of the items was not found. Reload and try again.';
  end if;

  delete from public.storage_spot_items si where si.spot_id = v_spot.id and not (si.item_id = any (v_ids));
  insert into public.storage_spot_items (location_id, item_id, spot_id, organization_id, sort_order)
  select v_spot.location_id, x.id, v_spot.id, v_org, x.n * 10
  from unnest(v_ids) with ordinality as x(id, n)
  on conflict (location_id, item_id) do update
    set spot_id = excluded.spot_id, sort_order = excluded.sort_order
    where public.storage_spot_items.spot_id is distinct from excluded.spot_id
       or public.storage_spot_items.sort_order is distinct from excluded.sort_order;
  return jsonb_build_object('status', 'ok', 'items', cardinality(v_ids), 'actor', v_actor);
end $$;
revoke all on function public.set_storage_spot_items(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.set_storage_spot_items(uuid, uuid[]) to authenticated;
