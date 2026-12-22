-- Official sign-in: username + password (owner, Dec 22, 2026). Replaces badge + PIN.
-- Username = first initial + last name (mquesada); a second person with the same one gets a 2.
-- Everyone starts on one preset password, which only opens the "choose your own password" step
-- (no session is given for it). Only a bcrypt hash of the preset is stored, in the locked table
-- login_settings; it is set by hand per database and never written in Git:
--   insert into public.login_settings (preset_hash)
--   values (extensions.crypt('<preset>', extensions.gen_salt('bf', 10)))
--   on conflict (id) do update set preset_hash = excluded.preset_hash;
-- People's own passwords live only in Supabase Auth. See supabase/functions/staff-login.
-- Roles, badges, names, emails and permissions are not changed here.

-- ---------- usernames ----------
create function public._username_base(p_name text)
returns text language plpgsql immutable set search_path = '' as $$
declare
  v text := lower(coalesce(p_name, ''));
  v_words text[];
  v_first text;
  v_last text;
  i int;
begin
  if v ~ '^\s*badge\s+[0-9]+\s*$' then return null; end if; -- placeholder rows have no name yet
  v := translate(v, 'áàâäãåéèêëíìîïóòôöõúùûüñçý', 'aaaaaaeeeeiiiiooooouuuuncy');
  v := regexp_replace(v, '\(.*?\)', ' ', 'g');
  v := regexp_replace(v, '[,\s]+(jr|sr|ii|iii|iv)\.?\s*$', '');
  if position(',' in v) > 0 then -- "Last, First"
    v := split_part(v, ',', 2) || ' ' || split_part(v, ',', 1);
  end if;
  v := btrim(regexp_replace(regexp_replace(v, '[^a-z\s]', '', 'g'), '\s+', ' ', 'g'));
  if v = '' then return null; end if;
  v_words := string_to_array(v, ' ');
  i := array_length(v_words, 1);
  v_last := v_words[i];
  if i = 1 then return left(v_last, 30); end if;
  v_first := left(v_words[1], 1);
  -- Keep "de la", "van" and the like with the last name.
  while i > 2 and v_words[i - 1] = any (array['de','la','las','los','del','della','di','da','dos','du','le','van','von','der','den','st','san']) loop
    i := i - 1;
    v_last := v_words[i] || v_last;
  end loop;
  return left(v_first || v_last, 30);
end $$;

create function public._free_username(p_base text, p_user_id uuid)
returns text language plpgsql set search_path = '' as $$
declare
  v text := p_base;
  n int := 1;
begin
  if p_base is null then return null; end if;
  while exists (select 1 from public.app_users where username = v and id is distinct from p_user_id) loop
    n := n + 1;
    v := p_base || n;
  end loop;
  return v;
end $$;

alter table public.app_users add column username text
  constraint app_users_username_check check (username ~ '^[a-z][a-z0-9]{0,39}$');
create unique index app_users_username_unique on public.app_users (username);

-- Sign-in state per person. RLS on, no policies, no grants: functions only.
create table public.staff_logins (
  user_id uuid primary key references public.app_users (id) on delete cascade,
  password_set_at timestamptz,          -- null = still on the preset password
  failed_count integer not null default 0 check (failed_count >= 0),
  locked_until timestamptz,
  reset_requested_at timestamptz        -- "Forgot password" pressed; an admin resets it
);
create table public.login_settings (
  id boolean primary key default true check (id),
  preset_hash text not null
);
alter table public.staff_logins enable row level security;
alter table public.login_settings enable row level security;
revoke all on public.staff_logins, public.login_settings from public, anon, authenticated;

-- New people get a username by themselves (Add person, CSV import, new badge). Fixing the spelling
-- of a name also fixes the username, until that person has set their own password.
create function public._set_username()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_base text := public._username_base(new.display_name);
begin
  if tg_op = 'UPDATE' then
    if v_base is not distinct from public._username_base(old.display_name) and new.username is not null then
      return new;
    end if;
    if new.username is not null and exists (
      select 1 from public.staff_logins l where l.user_id = new.id and l.password_set_at is not null) then
      return new;
    end if;
    new.username := coalesce(public._free_username(v_base, new.id), new.username);
  elsif new.username is null then
    new.username := public._free_username(v_base, new.id);
  end if;
  return new;
end $$;
create trigger set_username before insert or update of display_name on public.app_users
  for each row execute function public._set_username();

-- People already on the roster (oldest first). Not an edit by anyone, so not in config_changes.
alter table public.app_users disable trigger audit_users;
do $$
declare r record;
begin
  for r in select id, display_name from public.app_users order by created_at, badge loop
    update public.app_users set username = public._free_username(public._username_base(r.display_name), r.id) where id = r.id;
  end loop;
end $$;
alter table public.app_users enable trigger audit_users;

