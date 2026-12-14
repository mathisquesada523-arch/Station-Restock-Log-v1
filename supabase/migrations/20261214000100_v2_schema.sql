-- Restock v2: schema.
-- Tables, constraints, and the immutable stock ledger.
-- Plain-English design notes: DATA-MODEL.md.

create type public.location_type as enum ('hub', 'main', 'sub');
create type public.app_role as enum ('emt', 'fto', 'supervisor', 'admin', 'director');
create type public.event_type as enum ('usage', 'count', 'transfer', 'delivery_received', 'adjustment');
create type public.batch_type as enum ('usage', 'walkthrough', 'transfer', 'hub_count', 'delivery', 'void');

-- The single v1 organization. Every core row defaults to it.
create table public.organizations (
  id uuid primary key,
  name text not null,
  created_at timestamptz not null default now()
);

create or replace function public.default_org()
returns uuid language sql immutable as $$ select '00000000-0000-4000-8000-000000000001'::uuid $$;

create table public.regions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  code int not null,
  name text not null,
  sort_order int not null default 0,
  unique (organization_id, code)
);

create table public.locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  type public.location_type not null,
  station_number int,
  name text not null check (char_length(name) between 1 and 80),
  region_id uuid references public.regions (id),
  parent_location_id uuid references public.locations (id),
  ambulance_count int not null default 1 check (ambulance_count >= 0),
  active boolean not null default true,
  unconfirmed boolean not null default false,
  par_volume_factor numeric,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (organization_id, station_number),
  check (type = 'hub' or region_id is not null),
  check (type <> 'sub' or parent_location_id is not null),
  check (parent_location_id is null or parent_location_id <> id)
);
create unique index locations_one_active_main_per_region on public.locations (region_id) where type = 'main' and active;
create unique index locations_one_active_hub on public.locations (organization_id) where type = 'hub' and active;

create table public.items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  name text not null check (char_length(name) between 1 and 120),
  category text not null check (char_length(category) between 1 and 60),
  unit text not null default 'each',
  pack_note text check (pack_note is null or char_length(pack_note) <= 120),
  tracks_expiry boolean not null default false,
  par_per_ambulance numeric not null default 0 check (par_per_ambulance >= 0),
  main_station_buffer numeric not null default 0 check (main_station_buffer >= 0),
  usage_flag_qty int check (usage_flag_qty is null or usage_flag_qty > 0),
  active boolean not null default true,
  sort_order int not null default 0,
  legacy_names text[] not null default '{}',
  note text,
  created_at timestamptz not null default now(),
  unique (organization_id, name)
);

create table public.app_users (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  badge text not null check (char_length(badge) between 1 and 20),
  display_name text not null check (char_length(display_name) between 1 and 100),
  role public.app_role not null default 'emt',
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  auth_user_id uuid unique,
  home_location_id uuid references public.locations (id),
  active boolean not null default true,
  must_change_password boolean not null default false,
  created_at timestamptz not null default now(),
  deactivated_at timestamptz,
  unique (organization_id, badge),
  check (role not in ('supervisor', 'admin', 'director') or email is not null)
);
create unique index app_users_email_unique on public.app_users (organization_id, lower(email)) where email is not null;

create table public.role_permissions (
  role public.app_role not null,
  permission text not null,
  primary key (role, permission)
);

create table public.app_settings (
  organization_id uuid primary key default public.default_org() references public.organizations (id),
  recount_warning_hours int not null default 48 check (recount_warning_hours between 0 and 720),
  expiry_warning_days int not null default 60 check (expiry_warning_days between 1 and 365),
  usage_hard_max_per_line int not null default 100 check (usage_hard_max_per_line between 1 and 10000),
  default_usage_flag_qty int not null default 20 check (default_usage_flag_qty > 0),
  max_submissions_per_badge_per_hour int not null default 12 check (max_submissions_per_badge_per_hour > 0),
  max_submissions_per_device_per_hour int not null default 30 check (max_submissions_per_device_per_hour > 0),
  timezone text not null default 'America/New_York',
  updated_at timestamptz not null default now()
);

create table public.par_overrides (
  location_id uuid not null references public.locations (id),
  item_id uuid not null references public.items (id),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  par int not null check (par >= 0),
  updated_by uuid references public.app_users (id),
  updated_at timestamptz not null default now(),
  primary key (location_id, item_id)
);

