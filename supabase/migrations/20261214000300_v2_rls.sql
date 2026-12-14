-- Restock v2: grants and Row Level Security.
-- The grid in RLS-MATRIX.md is the source of truth. No write policy uses `true`.
-- Stock, needs, batches and feedback have NO direct write grants: they change only
-- through the validated functions in the previous migration.

-- Start from nothing.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- Functions used inside policies must be callable by the signed-in role.
grant execute on function public.current_app_user_id(), public.current_org(), public.has_permission(text),
  public.current_home_location(), public.default_org() to authenticated;

-- Anyone (EMT devices, no sign-in).
grant execute on function public.public_locations(), public.public_items(),
  public.submit_usage(text, uuid, jsonb, text, text, boolean),
  public.submit_feedback(text, text, text, text, text, text)
  to anon, authenticated;

-- Signed-in users. Each function checks permissions itself.
grant execute on function
  public.my_profile(), public.clear_password_flag(),
  public.stock_levels(uuid), public.location_summary(), public.open_needs(uuid),
  public.record_walkthrough(uuid, jsonb, boolean, text, text),
  public.record_transfer(uuid, uuid, jsonb, text, text),
  public.receive_delivery(jsonb, text, text, uuid),
  public.void_event(bigint, text), public.cancel_need(uuid, text),
  public.set_feedback_status(uuid, text),
  public.import_roster(jsonb, boolean), public.admin_set_user_active(uuid, boolean)
  to authenticated;

-- Table reads for signed-in users (rows filtered by the policies below).
grant select on public.organizations, public.regions, public.locations, public.items, public.app_settings,
  public.role_permissions, public.par_overrides, public.app_users, public.batches, public.needs,
  public.stock_events, public.feedback, public.config_changes to authenticated;

-- Admin configuration writes (policies require admin.manage).
grant insert, update on public.regions, public.locations, public.items to authenticated;
grant insert, update, delete on public.par_overrides to authenticated;
grant update on public.app_settings to authenticated;
grant insert, delete on public.role_permissions to authenticated;
grant update (display_name, role, email, home_location_id) on public.app_users to authenticated;

-- ---------------------------------------------------------------- read policies
create policy "rostered users read own org" on public.organizations for select to authenticated
  using (id = public.current_org());

create policy "rostered users read regions" on public.regions for select to authenticated
  using (organization_id = public.current_org());
create policy "rostered users read locations" on public.locations for select to authenticated
  using (organization_id = public.current_org());
create policy "rostered users read items" on public.items for select to authenticated
  using (organization_id = public.current_org());
create policy "rostered users read settings" on public.app_settings for select to authenticated
  using (organization_id = public.current_org());
create policy "rostered users read permissions" on public.role_permissions for select to authenticated
  using (public.current_app_user_id() is not null);

create policy "par visible with stock access" on public.par_overrides for select to authenticated
  using (organization_id = public.current_org() and (
    public.has_permission('stock.read_all')
    or (public.has_permission('stock.read_home') and location_id = public.current_home_location())));

create policy "users read self, supervisors and up read all" on public.app_users for select to authenticated
  using (organization_id = public.current_org() and (
    auth_user_id = auth.uid() or public.has_permission('logs.read_all')));

create policy "ledger readable by log readers" on public.stock_events for select to authenticated
  using (organization_id = public.current_org() and public.has_permission('logs.read_all'));
create policy "batches readable by log readers" on public.batches for select to authenticated
  using (organization_id = public.current_org() and public.has_permission('logs.read_all'));
create policy "needs readable by log readers" on public.needs for select to authenticated
  using (organization_id = public.current_org() and public.has_permission('logs.read_all'));

create policy "feedback readable by managers" on public.feedback for select to authenticated
  using (organization_id = public.current_org() and public.has_permission('feedback.manage'));

create policy "audit readable by admins and directors" on public.config_changes for select to authenticated
  using (organization_id = public.current_org()
    and (public.has_permission('admin.manage') or public.has_permission('dashboard.director')));

-- ---------------------------------------------------------------- admin write policies
create policy "admins add regions" on public.regions for insert to authenticated
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));
create policy "admins edit regions" on public.regions for update to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'))
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));

create policy "admins add locations" on public.locations for insert to authenticated
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));
create policy "admins edit locations" on public.locations for update to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'))
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));

create policy "admins add items" on public.items for insert to authenticated
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));
create policy "admins edit items" on public.items for update to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'))
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));

create policy "admins add par" on public.par_overrides for insert to authenticated
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));
create policy "admins edit par" on public.par_overrides for update to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'))
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));
create policy "admins remove par" on public.par_overrides for delete to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'));

create policy "admins edit settings" on public.app_settings for update to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'))
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));

create policy "admins add permissions" on public.role_permissions for insert to authenticated
  with check (public.has_permission('admin.manage'));
create policy "admins remove permissions" on public.role_permissions for delete to authenticated
  using (public.has_permission('admin.manage'));

create policy "admins edit users" on public.app_users for update to authenticated
  using (organization_id = public.current_org() and public.has_permission('admin.manage'))
  with check (organization_id = public.current_org() and public.has_permission('admin.manage'));
