import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';

// Local staging only. Never link or reset either existing Supabase project.
const dir = 'supabase/testcopy/admin-demo';
const db = (database, input) => execFileSync('docker', [
  'exec','-i','supabase_db_restock-app','psql','-XqAt','-U','supabase_admin',
  '-v','ON_ERROR_STOP=1','-d',database,
], {input, encoding:'utf8', stdio:['pipe','pipe','pipe']}).trim();
const source = sql => db('postgres', 'begin read only; '+sql+'; rollback;');
const tables = 'organizations app_settings role_permissions regions par_templates locations categories items app_users par_overrides storage_spots storage_spot_items oxygen_bottles eom_vehicles eom_kits vpm_profiles rig_lists'.split(' ');
const people = JSON.parse(source("select json_agg(json_build_object('id',id,'username',username,'role',role) order by username) from app_users where active and display_name not ilike '%test%' and role in ('admin','supervisor')"));
if (people.length !== 16 || source('select count(*) from app_users') !== '182') throw Error('Review roster first');
mkdirSync(dir,{recursive:true});
// A schema-only dump can inherit permissive cloud defaults. Reapply the audited grants
// in the same transaction as the seed. Signed-out demo users can only request a reset.
const grants = source(`
  select format('grant execute on function public.%s to %I;',oid::regprocedure,r)
  from pg_proc cross join unnest(array['anon','authenticated','service_role']) r
  where pronamespace='public'::regnamespace and has_function_privilege(r,oid,'execute')
    and (r <> 'anon' or proname='request_password_reset');
  select format('grant %s on table public.%I to %I;',privilege_type,table_name,grantee)
  from information_schema.role_table_grants where table_schema='public'
    and grantee in ('authenticated','service_role')`);
let sql = `begin;
revoke all on all functions in schema public from public,anon,authenticated;
revoke all on all tables in schema public from public,anon,authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from anon,authenticated;
${grants}
`;
for (const t of tables) {
  const cols = source("select string_agg(quote_ident(column_name),',' order by ordinal_position) from information_schema.columns where table_schema='public' and table_name='"+t+"' and column_name <> 'auth_user_id'");
  const rows = source('select coalesce(json_agg(r),\'[]\') from (select '+cols+' from public.'+t+') r');
  const data = JSON.parse(rows);
  if (t==='app_users') for (const r of data) r.must_change_password=true;
  sql += "insert into public."+t+" ("+cols+") select "+cols+" from json_populate_recordset(null::public."+t+", '"+JSON.stringify(data).replaceAll("'","''")+"');\n";
  console.log(t,data.length);
}
sql += readFileSync('scripts/admin-demo.sql','utf8');
let csv='Username,Role,Temporary password\r\n';
for (const p of people) {
  const pass = randomBytes(16).toString('base64url')+'!7A';
  const hash = source("select extensions.crypt('"+pass+"',extensions.gen_salt('bf',10))");
  sql += "insert into demo_private.invites values ('"+p.id+"','"+hash+"');\n";
  csv+=p.username+','+p.role+','+pass+'\r\n';
}
sql+='commit;';
try {
  db('admin_demo',sql);
} catch(e) {
  console.error(e.stderr.split('\n').filter(l=>l.startsWith('ERROR:')).join('\n').slice(0,140));
  process.exit(1);
}
writeFileSync(dir+'/invites.csv',csv,{flag:'wx'});
writeFileSync(dir+'/seed.sql',sql,{flag:'wx'});
