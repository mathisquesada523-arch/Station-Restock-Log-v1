-- Dec 15, 2026 (owner requests):
-- 1. A street address per location, so the app can open directions in Apple Maps or
--    Google Maps (crews differ on which they like). Admins set it on the station page.
-- 2. "Other names or codes" per item, so an invoice or receipt that says "ANC" or "17492"
--    can be matched to "Adult NC". Used by search and by Receive delivery > Paste invoice.

alter table public.locations add column address text
  check (address is null or char_length(address) between 1 and 200);
alter table public.items add column aliases text[] not null default '{}';

create or replace function public.admin_set_location_address(p_location_id uuid, p_address text)
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_address text := nullif(btrim(coalesce(p_address, '')), '');
begin
  if v_address is not null and char_length(v_address) > 200 then raise exception 'Address is too long (200 max).'; end if;
  update public.locations l set address = v_address
  where l.id = p_location_id and l.organization_id = public.current_org();
  if not found then raise exception 'That location was not found.'; end if;
  return jsonb_build_object('status', 'ok', 'actor', v_actor);
end $$;
revoke all on function public.admin_set_location_address(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_set_location_address(uuid, text) to authenticated;

-- Replaces an item's other names / codes. Blank entries and repeats are dropped;
-- a name or code already used by another item is refused, so matching stays unambiguous.
create or replace function public.admin_set_item_aliases(p_item_id uuid, p_aliases text[])
returns jsonb language plpgsql volatile security definer set search_path = '' as $$
declare
  v_actor uuid := public._require_permission('admin.manage');
  v_org uuid := public.current_org();
  v_clean text[];
  v_clash text;
begin
  select coalesce(array_agg(a order by first), '{}') into v_clean from (
    select btrim(x) as a, min(n) as first
    from unnest(coalesce(p_aliases, '{}')) with ordinality as t(x, n)
    where btrim(x) <> ''
    group by lower(btrim(x)), btrim(x)
  ) s;
  if cardinality(v_clean) > 30 then raise exception 'Up to 30 other names or codes per item.'; end if;
  if exists (select 1 from unnest(v_clean) a where char_length(a) > 60) then
    raise exception 'Each name or code can be up to 60 characters.';
  end if;
  select a into v_clash from unnest(v_clean) a
  where exists (select 1 from public.items i where i.organization_id = v_org and i.id <> p_item_id
    and (lower(i.name) = lower(a) or exists (select 1 from unnest(i.aliases) b where lower(b) = lower(a))))
  limit 1;
  if v_clash is not null then raise exception '"%" is already used by another item.', v_clash; end if;
  update public.items i set aliases = v_clean where i.id = p_item_id and i.organization_id = v_org;
  if not found then raise exception 'That item was not found.'; end if;
  return jsonb_build_object('status', 'ok', 'aliases', to_jsonb(v_clean), 'actor', v_actor);
end $$;
revoke all on function public.admin_set_item_aliases(uuid, text[]) from public, anon, authenticated;
grant execute on function public.admin_set_item_aliases(uuid, text[]) to authenticated;
