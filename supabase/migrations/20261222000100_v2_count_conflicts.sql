-- Read the display values and their item history in one statement snapshot.
-- Include outbound transfers, reversals and empty cylinders under their full tank.
create function public._count_versions(p_location uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, rev), '{}') from (
    select coalesce(i.empty_of,i.id) k,
      md5(string_agg(e.id::text || ':' || e.quantity::text || ':' || e.is_void::text, ',' order by e.id)) rev
    from public.stock_events e join public.items i on i.id=e.item_id
    where (e.location_id=p_location or e.from_location_id=p_location)
      and i.organization_id=public.current_org()
    group by coalesce(i.empty_of,i.id)
  ) t
$$;
revoke all on function public._count_versions(uuid) from public, anon, authenticated;

create function public.count_snapshot(p_location_id uuid, p_report boolean)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_rows jsonb;
begin
  if p_report then
    select jsonb_agg(r) into v_rows from public.station_live_counts(p_location_id) r;
  else
    perform public._require_permission('walkthrough.write');
    select jsonb_agg(r) into v_rows from public.stock_levels(p_location_id) r;
  end if;
  return jsonb_build_object('station',p_location_id,'rows',coalesce(v_rows,'[]'),
    'versions',public._count_versions(p_location_id));
end $$;

create function public.save_checked_count(p_location_id uuid, p_report boolean,
  p_lines jsonb, p_versions jsonb, p_client_submission_id text, p_note text,
  p_empties jsonb default '[]')
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_now jsonb;
  v_conflicts jsonb;
  v_result jsonb;
  v_fix jsonb;
  v_org uuid := public.current_org();
begin
  if p_report then
    perform public._require_permission('report.submit');
    if p_empties <> '[]'::jsonb then raise exception 'Use the station report for empty tanks.'; end if;
  else
    perform public._require_permission('walkthrough.write');
  end if;
  if not exists(select from public.locations where id=p_location_id and organization_id=v_org and active)
    then raise exception 'Pick a station.'; end if;
  -- Serialize the short check/write window with all ledger writers, including crew submissions.
  perform pg_advisory_xact_lock(hashtextextended(p_location_id::text,0));
  lock table public.stock_events in share row exclusive mode;
  -- Network retry of a successful save must still return the original receipt.
  if p_report and exists(select from public.fto_reports where organization_id=v_org and client_submission_id=p_client_submission_id) then
    return public.submit_fto_report(p_location_id,p_lines,p_note,p_client_submission_id);
  elsif not p_report and exists(select from public.batches where organization_id=v_org and client_submission_id=p_client_submission_id) then
    return public.record_walkthrough(p_location_id,p_lines,true,p_client_submission_id,p_note);
  end if;
  v_now := public._count_versions(p_location_id);
  select jsonb_agg(id) into v_conflicts from (
    select distinct x->>'item_id' id from jsonb_array_elements(p_lines || p_empties) x
  ) s where p_versions is null or jsonb_typeof(p_versions) <> 'object'
    or (p_versions->>id) is distinct from (v_now->>id);
  if v_conflicts is not null then
    return jsonb_build_object('status','conflict','items',v_conflicts);
  end if;
  if p_report then
    return public.submit_fto_report(p_location_id,p_lines,p_note,p_client_submission_id);
  end if;
  if jsonb_array_length(p_lines)>0 then
    v_result := public.record_walkthrough(p_location_id,p_lines,true,p_client_submission_id,p_note);
  else
    v_result := jsonb_build_object('status','ok','counts',0,'needs',0);
  end if;
  for v_fix in select * from jsonb_array_elements(p_empties) loop
    perform public.set_empty_tanks(p_location_id,(v_fix->>'item_id')::uuid,(v_fix->>'qty')::int);
  end loop;
  return v_result;
end $$;

-- Mirror review_fto_report's guard so old reports also stay blocked after refresh.
create function public.stale_report_ids()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public._require_permission('walkthrough.write');
  return coalesce((select jsonb_agg(r.id) from public.fto_reports r
    where r.organization_id=public.current_org() and r.status='open' and exists (
      select from jsonb_array_elements(r.lines) x join public.stock_events e
        on e.location_id=r.location_id or e.from_location_id=r.location_id
      join public.items i on i.id=e.item_id
      where e.recorded_at>r.submitted_at and (
        (x->>'count' is not null and i.id=(x->>'item_id')::uuid) or
        (x->>'empty' is not null and i.empty_of=(x->>'item_id')::uuid and i.active)
      )
    )), '[]');
end $$;
revoke all on function public.count_snapshot(uuid,boolean), public.save_checked_count(uuid,boolean,jsonb,jsonb,text,text,jsonb), public.stale_report_ids() from public,anon,authenticated;
grant execute on function public.count_snapshot(uuid,boolean), public.save_checked_count(uuid,boolean,jsonb,jsonb,text,text,jsonb), public.stale_report_ids() to authenticated;
