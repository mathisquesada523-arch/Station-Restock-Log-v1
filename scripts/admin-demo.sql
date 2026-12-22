create schema demo_private;
revoke all on schema demo_private from public, anon, authenticated;
create table demo_private.invites (person uuid primary key, starter text not null);
insert into public.login_settings(preset_hash) values ('disabled');
insert into public.announcement_settings(organization_id,page_on,show_units) select id,true,true from public.organizations;

-- Only during first import, inside the transaction that inserted the organization.
-- Triggers log each seed row even when there was no operator.
delete from public.config_changes where xmin = pg_current_xact_id()::xid;
grant usage on schema demo_private to postgres;
grant select on demo_private.invites to postgres;

-- Fail closed if the source function text changes.
do $demo$
declare f text;
begin
  select pg_get_functiondef('public.staff_login_check(text,text)'::regprocedure) into f;
  f := replace(f, 'if v_login.password_set_at is null then v_hash := v_preset;', $body$
    select starter into v_preset from demo_private.invites where person=v_user.id;
    if v_preset is null or v_user.role not in ('admin','supervisor') then
      return jsonb_build_object('status','wrong');
    end if;
    if v_login.password_set_at is null then v_hash := v_preset;$body$);
  if position('demo_private.invites' in f)=0 then raise exception 'Login changed'; end if;
  execute f;
  select pg_get_functiondef('public.station_needs()'::regprocedure) into f;
  f := replace(f,'case when p.par_set then','case when p.par_set and s.last_count_at is not null then');
  if position('and s.last_count_at is not null then' in f)=0 then raise exception 'Needs changed'; end if;
  execute f;
  select pg_get_functiondef('public.stock_levels(uuid)'::regprocedure) into f;
  f := replace(f,'greatest(p.par - coalesce(s.on_hand, 0)::int, 0)', 'case when s.last_count_at is null then 0 else greatest(p.par - coalesce(s.on_hand, 0)::int, 0) end');
  if position('s.last_count_at is null then 0' in f)=0 then raise exception 'Stock changed'; end if;
  execute f;
end $demo$;
