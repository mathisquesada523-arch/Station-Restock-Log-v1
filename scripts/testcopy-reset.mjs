// Resets the LOCAL test copy (Docker, supabase_db_restock-app) to the last live snapshot.
// Never touches the live database. Usage: npm run testcopy:reset
//
// Snapshot: supabase/testcopy/live-data.sql (git-ignored; names, badges, counts).
// Refresh it from live (read only; needs `npx.cmd supabase login` once):
//   npm run testcopy:snapshot
//
// After a reset: every person signs in fresh (no personal PINs, no sign-in links),
// with the LOCAL test shared PIN below. It only works on the test copy.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { delimiter } from 'node:path';

export const TEST_COPY_PIN = '2580'; // local test copy only, never the live shared PIN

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
const pinHash = createHash('sha256').update(TEST_COPY_PIN).digest('hex');

// Replica mode turns off triggers (ledger guard, audit) and FK checks while loading.
const sql = `
begin;
set session_replication_role = replica;
truncate ${tables} restart identity cascade;
${readFileSync(SNAPSHOT, 'utf8').replace(/^\\restrict.*$|^\\unrestrict.*$/gm, '')}
update public.app_users set auth_user_id = null;
insert into public.test_login (id, pin_sha256) values (true, '${pinHash}')
  on conflict (id) do update set pin_sha256 = excluded.pin_sha256;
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
