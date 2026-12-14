-- Personal 4-digit PINs for the testing-phase badge sign-in (owner request, Dec 14, 2026).
-- First sign-in: badge + shared PIN, then the person must create their own 4-digit PIN.
-- After that only their own PIN works for that badge. See supabase/functions/pin-login.
-- Stores a salted PBKDF2 hash only. Wrong tries are counted per badge, and the badge
-- is locked for 15 minutes after 5 wrong tries (also for shared-PIN tries).
-- RLS on, no policies, no grants: only the pin-login function (service role) reads it.
create table public.badge_pins (
  badge text primary key check (badge ~ '^70[0-9]{3}$'),
  pin_hash text check (pin_hash is null or pin_hash ~ '^pbkdf2\$[0-9]+\$[0-9a-f]{32}\$[0-9a-f]{64}$'),
  failed_count integer not null default 0 check (failed_count >= 0),
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.badge_pins enable row level security;
revoke all on public.badge_pins from public, anon, authenticated;

-- Forgot PIN: an admin clears it. The badge then signs in with the shared PIN again
-- and must create a new personal PIN.
create function public.admin_reset_badge_pin(p_badge text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public._require_permission('admin.manage');
  if p_badge is null or p_badge !~ '^70[0-9]{3}$' then
    raise exception 'Enter a five-digit badge beginning with 70.';
  end if;
  if not exists (select 1 from public.app_users
    where badge = p_badge and organization_id = public.current_org()) then
    raise exception 'That badge is not on the roster.';
  end if;
  delete from public.badge_pins where badge = p_badge;
end $$;

revoke all on function public.admin_reset_badge_pin(text) from public, anon, authenticated;
grant execute on function public.admin_reset_badge_pin(text) to authenticated;
