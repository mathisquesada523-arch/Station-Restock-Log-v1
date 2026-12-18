-- Restock v2, Dec 18: stations follow a PAR template.
-- 1. Each location can remember the template it uses (locations.par_template_id).
--    Back-filled from today's numbers: a station follows the template whose targets it
--    already matches (at least 90 percent of the template's items).
-- 2. Editing a saved template now updates every station that follows it, but only the
--    items whose number changed in the template (added, changed or removed). A station's
--    own tweak to an item the template did not change is kept.
-- 3. Removing an item from Supplies takes it out of every template too.
-- 4. Station setup marked confirmed: the seed's "UNCONFIRMED" badge meant the station's
--    region / main-sub / ambulance setup was a first guess. The owner has set it up since.
-- No stock, counts, needs or events are touched.

alter table public.locations
  add column par_template_id uuid references public.par_templates(id) on delete set null;

-- 1. Back-fill links from today's numbers.
with scores as (
  select l.id as location_id, t.id as template_id,
         jsonb_array_length(t.lines) as total,
         (select count(*) from jsonb_array_elements(t.lines) x
            join public.par_overrides p
              on p.location_id = l.id and p.item_id = (x ->> 'item_id')::uuid and p.par = (x ->> 'par')::numeric) as matched
  from public.locations l
  join public.par_templates t on t.organization_id = l.organization_id
  where l.active
), best as (
  select distinct on (location_id) location_id, template_id
  from scores
  where total > 0 and matched >= 0.9 * total
  order by location_id, matched::numeric / total desc, matched desc
)
update public.locations l set par_template_id = b.template_id
from best b where b.location_id = l.id;

-- 4. Setup confirmed.
update public.locations set unconfirmed = false where unconfirmed;

-- 1b. Admin sets (or clears with null) the template a station follows. No PAR change here;
-- the PAR page saves the numbers with admin_set_par first.
create function public.admin_link_par_template(p_location_id uuid, p_template_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_org uuid := public.current_org();
begin
  perform public._require_permission('admin.manage');
  if p_template_id is not null and not exists (
    select 1 from public.par_templates t where t.id = p_template_id and t.organization_id = v_org) then
    raise exception 'That template was not found.';
  end if;
  update public.locations set par_template_id = p_template_id
    where id = p_location_id and organization_id = v_org and active;
  if not found then raise exception 'That location is not available.'; end if;
  return jsonb_build_object('status', 'ok');
end $$;

revoke all on function public.admin_link_par_template(uuid, uuid) from public, anon, authenticated;
grant execute on function public.admin_link_par_template(uuid, uuid) to authenticated;

-- 2. Template edits reach the stations that follow it.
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
      where i.id::text = l->>'item_id' and i.organization_id = v_org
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
    and not exists (select 1 from jsonb_array_elements(v_old) o
                    where o ->> 'item_id' = n ->> 'item_id' and (o ->> 'par')::numeric = (n ->> 'par')::numeric)
  on conflict (location_id, item_id) do update
    set par = excluded.par, updated_by = excluded.updated_by, updated_at = now()
    where public.par_overrides.par is distinct from excluded.par;

  -- Items taken out of the template: back to the default at those stations.
  delete from public.par_overrides p
  using public.locations l, jsonb_array_elements(v_old) o
  where l.par_template_id = p_id and l.organization_id = v_org and l.active
    and p.location_id = l.id and p.item_id = (o ->> 'item_id')::uuid
    and not exists (select 1 from jsonb_array_elements(p_lines) n where n ->> 'item_id' = o ->> 'item_id');

  return p_id;
exception when unique_violation then
  raise exception 'A template with that name already exists.';
end $$;

-- 3. Removing an item from Supplies also takes it out of every template.
create function public.items_drop_from_templates() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.par_templates t
     set lines = coalesce((select jsonb_agg(x) from jsonb_array_elements(t.lines) x
                           where x ->> 'item_id' <> old.id::text), '[]'::jsonb)
   where t.organization_id = old.organization_id
     and exists (select 1 from jsonb_array_elements(t.lines) x where x ->> 'item_id' = old.id::text);
  return old;
end $$;

revoke all on function public.items_drop_from_templates() from public, anon, authenticated;
create trigger items_drop_from_templates before delete on public.items
  for each row execute function public.items_drop_from_templates();
