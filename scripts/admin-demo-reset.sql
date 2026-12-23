-- Install ONCE on the isolated admin demo only. Never a production migration.
-- Then run admin-demo-reset-keep-setup.sql, which replaces admin_demo_reset (what is cleared and kept).
begin;
do $$
begin
 if not exists(select 1 from demo_private.invites) or
    (select count(*) from public.organizations) <> 1 or exists(select from public.vpm_events)
 then raise exception 'Requires isolated invited demo with original fleet'; end if;
end $$;
create table demo_private.fleet_start as
 select vehicle, info from public.vpm_profiles;
create table demo_private.reset_log (
 generation bigint generated always as identity primary key,
 performed_at timestamptz not null default clock_timestamp(),
 operator_id uuid not null, operator_name text not null
);
revoke all on demo_private.fleet_start,demo_private.reset_log from public,anon,authenticated;

create function public.admin_demo_state() returns jsonb
language plpgsql security definer set search_path='' as $$
declare is_admin boolean;
begin
 select u.role='admin' into is_admin from public.app_users u
 join demo_private.invites i on i.person=u.id
 where u.auth_user_id=auth.uid() and u.active and not u.must_change_password;
 if is_admin is null then raise insufficient_privilege; end if;
 return coalesce((select jsonb_build_object('generation',generation,'at',performed_at,
    'by',case when is_admin then operator_name end)
  from demo_private.reset_log order by generation desc limit 1), '{"generation":0}'::jsonb);
end $$;

create function public.admin_demo_reset(confirmation text, expected_generation bigint) returns void
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare actor public.app_users%rowtype;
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
 lock table public.eom_findings,public.eom_reviews,public.eom_dates,public.eom_checks,public.rig_checks,public.vpm_events,public.vpm_roster_changes,public.oxygen_bottle_moves,public.set_aside_adds,public.set_asides,public.stock_events,public.needs,public.batches,public.fto_reports,public.submission_guard,public.announcements,public.oxygen_bottles,public.vpm_profiles in share row exclusive mode;
 perform set_config('restock.admin_delete','on',true);
 delete from public.eom_findings;
 delete from public.eom_reviews;
 delete from public.eom_dates;
 delete from public.eom_checks;
 delete from public.rig_checks;
 delete from public.vpm_events;
 delete from public.vpm_roster_changes;
 delete from public.oxygen_bottle_moves;
 delete from public.set_aside_adds;
 delete from public.set_asides;
 delete from public.stock_events;
 delete from public.needs;
 delete from public.batches;
 delete from public.fto_reports;
 delete from public.submission_guard;
 delete from public.announcements;
 perform set_config('restock.admin_delete','off',true);
 update public.oxygen_bottles set status='unknown',location_id=null,updated_by=null,updated_at=null;
 -- Keep specifications and service settings. Restore assignment and operational fields.
 update public.vpm_profiles p set rev=rev+1,
  info=(p.info - array['transfer','ticket','target','status','awaySince','region','station'])
    || coalesce((select jsonb_object_agg(k,v) from demo_private.fleet_start b
         cross join lateral jsonb_each(b.info) as kv(k,v)
         where b.vehicle=p.vehicle and k in ('transfer','ticket','target','status','awaySince','region','station')),'{}'::jsonb);
 update public.announcement_settings set page_on=true,show_units=true;
 delete from public.config_changes;
 insert into demo_private.reset_log(operator_id,operator_name) values(actor.id,actor.display_name);
end $$;
revoke all on function public.admin_demo_state(), public.admin_demo_reset(text,bigint) from public,anon,authenticated;
grant execute on function public.admin_demo_state(), public.admin_demo_reset(text,bigint) to authenticated;
commit;
