// Resets the LOCAL test copy (Docker, supabase_db_restock-app) to the last live snapshot.
// Never touches the live database. Usage: npm run testcopy:reset
//
// Snapshot: supabase/testcopy/live-data.sql (git-ignored; names, badges, counts).
// Refresh it from live (read only; needs `npx.cmd supabase login` once):
//   npm run testcopy:snapshot
//
// After a reset: every person signs in with their username and the starting password, then
// chooses their own. The starting password is TEST_PRESET_PASSWORD in .env.testcopy.local (git-ignored).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter } from 'node:path';

const DOCKER_BIN = 'C:\\Program Files\\Docker\\Docker\\resources\\bin';
const env = { ...process.env, PATH: `${DOCKER_BIN}${delimiter}${process.env.PATH}` };
const CONTAINER = 'supabase_db_restock-app';
const SNAPSHOT = 'supabase/testcopy/live-data.sql';

function psql(sql) {
  return execFileSync('docker', ['exec', '-i', CONTAINER, 'psql', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-t', '-A'], {
    input: sql, env, stdio: ['pipe', 'pipe', 'inherit'],
  }).toString();
}

if (!existsSync(SNAPSHOT)) {
  console.error(`No snapshot at ${SNAPSHOT}. Run: npm run testcopy:snapshot`);
  process.exit(1);
}

const tables = psql(`select string_agg(format('%I.%I', schemaname, tablename), ', ')
  from pg_tables where schemaname = 'public';`).trim();
const preset = readFileSync('.env.testcopy.local', 'utf8').match(/^TEST_PRESET_PASSWORD=(.+?)\s*$/m)?.[1];
if (!preset) {
  console.error('Add TEST_PRESET_PASSWORD=<starting password> to .env.testcopy.local first.');
  process.exit(1);
}

// Stage the two role tables so pre-0800 snapshots can pass today's constraints.
const snapshot = readFileSync(SNAPSHOT, 'utf8')
  .replace(/^\\restrict.*$|^\\unrestrict.*$/gm, '')
  .replace(/^COPY "?public"?\."?(app_users|role_permissions)"? /gm, 'COPY snapshot_$1 ');

// Replica mode turns off triggers (ledger guard, audit) and FK checks while loading.
const sql = `
begin;
set session_replication_role = replica;
truncate ${tables} restart identity cascade;
create temp table snapshot_app_users as select * from public.app_users with no data;
create temp table snapshot_role_permissions as select * from public.role_permissions with no data;
${snapshot}
do $$ begin
  if (select count(*) from snapshot_app_users where role = 'director') > 1
     or exists (select from snapshot_app_users where role = 'director'
                and (not active or position is distinct from 'Director')) then
    raise exception 'Unexpected Director roster in snapshot';
  end if;
end $$;
update snapshot_app_users set role = 'admin' where role = 'director';
insert into public.app_users select * from snapshot_app_users;
insert into public.role_permissions select * from snapshot_role_permissions
  where role <> 'director' and permission <> 'dashboard.director';
update public.app_users set auth_user_id = null;
insert into public.login_settings (preset_hash)
  values (extensions.crypt('${preset.replaceAll("'", "''")}', extensions.gen_salt('bf', 10)));
update public.login_settings set elevated_hash = preset_hash;
do $$ declare r record; begin -- snapshots taken before usernames existed
  for r in select id, display_name from public.app_users where username is null order by created_at, badge loop
    update public.app_users set username = public._free_username(public._username_base(r.display_name), r.id) where id = r.id;
  end loop; end $$;
set session_replication_role = origin;
commit;
delete from auth.users;
`;
psql(sql);
// Move id counters past the copied rows.
psql(`do $$ declare r record; begin
  for r in select s.relname seq, t.relname tbl, a.attname col
    from pg_class s join pg_depend d on d.objid = s.oid and d.deptype in ('a','i')
    join pg_class t on t.oid = d.refobjid join pg_attribute a on a.attrelid = t.oid and a.attnum = d.refobjsubid
    join pg_namespace n on n.oid = s.relnamespace where s.relkind = 'S' and n.nspname = 'public'
  loop execute format('select setval(%L, greatest(1, coalesce((select max(%I) from public.%I), 0)))', 'public.' || r.seq, r.col, r.tbl);
  end loop; end $$;`);
const counts = psql(`select (select count(*) from public.batches) || ' batches, ' || (select count(*) from public.stock_events) || ' stock events, '
  || (select count(*) from public.par_overrides) || ' PAR values, ' || (select count(*) from public.app_users) || ' people, '
  || (select count(*) from public.items) || ' items';`).trim();
console.log(`Test copy reset from snapshot: ${counts}`);
