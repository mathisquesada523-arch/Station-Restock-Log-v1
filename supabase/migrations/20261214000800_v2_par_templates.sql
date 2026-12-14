create table public.par_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  created_at timestamptz not null default now()
);

create unique index par_templates_org_name on public.par_templates (organization_id, lower(name));
alter table public.par_templates enable row level security;
revoke all on public.par_templates from public, anon, authenticated;
grant select on public.par_templates to authenticated;
create policy par_templates_read on public.par_templates for select to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'));

create function public.admin_save_par_template(p_name text, p_location_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := public.current_org();
  v_lines jsonb;
  v_id uuid;
begin
  perform public._require_permission('admin.manage');
  if p_name is null or char_length(btrim(p_name)) not between 1 and 60 then
    raise exception 'Enter a template name of 1 to 60 characters.';
  end if;
  if not exists (select 1 from public.locations
    where id = p_location_id and organization_id = v_org and active and type <> 'hub') then
    raise exception 'Select an active station to copy its targets.';
  end if;
  select jsonb_agg(jsonb_build_object('item_id', p.item_id, 'par', p.par) order by p.item_id)
    into v_lines
  from public._par_table(p_location_id) p
  where p.par_set and p.par is not null;
  if v_lines is null then
    raise exception 'Set at least one stock target before saving a template.';
  end if;
  insert into public.par_templates (organization_id, name, lines)
    values (v_org, btrim(p_name), v_lines) returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'A template with that name already exists.';
end $$;

revoke all on function public.admin_save_par_template(text, uuid) from public, anon, authenticated;
grant execute on function public.admin_save_par_template(text, uuid) to authenticated;

create function public.admin_update_par_template(p_id uuid, p_name text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := public.current_org();
begin
  perform public._require_permission('admin.manage');
  if p_name is null or char_length(btrim(p_name)) not between 1 and 60 then
    raise exception 'Enter a template name of 1 to 60 characters.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' then
    raise exception 'Enter at least one stock target.';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 1000 then
    raise exception 'Enter between 1 and 1000 stock targets.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) l
    where not exists (
      select 1 from public.items i
      where i.id::text = l->>'item_id' and i.organization_id = v_org
    )
    or case when jsonb_typeof(l->'par') = 'number'
      then (l->>'par')::numeric not between 0 and 100000 or trunc((l->>'par')::numeric) <> (l->>'par')::numeric
      else true end
  ) or (select count(distinct l->>'item_id') from jsonb_array_elements(p_lines) l) <> jsonb_array_length(p_lines) then
    raise exception 'Template targets must be unique items with whole numbers from 0 to 100000.';
  end if;
  update public.par_templates set name = btrim(p_name), lines = p_lines
    where id = p_id and organization_id = v_org;
  if not found then raise exception 'That template was not found.'; end if;
  return p_id;
exception when unique_violation then
  raise exception 'A template with that name already exists.';
end $$;

revoke all on function public.admin_update_par_template(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_update_par_template(uuid, text, jsonb) to authenticated;
