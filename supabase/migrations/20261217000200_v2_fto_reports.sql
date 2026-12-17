-- FTO station reports (owner, Dec 17, 2026).
-- An FTO signs in and sends an on-hand count plus a note for ANY station (counts only:
-- needs come from PAR minus the count, so FTOs don't guess them)
-- (not Freehold). Nothing changes stock until a supervisor reviews it:
--   Accept  -> the lines are saved as a normal station count (record_walkthrough) under the
--              supervisor's sign-in, with a note naming the FTO and when they sent it.
--   Dismiss -> kept on file, no stock change.
-- Also: admins can set a person's home station (FTO "My station" needs one).

insert into public.role_permissions (role, permission) values
  ('fto', 'report.submit'),
  ('supervisor', 'report.submit'),
  ('admin', 'report.submit')
on conflict do nothing;

create table public.fto_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  location_id uuid not null references public.locations (id),
  submitted_by uuid not null references public.app_users (id),
  submitted_at timestamptz not null default now(),
  client_submission_id text,
  note text check (note is null or char_length(note) <= 1000),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  items_total int check (items_total is null or items_total >= 0),
  status text not null default 'open' check (status in ('open', 'accepted', 'dismissed')),
  reviewed_by uuid references public.app_users (id),
  reviewed_at timestamptz,
  review_note text check (review_note is null or char_length(review_note) <= 500),
  unique (organization_id, client_submission_id)
);
create index fto_reports_open on public.fto_reports (organization_id, status, submitted_at desc);

-- Functions only: no table policies, no grants.
alter table public.fto_reports enable row level security;
revoke all on public.fto_reports from public, anon, authenticated;

-- FTO sends a report. Lines: [{item_id, count}] (whole numbers 0..100000). Needs are refused.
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
  select count(*) into v_total from public.public_items();
  insert into public.fto_reports (organization_id, location_id, submitted_by, client_submission_id, note, lines, items_total)
    values (v_org, p_location_id, v_actor, p_client_submission_id, left(v_note, 1000), v_clean, v_total)
    returning id into v_id;
  return jsonb_build_object('id', v_id, 'duplicate', false, 'lines', jsonb_array_length(v_clean));
end $$;

-- Supervisors: reports with names and times. p_status null = all.
create or replace function public.fto_reports_list(p_status text default 'open')
returns table (
  id uuid, location_id uuid, location_name text, submitted_by_name text, submitted_by_badge text,
  submitted_at timestamptz, note text, lines jsonb, items_total int, status text,
  reviewed_by_name text, reviewed_at timestamptz, review_note text
) language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('walkthrough.write');
  v_org uuid := public.current_org();
begin
  return query
  select r.id, r.location_id, l.name, u.display_name, u.badge, r.submitted_at, r.note,
    coalesce((select jsonb_agg(x || jsonb_build_object('item_name', i.name, 'category', i.category) order by i.category, i.name)
      from jsonb_array_elements(r.lines) x join public.items i on i.id = (x ->> 'item_id')::uuid), '[]'::jsonb),
    r.items_total, r.status, rv.display_name, r.reviewed_at, r.review_note
  from public.fto_reports r
  join public.locations l on l.id = r.location_id
  join public.app_users u on u.id = r.submitted_by
  left join public.app_users rv on rv.id = r.reviewed_by
  where r.organization_id = v_org and (p_status is null or r.status = p_status)
  order by r.submitted_at desc
  limit 200;
end $$;

-- Supervisor accepts (saves the count) or dismisses a report.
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
begin
  if p_action not in ('accept', 'dismiss') then raise exception 'Unknown action.'; end if;
  select * into v_r from public.fto_reports where id = p_id and organization_id = v_org for update;
  if not found then raise exception 'Report not found.'; end if;
  if v_r.status <> 'open' then raise exception 'This report was already reviewed.'; end if;
  if p_action = 'accept' then
    select coalesce(jsonb_agg(x || jsonb_build_object('source', 'entered')), '[]'::jsonb) into v_lines
      from jsonb_array_elements(v_r.lines) x;
    if jsonb_array_length(v_lines) = 0 then
      raise exception 'This report has only a note. Press Mark read instead.';
    end if;
    select display_name into v_name from public.app_users where id = v_r.submitted_by;
    select timezone into v_tz from public.app_settings where organization_id = v_org;
    v_result := public.record_walkthrough(v_r.location_id, v_lines, true, 'fto-report-' || v_r.id::text,
      left(format('FTO report from %s, sent %s.%s', coalesce(v_name, 'an FTO'),
        to_char(v_r.submitted_at at time zone coalesce(v_tz, 'America/New_York'), 'Mon DD HH24:MI'),
        coalesce(' ' || v_r.note, '')), 500));
  end if;
  update public.fto_reports set status = case when p_action = 'accept' then 'accepted' else 'dismissed' end,
    reviewed_by = v_actor, reviewed_at = now(), review_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500)
    where id = p_id;
  return jsonb_build_object('status', p_action, 'walkthrough', v_result);
end $$;

-- Admin: set (or clear) a person's home station.
create or replace function public.admin_set_home_station(p_user_id uuid, p_location_id uuid)
returns void language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
begin
  if p_location_id is not null and not exists (
    select 1 from public.locations where id = p_location_id and organization_id = v_org and active) then
    raise exception 'Pick a station.';
  end if;
  update public.app_users set home_location_id = p_location_id where id = p_user_id and organization_id = v_org;
  if not found then raise exception 'Person not found.'; end if;
end $$;

revoke all on function public.submit_fto_report(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.submit_fto_report(uuid, jsonb, text, text) to authenticated;
revoke all on function public.fto_reports_list(text) from public, anon, authenticated;
grant execute on function public.fto_reports_list(text) to authenticated;
revoke all on function public.review_fto_report(uuid, text, text) from public, anon, authenticated;
grant execute on function public.review_fto_report(uuid, text, text) to authenticated;
revoke all on function public.admin_set_home_station(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_set_home_station(uuid, uuid) to authenticated;
