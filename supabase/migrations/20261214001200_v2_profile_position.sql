-- my_profile also returns the roster position (for example "Supervisor"),
-- so the header can show the job title instead of the access role.
create or replace function public.my_profile()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'id', u.id, 'badge', u.badge, 'display_name', u.display_name, 'role', u.role,
    'position', u.position,
    'home_location_id', u.home_location_id, 'home_location_name', l.name,
    'must_change_password', u.must_change_password,
    'permissions', coalesce((select jsonb_agg(rp.permission order by rp.permission)
      from public.role_permissions rp where rp.role = u.role), '[]'::jsonb))
  from public.app_users u left join public.locations l on l.id = u.home_location_id
  where u.auth_user_id = auth.uid() and u.active
$$;
