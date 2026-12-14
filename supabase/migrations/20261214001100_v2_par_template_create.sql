-- PAR templates from scratch (owner request, Dec 14, 2026): an admin names a template and
-- types targets down the item list, without copying a station first. Also delete a template.
-- Templates only hold numbers; applying one to a station still goes through admin_set_par.

create function public._check_par_template(p_name text, p_lines jsonb)
returns void language plpgsql stable security definer set search_path = '' as $$
declare
  v_org uuid := public.current_org();
begin
  if p_name is null or char_length(btrim(p_name)) not between 1 and 60 then
    raise exception 'Enter a template name of 1 to 60 characters.';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'Enter at least one stock target.';
  end if;
  if jsonb_array_length(p_lines) > 1000 then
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
end $$;

revoke all on function public._check_par_template(text, jsonb) from public, anon, authenticated;

create function public.admin_create_par_template(p_name text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform public._require_permission('admin.manage');
  perform public._check_par_template(p_name, p_lines);
  insert into public.par_templates (organization_id, name, lines)
    values (public.current_org(), btrim(p_name), p_lines) returning id into v_id;
  return v_id;
exception when unique_violation then
  raise exception 'A template with that name already exists.';
end $$;

revoke all on function public.admin_create_par_template(text, jsonb) from public, anon, authenticated;
grant execute on function public.admin_create_par_template(text, jsonb) to authenticated;

-- Deleting a template never changes any station: stations keep the targets already saved.
create function public.admin_delete_par_template(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public._require_permission('admin.manage');
  delete from public.par_templates where id = p_id and organization_id = public.current_org();
  if not found then raise exception 'That template was not found.'; end if;
end $$;

revoke all on function public.admin_delete_par_template(uuid) from public, anon, authenticated;
grant execute on function public.admin_delete_par_template(uuid) to authenticated;
