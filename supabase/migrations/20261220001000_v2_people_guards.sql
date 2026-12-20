-- Save person and home in one transaction. Both underlying functions check admin.manage.
create function public.admin_save_person_with_home(
  p_id uuid, p_name text, p_badge text, p_position text, p_role public.app_role, p_email text, p_location_id uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  v_id := public.admin_save_roster_person(p_id,p_name,p_badge,p_position,p_role,p_email);
  perform public.admin_set_home_station(v_id,p_location_id);
  return v_id;
end $$;
revoke all on function public.admin_save_person_with_home(uuid,text,text,text,public.app_role,text,uuid) from public, anon, authenticated;
grant execute on function public.admin_save_person_with_home(uuid,text,text,text,public.app_role,text,uuid) to authenticated;

-- Import roster data only. Link new sign-ins explicitly through People.
create or replace function public.import_roster(p_rows jsonb, p_deactivate_missing boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_errors jsonb := '[]'::jsonb;
  v_row record;
  v_inserted int := 0;
  v_updated int := 0;
  v_deactivated int := 0;
  v_was_insert boolean;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The file has no rows.';
  end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Too many rows (2000 max).'; end if;

  -- Keep validation and the upsert consistent with simultaneous roster edits.
  lock table public.app_users in share row exclusive mode;
  drop table if exists pg_temp._roster;
  create temp table _roster on commit drop as
  select n::int as row_no,
    left(btrim(coalesce(x ->> 'badge', '')), 20) as badge,
    left(btrim(coalesce(x ->> 'name', '')), 100) as name,
    lower(btrim(coalesce(nullif(x ->> 'role', ''), 'emt'))) as role,
    nullif(lower(btrim(coalesce(x ->> 'email', ''))), '') as email,
    nullif(btrim(coalesce(x ->> 'home_station', '')), '') as home_station,
    null::uuid as home_id
  from jsonb_array_elements(p_rows) with ordinality as t (x, n);

  update _roster r set home_id = l.id from public.locations l
  where l.organization_id = v_org and r.home_station is not null
    and (l.station_number::text = r.home_station or lower(l.name) = lower(r.home_station));

  select coalesce(jsonb_agg(jsonb_build_object('row', row_no, 'message', msg) order by row_no), '[]'::jsonb) into v_errors
  from (
    select row_no, 'Badge is missing' as msg from _roster where badge = ''
    union all select row_no, 'Use a five-digit badge beginning with 70' from _roster where badge <> '' and badge !~ '^70[0-9]{3}$'
    union all select r.row_no, 'Import cannot change your own access level' from _roster r
      join public.app_users u on u.id = v_actor and u.badge = r.badge where r.role <> u.role::text
    union all select r.row_no, 'Cannot change a linked sign-in email' from _roster r
      join public.app_users u on u.organization_id = v_org and u.badge = r.badge
      join auth.users a on a.id = u.auth_user_id
      where lower(u.email) is distinct from r.email and lower(coalesce(a.email, '')) not like '%@restock.invalid'
    union all select r.row_no, 'Email belongs to another sign-in' from _roster r
      join auth.users a on lower(a.email) = r.email
      where not exists (select 1 from public.app_users u where u.organization_id = v_org and u.badge = r.badge and u.auth_user_id = a.id)
    union all select row_no, 'Name is missing' from _roster where name = ''
    union all select row_no, 'Role must be emt, fto, supervisor, admin or director'
      from _roster where role not in ('emt', 'fto', 'supervisor', 'admin', 'director')
    union all select row_no, 'Email is required for supervisors, admins and directors'
      from _roster where role in ('supervisor', 'admin', 'director') and email is null
    union all select row_no, 'Email looks wrong' from _roster where email is not null and email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    union all select row_no, 'Home station not found' from _roster where home_station is not null and home_id is null
    union all select r.row_no, 'Badge appears twice in the file' from _roster r
      where r.badge <> '' and (select count(*) from _roster r2 where r2.badge = r.badge) > 1
    union all select r.row_no, 'Email appears twice in the file' from _roster r
      where r.email is not null and (select count(*) from _roster r2 where r2.email = r.email) > 1
    union all select r.row_no, 'Email already belongs to badge ' || u.badge from _roster r
      join public.app_users u on u.organization_id = v_org and lower(u.email) = r.email and u.badge <> r.badge
  ) e;

  if jsonb_array_length(v_errors) > 0 then
    return jsonb_build_object('ok', false, 'errors', v_errors);
  end if;

  for v_row in select * from _roster order by row_no loop
    insert into public.app_users (organization_id, badge, display_name, role, email, home_location_id, active, deactivated_at)
    values (v_org, v_row.badge, v_row.name, v_row.role::public.app_role, v_row.email, v_row.home_id, true, null)
    on conflict (organization_id, badge) do update set
      display_name = excluded.display_name, role = excluded.role, email = excluded.email,
      home_location_id = excluded.home_location_id, active = true, deactivated_at = null
    returning (xmax = 0) into v_was_insert;
    if v_was_insert then v_inserted := v_inserted + 1; else v_updated := v_updated + 1; end if;
  end loop;

  if p_deactivate_missing then
    update public.app_users u set active = false, deactivated_at = now()
    where u.organization_id = v_org and u.active and u.id <> v_actor
      and not exists (select 1 from _roster r where r.badge = u.badge);
    get diagnostics v_deactivated = row_count;
  end if;

  return jsonb_build_object('ok', true, 'inserted', v_inserted, 'updated', v_updated, 'deactivated', v_deactivated);
end $$;
