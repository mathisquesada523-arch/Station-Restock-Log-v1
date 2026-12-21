-- EOM shows ambulances only (owner, Dec 21, 2026, finding 13). VPM and EOM share eom_vehicles, so SUVs,
-- QRVs, TMUs, Gator, ASAP and MCRU had appeared on the EOM board. An ambulance = VPM type "Ambulance",
-- SO-90 / SO-91 (Transit Van Ambulance, same rule as the VPM Ambulances tab), or a vehicle with no VPM
-- profile yet (the original EOM roster SO-50..91). Same eom_board as 20261219000100 apart from this filter.
-- Past EOM checks are kept; no data is changed.

create or replace function public._eom_is_ambulance(p_vehicle uuid, p_label text)
returns boolean language sql stable security definer set search_path = '' as $$
  select upper(btrim(p_label)) in ('SO-90', 'SO-91')
    or not exists (select 1 from public.vpm_profiles p where p.vehicle = p_vehicle)
    or exists (select 1 from public.vpm_profiles p where p.vehicle = p_vehicle and upper(btrim(p.info ->> 'type')) = 'AMBULANCE')
$$;
revoke all on function public._eom_is_ambulance(uuid, text) from public, anon, authenticated;

create or replace function public.eom_board(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid := public.default_org();
  v_staff boolean := public.has_permission('logs.read_all') or public.has_permission('walkthrough.write');
  v_month date := coalesce(date_trunc('month', p_month)::date, public._eom_month());
  v_tz text;
begin
  select timezone into v_tz from public.app_settings where organization_id = v_org;
  return jsonb_build_object(
    'month', v_month,
    'current_month', public._eom_month(),
    'timezone', coalesce(v_tz, 'America/New_York'),
    'staff', v_staff,
    'vehicles', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'label', v.label, 'in_service', v.in_service,
        'active', v.active, 'note', v.note) order by v.sort_order, v.label)
      from public.eom_vehicles v where v.organization_id = v_org and (v.active or v_staff)
        and public._eom_is_ambulance(v.id, v.label)), '[]'::jsonb),
    'kits', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'is_spare', k.is_spare,
        'active', k.active, 'home_location_id', k.home_location_id,
        'home_name', case when l.name = 'Station 11 / Freehold' then 'Freehold' else l.name end) order by k.sort_order, k.label)
      from public.eom_kits k left join public.locations l on l.id = k.home_location_id
      where k.organization_id = v_org and (k.active or v_staff)), '[]'::jsonb),
    'checks', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'piece', c.piece, 'vehicle_id', c.vehicle_id,
        'kit_id', c.kit_id, 'submitted_at', c.submitted_at, 'badge', c.badge, 'all_ok', c.all_ok,
        'name', case when v_staff then u.display_name end,
        'note', case when v_staff then c.note end,
        'sections', case when v_staff then c.sections end) order by c.submitted_at)
      from public.eom_checks c join public.app_users u on u.id = c.user_id
      where c.organization_id = v_org and c.month = v_month), '[]'::jsonb),
    -- Latest value of each key date up to the end of this month (and whether it was set this month).
    'dates', coalesce((select jsonb_agg(jsonb_build_object('vehicle_id', d.vehicle_id, 'kit_id', d.kit_id, 'key', d.key,
        'value_month', d.value_month, 'value_bool', d.value_bool, 'this_month', d.month = v_month, 'set_at', d.set_at))
      from (select distinct on (coalesce(x.vehicle_id, x.kit_id), x.key) x.*
            from public.eom_dates x where x.organization_id = v_org and x.month <= v_month
            order by coalesce(x.vehicle_id, x.kit_id), x.key, x.month desc, x.set_at desc) d), '[]'::jsonb),
    'findings', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'check_id', f.check_id, 'vehicle_id', f.vehicle_id,
        'kit_id', f.kit_id, 'item', f.item, 'qty', f.qty, 'exp_month', f.exp_month, 'replaced', f.replaced,
        'from_location_id', f.from_location_id,
        'from_name', case when fl.name = 'Station 11 / Freehold' then 'Freehold' else fl.name end,
        'needs_supervisor', f.needs_supervisor, 'resolved_at', f.resolved_at,
        'resolved_by_name', case when v_staff then ru.display_name end) order by f.exp_month nulls last, f.item)
      from public.eom_findings f
      left join public.locations fl on fl.id = f.from_location_id
      left join public.app_users ru on ru.id = f.resolved_by
      where f.organization_id = v_org and f.month = v_month), '[]'::jsonb),
    'reviews', coalesce((select jsonb_agg(jsonb_build_object('vehicle_id', r.vehicle_id, 'kit_id', r.kit_id,
        'reviewed_at', r.reviewed_at, 'name', case when v_staff then u.display_name end))
      from public.eom_reviews r join public.app_users u on u.id = r.reviewed_by
      where r.organization_id = v_org and r.month = v_month), '[]'::jsonb)
  );
end $$;
