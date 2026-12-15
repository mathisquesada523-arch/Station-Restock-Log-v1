-- People: let an admin change the roster email of someone who signs in with badge + PIN
-- (owner report, Dec 15, 2026: "it just won't let me edit my email"). Their sign-in account
-- uses a placeholder address, so the roster email is contact info only.

create or replace function public.admin_save_roster_person(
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
    if v_user.auth_user_id is not null and v_user.badge is distinct from p_badge then
      raise exception 'This person has a linked sign-in, so the badge cannot change here.';
    end if;
    -- Badge sign-ins (testing phase) use a placeholder account email, so the roster email is
    -- only contact info and can change. A real email sign-in keeps its email locked here:
    -- changing it would not change the address they sign in with.
    if v_user.auth_user_id is not null and lower(coalesce(v_user.email, '')) is distinct from lower(coalesce(v_email, ''))
       and not exists (select 1 from auth.users a where a.id = v_user.auth_user_id and a.email like '%@restock.invalid') then
      raise exception 'This person signs in with their email, so it cannot change here.';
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
