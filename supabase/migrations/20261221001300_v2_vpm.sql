-- Roster identity is shared with EOM. Only VPM data belongs here.
create table public.vpm_profiles (
 vehicle uuid primary key references public.eom_vehicles(id),
 info jsonb not null default '{}',
 rev integer not null default 0
);
create table public.vpm_events (
 id uuid primary key default gen_random_uuid(),
 vehicle uuid not null references public.eom_vehicles(id),
 actor uuid not null references public.app_users(id),
 author text not null,
 entered timestamptz not null default clock_timestamp(),
 checked timestamptz,
 kind text not null,
 details jsonb not null,
 photo text
);
create index vpm_checks on public.vpm_events(vehicle,checked desc,entered desc);
alter table public.vpm_profiles enable row level security;
alter table public.vpm_events enable row level security;
revoke all on public.vpm_profiles,public.vpm_events from public,anon,authenticated;

-- Capture changes from both EOM and VPM without rewriting existing roster rows.
create table public.vpm_roster_changes (
 vehicle uuid references public.eom_vehicles(id) on delete cascade,
 changed timestamptz not null default clock_timestamp(),
 was_active boolean not null
);
create index vpm_roster_dates on public.vpm_roster_changes(vehicle,changed);
alter table public.vpm_roster_changes enable row level security;
revoke all on public.vpm_roster_changes from public,anon,authenticated;
create function public.vpm_track_active() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 insert into public.vpm_roster_changes(vehicle,was_active) values(old.id,old.active);
 return new;
end $$;
revoke all on function public.vpm_track_active() from public,anon,authenticated;
create trigger vpm_active after update of active on public.eom_vehicles
 for each row when(old.active is distinct from new.active) execute function public.vpm_track_active();

