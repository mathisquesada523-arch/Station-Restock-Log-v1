-- Restock v2: seed data (editable later by admins, nothing hardcoded in the app).
-- Best guesses are marked unconfirmed = true and show an UNCONFIRMED badge (OPEN-QUESTIONS OQ-2, OQ-3).

insert into public.organizations (id, name) values (public.default_org(), 'Agency');

insert into public.app_settings (organization_id) values (public.default_org());

insert into public.regions (code, name, sort_order) values
  (1, 'West', 1), (2, 'South', 2), (3, 'Central', 3), (4, 'Bayshore', 4);

-- Hub: no number, no region, no ambulances (unconfirmed).
insert into public.locations (type, station_number, name, region_id, ambulance_count, unconfirmed, sort_order)
values ('hub', null, 'Hub', null, 0, true, 0);

-- Mains: guessed as the lowest station number in each region.
insert into public.locations (type, station_number, name, region_id, ambulance_count, unconfirmed, sort_order)
select 'main', s.n, 'Station ' || s.n, r.id, 1, true, s.n
from (values (11, 1), (21, 2), (31, 3), (41, 4)) as s (n, code)
join public.regions r on r.code = s.code;

-- Subs, each under its region's main.
insert into public.locations (type, station_number, name, region_id, parent_location_id, ambulance_count, unconfirmed, sort_order)
select 'sub', s.n, 'Station ' || s.n, r.id, m.id, 1, true, s.n
from (values (12, 1), (22, 2), (23, 2), (32, 3), (34, 3), (35, 3), (42, 4)) as s (n, code)
join public.regions r on r.code = s.code
join public.locations m on m.region_id = r.id and m.type = 'main';

insert into public.role_permissions (role, permission) values
  ('fto', 'stock.read_home'),
  ('supervisor', 'stock.read_home'), ('supervisor', 'stock.read_all'), ('supervisor', 'logs.read_all'),
  ('supervisor', 'walkthrough.write'), ('supervisor', 'events.void'),
  ('admin', 'stock.read_home'), ('admin', 'stock.read_all'), ('admin', 'logs.read_all'),
  ('admin', 'walkthrough.write'), ('admin', 'events.void'), ('admin', 'admin.manage'),
  ('admin', 'feedback.manage'), ('admin', 'export.csv'), ('admin', 'dashboard.director'),
  ('director', 'stock.read_home'), ('director', 'stock.read_all'), ('director', 'logs.read_all'),
  ('director', 'export.csv'), ('director', 'dashboard.director');
