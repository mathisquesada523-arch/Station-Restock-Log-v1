-- Run ONLY on a throwaway local copy of the demo database with both reset scripts installed.
-- Everything rolls back. Setup work, then test entries, then a reset: setup must be identical.
\set ON_ERROR_STOP 1
-- The web connection blocks DELETE/UPDATE without WHERE, so test under the same rule.
load 'safeupdate';
begin;
update app_users set auth_user_id=id,must_change_password=false where id in (select person from demo_private.invites);
create function pg_temp.act(r text) returns void language sql as $$
 select set_config('request.jwt.claim.sub',(select person::text from demo_private.invites join app_users on person=id where role::text=r order by id limit 1),true) $$;
create function pg_temp.veh(n int) returns uuid language sql as $$
 select vehicle from (select p.vehicle,row_number() over (order by v.label) rn from vpm_profiles p join eom_vehicles v on v.id=p.vehicle
 where v.active and _rig_unit_of(p.info) is not null and v.label ~ '^SO-[5-7]' and p.info->>'status' is distinct from 'Away for repairs') x where rn=n $$;
create function pg_temp.unit(n int) returns text language sql as $$ select _rig_unit_of(info) from vpm_profiles where vehicle=pg_temp.veh(n) $$;
create function pg_temp.save(v uuid,k text,d jsonb) returns void language sql as $$
 select vpm_save(jsonb_build_array(jsonb_build_object('id',v,'kind',k,'rev',(select rev from vpm_profiles where vehicle=v),'data',d))) $$;
create function pg_temp.rig(v uuid,u text) returns void language sql as $$
 select _rig_set_unit(organization_id,v,u,id,display_name,'Rig check test') from app_users where role='admin' limit 1 $$;
create function pg_temp.snap() returns table(t text,h text) language plpgsql as $$
declare n text; begin
 foreach n in array string_to_array('organizations app_settings role_permissions regions par_templates locations categories items app_users par_overrides storage_spots storage_spot_items eom_vehicles eom_kits rig_lists announcements announcement_settings staff_logins login_settings vpm_roster_changes feedback',' ') loop
  return query execute format('select %L::text, md5(coalesce(string_agg(x::text,%L order by x::text),%L)) from public.%I x',n,'|','',n); end loop;
 return query select 'bottles', md5(string_agg(to_jsonb(b)::text,'|' order by number)) from oxygen_bottles b;
 return query select 'fleet '||v.label, ((info-'unit'-'transfer')||case when info->'transfer' ? 'region' and (info->'transfer'->>'region',info->'transfer'->>'station') is distinct from (info->>'region',info->>'station')
  then jsonb_build_object('transfer',(info->'transfer')-'unit') else '{}'::jsonb end)::text from vpm_profiles p join eom_vehicles v on v.id=p.vehicle;
end $$;
select pg_temp.act('admin');
create temp table ids as select n,pg_temp.veh(n) v,pg_temp.unit(n) u from generate_series(1,9) n;
\echo '-- nine vehicles, units'
select count(*),count(distinct u) from ids;
create function pg_temp.v(i int) returns uuid language sql as 'select v from ids where n=i';
create function pg_temp.u(i int) returns text language sql as 'select u from ids where n=i';
create temp table stn as select id,row_number() over(order by station_number) n from locations where type::text<>'hub' and active and station_number<>32;

-- A rig check test first, so later setup lands on top of it.
select pg_temp.rig(pg_temp.v(2),pg_temp.u(1));
-- SETUP
insert into announcements(organization_id,title,body) select id,'Keep me','Setup' from organizations;
select admin_set_par((select id from stn where n=1),(select jsonb_build_array(jsonb_build_object('item_id',id,'par',17)) from items where active and tank_size is null and not hub_only limit 1)) is not null;
select mark_oxygen_bottles((select id from stn where n=1),'[{"number":"D0001","status":"full"},{"number":"D0002","status":"full"},{"number":"D0003","status":"empty"}]',null) is not null;
select set_bottle_type('D0009','steel') is null;
select set_bottle_hydro('D0010','2025-01-01','2030-01-01') is null;
select set_unit_vehicles(jsonb_build_array(jsonb_build_object('unit',pg_temp.u(3),'vehicle',pg_temp.v(4),'was',jsonb_build_array(pg_temp.v(3))))) is not null;
select pg_temp.save(pg_temp.v(5),'Transfer','{"station":"31"}'::jsonb||jsonb_build_object('unit',pg_temp.u(5)));
select pg_temp.save(pg_temp.v(6),'Profile',(select (info-'transfer'-'ticket'-'status'-'awaySince'-'scan')||jsonb_build_object('label',label,'active',active,'height','9''1"','basis','hours','interval',450,'warning',50,'target',7777) from vpm_profiles join eom_vehicles on id=vehicle where vehicle=pg_temp.v(6)));
select pg_temp.save(null,'Profile','{"label":"SO-999","basis":"hours","interval":450,"warning":50,"target":500,"type":"Ambulance"}') where false;
-- Undo the first rig test by hand, then record what setup looks like.
update vpm_profiles p set info=f.info from demo_private.fleet_start f where f.vehicle=p.vehicle and p.vehicle in (pg_temp.v(1),pg_temp.v(2));
create temp table kept as select * from pg_temp.snap();
update vpm_profiles set info=info||jsonb_build_object('transfer',(select details-'source'-'note' from vpm_events e where e.vehicle=vpm_profiles.vehicle and kind='Transfer' limit 1)) where vehicle in (pg_temp.v(1),pg_temp.v(2));

