-- EOM: End of Month checklist (owner, Dec 19, 2026). Plan: docs/eom-plan.md.
-- Every ambulance (SO-##) and every unit kit (MS###, Event #) is checked once a month,
-- usually the 25th-27th, in six pieces:
--   kit pieces:     oxygen_bag (25th Day), jump_bag (25th Night)
--   vehicle pieces: driver_ext (26th Day), driver_int (26th Night),
--                   passenger_ext (27th Day), passenger_int (27th Night)
-- Crews send pieces with their badge (no sign-in), like logging supplies.
-- Key dates (month/year) are kept per vehicle or kit per month.
-- Supervisors/admins edit the roster, mark a month Reviewed and close supervisor items.

create table public.eom_vehicles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  label text not null check (char_length(label) between 1 and 30),
  in_service boolean not null default true,
  active boolean not null default true,
  note text check (note is null or char_length(note) <= 200),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (organization_id, label)
);

create table public.eom_kits (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  label text not null check (char_length(label) between 1 and 30),
  home_location_id uuid references public.locations (id),
  is_spare boolean not null default false,
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (organization_id, label)
);

create table public.eom_checks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  month date not null check (extract(day from month) = 1),
  piece text not null check (piece in ('oxygen_bag', 'jump_bag', 'driver_ext', 'driver_int', 'passenger_ext', 'passenger_int')),
  vehicle_id uuid references public.eom_vehicles (id),
  kit_id uuid references public.eom_kits (id),
  user_id uuid not null references public.app_users (id),
  badge text not null,
  submitted_at timestamptz not null default now(),
  sections jsonb not null default '[]'::jsonb check (jsonb_typeof(sections) = 'array'),
  all_ok boolean not null default true,
  note text check (note is null or char_length(note) <= 1000),
  client_submission_id text not null check (char_length(client_submission_id) between 8 and 80),
  device_label text check (device_label is null or char_length(device_label) <= 300),
  unique (organization_id, client_submission_id),
  check (case when piece in ('oxygen_bag', 'jump_bag') then kit_id is not null else vehicle_id is not null end)
);
create index eom_checks_month on public.eom_checks (organization_id, month);

create table public.eom_findings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  check_id uuid not null references public.eom_checks (id) on delete cascade,
  month date not null,
  vehicle_id uuid references public.eom_vehicles (id),
  kit_id uuid references public.eom_kits (id),
  item text not null check (char_length(item) between 1 and 120),
  item_id uuid references public.items (id),
  qty int not null default 1 check (qty between 1 and 50),
  exp_month date check (exp_month is null or extract(day from exp_month) = 1),
  replaced boolean not null default false,
  from_location_id uuid references public.locations (id),
  needs_supervisor boolean not null default false,
  batch_id uuid references public.batches (id),
  resolved_by uuid references public.app_users (id),
  resolved_at timestamptz
);
create index eom_findings_month on public.eom_findings (organization_id, month);

create table public.eom_dates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  month date not null check (extract(day from month) = 1),
  vehicle_id uuid references public.eom_vehicles (id),
  kit_id uuid references public.eom_kits (id),
  key text not null check (key in ('registration', 'inspection', 'insurance_card', 'ob_kit',
    'narcan', 'epi_adult', 'epi_pedi', 'albuterol', 'leave_behind', 'aed_pads_1', 'aed_pads_2', 'aed_pads_3')),
  value_month date check (value_month is null or extract(day from value_month) = 1),
  value_bool boolean,
  set_by uuid references public.app_users (id),
  set_at timestamptz not null default now(),
  check ((vehicle_id is null) <> (kit_id is null))
);
create unique index eom_dates_one on public.eom_dates (organization_id, month, coalesce(vehicle_id, kit_id), key);

create table public.eom_reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  month date not null,
  vehicle_id uuid references public.eom_vehicles (id),
  kit_id uuid references public.eom_kits (id),
  reviewed_by uuid not null references public.app_users (id),
  reviewed_at timestamptz not null default now(),
  check ((vehicle_id is null) <> (kit_id is null))
);
create unique index eom_reviews_one on public.eom_reviews (organization_id, month, coalesce(vehicle_id, kit_id));

-- Functions only: no table policies, no grants.
alter table public.eom_vehicles enable row level security;
alter table public.eom_kits enable row level security;
alter table public.eom_checks enable row level security;
alter table public.eom_findings enable row level security;
alter table public.eom_dates enable row level security;
alter table public.eom_reviews enable row level security;
revoke all on public.eom_vehicles, public.eom_kits, public.eom_checks, public.eom_findings,
  public.eom_dates, public.eom_reviews from public, anon, authenticated;

