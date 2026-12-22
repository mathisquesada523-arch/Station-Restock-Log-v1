-- Announcement page (owner, Dec 22, 2026): supervisors and admins write announcements and turn the
-- page ON or OFF. While it is on, everyone sees it right after signing in. It can also show which
-- vehicle each unit is on (read from VPM, which rig checks keep current; nothing is typed twice).
-- Starts OFF and empty. Adds two tables and four functions; no existing data or function changes.

create table public.announcement_settings (
  organization_id uuid primary key default public.default_org() references public.organizations (id),
  page_on boolean not null default false,
  show_units boolean not null default false
);
create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null default public.default_org() references public.organizations (id),
  title text not null check (char_length(title) between 1 and 80),
  body text not null default '' check (char_length(body) <= 2000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.app_users (id)
);
create index announcements_org on public.announcements (organization_id, created_at desc);

-- Functions only: no direct reads or writes.
alter table public.announcement_settings enable row level security;
alter table public.announcements enable row level security;
revoke all on public.announcement_settings, public.announcements from public, anon, authenticated;

create trigger audit_announcement_settings after insert or update or delete on public.announcement_settings
  for each row execute function public.audit_config_change();
create trigger audit_announcements after insert or update or delete on public.announcements
  for each row execute function public.audit_config_change();

-- Everyone signed in reads it. Hidden announcements, and anything while the page is off, go only
-- to the people who can edit it.
create function public.announcement_page() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid := public.current_org();
  v_edit boolean := public.has_permission('walkthrough.write');
  v_on boolean;
  v_units boolean;
begin
  if v_org is null then
    raise exception 'You need to sign in first.' using errcode = '42501';
  end if;
  select page_on, show_units into v_on, v_units from public.announcement_settings where organization_id = v_org;
  v_on := coalesce(v_on, false);
  v_units := coalesce(v_units, false);
  return jsonb_build_object('on', v_on, 'show_units', v_units, 'can_edit', v_edit,
    'announcements', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'title', a.title, 'body', a.body, 'active', a.active,
        'updated_at', a.updated_at, 'by', u.display_name) order by a.created_at desc, a.id)
      from public.announcements a left join public.app_users u on u.id = a.updated_by
      where a.organization_id = v_org and (v_edit or (v_on and a.active))), '[]'::jsonb),
    'units', case when v_edit or (v_on and v_units) then coalesce((
      select jsonb_agg(jsonb_build_object('unit', public._rig_unit_of(p.info), 'vehicle', v.label, 'status', p.info ->> 'status', 'region', r.name)
        order by r.sort_order nulls last, public._rig_unit_of(p.info), v.sort_order, v.label)
      from public.eom_vehicles v join public.vpm_profiles p on p.vehicle = v.id
      -- The first digit of the unit number is its region (MS311 = 3, Central). Event and MS9xx units have none.
      left join public.regions r on r.organization_id = v_org
        and r.code::text = substring(upper(public._rig_unit_of(p.info)) from '^MS([0-9])')
      where v.organization_id = v_org and v.active and public._rig_unit_of(p.info) is not null), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;

create function public.set_announcement_page(p_on boolean, p_show_units boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_permission('walkthrough.write') then
    raise exception 'Only supervisors and admins can change announcements.' using errcode = '42501';
  end if;
  if p_on is null or p_show_units is null then raise exception 'Choose on or off.'; end if;
  insert into public.announcement_settings (organization_id, page_on, show_units)
    values (public.current_org(), p_on, p_show_units)
    on conflict (organization_id) do update set page_on = excluded.page_on, show_units = excluded.show_units;
end $$;

-- p_id null adds one.
create function public.save_announcement(p_id uuid, p_title text, p_body text, p_active boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_title text := btrim(coalesce(p_title, ''));
  v_body text := btrim(coalesce(p_body, ''), E' \n\r\t');
begin
  if not public.has_permission('walkthrough.write') then
    raise exception 'Only supervisors and admins can change announcements.' using errcode = '42501';
  end if;
  if char_length(v_title) not between 1 and 80 then raise exception 'Enter a title, up to 80 characters.'; end if;
  if char_length(v_body) > 2000 then raise exception 'Keep the message under 2,000 characters.'; end if;
  if p_id is null then
    insert into public.announcements (organization_id, title, body, active, updated_by)
      values (public.current_org(), v_title, v_body, coalesce(p_active, true), public.current_app_user_id())
      returning id into v_id;
  else
    update public.announcements set title = v_title, body = v_body, active = coalesce(p_active, active),
      updated_at = now(), updated_by = public.current_app_user_id()
      where id = p_id and organization_id = public.current_org() returning id into v_id;
    if v_id is null then raise exception 'That announcement was deleted. Refresh the page.'; end if;
  end if;
  return v_id;
end $$;

create function public.delete_announcement(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.has_permission('walkthrough.write') then
    raise exception 'Only supervisors and admins can change announcements.' using errcode = '42501';
  end if;
  delete from public.announcements where id = p_id and organization_id = public.current_org();
end $$;

revoke all on function public.announcement_page(), public.set_announcement_page(boolean, boolean),
  public.save_announcement(uuid, text, text, boolean), public.delete_announcement(uuid) from public, anon, authenticated;
grant execute on function public.announcement_page(), public.set_announcement_page(boolean, boolean),
  public.save_announcement(uuid, text, text, boolean), public.delete_announcement(uuid) to authenticated;
notify pgrst, 'reload schema';
