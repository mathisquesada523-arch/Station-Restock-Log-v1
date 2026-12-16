-- Admin: put the items of a category in the owner's own order (Supplies > Edit order).
-- p_item_ids is the full list in the wanted order; sort_order becomes 10, 20, 30...
-- Items must all be in one category of this organization. Audited by the items trigger.

create or replace function public.admin_reorder_items(p_item_ids uuid[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_found int;
  v_cats int;
begin
  if p_item_ids is null or cardinality(p_item_ids) = 0 then raise exception 'No items to order.'; end if;
  if cardinality(p_item_ids) <> (select count(distinct x) from unnest(p_item_ids) x) then
    raise exception 'An item is listed twice.';
  end if;
  select count(*), count(distinct category) into v_found, v_cats
    from public.items where organization_id = v_org and id = any(p_item_ids);
  if v_found <> cardinality(p_item_ids) then raise exception 'An item was not found.'; end if;
  if v_cats <> 1 then raise exception 'Order one category at a time.'; end if;

  update public.items i set sort_order = t.n * 10
    from unnest(p_item_ids) with ordinality as t(id, n)
    where i.id = t.id and i.sort_order is distinct from t.n * 10;
  return jsonb_build_object('status', 'ok', 'actor', v_actor, 'count', v_found);
end $$;
revoke all on function public.admin_reorder_items(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_reorder_items(uuid[]) to authenticated;
