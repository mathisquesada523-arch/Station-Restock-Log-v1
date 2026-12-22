// Access matrix (RLS-MATRIX.md): try every cell as anon and as each role, print a grid.
// A cell PASSES when what happened matches what the matrix says should happen.
import { beforeAll, expect, test } from 'vitest';
import { CREW, ANON, as, freshDb, ids, makeUser, sid } from './harness.js';

const ROLES = ['anon', 'fto', 'supervisor', 'admin', 'director'];
let db, L, who;

const okRows = (min = 1) => (r) => r.ok && r.rows.length >= min;
const okCall = (r) => r.ok;
const okValue = (r) => r.ok && r.rows[0] && Object.values(r.rows[0])[0] !== null;

// [label, sql, params(L) , success-test, roles expected to be allowed]
const CHECKS = [
  ['regions: read', 'select * from public.regions', () => [], okRows(), ['fto', 'supervisor', 'admin', 'director']],
  ['locations: read (all columns)', 'select * from public.locations', () => [], okRows(), ['fto', 'supervisor', 'admin', 'director']],
  ['locations: see the hub', `select * from public.locations where type = 'hub'`, () => [], okRows(), ['supervisor', 'admin', 'director']],
  ['categories: read', 'select * from public.categories', () => [], okRows(), ['fto', 'supervisor', 'admin', 'director']],
  ['categories: direct insert', `insert into public.categories (name) values ('Direct')`, () => [], okCall, []],
  ['station_needs(): read', 'select * from public.station_needs()', () => [], okCall, ['supervisor', 'admin', 'director']],
  ['admin_save_category()', `select public.admin_save_category(null, 'RLS cat ' || gen_random_uuid())`, () => [], okValue, ['admin']],
  ['admin_save_item()', `select public.admin_save_item(jsonb_build_object('name', 'RLS item ' || gen_random_uuid(), 'category_id', (select id from public.categories where name = 'Airway')))`, () => [], okValue, ['admin']],
  ['admin_set_par()', 'select public.admin_set_par($1, $2)', (l) => [l.station[32], JSON.stringify([{ item_id: l.items[6].id, par: 4 }])], okValue, ['admin']],
  ['items: read (all columns)', 'select * from public.items', () => [], okRows(), ['fto', 'supervisor', 'admin', 'director']],
  ['public_locations(): read', 'select * from public.public_locations()', () => [], okRows(), ROLES],
  ['public_items(): read', 'select * from public.public_items()', () => [], okRows(), ROLES],
  ['app_settings: read', 'select * from public.app_settings', () => [], okRows(), ['fto', 'supervisor', 'admin', 'director']],
  ['app_users: read everyone', 'select * from public.app_users', () => [], okRows(3), ['supervisor', 'admin', 'director']],
  ['app_users: read self', 'select * from public.app_users where auth_user_id = auth.uid()', () => [], okRows(), ['fto', 'supervisor', 'admin', 'director']],
  ['par_overrides: read', 'select * from public.par_overrides', () => [], okRows(), ['fto', 'supervisor', 'admin', 'director']],
  ['stock_events: read ledger', 'select * from public.stock_events', () => [], okRows(), ['supervisor', 'admin', 'director']],
  ['batches: read', 'select * from public.batches', () => [], okRows(), ['supervisor', 'admin', 'director']],
  ['needs: read', 'select * from public.needs', () => [], okRows(), ['supervisor', 'admin', 'director']],
  ['feedback: read', 'select * from public.feedback', () => [], okRows(), ['admin']],
  ['config_changes: read', 'select * from public.config_changes', () => [], okRows(), ['admin', 'director']],
  ['submission_guard: read', 'select * from public.submission_guard', () => [], okRows(), []],
  ['stock_levels(): home station', 'select * from public.stock_levels($1)', (l) => [l.station[32]], okRows(), ['fto', 'supervisor', 'admin', 'director']],
  ['stock_levels(): other station', 'select * from public.stock_levels($1)', (l) => [l.station[41]], okRows(), ['supervisor', 'admin', 'director']],
  ['open_needs(): read', 'select * from public.open_needs(null)', () => [], okRows(), ['supervisor', 'admin', 'director']],
  ['stock_events: direct insert', `insert into public.stock_events (event_type, item_id, location_id, quantity) values ('count', $1, $2, 5)`, (l) => [l.items[0].id, l.station[32]], okCall, []],
  ['stock_events: update', 'update public.stock_events set quantity = 1 returning id', () => [], okRows(), []],
  ['stock_events: delete', 'delete from public.stock_events returning id', () => [], okRows(), []],
  ['needs: direct insert', 'insert into public.needs (location_id, item_id, quantity_needed) values ($1, $2, 3)', (l) => [l.station[32], l.items[0].id], okCall, []],
  ['feedback: direct insert', `insert into public.feedback (message) values ('x')`, () => [], okCall, []],
  ['app_users: change a role', `update public.app_users set role = 'fto' where badge = '70044' returning id`, () => [], okRows(), ['admin']],
  ['items: edit', `update public.items set pack_note = 'edited' where id = $1 returning id`, (l) => [l.items[1].id], okRows(), ['admin']],
  ['par_overrides: set', 'insert into public.par_overrides (location_id, item_id, par) values ($1, $2, 7) on conflict (location_id, item_id) do update set par = 7 returning par', (l) => [l.station[12], l.items[2].id], okRows(), ['admin']],
  ['role_permissions: grant', `insert into public.role_permissions (role, permission) values ('fto', 'test.perm') on conflict do nothing`, () => [], okCall, ['admin']],
  ['submit_usage() under your own badge', `select public.submit_usage(public.my_profile() ->> 'badge', $1, $2, $3)`, (l) => [l.station[32], JSON.stringify([{ item_id: l.items[3].id, qty: 1 }]), sid('rls')], okValue, ['fto', 'supervisor', 'admin', 'director']],
  ['submit_usage() under someone else\'s badge', 'select public.submit_usage($1, $2, $3, $4)', (l) => ['70044', l.station[32], JSON.stringify([{ item_id: l.items[3].id, qty: 1 }]), sid('rls')], okValue, []],
  ['submit_feedback()', `select public.submit_feedback('Button is small', 'idea', '/log')`, () => [], okValue, ROLES],
  ['record_walkthrough()', 'select public.record_walkthrough($1, $2, true, $3)', (l) => [l.station[32], JSON.stringify([{ item_id: l.items[4].id, count: 5 }]), sid('rls')], okValue, ['supervisor', 'admin']],
  ['record_transfer()', 'select public.record_transfer($1, $2, $3, $4)', (l) => [l.station[31], l.station[32], JSON.stringify([{ item_id: l.items[4].id, qty: 1 }]), sid('rls')], okValue, ['supervisor', 'admin']],
  ['receive_delivery()', 'select public.receive_delivery($1, null, $2)', (l) => [JSON.stringify([{ item_id: l.items[5].id, qty: 3 }]), sid('rls')], okValue, ['supervisor', 'admin']],
  ['void_event()', `select public.void_event((select max(id) from public.stock_events where event_type = 'usage' and not exists (select 1 from public.stock_events v where v.corrects_event_id = stock_events.id)), 'rls test')`, () => [], okValue, ['supervisor', 'admin']],
  ['import_roster()', 'select public.import_roster($1)', () => [JSON.stringify([{ badge: '70500', name: 'New Emt', role: 'emt' }])], okValue, ['admin']],
  ['set_feedback_status()', `select public.set_feedback_status((select id from public.feedback limit 1), 'seen')`, () => [], okValue, ['admin']],
  ['bootstrap_first_admin()', `select public.bootstrap_first_admin('x@y.z', 'X')`, () => [], okValue, []],
];

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  await makeUser(db, { badge: '70044', role: 'emt', signIn: false });
  who = {
    anon: ANON,
    fto: await makeUser(db, { badge: 'F1', role: 'fto', home: L.station[32] }),
    supervisor: await makeUser(db, { badge: 'S1', role: 'supervisor' }),
    admin: await makeUser(db, { badge: 'A1', role: 'admin' }),
    director: await makeUser(db, { badge: 'D1', role: 'director' }),
  };
  // Make sure every table has rows to (not) see.
  const sup = who.supervisor;
  await as(db, sup, 'select public.record_walkthrough($1, $2, true)', [L.station[32], JSON.stringify([{ item_id: L.items[0].id, count: 9, need: 4 }])]);
  await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4)', ['70044', L.station[32], JSON.stringify([{ item_id: L.items[0].id, qty: 1 }]), sid('seed')]);
  await as(db, ANON, `select public.submit_feedback('Seed feedback')`);
  await db.query('insert into public.par_overrides (location_id, item_id, par) values ($1, $2, 5)', [L.station[32], L.items[0].id]);
  await db.query('update public.app_settings set max_submissions_per_badge_per_hour = 1000, max_submissions_per_device_per_hour = 1000');
}, 60000);

test('access matrix matches RLS-MATRIX.md', async () => {
  const grid = [];
  let failures = 0;
  for (const [label, sql, params, allowedIf, allowedRoles] of CHECKS) {
    const row = [label];
    for (const role of ROLES) {
      const result = await as(db, who[role], sql, params(L));
      const allowed = allowedIf(result);
      const expected = allowedRoles.includes(role);
      const pass = allowed === expected;
      if (!pass) failures++;
      row.push(`${pass ? 'PASS' : 'FAIL'} ${allowed ? 'allow' : 'deny '}`);
    }
    grid.push(row);
  }
  const width = Math.max(...grid.map((r) => r[0].length));
  const lines = [
    ['check'.padEnd(width), ...ROLES.map((r) => r.padEnd(11))].join(' | '),
    ...grid.map((r) => [r[0].padEnd(width), ...r.slice(1).map((c) => c.padEnd(11))].join(' | ')),
    `${CHECKS.length * ROLES.length - failures} of ${CHECKS.length * ROLES.length} cells passed`,
  ];
  console.log('\n' + lines.join('\n'));
  expect(failures).toBe(0);
}, 120000);
