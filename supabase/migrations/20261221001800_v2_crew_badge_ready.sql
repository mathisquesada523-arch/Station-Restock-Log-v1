-- Crew screens accept any agency badge (owner, Dec 21, 2026, finding 1: no EMTs were on the
-- roster, so every crew log, rig check and EOM was refused). Before saving, the crew screens call
-- crew_badge_ready: a badge from 70001 to 70999 that is not on the roster yet is added as an EMT
-- ("Badge 70123"), the same way the testing sign-in adds a new badge. A badge already on the
-- roster is left exactly as it is (a turned-off badge stays turned off and is still refused).
-- Later: real per-person sign-ins and an imported roster replace this. No data is changed here.

create or replace function public.crew_badge_ready(p_badge text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := public.default_org();
  v_badge text := btrim(coalesce(p_badge, ''));
  v_u public.app_users%rowtype;
begin
  select * into v_u from public.app_users where organization_id = v_org and badge = v_badge;
  if found then
    if not v_u.active then raise exception 'Badge % is turned off. Ask a supervisor.', v_badge; end if;
    return jsonb_build_object('status', 'ok', 'added', false);
  end if;
  if v_badge !~ '^70[0-9]{3}$' or v_badge = '70000' then
    raise exception 'Enter your 5-digit badge number (70001 to 70999).';
  end if;
  insert into public.app_users (organization_id, badge, display_name, role)
  values (v_org, v_badge, 'Badge ' || v_badge, 'emt')
  on conflict (organization_id, badge) do nothing;
  return jsonb_build_object('status', 'ok', 'added', true);
end $$;
revoke all on function public.crew_badge_ready(text) from public, anon, authenticated;
grant execute on function public.crew_badge_ready(text) to anon, authenticated;
