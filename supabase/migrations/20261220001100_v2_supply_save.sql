-- Only guard new source choices. Never rewrite existing catalog data.
create function public.guard_supply_source() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.hub_only and new.supply_location_id is not null then
    raise exception 'Choose Freehold as the source or turn off Freehold only.';
  end if;
  return new;
end $$;
revoke all on function public.guard_supply_source() from public, anon, authenticated;
create trigger guard_supply_source before insert or update of hub_only, supply_location_id
  on public.items for each row execute function public.guard_supply_source();

-- A failed source or alias change must roll back the item itself too.
create function public.admin_save_supply(p_item jsonb, p_source uuid, p_aliases text[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_saved jsonb;
  v_id uuid := nullif(p_item->>'id','')::uuid;
  v_previous uuid;
begin
  if v_id is not null then
    select supply_location_id into v_previous from public.items
      where id = v_id and organization_id = public.current_org() for update;
    if not found then raise exception 'That item was not found.'; end if;
    -- Clear the station before switching to Freehold only in the same save.
    if v_previous is not null and p_source is null then
      perform public.admin_set_item_supply(v_id, null);
    end if;
  end if;
  v_saved := public.admin_save_item(p_item);
  v_id := (v_saved->>'id')::uuid;
  if p_source is not null and p_source is distinct from v_previous then
    perform public.admin_set_item_supply(v_id, p_source);
  end if;
  if p_aliases is distinct from (select aliases from public.items where id = v_id) then
    perform public.admin_set_item_aliases(v_id, p_aliases);
  end if;
  return v_saved;
end $$;
revoke all on function public.admin_save_supply(jsonb,uuid,text[]) from public, anon, authenticated;
grant execute on function public.admin_save_supply(jsonb,uuid,text[]) to authenticated;
