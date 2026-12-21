-- A NULL template leaves the existing link alone. An empty list can change only the link.
create function public.admin_save_par_changes(p_location_id uuid, p_lines jsonb, p_template_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_org uuid := public.current_org();
  v_result jsonb := jsonb_build_object('status','ok','set',0,'cleared',0);
begin
  perform public._require_permission('admin.manage');
  if jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'Expected PAR changes.';
  end if;
  if jsonb_array_length(p_lines) > 0 then
    if exists (
      select 1 from jsonb_array_elements(p_lines) x
      join public.items i on i.id = (x->>'item_id')::uuid and i.organization_id = v_org
      join public.locations l on l.id = p_location_id and l.organization_id = v_org
      where not i.active or i.empty_of is not null
        or (l.type = 'hub' and i.supply_location_id is not null)
        or (l.type <> 'hub' and i.hub_only)
    ) then raise exception 'An item is not eligible for PAR here. Reload and try again.'; end if;
    v_result := public.admin_set_par(p_location_id, p_lines);
  elsif p_template_id is null then
    raise exception 'No PAR changes to save.';
  end if;
  if p_template_id is not null then
    perform public.admin_link_par_template(p_location_id, p_template_id);
  end if;
  return v_result;
end $$;

revoke all on function public.admin_save_par_changes(uuid,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.admin_save_par_changes(uuid,jsonb,uuid) to authenticated;

-- Preserve existing targets. Future template edits only flow to eligible locations.
create or replace function public.admin_update_par_template(p_id uuid, p_name text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_old jsonb;
begin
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
      where i.id::text = l->>'item_id' and i.organization_id = v_org and i.empty_of is null
    )
    or case when jsonb_typeof(l->'par') = 'number'
      then (l->>'par')::numeric not between 0 and 100000 or trunc((l->>'par')::numeric) <> (l->>'par')::numeric
      else true end
  ) or (select count(distinct l->>'item_id') from jsonb_array_elements(p_lines) l) <> jsonb_array_length(p_lines) then
    raise exception 'Template targets must be unique items with whole numbers from 0 to 100000.';
  end if;

  select t.lines into v_old from public.par_templates t where t.id = p_id and t.organization_id = v_org for update;
  if not found then raise exception 'That template was not found.'; end if;

  update public.par_templates set name = btrim(p_name), lines = p_lines
    where id = p_id and organization_id = v_org;

  -- Added or changed items: set them at every station that follows this template.
  insert into public.par_overrides (location_id, item_id, organization_id, par, updated_by, updated_at)
  select l.id, (n ->> 'item_id')::uuid, v_org, (n ->> 'par')::numeric, v_actor, now()
  from public.locations l
  cross join jsonb_array_elements(p_lines) n
  where l.par_template_id = p_id and l.organization_id = v_org and l.active
    and exists (select 1 from public.items i where i.id = (n ->> 'item_id')::uuid
      and i.organization_id = v_org and i.empty_of is null
      and case when l.type = 'hub' then i.supply_location_id is null else not i.hub_only end)
    and not exists (select 1 from jsonb_array_elements(v_old) o
                    where o ->> 'item_id' = n ->> 'item_id' and (o ->> 'par')::numeric = (n ->> 'par')::numeric)
  on conflict (location_id, item_id) do update
    set par = excluded.par, updated_by = excluded.updated_by, updated_at = now()
    where public.par_overrides.par is distinct from excluded.par;

  -- Items taken out of the template: back to the default at those stations.
  delete from public.par_overrides p
  using public.locations l, jsonb_array_elements(v_old) o
  where l.par_template_id = p_id and l.organization_id = v_org and l.active
    and exists (select 1 from public.items i where i.id = (o ->> 'item_id')::uuid
      and i.organization_id = v_org and i.empty_of is null
      and case when l.type = 'hub' then i.supply_location_id is null else not i.hub_only end)
    and p.location_id = l.id and p.item_id = (o ->> 'item_id')::uuid
    and not exists (select 1 from jsonb_array_elements(p_lines) n where n ->> 'item_id' = o ->> 'item_id');

  return p_id;
exception when unique_violation then
  raise exception 'A template with that name already exists.';
end $$;
