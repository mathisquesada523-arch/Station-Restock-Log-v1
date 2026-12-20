-- Owner, Dec 20 (test-copy findings f and h). Functions only, no table change, no data change.
-- (f) Accepting a "full" FTO report left old stock on items the station does not keep (PAR 0),
--     because the report listed only kept items. Now the report lists items kept here OR with
--     stock on hand here, so the FTO counts those too (a 0 clears them when accepted).
--     items_total (Full vs Partial) uses the same list.
-- (h) The FTO report had one box per oxygen tank; supervisor counts have Full + Empty.
--     station_kept_items now also says which items are tanks (`tank`), a report line may carry
--     `empty` (empty tanks of that size), and accepting sets the empties like a supervisor count
--     does (set_empty_tanks). Lines with only `empty` are allowed.
-- Re-creates station_kept_items (adds a column, so drop first), submit_fto_report and
-- review_fto_report (bodies from 20261220000700 / 20261217000200, changes marked).

-- Items an FTO report asks for at a station, and whether each is an oxygen tank (full) whose
-- empties are tracked there (not at the station that supplies it, e.g. Station 32).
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
    and (coalesce(p.par, 0) > 0 or coalesce(s.on_hand, 0) > 0)
$$;
revoke all on function public._fto_report_items(uuid) from public, anon, authenticated;

drop function if exists public.station_kept_items(uuid);
create function public.station_kept_items(p_location_id uuid)
returns table (item_id uuid, tank boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_permission('report.submit');
  if not exists (select 1 from public.locations
                 where id = p_location_id and organization_id = public.current_org() and active and type <> 'hub') then
    raise exception 'Pick a station.';
  end if;
  return query select k.item_id, k.tank from public._fto_report_items(p_location_id) k;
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
  v_out jsonb;
  v_id uuid;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_seen uuid[] := '{}';
  v_total int;
  v_item uuid;
  v_has_count boolean;
  v_has_empty boolean;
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
    v_has_count := coalesce(jsonb_typeof(v_line -> 'count'), 'null') <> 'null';
    -- (h) empty tanks, only for a tank tracked at this station
    v_has_empty := coalesce(jsonb_typeof(v_line -> 'empty'), 'null') <> 'null';
    if v_has_empty then
      if jsonb_typeof(v_line -> 'empty') <> 'number' or (v_line ->> 'empty')::numeric not between 0 and 1000
         or (v_line ->> 'empty')::numeric % 1 <> 0 then
        raise exception 'Empty tanks must be whole numbers from 0 to 1,000.';
      end if;
      if not exists (select 1 from public.items i where i.id = v_item
                           and exists (select 1 from public.items e where e.empty_of = i.id and e.active)
                           and i.supply_location_id is distinct from p_location_id) then
        raise exception 'Empty tanks can only be entered for oxygen tanks.';
      end if;
    end if;
    if not v_has_count and not v_has_empty then
      continue;
    end if;
    v_out := jsonb_build_object('item_id', v_line ->> 'item_id');
    if v_has_count then v_out := v_out || jsonb_build_object('count', v_line -> 'count'); end if;
    if v_has_empty then v_out := v_out || jsonb_build_object('empty', v_line -> 'empty'); end if;
    v_clean := v_clean || jsonb_build_array(v_out);
  end loop;
  if jsonb_array_length(v_clean) = 0 and v_note is null then
    raise exception 'Enter a count or a note.';
  end if;
  -- (f) Full vs partial: items kept here or with stock here; no such items = every item.
  select count(*) into v_total from public._fto_report_items(p_location_id);
  if v_total = 0 then select count(*) into v_total from public.public_items(); end if;
  insert into public.fto_reports (organization_id, location_id, submitted_by, client_submission_id, note, lines, items_total)
    values (v_org, p_location_id, v_actor, p_client_submission_id, left(v_note, 1000), v_clean, v_total)
    returning id into v_id;
  return jsonb_build_object('id', v_id, 'duplicate', false, 'lines', jsonb_array_length(v_clean));
end $$;
revoke all on function public.submit_fto_report(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.submit_fto_report(uuid, jsonb, text, text) to authenticated;

create or replace function public.review_fto_report(p_id uuid, p_action text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
  v_r public.fto_reports%rowtype;
  v_name text;
  v_result jsonb := null;
  v_lines jsonb;
  v_tz text;
  v_line jsonb;
  v_empties int := 0;
begin
  if p_action not in ('accept', 'dismiss') then raise exception 'Unknown action.'; end if;
  select * into v_r from public.fto_reports where id = p_id and organization_id = v_org for update;
  if not found then raise exception 'Report not found.'; end if;
  if v_r.status <> 'open' then raise exception 'This report was already reviewed.'; end if;
  if p_action = 'accept' then
    -- (h) only lines with a count go into the station count; `empty` is set after it.
    select coalesce(jsonb_agg(jsonb_build_object('item_id', x ->> 'item_id', 'count', x -> 'count', 'source', 'entered')), '[]'::jsonb)
      into v_lines
      from jsonb_array_elements(v_r.lines) x
      where coalesce(jsonb_typeof(x -> 'count'), 'null') <> 'null';
    if jsonb_array_length(v_lines) = 0
       and not exists (select 1 from jsonb_array_elements(v_r.lines) x where coalesce(jsonb_typeof(x -> 'empty'), 'null') <> 'null') then
      raise exception 'This report has only a note. Press Mark read instead.';
    end if;
    select display_name into v_name from public.app_users where id = v_r.submitted_by;
    select timezone into v_tz from public.app_settings where organization_id = v_org;
    if jsonb_array_length(v_lines) > 0 then
      v_result := public.record_walkthrough(v_r.location_id, v_lines, true, 'fto-report-' || v_r.id::text,
        left(format('FTO report from %s, sent %s.%s', coalesce(v_name, 'an FTO'),
          to_char(v_r.submitted_at at time zone coalesce(v_tz, 'America/New_York'), 'Mon DD HH24:MI'),
          coalesce(' ' || v_r.note, '')), 500));
    end if;
    for v_line in select x from jsonb_array_elements(v_r.lines) x
                  where coalesce(jsonb_typeof(x -> 'empty'), 'null') <> 'null' loop
      perform public.set_empty_tanks(v_r.location_id, (v_line ->> 'item_id')::uuid, (v_line ->> 'empty')::int);
      v_empties := v_empties + 1;
    end loop;
  end if;
  update public.fto_reports set status = case when p_action = 'accept' then 'accepted' else 'dismissed' end,
    reviewed_by = v_actor, reviewed_at = now(), review_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500)
    where id = p_id;
  return jsonb_build_object('status', p_action, 'walkthrough', v_result, 'empties', v_empties);
end $$;
revoke all on function public.review_fto_report(uuid, text, text) from public, anon, authenticated;
grant execute on function public.review_fto_report(uuid, text, text) to authenticated;
