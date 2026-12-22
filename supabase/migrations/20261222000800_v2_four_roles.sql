-- Run transactionally after checking the one existing Director against the approved roster.
-- Keep the historical enum value for old records and typed RPC signatures.
lock table public.app_users in share row exclusive mode;
do $$
begin
  if (select count(*) from public.app_users where role = 'director') > 1
     or exists (select from public.app_users where role = 'director'
                and (not active or position is distinct from 'Director')) then
    raise exception 'Unexpected Director roster. Review before changing access.';
  end if;
  update public.app_users set role = 'admin' where role = 'director';
end $$;

alter table public.app_users add constraint app_users_current_roles
  check (role in ('emt','fto','supervisor','admin'));
delete from public.role_permissions where role = 'director' or permission = 'dashboard.director';
alter table public.role_permissions add constraint permissions_current_roles
  check (role in ('emt','fto','supervisor','admin'));

drop policy "audit readable by admins and directors" on public.config_changes;
create policy "audit readable by admins" on public.config_changes for select to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'));

-- Preserve the existing import logic and provide row-level errors for retired roles.
do $$
declare
  src text := pg_get_functiondef('public.import_roster(jsonb,boolean)'::regprocedure);
begin
  src := replace(src, ', ''director''', '');
  src := replace(src, 'supervisor, admin or director', 'supervisor or admin');
  src := replace(src, 'supervisors, admins and directors', 'supervisors and admins');
  if src ilike '%director%' then raise exception 'Review roster validation'; end if;
  execute src;
end $$;