-- One row per submission / walkthrough / transfer run / delivery / void.
create table public.batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  type public.batch_type not null,
  location_id uuid references public.locations (id),
  from_location_id uuid references public.locations (id),
  actor_user_id uuid references public.app_users (id),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  client_submission_id text check (client_submission_id is null or char_length(client_submission_id) between 8 and 80),
  device_label text check (device_label is null or char_length(device_label) <= 300),
  note text check (note is null or char_length(note) <= 500),
  unique (organization_id, client_submission_id)
);

create table public.needs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  location_id uuid not null references public.locations (id),
  item_id uuid not null references public.items (id),
  quantity_needed int not null check (quantity_needed > 0),
  source text not null default 'entered' check (source in ('entered', 'computed_from_par')),
  batch_id uuid references public.batches (id),
  created_by uuid references public.app_users (id),
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by uuid references public.app_users (id),
  cancel_reason text
);
create index needs_open on public.needs (location_id, item_id) where cancelled_at is null;

-- The ledger. Append-only: see the trigger below.
create table public.stock_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null default public.default_org() references public.organizations (id),
  event_type public.event_type not null,
  item_id uuid not null references public.items (id),
  location_id uuid not null references public.locations (id),
  from_location_id uuid references public.locations (id),
  quantity int not null,
  occurred_at timestamptz not null default now(),
  recorded_at timestamptz not null default now(),
  actor_user_id uuid references public.app_users (id),
  batch_id uuid references public.batches (id),
  need_id uuid references public.needs (id),
  corrects_event_id bigint references public.stock_events (id),
  is_void boolean not null default false,
  expiry_date date,
  flagged boolean not null default false,
  flag_reason text,
  note text check (note is null or char_length(note) <= 500),
  device_label text,
  check (
    (event_type = 'count' and quantity >= 0)
    or (event_type in ('usage', 'transfer', 'delivery_received') and quantity > 0)
    or (event_type = 'adjustment' and quantity <> 0)
  ),
  check ((event_type = 'transfer') = (from_location_id is not null)),
  check (from_location_id is null or from_location_id <> location_id),
  check (not is_void or corrects_event_id is not null)
);
create index stock_events_loc_item_time on public.stock_events (location_id, item_id, occurred_at, id);
create index stock_events_from_item_time on public.stock_events (from_location_id, item_id, occurred_at, id) where from_location_id is not null;
create index stock_events_need on public.stock_events (need_id) where need_id is not null;
create index stock_events_batch on public.stock_events (batch_id);
create unique index stock_events_void_once on public.stock_events (corrects_event_id) where is_void;

create or replace function public.stock_events_immutable()
returns trigger language plpgsql as $$
begin
  raise exception 'Stock history cannot be edited or deleted. Record a correction instead.'
    using errcode = 'P0001';
end $$;
create trigger stock_events_no_update before update or delete on public.stock_events
  for each row execute function public.stock_events_immutable();
create trigger stock_events_no_truncate before truncate on public.stock_events
  for each statement execute function public.stock_events_immutable();

create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  message text not null check (char_length(message) between 1 and 2000),
  category text not null default 'problem' check (category in ('problem', 'idea')),
  page text check (page is null or char_length(page) <= 200),
  device_info text check (device_info is null or char_length(device_info) <= 500),
  badge text check (badge is null or char_length(badge) <= 20),
  user_id uuid references public.app_users (id),
  status text not null default 'new' check (status in ('new', 'seen', 'fixed')),
  created_at timestamptz not null default now(),
  status_changed_by uuid references public.app_users (id),
  status_changed_at timestamptz
);

create table public.config_changes (
  id bigint generated always as identity primary key,
  organization_id uuid not null default public.default_org() references public.organizations (id),
  changed_by uuid references public.app_users (id),
  changed_at timestamptz not null default now(),
  table_name text not null,
  row_id text,
  action text not null,
  before jsonb,
  after jsonb
);

create table public.submission_guard (
  id bigint generated always as identity primary key,
  organization_id uuid not null default public.default_org(),
  fn text not null,
  badge text,
  device_label text,
  created_at timestamptz not null default now()
);
create index submission_guard_lookup on public.submission_guard (fn, created_at);

-- RLS on everything. Policies live in the RLS migration.
alter table public.organizations enable row level security;
alter table public.regions enable row level security;
alter table public.locations enable row level security;
alter table public.items enable row level security;
alter table public.app_users enable row level security;
alter table public.role_permissions enable row level security;
alter table public.app_settings enable row level security;
alter table public.par_overrides enable row level security;
alter table public.batches enable row level security;
alter table public.needs enable row level security;
alter table public.stock_events enable row level security;
alter table public.feedback enable row level security;
alter table public.config_changes enable row level security;
alter table public.submission_guard enable row level security;
