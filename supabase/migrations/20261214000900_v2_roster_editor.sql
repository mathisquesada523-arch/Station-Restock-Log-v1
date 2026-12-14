-- Job title is display text; authorization continues to use the existing role.
alter table public.app_users add column position text
  check (position is null or char_length(position) between 1 and 80);

create function public.admin_save_roster_person(
  p_id uuid, p_name text, p_badge text, p_position text, p_role public.app_role, p_email text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_user public.app_users%rowtype;
  v_id uuid;
  v_email text := nullif(btrim(p_email), '');
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 100 then
    raise exception 'Enter a name.';
  end if;
  if p_badge is null or p_badge !~ '^70[0-9]{3}$' then
    raise exception 'Enter a five-digit badge beginning with 70.';
  end if;
  if p_id is not null then
    select * into v_user from public.app_users where id = p_id and organization_id = v_org for update;
    if not found then raise exception 'Person not found.'; end if;
    if v_user.id = v_actor and p_role is distinct from v_user.role then
      raise exception 'Your own access level cannot be changed here.';
    end if;
    if v_user.auth_user_id is not null and (v_user.badge is distinct from p_badge or v_user.email is distinct from v_email) then
      raise exception 'This person has a linked sign-in. Contact an admin to change the badge or email safely.';
    end if;
    update public.app_users set display_name = btrim(p_name), badge = p_badge,
      position = nullif(btrim(p_position), ''), role = p_role, email = v_email
      where id = p_id returning id into v_id;
  else
    insert into public.app_users (organization_id, display_name, badge, position, role, email)
      values (v_org, btrim(p_name), p_badge, nullif(btrim(p_position), ''), p_role, v_email)
      returning id into v_id;
  end if;
  return v_id;
exception when unique_violation then
  raise exception 'That badge number or email is already on the roster.';
end $$;

revoke all on function public.admin_save_roster_person(uuid,text,text,text,public.app_role,text) from public, anon, authenticated;
grant execute on function public.admin_save_roster_person(uuid,text,text,text,public.app_role,text) to authenticated;