-- Seed: SO-50..SO-87 plus event trucks SO-90/91; the owner's unit kit labels.
insert into public.eom_vehicles (label, sort_order)
  select 'SO-' || n, n from generate_series(50, 87) n
  union all select 'SO-90', 90 union all select 'SO-91', 91;

insert into public.eom_kits (label, home_location_id, is_spare, sort_order)
select k.label,
  (select l.id from public.locations l
     where l.organization_id = public.default_org() and l.active
       and k.label ~ '^MS[0-9]{3}$' and l.station_number = substring(k.label from 3 for 2)::int
     limit 1),
  k.spare, k.ord
from (values
  ('Event 1', false, 1), ('Event 2', false, 2),
  ('MS111', false, 111), ('MS121', false, 121), ('MS122', false, 122), ('MS123', false, 123), ('MS124', true, 124),
  ('MS211', false, 211), ('MS213', false, 213), ('MS221', false, 221), ('MS222', false, 222),
  ('MS231', false, 231), ('MS233', false, 233),
  ('MS311', false, 311), ('MS312', false, 312), ('MS313', true, 313), ('MS321', false, 321), ('MS322', false, 322),
  ('MS329', false, 329), ('MS341', false, 341), ('MS342', false, 342), ('MS351', false, 351),
  ('MS411', false, 411), ('MS412', false, 412), ('MS421', false, 421), ('MS422', true, 422)
) as k(label, spare, ord);

-- This month (agency time zone), as the 1st of the month.
create or replace function public._eom_month(p_at timestamptz default now())
returns date language sql stable set search_path = '' as $$
  select date_trunc('month', p_at at time zone coalesce(
    (select s.timezone from public.app_settings s where s.organization_id = public.default_org()),
    'America/New_York'))::date
$$;

-- 'YYYY-MM' (or null/'') -> 1st of that month. Bad text -> error.
create or replace function public._eom_parse_month(p text)
returns date language plpgsql immutable set search_path = '' as $$
begin
  if p is null or btrim(p) = '' then return null; end if;
  if p !~ '^\d{4}-(0[1-9]|1[0-2])$' then raise exception 'Dates are month and year, like 2027-03.'; end if;
  if left(p, 4)::int not between 2000 and 2100 then raise exception 'That year looks wrong.'; end if;
  return (p || '-01')::date;
end $$;

-- Everything the EOM tab shows, for one month. Anyone may read it (crews have no sign-in);
-- names and notes only for signed-in staff.
create or replace function public.eom_board(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid := public.default_org();
  v_staff boolean := public.has_permission('logs.read_all') or public.has_permission('walkthrough.write');
  v_month date := coalesce(date_trunc('month', p_month)::date, public._eom_month());
  v_tz text;
begin
  select timezone into v_tz from public.app_settings where organization_id = v_org;
  return jsonb_build_object(
    'month', v_month,
    'current_month', public._eom_month(),
    'timezone', coalesce(v_tz, 'America/New_York'),
    'staff', v_staff,
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'in_service', v.in_service,
        'active', v.active, 'note', v.note) order by v.sort_order, v.label)
      from public.eom_vehicles v where v.organization_id = v_org and (v.active or v_staff)), '[]'::jsonb),
    'kits', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'is_spare', k.is_spare,
        'active', k.active, 'home_location_id', k.home_location_id,
        'home_name', case when l.name = 'Station 11 / Freehold' then 'Freehold' else l.name end) order by k.sort_order, k.label)
      from public.eom_kits k left join public.locations l on l.id = k.home_location_id
      where k.organization_id = v_org and (k.active or v_staff)), '[]'::jsonb),
    'checks', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'piece', c.piece, 'vehicle_id', c.vehicle_id,
        'kit_id', c.kit_id, 'submitted_at', c.submitted_at, 'badge', c.badge, 'all_ok', c.all_ok,
        'name', case when v_staff then u.display_name end,
        'note', case when v_staff then c.note end,
        'sections', case when v_staff then c.sections end) order by c.submitted_at)
      from public.eom_checks c join public.app_users u on u.id = c.user_id
      where c.organization_id = v_org and c.month = v_month), '[]'::jsonb),
    -- Latest value of each key date up to the end of this month (and whether it was set this month).
    'dates', coalesce((select jsonb_agg(jsonb_build_object('vehicle_id', d.vehicle_id, 'kit_id', d.kit_id, 'key', d.key,
        'value_month', d.value_month, 'value_bool', d.value_bool, 'this_month', d.month = v_month, 'set_at', d.set_at))
      from (select distinct on (coalesce(x.vehicle_id, x.kit_id), x.key) x.*
            from public.eom_dates x where x.organization_id = v_org and x.month <= v_month
            order by coalesce(x.vehicle_id, x.kit_id), x.key, x.month desc, x.set_at desc) d), '[]'::jsonb),
    'findings', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'check_id', f.check_id, 'vehicle_id', f.vehicle_id,
        'kit_id', f.kit_id, 'item', f.item, 'qty', f.qty, 'exp_month', f.exp_month, 'replaced', f.replaced,
        'from_location_id', f.from_location_id,
        'from_name', case when fl.name = 'Station 11 / Freehold' then 'Freehold' else fl.name end,
        'needs_supervisor', f.needs_supervisor, 'resolved_at', f.resolved_at,
        'resolved_by_name', case when v_staff then ru.display_name end) order by f.exp_month nulls last, f.item)
      from public.eom_findings f
      left join public.locations fl on fl.id = f.from_location_id
      left join public.app_users ru on ru.id = f.resolved_by
      where f.organization_id = v_org and f.month = v_month), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('vehicle_id', r.vehicle_id, 'kit_id', r.kit_id,
        'reviewed_at', r.reviewed_at, 'name', case when v_staff then u.display_name end))
      from public.eom_reviews r join public.app_users u on u.id = r.reviewed_by
      where r.organization_id = v_org and r.month = v_month), '[]'::jsonb)
  );
