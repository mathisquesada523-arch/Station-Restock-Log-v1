-- Report submission is the FTO's work time. Approval records the supervisor's time.
create or replace function public.my_home_count()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('stock.read_home');
begin
  return (
    select jsonb_build_object('submitted_at', r.submitted_at,
      'counted', jsonb_array_length(r.lines), 'total', r.items_total)
    from public.fto_reports r
    where r.organization_id = public.current_org()
      and r.submitted_by = v_actor
      and r.location_id = public.current_home_location()
      and jsonb_array_length(r.lines) > 0
    order by r.submitted_at desc, r.id desc limit 1
  );
end;
$$;
revoke all on function public.my_home_count() from public, anon, authenticated;
grant execute on function public.my_home_count() to authenticated;
