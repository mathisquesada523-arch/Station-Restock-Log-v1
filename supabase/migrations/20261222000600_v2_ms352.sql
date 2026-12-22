-- MS352 was missing from the units (owner, Dec 22, 2026): the second Station 35 unit, like MS351.
-- Adds one row; nothing else changes. Safe to run twice.
insert into public.eom_kits (organization_id, label, home_location_id, is_spare, sort_order)
select k.organization_id, 'MS352', k.home_location_id, false, 352
from public.eom_kits k where k.label = 'MS351'
on conflict (organization_id, label) do nothing;
