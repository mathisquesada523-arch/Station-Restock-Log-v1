-- Isolated admin demo ONLY, after admin-demo-reset.sql. Never a production migration.
-- Owner, Dec 23, 2026: Reset Demo clears what people SENT as tests and keeps everything they
-- SET UP (people, vehicles, units, bottles, supplies, PARs, templates, announcements).
-- Replaces one function. Changes no data by itself, safe to run again.
begin;
do $$
begin
 if to_regclass('demo_private.invites') is null or to_regclass('demo_private.fleet_start') is null
    or (select count(*) from public.organizations) <> 1
 then raise exception 'Requires the isolated admin demo'; end if;
end $$;

create or replace function public.admin_demo_reset(confirmation text, expected_generation bigint) returns void
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare
 actor public.app_users%rowtype;
 e record; o record; b jsonb; t jsonb; unit_now text;
begin
 select u.* into actor from public.app_users u join demo_private.invites i on i.person=u.id
 where u.auth_user_id=auth.uid() and u.active and not u.must_change_password and u.role='admin'
 for share of u;
 if not found or confirmation is distinct from 'RESET' then raise insufficient_privilege; end if;
 lock table demo_private.reset_log in exclusive mode;
 if expected_generation is distinct from coalesce((select max(generation) from demo_private.reset_log),0)
 then raise exception 'Another Admin reset the demo. Refresh first.'; end if;
 if (select count(*) from public.organizations) <> 1 or not exists(select from demo_private.fleet_start)
 then raise exception 'Invalid demo baseline'; end if;

 -- No CASCADE, no sequence reuse. New dependencies must be reviewed.
 lock table public.eom_findings,public.eom_reviews,public.eom_dates,public.eom_checks,public.rig_checks,public.vpm_events,public.oxygen_bottle_moves,public.set_aside_adds,public.set_asides,public.stock_events,public.needs,public.batches,public.fto_reports,public.submission_guard,public.oxygen_bottles,public.vpm_profiles in share row exclusive mode;

 -- Bottles stay where staff last marked them. Test trips (crew use, moves, vendor swaps) are
 -- undone: back to the last "seen" place, or to where the bottle was before its first trip.
 -- Bottles without history, and their type and hydro dates, are not touched.
 update public.oxygen_bottles x set status=k.status, location_id=k.place, updated_at=k.at, updated_by=k.who
 from (
  select f.bottle_id,
   case when s.id is null then f.from_status else s.to_status end status,
   case when s.id is null then f.from_location_id else s.to_location_id end place,
   s.at, s.actor_user_id who
  from (select distinct on (bottle_id) * from public.oxygen_bottle_moves order by bottle_id,id) f
  left join (select distinct on (bottle_id) * from public.oxygen_bottle_moves where kind='seen' order by bottle_id,id desc) s
   using (bottle_id)
 ) k
 where k.bottle_id=x.id and (x.status,x.location_id) is distinct from (k.status,k.place);

 -- Vehicle details stay as entered. Units stay as staff set them. If a rig check moved a unit,
 -- replay only the staff changes over the last kept assignments.
 if exists(select from public.vpm_events where kind='Transfer' and details->>'source'='Rig check') then
  create temp table fleet_kept on commit drop as
   select p.vehicle, (p.info-'transfer') || case when f.info ? 'transfer'
     then jsonb_build_object('transfer',f.info->'transfer') else '{}'::jsonb end info
   from public.vpm_profiles p left join demo_private.fleet_start f using (vehicle);
  for e in select * from public.vpm_events where kind='Transfer'
    and details->>'source' is distinct from 'Rig check' order by entered,id loop
   select info into b from pg_temp.fleet_kept where vehicle=e.vehicle;
   t:=e.details-'status';
   if e.details->>'source'='Announcement page' then t:=t-'source'-'note'; end if;
   if not t ? 'region' and (e.details->>'source' is distinct from 'Announcement page'
     or upper(btrim(t->>'unit'))=upper(btrim(b->>'unit'))) then t:=null; end if;
   b:=(b-'transfer') || case when t is null then '{}'::jsonb else jsonb_build_object('transfer',t) end;
   update pg_temp.fleet_kept set info=b where vehicle=e.vehicle;
   unit_now:=upper(public._rig_unit_of(b));
   -- One vehicle per unit, as the app does.
   for o in select * from pg_temp.fleet_kept where vehicle<>e.vehicle and upper(public._rig_unit_of(info))=unit_now loop
    update pg_temp.fleet_kept set info=(o.info-'transfer') || jsonb_build_object('transfer',
     coalesce(o.info->'transfer',jsonb_strip_nulls(jsonb_build_object('region',o.info->'region','station',o.info->'station')))-'unit')
     where vehicle=o.vehicle;
   end loop;
  end loop;
  update public.vpm_profiles p set info=k.info from pg_temp.fleet_kept k where k.vehicle=p.vehicle and p.info<>k.info;
  drop table pg_temp.fleet_kept;
 end if;

 -- Shop trips and LOF tickets are test activity. The next service number stays as last typed
 -- in Edit vehicle; a test pickup does not move it.
 update public.vpm_profiles p set rev=p.rev+1,
  info=(p.info-array['ticket','status','awaySince','target'])
   || coalesce((select jsonb_object_agg(k,v) from demo_private.fleet_start f cross join lateral jsonb_each(f.info) kv(k,v)
        where f.vehicle=p.vehicle and k in ('ticket','status','awaySince')),'{}'::jsonb)
   || jsonb_strip_nulls(jsonb_build_object('target',
       case when typed.id is null then (select f.info->'target' from demo_private.fleet_start f where f.vehicle=p.vehicle)
        else typed.details->'target' end))
 from public.vpm_profiles q
 left join lateral (select v.id,v.details from public.vpm_events v where v.vehicle=q.vehicle and v.kind='Profile'
   order by v.entered desc,v.id limit 1) typed on true
 where q.vehicle=p.vehicle;

 -- The web connection refuses DELETE without WHERE (pg-safeupdate).
 perform set_config('restock.admin_delete','on',true);
 delete from public.eom_findings where true;
 delete from public.eom_reviews where true;
 delete from public.eom_dates where true;
 delete from public.eom_checks where true;
 delete from public.rig_checks where true;
 delete from public.vpm_events where true;
 delete from public.oxygen_bottle_moves where true;
 delete from public.set_aside_adds where true;
 delete from public.set_asides where true;
 delete from public.stock_events where true;
 delete from public.needs where true;
 delete from public.batches where true;
 delete from public.fto_reports where true;
 delete from public.submission_guard where true;
 perform set_config('restock.admin_delete','off',true);
 delete from public.config_changes where true;

 -- What was kept is the starting point for the next reset.
 delete from demo_private.fleet_start where true;
 insert into demo_private.fleet_start(vehicle,info) select vehicle,info from public.vpm_profiles;
 insert into demo_private.reset_log(operator_id,operator_name) values(actor.id,actor.display_name);
end $$;
revoke all on function public.admin_demo_reset(text,bigint) from public,anon,authenticated;
grant execute on function public.admin_demo_reset(text,bigint) to authenticated;
commit;
