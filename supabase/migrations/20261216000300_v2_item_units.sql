-- Items counted in a unit other than "each" (owner, Dec 16, 2026: Biohazard Bags are counted by
-- the roll, gloves by the box; nobody counts what is inside). items.unit already exists and
-- admin_save_item already saves it; the crew list (public_items) now returns it so crews see
-- "Counted in rolls" next to the item. Return type changes, so drop and recreate.

drop function if exists public.public_items();
create function public.public_items()
returns table (id uuid, name text, category text, pack_note text, sort_order int, unit text)
language sql stable security definer set search_path = '' as $$
  select i.id, i.name, i.category, i.pack_note, i.sort_order, i.unit
  from public.items i
  left join public.categories c on c.organization_id = i.organization_id and c.name = i.category
  where i.active and not i.hub_only and i.organization_id = public.default_org()
  order by c.sort_order nulls last, i.category, i.sort_order, i.name
$$;
revoke all on function public.public_items() from public;
grant execute on function public.public_items() to anon, authenticated;