-- TESTS SENT
select pg_temp.rig(pg_temp.v(7),pg_temp.u(3)); -- unit staff placed, moved by a crew
select pg_temp.rig(pg_temp.v(8),pg_temp.u(5));
select pg_temp.rig(pg_temp.v(6),pg_temp.u(9));
select _bottle_set(id,'truck',null,null,'crew') from oxygen_bottles where number in ('D0001','D0050');
select _bottle_set(id,'full',(select id from stn where n=2),null,'move') from oxygen_bottles where number='D0002';
select _bottle_set(id,'vendor',null,null,'vendor_out') from oxygen_bottles where number='D0003';
select mog_fill('D0002',(select id from stn where n=1),200,2000,null) is not null;
select pg_temp.save(pg_temp.v(9),'Damage','{"description":"x","location":"Front"}');
update vpm_profiles set info=info||'{"ticket":"In Progress","status":"Away for repairs","awaySince":"2026-12-23T00:00:00Z","target":99999}' where vehicle in (pg_temp.v(6),pg_temp.v(9));
insert into batches(organization_id,type,location_id,actor_user_id) select o.id,'walkthrough',(select id from stn where n=1),(select person from demo_private.invites limit 1) from organizations o;
insert into stock_events(organization_id,batch_id,location_id,item_id,event_type,quantity,actor_user_id)
 select b.organization_id,b.id,b.location_id,(select id from items where active limit 1),'count',4,b.actor_user_id from batches b limit 1;
\echo '-- before: events, moves, vehicle events, changes (all above 0); setup now differs in N rows'
select (select count(*) from stock_events),(select count(*) from oxygen_bottle_moves),(select count(*) from oxygen_bottle_fills),(select count(*) from vpm_events),(select count(*) from config_changes);
select count(*) from (select * from pg_temp.snap() except select * from kept) x;

-- Who may reset
select pg_temp.act('supervisor');
set local role authenticated;
do $$begin perform admin_demo_reset('RESET',0); raise exception 'supervisor allowed'; exception when insufficient_privilege then null;end$$;
reset role; select pg_temp.act('admin'); set local role authenticated;
do $$begin perform admin_demo_reset('reset',0); raise exception 'wrong text allowed'; exception when insufficient_privilege then null;end$$;
select admin_demo_reset('RESET',0);
do $$begin perform admin_demo_reset('RESET',0); raise exception 'stale allowed'; exception when raise_exception then if sqlerrm not like 'Another Admin%' then raise; end if;end$$;
reset role;
\echo '-- after: setup rows that differ (must be none)'
select k.t,k.h was,s.h now from kept k full join pg_temp.snap() s using(t) where k.h is distinct from s.h;
\echo '-- after: rows left in each test table (all 0)'
select (select count(*) from stock_events),(select count(*) from batches),(select count(*) from needs),(select count(*) from set_asides),(select count(*) from fto_reports),(select count(*) from rig_checks),(select count(*) from eom_checks),(select count(*) from eom_dates),(select count(*) from vpm_events),(select count(*) from oxygen_bottle_moves),(select count(*) from oxygen_bottle_fills),(select count(*) from config_changes);
-- A second round starts from what was kept.
select pg_temp.rig(pg_temp.v(7),pg_temp.u(3));
set local role authenticated; select admin_demo_reset('RESET',1); reset role;
\echo '-- second reset: setup rows that differ (must be none)'
select k.t from kept k full join pg_temp.snap() s using(t) where k.h is distinct from s.h;
\echo '-- units still on a vehicle (0), vehicles with a staff temporary station (1 or more)'
select count(*) filter (where _rig_unit_of(info) is not null or info ? 'unit'),count(*) filter (where info ? 'transfer') from vpm_profiles;
\echo '-- signed out may reset (f)'
select has_function_privilege('anon','admin_demo_reset(text,bigint)','execute');
rollback;
