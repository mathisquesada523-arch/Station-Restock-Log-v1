-- FTO Station report opens at the station's live on-hand (owner, Dec 21, 2026): FTOs may
-- report on ANY station, but stock_levels only shows them their home station. This read-only
-- function gives on-hand (last count, minus crew use, plus restocks) for the items a station
-- keeps or stocks, to anyone who can send a report. No data changes.
create function public.station_live_counts(p_location_id uuid)
returns table (item_id uuid, on_hand int)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_permission('report.submit');
  if not exists (select 1 from public.locations
                 where id = p_location_id and organization_id = public.current_org() and active and type <> 'hub') then
    raise exception 'Pick a station.';
  end if;
  return query
    select k.item_id, coalesce(s.on_hand, 0)::int
    from public._fto_report_items(p_location_id) k
    left join public._stock_rows(p_location_id) s on s.item_id = k.item_id;
end $$;
revoke all on function public.station_live_counts(uuid) from public, anon, authenticated;
grant execute on function public.station_live_counts(uuid) to authenticated;
