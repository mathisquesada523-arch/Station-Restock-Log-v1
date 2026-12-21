-- Finding 12 (owner, Dec 21, 2026): Station 34's "(M) Main Tank" showed -1 (a crew log at a station
-- with no M tanks) and the FTO Station report hid it (not kept, no stock above 0), so a full count
-- could never clear it. The report now also lists items whose stock is BELOW zero at the station
-- (the box opens blank; typing 0 and accepting clears it). items_total (Full vs Partial) uses the
-- same list. Same function as 20261220000800 apart from "> 0" becoming "<> 0". No data is changed.

create or replace function public._fto_report_items(p_location_id uuid)
returns table (item_id uuid, tank boolean)
language sql stable security definer set search_path = '' as $$
  select i.id,
    exists (select 1 from public.items e where e.empty_of = i.id and e.active)
      and i.supply_location_id is distinct from p_location_id
  from public.items i
  left join public._par_table(p_location_id) p on p.item_id = i.id
  left join public._stock_rows(p_location_id) s on s.item_id = i.id and s.location_id = p_location_id
  where i.organization_id = public.current_org() and i.active and not i.hub_only and i.empty_of is null
    and (coalesce(p.par, 0) > 0 or coalesce(s.on_hand, 0) <> 0)
$$;
revoke all on function public._fto_report_items(uuid) from public, anon, authenticated;
