-- Set the elevated starter separately in the locked settings row at deployment.
alter table public.login_settings add column elevated_hash text;
do $$
declare
  src text := pg_get_functiondef('public.staff_login_check(text,text)'::regprocedure);
begin
  src := replace(src, 'if v_login.password_set_at is null then v_hash := v_preset; end if;', $body$
    if v_login.password_set_at is null then
      if v_user.role in ('admin','supervisor') then
        select elevated_hash into v_preset from public.login_settings;
        if v_preset is null then return jsonb_build_object('status','off'); end if;
      end if;
      v_hash := v_preset;
    end if;$body$);
  if position('elevated_hash' in src)=0 then raise exception 'Review staff_login_check'; end if;
  execute src;
end $$;