end $$;

-- A crew member (badge, no sign-in) sends one piece.
--   p_sections: [{key, ok}]  p_findings: [{item, item_id?, qty?, exp:'YYYY-MM'?, replaced, from_location_id?, needs_supervisor}]
--   p_dates:    [{key, month:'YYYY-MM'|null, present?}]  (key dates for the vehicle/kit picked)
-- A replacement taken from a station for a Supplies item is logged as use at that station.
create or replace function public.submit_eom_check(
  p_badge text, p_piece text, p_vehicle_id uuid, p_kit_id uuid,
  p_sections jsonb, p_findings jsonb default '[]'::jsonb, p_dates jsonb default '[]'::jsonb,
  p_note text default null, p_client_submission_id text default null, p_device_label text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := public.default_org();
  v_month date := public._eom_month();
  v_user public.app_users%rowtype;
  v_badge text := left(btrim(coalesce(p_badge, '')), 20);
  v_device text := nullif(left(btrim(coalesce(p_device_label, '')), 300), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_kit_piece boolean := p_piece in ('oxygen_bag', 'jump_bag');
  v_id uuid;
  v_x jsonb;
  v_ok boolean := true;
  v_sections jsonb := '[]'::jsonb;
  v_keys text[] := '{}';
  v_key text;
  v_item_id uuid;
  v_from uuid;
  v_replaced boolean;
  v_sup boolean;
  v_qty int;
  v_batch uuid;
  v_n int;
  v_findings int := 0;
  v_used int := 0;
  v_dates int := 0;
  v_vehicle_keys text[] := array['registration', 'inspection', 'insurance_card', 'ob_kit'];
  v_kit_keys text[] := array['narcan', 'epi_adult', 'epi_pedi', 'albuterol', 'leave_behind', 'aed_pads_1', 'aed_pads_2', 'aed_pads_3'];
begin
  if p_client_submission_id is null or char_length(p_client_submission_id) not between 8 and 80 then
    raise exception 'Missing submission id. Reload the page and try again.';
  end if;
  select id into v_id from public.eom_checks where organization_id = v_org and client_submission_id = p_client_submission_id;
  if found then return jsonb_build_object('id', v_id, 'duplicate', true); end if;

  select * into v_user from public.app_users u where u.organization_id = v_org and u.badge = v_badge and u.active;
  if not found then
    raise exception 'Badge % is not on the active roster. Check the number or ask a supervisor.', v_badge;
  end if;

  if p_piece is null or p_piece not in ('oxygen_bag', 'jump_bag', 'driver_ext', 'driver_int', 'passenger_ext', 'passenger_int') then
    raise exception 'Pick what you checked.';
  end if;
  if p_vehicle_id is null and p_kit_id is null then raise exception 'Pick a vehicle or a unit kit.'; end if;
  if v_kit_piece and p_kit_id is null then raise exception 'The oxygen bag and jump bag belong to a unit kit. Pick the kit.'; end if;
  if not v_kit_piece and p_vehicle_id is null then raise exception 'This part is on the vehicle. Pick the vehicle.'; end if;
  if p_vehicle_id is not null and not exists (select 1 from public.eom_vehicles where id = p_vehicle_id and organization_id = v_org and active) then
    raise exception 'That vehicle is not on the list. Reload and try again.';
  end if;
  if p_kit_id is not null and not exists (select 1 from public.eom_kits where id = p_kit_id and organization_id = v_org and active) then
    raise exception 'That unit kit is not on the list. Reload and try again.';
  end if;

  -- Rate limit (shared guard table with crew logging; own name and a higher cap).
  select count(*) into v_n from public.submission_guard g
    where g.fn = 'submit_eom' and g.badge = v_badge and g.created_at > now() - interval '1 hour';
  if v_n >= 60 then raise exception 'Too many checks for badge % in the last hour. Ask a supervisor.', v_badge; end if;
  insert into public.submission_guard (fn, badge, device_label) values ('submit_eom', v_badge, v_device);

  -- Sections: every one answered, All good (ok true) or Found something (ok false).
  if p_sections is null or jsonb_typeof(p_sections) <> 'array' or jsonb_array_length(p_sections) = 0 then
    raise exception 'Answer every section.';
  end if;
  if jsonb_array_length(p_sections) > 40 then raise exception 'Too many sections.'; end if;
  for v_x in select x from jsonb_array_elements(p_sections) x loop
    v_key := left(btrim(coalesce(v_x ->> 'key', '')), 60);
    if v_key = '' or jsonb_typeof(v_x -> 'ok') <> 'boolean' then raise exception 'Answer every section.'; end if;
    if v_key = any (v_keys) then raise exception 'A section is listed twice.'; end if;
    v_keys := v_keys || v_key;
    if not (v_x ->> 'ok')::boolean then v_ok := false; end if;
    v_sections := v_sections || jsonb_build_array(jsonb_build_object('key', v_key, 'ok', (v_x ->> 'ok')::boolean));
  end loop;

  if p_findings is null or jsonb_typeof(p_findings) <> 'array' then p_findings := '[]'::jsonb; end if;
  if jsonb_array_length(p_findings) > 40 then raise exception 'Too many items found in one check.'; end if;
  if p_dates is null or jsonb_typeof(p_dates) <> 'array' then p_dates := '[]'::jsonb; end if;
  if jsonb_array_length(p_dates) > 20 then raise exception 'Too many dates.'; end if;

  insert into public.eom_checks (organization_id, month, piece, vehicle_id, kit_id, user_id, badge, sections, all_ok,
      note, client_submission_id, device_label)
    values (v_org, v_month, p_piece, p_vehicle_id, p_kit_id, v_user.id, v_badge, v_sections,
      v_ok and jsonb_array_length(p_findings) = 0, left(v_note, 1000), p_client_submission_id, v_device)
    returning id into v_id;

  for v_x in select x from jsonb_array_elements(p_findings) x loop
    if char_length(btrim(coalesce(v_x ->> 'item', ''))) not between 1 and 120 then
      raise exception 'Name each item you found.';
    end if;
    v_item_id := nullif(v_x ->> 'item_id', '')::uuid;
    if v_item_id is not null and not exists (select 1 from public.items where id = v_item_id and organization_id = v_org and active) then
      raise exception 'An item you picked is no longer in Supplies. Reload and try again.';
    end if;
    v_qty := coalesce(nullif(v_x ->> 'qty', '')::int, 1);
    if v_qty not between 1 and 50 then raise exception 'How many must be 1 to 50.'; end if;
    v_replaced := coalesce((v_x ->> 'replaced')::boolean, false);
    v_sup := coalesce((v_x ->> 'needs_supervisor')::boolean, false);
    v_from := nullif(v_x ->> 'from_location_id', '')::uuid;
    if v_sup then v_replaced := false; v_from := null; end if;
    if v_replaced and v_from is null then raise exception 'Say where the replacement came from.'; end if;
    if v_from is not null and not exists (select 1 from public.locations where id = v_from and organization_id = v_org and active) then
      raise exception 'Pick a station for the replacement.';
    end if;
    v_batch := null;
    if v_replaced and v_item_id is not null then
      insert into public.batches (type, location_id, actor_user_id, client_submission_id, device_label, finished_at, note)
        values ('usage', v_from, v_user.id, 'eom-' || v_id::text || '-' || v_findings, v_device, now(),
          'EOM replacement')
        returning id into v_batch;
      insert into public.stock_events (event_type, item_id, location_id, quantity, actor_user_id, batch_id, device_label, note)
        values ('usage', v_item_id, v_from, v_qty, v_user.id, v_batch, v_device, 'EOM replacement');
      v_used := v_used + 1;
    end if;
    insert into public.eom_findings (organization_id, check_id, month, vehicle_id, kit_id, item, item_id, qty, exp_month,
        replaced, from_location_id, needs_supervisor, batch_id)
      values (v_org, v_id, v_month, p_vehicle_id, p_kit_id, left(btrim(v_x ->> 'item'), 120), v_item_id, v_qty,
        public._eom_parse_month(v_x ->> 'exp'), v_replaced, v_from, v_sup, v_batch);
    v_findings := v_findings + 1;
  end loop;

  v_keys := '{}';
  for v_x in select x from jsonb_array_elements(p_dates) x loop
    v_key := v_x ->> 'key';
    if v_key = any (v_keys) then raise exception 'A date is listed twice.'; end if;
    v_keys := v_keys || v_key;
    if v_key = any (v_vehicle_keys) then
      if p_vehicle_id is null then raise exception 'Vehicle dates need a vehicle.'; end if;
    elsif v_key = any (v_kit_keys) then
      if p_kit_id is null then raise exception 'Unit kit dates need a unit kit.'; end if;
    else
      raise exception 'Unknown date.';
    end if;
    insert into public.eom_dates as d (organization_id, month, vehicle_id, kit_id, key, value_month, value_bool, set_by, set_at)
      values (v_org, v_month,
        case when v_key = any (v_vehicle_keys) then p_vehicle_id end,
        case when v_key = any (v_kit_keys) then p_kit_id end,
        v_key,
        case when v_key = 'insurance_card' then null else public._eom_parse_month(v_x ->> 'month') end,
        case when v_key = 'insurance_card' then (v_x ->> 'present')::boolean end,
        v_user.id, now())
      on conflict (organization_id, month, coalesce(vehicle_id, kit_id), key)
      do update set value_month = excluded.value_month, value_bool = excluded.value_bool, set_by = excluded.set_by, set_at = now();
    v_dates := v_dates + 1;
  end loop;

  return jsonb_build_object('id', v_id, 'duplicate', false, 'findings', v_findings, 'used', v_used,
    'dates', v_dates, 'name', v_user.display_name, 'month', v_month);
end $$;

-- Roster (supervisors and admins). p_id null = add.
create or replace function public.eom_save_vehicle(p_id uuid, p_label text, p_in_service boolean default true,
  p_active boolean default true, p_note text default null)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_label text := upper(regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g'));
  v_id uuid;
begin
  if char_length(v_label) not between 1 and 30 then raise exception 'Type the vehicle number, like SO-62.'; end if;
  if exists (select 1 from public.eom_vehicles where organization_id = v_org and upper(label) = v_label and id is distinct from p_id) then
    raise exception '% is already on the list.', v_label;
  end if;
  if p_id is null then
    insert into public.eom_vehicles (organization_id, label, in_service, active, note, sort_order)
      values (v_org, v_label, coalesce(p_in_service, true), coalesce(p_active, true),
        left(nullif(btrim(coalesce(p_note, '')), ''), 200),
        coalesce(nullif(regexp_replace(v_label, '\D', '', 'g'), '')::int, 999))
      returning id into v_id;
  else
    update public.eom_vehicles set label = v_label, in_service = coalesce(p_in_service, true),
      active = coalesce(p_active, true), note = left(nullif(btrim(coalesce(p_note, '')), ''), 200)
      where id = p_id and organization_id = v_org returning id into v_id;
    if v_id is null then raise exception 'Vehicle not found.'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.eom_save_kit(p_id uuid, p_label text, p_home_location_id uuid default null,
  p_is_spare boolean default false, p_active boolean default true)
returns uuid language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_label text := regexp_replace(btrim(coalesce(p_label, '')), '\s+', ' ', 'g');
  v_id uuid;
begin
  if v_label ~* '^ms\s*\d+$' then v_label := 'MS' || regexp_replace(v_label, '\D', '', 'g'); end if;
  if char_length(v_label) not between 1 and 30 then raise exception 'Type the unit, like MS321 or Event 3.'; end if;
  if exists (select 1 from public.eom_kits where organization_id = v_org and upper(label) = upper(v_label) and id is distinct from p_id) then
    raise exception '% is already on the list.', v_label;
  end if;
  if p_home_location_id is not null and not exists (
      select 1 from public.locations where id = p_home_location_id and organization_id = v_org and active) then
    raise exception 'Pick a station.';
  end if;
  if p_id is null then
    insert into public.eom_kits (organization_id, label, home_location_id, is_spare, active, sort_order)
      values (v_org, v_label, p_home_location_id, coalesce(p_is_spare, false), coalesce(p_active, true),
        coalesce(nullif(regexp_replace(v_label, '\D', '', 'g'), '')::int, 999))
      returning id into v_id;
  else
    update public.eom_kits set label = v_label, home_location_id = p_home_location_id,
      is_spare = coalesce(p_is_spare, false), active = coalesce(p_active, true)
      where id = p_id and organization_id = v_org returning id into v_id;
    if v_id is null then raise exception 'Unit kit not found.'; end if;
  end if;
  return v_id;
end $$;

-- Receiving supervisor: mark (or unmark) a vehicle's or kit's month as reviewed.
create or replace function public.eom_set_review(p_month date, p_vehicle_id uuid, p_kit_id uuid, p_reviewed boolean)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_month date := date_trunc('month', p_month)::date;
begin
  if (p_vehicle_id is null) = (p_kit_id is null) then raise exception 'Pick one vehicle or one kit.'; end if;
  delete from public.eom_reviews where organization_id = v_org and month = v_month
    and coalesce(vehicle_id, kit_id) = coalesce(p_vehicle_id, p_kit_id);
  if p_reviewed then
    insert into public.eom_reviews (organization_id, month, vehicle_id, kit_id, reviewed_by)
      values (v_org, v_month, p_vehicle_id, p_kit_id, v_actor);
  end if;
end $$;

-- Supervisor took care of an item (e.g. a locked med replaced).
create or replace function public.eom_resolve_finding(p_id uuid, p_resolved boolean default true)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
begin
  update public.eom_findings set resolved_by = case when p_resolved then v_actor end,
    resolved_at = case when p_resolved then now() end
    where id = p_id and organization_id = public.current_org();
  if not found then raise exception 'Item not found.'; end if;
end $$;

-- Admin: delete a check sent by mistake (its found items go with it).
-- Stock taken for replacements stays; reverse it in Activity if needed.
create or replace function public.eom_delete_check(p_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
begin
  delete from public.eom_checks where id = p_id and organization_id = public.current_org();
  if not found then raise exception 'Check not found.'; end if;
end $$;

revoke all on function public._eom_month(timestamptz) from public, anon, authenticated;
revoke all on function public._eom_parse_month(text) from public, anon, authenticated;
revoke all on function public.eom_board(date) from public, anon, authenticated;
grant execute on function public.eom_board(date) to anon, authenticated;
revoke all on function public.submit_eom_check(text, text, uuid, uuid, jsonb, jsonb, jsonb, text, text, text) from public, anon, authenticated;
grant execute on function public.submit_eom_check(text, text, uuid, uuid, jsonb, jsonb, jsonb, text, text, text) to anon, authenticated;
revoke all on function public.eom_save_vehicle(uuid, text, boolean, boolean, text) from public, anon, authenticated;
grant execute on function public.eom_save_vehicle(uuid, text, boolean, boolean, text) to authenticated;
revoke all on function public.eom_save_kit(uuid, text, uuid, boolean, boolean) from public, anon, authenticated;
grant execute on function public.eom_save_kit(uuid, text, uuid, boolean, boolean) to authenticated;
revoke all on function public.eom_set_review(date, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.eom_set_review(date, uuid, uuid, boolean) to authenticated;
revoke all on function public.eom_resolve_finding(uuid, boolean) from public, anon, authenticated;
grant execute on function public.eom_resolve_finding(uuid, boolean) to authenticated;
revoke all on function public.eom_delete_check(uuid) from public, anon, authenticated;
grant execute on function public.eom_delete_check(uuid) to authenticated;