-- ---------- sign-in (called only by the staff-login Edge Function, service role) ----------
-- 5 wrong tries lock that person for 15 minutes. A wrong username and a wrong password look the same.
create function public.staff_login_check(p_username text, p_password text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_preset text;
  v_user public.app_users;
  v_login public.staff_logins;
  v_auth_id uuid;
  v_auth_email text;
  v_hash text;
  v_ok boolean;
  v_tries int;
begin
  select preset_hash into v_preset from public.login_settings;
  if v_preset is null then return jsonb_build_object('status', 'off'); end if;

  -- Username or badge number (usernames start with a letter, badges are digits: never both).
  select * into v_user from public.app_users where lower(btrim(p_username)) in (username, badge);
  if v_user.id is null then
    perform extensions.crypt(p_password, v_preset); -- same work as a real check
    return jsonb_build_object('status', 'wrong');
  end if;

  insert into public.staff_logins (user_id) values (v_user.id) on conflict do nothing;
  select * into v_login from public.staff_logins where user_id = v_user.id for update;
  if v_login.locked_until > now() then return jsonb_build_object('status', 'locked'); end if;

  -- Their linked account, or one made by a first sign-in that did not finish.
  select a.id, a.email, a.encrypted_password into v_auth_id, v_auth_email, v_hash
  from auth.users a
  where a.id = v_user.auth_user_id or a.email = 'user-' || v_user.id || '@restock.invalid'
  order by (a.id = v_user.auth_user_id) desc nulls last limit 1;

  if v_login.password_set_at is null then v_hash := v_preset; end if;
  v_ok := coalesce(v_hash, '') <> '' and extensions.crypt(p_password, v_hash) = v_hash;

  if not v_ok then
    -- A lock that has run out starts a fresh count.
    v_tries := case when v_login.locked_until is null then v_login.failed_count else 0 end + 1;
    update public.staff_logins set
      failed_count = case when v_tries >= 5 then 0 else v_tries end,
      locked_until = case when v_tries >= 5 then now() + interval '15 minutes' end
    where user_id = v_user.id;
    return jsonb_build_object('status', case when v_tries >= 5 then 'locked' else 'wrong' end);
  end if;

  if not v_user.active then return jsonb_build_object('status', 'inactive'); end if;
  update public.staff_logins set failed_count = 0, locked_until = null,
    reset_requested_at = case when password_set_at is null then reset_requested_at end
  where user_id = v_user.id;
  return jsonb_build_object(
    'status', case when v_login.password_set_at is null then 'new' else 'ok' end,
    'user_id', v_user.id, 'badge', v_user.badge, 'auth_user_id', v_auth_id, 'email', v_auth_email);
end $$;

-- After the Edge Function has stored the person's own password in Supabase Auth.
create function public.staff_login_ready(p_user_id uuid, p_auth_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.app_users set auth_user_id = p_auth_user_id, must_change_password = false
  where id = p_user_id and active;
  if not found then raise exception 'That person is not on the active roster.'; end if;
  insert into public.staff_logins (user_id, password_set_at) values (p_user_id, now())
  on conflict (user_id) do update set password_set_at = now(), failed_count = 0,
    locked_until = null, reset_requested_at = null;
end $$;

-- ---------- forgot password ----------
-- Signed out. Never says whether the username exists; only flags it for the admins.
create function public.request_password_reset(p_username text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.staff_logins (user_id, reset_requested_at)
  select id, now() from public.app_users where lower(btrim(p_username)) in (username, badge) and active
  on conflict (user_id) do update set reset_requested_at = now();
end $$;

-- Admin > People: who has set a password, who asked for a reset, who is locked out.
create function public.people_login_state()
returns table (user_id uuid, password_set boolean, reset_requested_at timestamptz, locked boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_permission('admin.manage');
  return query select l.user_id, l.password_set_at is not null, l.reset_requested_at, coalesce(l.locked_until > now(), false)
    from public.staff_logins l join public.app_users u on u.id = l.user_id
    where u.organization_id = public.current_org();
end $$;

-- Back to the preset password. The old password stops working and they are signed out everywhere.
create function public.admin_reset_login(p_user_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare v_auth uuid;
begin
  perform public._require_permission('admin.manage');
  select auth_user_id into v_auth from public.app_users
  where id = p_user_id and organization_id = public.current_org() and active;
  if not found then raise exception 'That person is not on the active roster.'; end if;
  insert into public.staff_logins (user_id) values (p_user_id)
  on conflict (user_id) do update set password_set_at = null, failed_count = 0,
    locked_until = null, reset_requested_at = null;
  if v_auth is not null then
    update auth.users set encrypted_password =
      extensions.crypt(gen_random_uuid()::text || gen_random_uuid()::text, extensions.gen_salt('bf', 10))
    where id = v_auth;
    delete from auth.sessions where user_id = v_auth;
  end if;
end $$;

revoke all on function public._username_base(text), public._free_username(text, uuid), public._set_username(),
  public.staff_login_check(text, text), public.staff_login_ready(uuid, uuid),
  public.request_password_reset(text), public.people_login_state(), public.admin_reset_login(uuid)
  from public, anon, authenticated;
grant execute on function public.request_password_reset(text) to anon, authenticated;
grant execute on function public.people_login_state(), public.admin_reset_login(uuid) to authenticated;
