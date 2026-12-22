-- Crew entries belong to the signed-in account (owner, Dec 22, 2026).
-- Before: anyone, signed out, could save a supply log, rig check or EOM check under any badge number.
-- Now: the five crew functions need a sign-in and only accept that person's own badge.
--   * Each function keeps its name and arguments. The old body moved, unchanged, to _<name>
--     (not callable by the app); the public one checks who is signed in, then runs it.
--     A later change to the body goes in _<name>.
--   * The badge the screen sends is only compared: a page left open after someone else signed in
--     is refused instead of saving under the wrong person.
-- crew_badge_ready (signed-out callers could add roster rows) is removed: people are on the
-- roster before they can sign in. No data is changed.
-- GO LIVE: apply this AFTER the new front end is served; the old one saves signed out.

create function public._crew_badge(p_badge text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare v_badge text;
begin
  if auth.uid() is null then
    raise exception 'You need to sign in first.' using errcode = '42501';
  end if;
  select badge into v_badge from public.app_users
  where auth_user_id = auth.uid() and active and organization_id = public.default_org();
  if v_badge is null then
    raise exception 'Your account is not on the active roster. Ask a supervisor.' using errcode = '42501';
  end if;
  if btrim(coalesce(p_badge, '')) <> v_badge then
    raise exception 'You are signed in as badge %. Reload the page, then try again.', v_badge using errcode = '42501';
  end if;
  return v_badge;
end $$;

alter function public.submit_usage(text, uuid, jsonb, text, text, boolean) rename to _submit_usage;
alter function public.crew_bottle_numbers(text, text, jsonb, text) rename to _crew_bottle_numbers;
alter function public.submit_rig_check(text, uuid, text, jsonb, text, text, text, text) rename to _submit_rig_check;
alter function public.rig_check_conflicts(text, uuid, text) rename to _rig_check_conflicts;
alter function public.submit_eom_check(text, text, uuid, uuid, jsonb, jsonb, jsonb, text, text, text) rename to _submit_eom_check;

create function public.submit_usage(p_badge text, p_location_id uuid, p_lines jsonb, p_client_submission_id text,
  p_device_label text default null, p_used_earlier boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return public._submit_usage(public._crew_badge(p_badge), p_location_id, p_lines, p_client_submission_id, p_device_label, p_used_earlier);
end $$;

create function public.crew_bottle_numbers(p_badge text, p_client_submission_id text, p_lines jsonb, p_device_label text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return public._crew_bottle_numbers(public._crew_badge(p_badge), p_client_submission_id, p_lines, p_device_label);
end $$;

create function public.submit_rig_check(p_badge text, p_vehicle_id uuid, p_unit text, p_answers jsonb, p_reason text default null,
  p_switch_reason text default null, p_client_submission_id text default null, p_device_label text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return public._submit_rig_check(public._crew_badge(p_badge), p_vehicle_id, p_unit, p_answers, p_reason, p_switch_reason, p_client_submission_id, p_device_label);
end $$;

create function public.rig_check_conflicts(p_badge text, p_vehicle_id uuid, p_unit text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  return public._rig_check_conflicts(public._crew_badge(p_badge), p_vehicle_id, p_unit);
end $$;

create function public.submit_eom_check(p_badge text, p_piece text, p_vehicle_id uuid, p_kit_id uuid, p_sections jsonb,
  p_findings jsonb default '[]'::jsonb, p_dates jsonb default '[]'::jsonb, p_note text default null,
  p_client_submission_id text default null, p_device_label text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return public._submit_eom_check(public._crew_badge(p_badge), p_piece, p_vehicle_id, p_kit_id, p_sections, p_findings, p_dates, p_note, p_client_submission_id, p_device_label);
end $$;

drop function public.crew_badge_ready(text);

-- Renamed functions keep their old grants, so take them away explicitly.
revoke all on function
  public._crew_badge(text),
  public._submit_usage(text, uuid, jsonb, text, text, boolean),
  public._crew_bottle_numbers(text, text, jsonb, text),
  public._submit_rig_check(text, uuid, text, jsonb, text, text, text, text),
  public._rig_check_conflicts(text, uuid, text),
  public._submit_eom_check(text, text, uuid, uuid, jsonb, jsonb, jsonb, text, text, text),
  public.submit_usage(text, uuid, jsonb, text, text, boolean),
  public.crew_bottle_numbers(text, text, jsonb, text),
  public.submit_rig_check(text, uuid, text, jsonb, text, text, text, text),
  public.rig_check_conflicts(text, uuid, text),
  public.submit_eom_check(text, text, uuid, uuid, jsonb, jsonb, jsonb, text, text, text)
  from public, anon, authenticated;
grant execute on function
  public.submit_usage(text, uuid, jsonb, text, text, boolean),
  public.crew_bottle_numbers(text, text, jsonb, text),
  public.submit_rig_check(text, uuid, text, jsonb, text, text, text, text),
  public.rig_check_conflicts(text, uuid, text),
  public.submit_eom_check(text, text, uuid, uuid, jsonb, jsonb, jsonb, text, text, text)
  to authenticated;