create function public.vpm_board(day_of date default null, focus uuid default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
 u app_users; today date := (now() at time zone 'America/New_York')::date;
 d date := coalesce(day_of,today);
begin
 select * into u from app_users where id=current_app_user_id();
 if u.role is null or u.role::text not in ('admin','supervisor') then raise exception 'Staff access required'; end if;
 return jsonb_build_object('today',today,'stations',(
 select jsonb_object_agg(coalesce(l.station_number::text,'11'),r.name)
 from locations l join regions r on r.id=l.region_id where l.organization_id=u.organization_id
 and (l.station_number is not null or l.name like 'Station 11%')),'vehicles',(
 select jsonb_agg(jsonb_build_object('id',v.id,'label',v.label,'active',v.active,
 'onRoster',v.created_at < ((d+1)::timestamp at time zone 'America/New_York') and
 coalesce((select was_active from vpm_roster_changes where vehicle=v.id
 and changed>=((d+1)::timestamp at time zone 'America/New_York') order by changed limit 1),v.active),
 'rev',coalesce(p.rev,0),'info',coalesce(p.info,'{}'),
 'latest',lastcheck.entry,'daily',daily.entry,
 'away',case when d>=today then p.info->>'status'='Away for repairs'
 else (select details->>'status'='Away for repairs' from vpm_events
 where vehicle=v.id and details ? 'status' and entered < ((d+1)::timestamp at time zone 'America/New_York')
 order by entered desc limit 1) end) order by v.sort_order,v.label)
 from eom_vehicles v left join vpm_profiles p on p.vehicle=v.id
 left join lateral (select details || jsonb_build_object('author',author,'checked',checked) entry
 from vpm_events where vehicle=v.id and checked is not null order by checked desc,entered desc limit 1) lastcheck on true
 left join lateral (select details || jsonb_build_object('author',author,'checked',checked) entry
 from vpm_events where vehicle=v.id and checked >= (d::timestamp at time zone 'America/New_York')
 and checked < ((d+1)::timestamp at time zone 'America/New_York') order by checked desc,entered desc limit 1) daily on true
 where v.organization_id=u.organization_id),
 'history',(select jsonb_agg((to_jsonb(e)-'photo'-'actor') || jsonb_build_object('photo',photo is not null) order by entered desc)
 from vpm_events e join eom_vehicles v on v.id=e.vehicle where e.vehicle=focus and v.organization_id=u.organization_id));
end $$;

create function public.vpm_photo(event_id uuid) returns text
language sql security definer set search_path=public,pg_temp as $$
 select e.photo from vpm_events e join eom_vehicles v on v.id=e.vehicle
 join app_users u on u.organization_id=v.organization_id
 where u.id=current_app_user_id() and u.role::text in ('admin','supervisor') and e.id=event_id
$$;

create function public.vpm_save(entries jsonb) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
declare
 u app_users; v eom_vehicles; p vpm_profiles; x jsonb; k text; a jsonb; old jsonb;
 stamp timestamptz; prev vpm_events; following jsonb; area text; code text; m numeric; h numeric; pic text; base text; st text;
begin
 select * into u from app_users where id=current_app_user_id();
 if u.role is null or u.role::text not in ('admin','supervisor') then raise exception 'Staff access required'; end if;
 if coalesce(jsonb_array_length(entries),0)=0 then raise exception 'Enter a vehicle'; end if;
 for x in select value from jsonb_array_elements(entries) order by value->>'id' loop
  k:=x->>'kind'; a:=jsonb_strip_nulls(x->'data'); stamp:=null; pic:=null;
  if jsonb_typeof(a) is distinct from 'object' then raise exception 'Invalid entry'; end if;
  if exists(select from jsonb_each(a) where jsonb_typeof(value) in ('object','array')) then raise exception 'Invalid fields'; end if;
  if a ? 'photo' and k<>'Damage' then raise exception 'Only damage reports accept photos'; end if;
  if k='Profile' and u.role::text='admin' and x->>'id' is null then
   insert into eom_vehicles(organization_id,label) values(u.organization_id,upper(trim(a->>'label'))) returning * into v;
  else
   select * into strict v from eom_vehicles where id=(x->>'id')::uuid and organization_id=u.organization_id for update;
  end if;
  insert into vpm_profiles(vehicle) values(v.id) on conflict do nothing;
  select * into p from vpm_profiles where vehicle=v.id for update;
  if p.rev is distinct from (x->>'rev')::integer then raise exception '% changed. Refresh and try again.',v.label; end if;
  old:=p.info;
  if not v.active and k<>'Profile' then raise exception 'Vehicle retired'; end if;
  if k in ('Profile','Transfer') and nullif(trim(a->>'station'),'') is not null then
   select r.name into area from locations l join regions r on r.id=l.region_id
    where l.organization_id=u.organization_id and (l.station_number is not null or l.name like 'Station 11%')
    and coalesce(l.station_number::text,'11')=trim(a->>'station');
   if area is null then raise exception 'Choose a listed station'; end if;
   a:=a || jsonb_build_object('region',area,'station',trim(a->>'station'));
  end if;
  if k='Profile' and u.role::text='admin' then
   code:=upper(trim(a->>'barcode'));
   if nullif(code,'') is not null and code is distinct from upper(trim(old->>'barcode')) then
    perform pg_advisory_xact_lock(hashtext(u.organization_id::text),hashtext(code));
    if exists(select from vpm_profiles other join eom_vehicles ev on ev.id=other.vehicle
      where ev.organization_id=u.organization_id and ev.id<>v.id and upper(trim(other.info->>'barcode'))=code)
      then raise exception 'Fleet barcode already assigned. Check the vehicle number.'; end if;
    a:=a || jsonb_build_object('barcode',code);
   end if;
   if a->>'basis'='off' and old->>'ticket' in ('Not Started','In Progress') then
    raise exception 'Finish the open LOF ticket before disabling tracking'; end if;
   if exists(select from eom_vehicles where organization_id=u.organization_id and id<>v.id and
     regexp_replace(upper(label),'^SO[- ]?','')=regexp_replace(upper(trim(a->>'label')),'^SO[- ]?',''))
     then raise exception 'Vehicle number already exists'; end if;
   if (a ? 'meter' and jsonb_typeof(a->'meter')<>'boolean') or (a->>'target')::text in ('NaN','Infinity') or (a->>'interval') in ('NaN','Infinity') or (a->>'warning') in ('NaN','Infinity')
    or nullif(trim(a->>'label'),'') is null or coalesce(a->>'basis','') not in ('hours','miles','off')
    or coalesce((a->>'interval')::numeric,0)<=0 or coalesce((a->>'warning')::numeric,-1)<0
    or (a->>'target')::numeric<0 or a->>'meter'='false' and a->>'basis'='hours'
    then raise exception 'Check number, meter and service settings'; end if;
   update eom_vehicles set label=upper(trim(a->>'label')),active=coalesce((a->>'active')::boolean,v.active) where id=v.id;
   p.info:=(old-'target') || (select jsonb_object_agg(key,value) from jsonb_each(a)
    where key in ('type','barcode','manufacturer','height','extinguisher','expires','region','station','unit','basis','interval','warning','meter','target','review','custom'));
  elsif k='Transfer' then
   p.info:=(old-'transfer') || case when a ? 'region' then jsonb_build_object('transfer',a) else '{}'::jsonb end;
  elsif k='Damage' then
   if nullif(trim(a->>'description'),'') is null or nullif(a->>'location','') is null then raise exception 'Describe the damage and location'; end if;
   pic:=a->>'photo';
   if length(pic)>800000 or pic !~ '^data:image/jpeg;base64,/9j/[a-zA-Z0-9+/=]+$' then raise exception 'Invalid or oversized JPEG'; end if;
   a:=(a-'photo') || '{"stage":"New"}';
  elsif k='Damage update' then
   if coalesce(a->>'stage','') not in ('Acknowledged','Scheduled for repair','Repaired')
    or not exists(select from vpm_events where vehicle=v.id and kind='Damage' and id=(a->>'damage')::uuid)
    then raise exception 'Invalid damage update'; end if;
  elsif k in ('Ticket','Availability','Reading','Pickup') then
   if k='Ticket' then
    if coalesce(old->>'basis','off')='off' then raise exception 'Set up LOF tracking first'; end if;
    if coalesce(a->>'ticket','')<>(case when old->>'ticket'='Not Started' then 'In Progress' else 'Not Started' end)
     or old->>'ticket'='In Progress' then raise exception 'Check ticket stage'; end if;
    p.info:=old || jsonb_build_object('ticket',a->>'ticket');
    if a->>'ticket'='In Progress' then a:=a || '{"status":"Away for repairs"}'; end if;
   end if;
   if k in ('Reading','Pickup','Availability') and (k<>'Availability' or old->>'status'='Away for repairs' and a->>'status'<>'Away for repairs') then
    stamp:=(a->>'time')::timestamp at time zone 'America/New_York';
    m:=(a->>'miles')::numeric; h:=(a->>'hours')::numeric;
    if k='Reading' and a->>'source'='Fleet' then raise exception 'Use Fleet pickup'; end if;
    if m::text in ('NaN','Infinity') or h::text in ('NaN','Infinity') or stamp is null or stamp>clock_timestamp() or not isfinite(stamp) or m is null or m<0 or h<0
     or (h is null and coalesce(old->>'meter','true')<>'false')
     or coalesce(a->>'source','') not in ('ImageTrend','Physical','Fleet')
     then raise exception '% needs a valid check time and readings',v.label; end if;
    if k='Reading' and old->>'status'='Away for repairs' and
       stamp>=coalesce((old->>'awaySince')::timestamptz,'-infinity'::timestamptz)
       then raise exception 'Vehicle is away. Record its return first.'; end if;
    select details into following from vpm_events where vehicle=v.id and checked>stamp
     order by checked,entered desc limit 1;
    if m>(following->>'miles')::numeric or h>(following->>'hours')::numeric
     then raise exception '% exceeds the next recorded reading. Check the date and values.',v.label; end if;
    select * into prev from vpm_events where vehicle=v.id and checked<=stamp order by checked desc,entered desc limit 1;
    if prev.id is null then prev.details:=old->'scan'; end if;
    if (m<(prev.details->>'miles')::numeric or h<(prev.details->>'hours')::numeric)
     and nullif(trim(a->>'note'),'') is null then raise exception '% needs a reason for lower readings',v.label; end if;
    if (exists(select from vpm_events where vehicle=v.id and checked>stamp) or m>(prev.details->>'miles')::numeric+1000 or h>(prev.details->>'hours')::numeric+100)
     and a->>'confirm' is distinct from 'true' then raise exception '% has a large jump or older check. Confirm readings.',v.label; end if;
    if k='Pickup' then
     if exists(select from vpm_events where vehicle=v.id and checked>stamp) then raise exception 'Pickup cannot precede the latest reading'; end if;
     if old->>'ticket' is distinct from 'In Progress' or nullif(trim(a->>'note'),'') is null
      or coalesce(a->>'lof','') not in ('Yes','No') or a->>'status'='Away for repairs'
      then raise exception 'Confirm work and readiness'; end if;
     p.info:=old || '{"ticket":"Completed"}';
     base:=old->>'basis';
     if a->>'lof'='Yes' and base in ('hours','miles') then
      p.info:=p.info || jsonb_build_object('target',(a->>base)::numeric+(old->>'interval')::numeric);
      a:=a || jsonb_build_object('target',p.info->'target');
     end if;
    end if;
   end if;
   if k in ('Availability','Pickup') or (k='Ticket' and a->>'ticket'='In Progress') then
    st:=a->>'status';
    if nullif(trim(st),'') is null or (st not in ('In service','OOS at station','Away for repairs','Reserve') and st is distinct from old->>'custom')
     then raise exception 'Choose availability'; end if;
    if old->>'status'='Away for repairs' and st<>'Away for repairs' and
     (stamp is null or (k<>'Pickup' and old->>'ticket'='In Progress') or stamp < (old->>'awaySince')::timestamptz)
     then raise exception 'Enter pickup readings on return'; end if;
    p.info:=p.info || jsonb_build_object('status',st);
    if st='Away for repairs' and old->>'status' is distinct from st then p.info:=p.info || jsonb_build_object('awaySince',date_trunc('minute',now())); end if;
   else a:=a-'status'; end if;
  else raise exception 'Action not allowed'; end if;
  update vpm_profiles set info=p.info,rev=rev+1 where vehicle=v.id;
  insert into vpm_events(vehicle,actor,author,checked,kind,details,photo)
   values(v.id,u.id,u.display_name,stamp,k,a-'status' || case when a ? 'status' and k in ('Pickup','Availability','Ticket') then jsonb_build_object('status',p.info->>'status') else '{}'::jsonb end,pic);
 end loop;
end $$;
revoke all on function vpm_board(date,uuid),vpm_save(jsonb),vpm_photo(uuid) from public,anon;
grant execute on function vpm_board(date,uuid),vpm_save(jsonb),vpm_photo(uuid) to authenticated;
notify pgrst,'reload schema';
