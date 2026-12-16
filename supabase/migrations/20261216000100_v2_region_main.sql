-- Admin: choose which station is the main of its region (owner, Dec 16, 2026: "Station 41 is
-- not a main, Station 42 is. That should be editable, like switching 32 to main instead of 31").
-- One step: the old main becomes a sub, the chosen station becomes the main, and every sub in
-- the region restocks from the new main. The hub is never touched. Audited by audit_locations.

create or replace function public.admin_set_region_main(p_location_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_loc public.locations%rowtype;
  v_old uuid;
begin
  select * into v_loc from public.locations
    where id = p_location_id and organization_id = v_org and active for update;
  if not found then raise exception 'That station was not found.'; end if;
  if v_loc.type = 'hub' then raise exception 'The hub cannot be a main station.'; end if;
  if v_loc.region_id is null then raise exception 'This station has no region.'; end if;
  if v_loc.type = 'main' then
    return jsonb_build_object('status', 'unchanged', 'actor', v_actor);
  end if;

  select id into v_old from public.locations
    where organization_id = v_org and region_id = v_loc.region_id and type = 'main' and active for update;

  -- Demote first: only one active main per region is allowed.
  update public.locations set type = 'sub', parent_location_id = v_loc.id where id = v_old;
  update public.locations set type = 'main', parent_location_id = null where id = v_loc.id;
  update public.locations set parent_location_id = v_loc.id
    where organization_id = v_org and region_id = v_loc.region_id and type = 'sub';

  return jsonb_build_object('status', 'ok', 'actor', v_actor, 'old_main', v_old, 'new_main', v_loc.id);
end $$;
revoke all on function public.admin_set_region_main(uuid) from public, anon, authenticated;
grant execute on function public.admin_set_region_main(uuid) to authenticated;
