-- Owner, Dec 20 (FTO live test): the FTO Station report listed all 141 items at every
-- station. This read-only function returns the items a station keeps (PAR above 0), so the
-- report lists only those (with "Show all items" for anything else found on the shelf).
-- Needs report.submit (FTO, supervisor, admin). submit_fto_report (same body as
-- 20261217000200) now stores items_total = items kept at that station, so a count of every
-- kept item shows as a Full count. No table change; existing reports keep their totals.

create or replace function public.station_kept_items(p_location_id uuid)
returns table (item_id uuid)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_permission('report.submit');
  if not exists (select 1 from public.locations
                 where id = p_location_id and organization_id = public.current_org() and active and type <> 'hub') then
    raise exception 'Pick a station.';
  end if;
  return query select p.item_id from public._par_table(p_location_id) p where p.par > 0;
end $$;

revoke all on function public.station_kept_items(uuid) from public, anon, authenticated;
grant execute on function public.station_kept_items(uuid) to authenticated;

create or replace function public.submit_fto_report(
  p_location_id uuid, p_lines jsonb, p_note text default null, p_client_submission_id text default null
) returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('report.submit');
  v_org uuid := public.current_org();
  v_loc public.locations%rowtype;
  v_line jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_seen uuid[] := '{}';
  v_total int;
  v_item uuid;
begin
  select * into v_loc from public.locations where id = p_location_id and organization_id = v_org and active;
  if not found then raise exception 'Pick a station.'; end if;
  if v_loc.type = 'hub' then raise exception 'Freehold is counted by supervisors.'; end if;
  if p_client_submission_id is not null then
    select id into v_id from public.fto_reports where organization_id = v_org and client_submission_id = p_client_submission_id;
    if found then return jsonb_build_object('id', v_id, 'duplicate', true); end if;
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then p_lines := '[]'::jsonb; end if;
  if jsonb_array_length(p_lines) > 1000 then raise exception 'Too many lines.'; end if;
  for v_line in select x from jsonb_array_elements(p_lines) x loop
    v_item := (v_line ->> 'item_id')::uuid;
    if not exists (select 1 from public.items i where i.id = v_item and i.organization_id = v_org and i.active) then
      raise exception 'An item in this report was not found. Reload and try again.';
    end if;
    if v_item = any (v_seen) then raise exception 'An item is listed twice.'; end if;
    v_seen := v_seen || v_item;
    if (v_line ? 'count' and jsonb_typeof(v_line -> 'count') <> 'null'
          and (jsonb_typeof(v_line -> 'count') <> 'number' or (v_line ->> 'count')::numeric not between 0 and 100000 or (v_line ->> 'count')::numeric % 1 <> 0))
       then
      raise exception 'Counts must be whole numbers from 0 to 100,000.';
    end if;
    if coalesce(jsonb_typeof(v_line -> 'need'), 'null') <> 'null' then
      raise exception 'FTO reports are on-hand counts only.';
    end if;
    if coalesce(jsonb_typeof(v_line -> 'count'), 'null') = 'null' then
      continue;
    end if;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object('item_id', v_line ->> 'item_id', 'count', v_line -> 'count'));
  end loop;
  if jsonb_array_length(v_clean) = 0 and v_note is null then
    raise exception 'Enter a count or a note.';
  end if;
  -- Full vs partial is judged on the items this station keeps (PAR above 0); a station with
  -- no PAR yet falls back to every item, as before.
  select count(*) into v_total from public._par_table(p_location_id) p where p.par > 0;
  if v_total = 0 then select count(*) into v_total from public.public_items(); end if;
  insert into public.fto_reports (organization_id, location_id, submitted_by, client_submission_id, note, lines, items_total)
    values (v_org, p_location_id, v_actor, p_client_submission_id, left(v_note, 1000), v_clean, v_total)
    returning id into v_id;
  return jsonb_build_object('id', v_id, 'duplicate', false, 'lines', jsonb_array_length(v_clean));
end $$;
revoke all on function public.submit_fto_report(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.submit_fto_report(uuid, jsonb, text, text) to authenticated;
