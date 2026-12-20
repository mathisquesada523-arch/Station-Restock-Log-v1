import { afterAll, beforeAll, expect, test } from 'vitest';
import { ANON, as, call, freshDb, makeUser } from './harness.js';

let db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db?.close(); });

test('roster position is independent of access and editing requires admin permission', async () => {
  const admin = await makeUser(db, { badge: '70019', role: 'admin' });
  const supervisor = await makeUser(db, { badge: '70020', role: 'supervisor' });
  const args = [admin.userId, 'Owner', admin.badge, 'Supervisor', 'admin', '70019@test.local'];
  expect((await call(db, ANON, 'admin_save_roster_person', args)).ok).toBe(false);
  expect((await call(db, supervisor, 'admin_save_roster_person', args)).ok).toBe(false);
  expect((await call(db, admin, 'admin_save_roster_person', args)).ok).toBe(true);
  expect((await as(db, admin, 'select position, role, auth_user_id, email, badge from public.app_users where id = $1', [admin.userId])).rows)
    .toEqual([{ position: 'Supervisor', role: 'admin', auth_user_id: admin.uid, email: '70019@test.local', badge: '70019' }]);
  // Still signed in as an admin afterwards: an admin-only call keeps working.
  expect((await call(db, admin, 'admin_save_roster_person', args)).ok).toBe(true);
  expect((await call(db, admin, 'admin_save_roster_person', [...args.slice(0, 4), 'supervisor', args[5]])).ok).toBe(false);
  const created = await call(db, admin, 'admin_save_roster_person', [null, 'New person', '70021', 'Crew', 'emt', null]);
  expect(created.ok).toBe(true);
  expect((await call(db, admin, 'admin_save_roster_person', [created.value, 'New person', '70022', 'Crew', 'emt', null])).ok).toBe(true);
});

test('a badge sign-in can change its roster email; a real email sign-in cannot', async () => {
  const admin = await makeUser(db, { badge: '70030', role: 'admin', email: 'badge-70030@restock.invalid' });
  const own = [admin.userId, 'Owner', admin.badge, 'Supervisor', 'admin'];
  const r = await call(db, admin, 'admin_save_roster_person', [...own, 'owner@example.org']);
  expect(r.ok, r.error).toBe(true);
  expect((await db.query('select email from public.app_users where id = $1', [admin.userId])).rows[0].email).toBe('owner@example.org');
  expect((await call(db, admin, 'admin_save_roster_person', [admin.userId, 'Owner', '70031', 'Supervisor', 'admin', 'owner@example.org'])).ok).toBe(false);

  const sup = await makeUser(db, { badge: '70032', role: 'supervisor', email: 'sup@example.org' });
  const blocked = await call(db, admin, 'admin_save_roster_person', [sup.userId, 'Sup', '70032', 'Supervisor', 'supervisor', 'new@example.org']);
  expect(blocked.ok).toBe(false);
  expect(blocked.error).toMatch(/signs in with their email/);
  expect((await call(db, admin, 'admin_save_roster_person', [sup.userId, 'Sup Renamed', '70032', 'Supervisor', 'supervisor', 'SUP@example.org'])).ok).toBe(true);
});

test('person and home save together and require admin', async () => {
  const admin = await makeUser(db, { badge: '70761', role: 'admin' });
  const sup = await makeUser(db, { badge: '70762', role: 'supervisor' });
  const home = (await db.query('select id from public.locations where station_number=12')).rows[0].id;
  const save = (actor, id, name, station) => call(db, actor, 'admin_save_person_with_home',
    [id, name, '70763', null, 'emt', null, station]);
  for (const actor of [ANON, sup]) expect((await save(actor, null, 'Test', home)).ok).toBe(false);
  const invalid = '00000000-0000-0000-0000-000000000000';
  expect((await save(admin, null, 'Test', invalid)).error).toMatch(/Pick a station/);
  const saved = await save(admin, null, 'Test', home);
  expect(saved.ok, saved.error).toBe(true);
  expect((await save(admin, saved.value, 'Wrong', invalid)).ok).toBe(false);
  expect((await db.query("select display_name, home_location_id from public.app_users where badge='70763'")).rows)
    .toEqual([{ display_name: 'Test', home_location_id: home }]);
  expect((await save(admin, saved.value, 'New', null)).ok).toBe(true);
});

test('CSV rejects unsafe changes before applying any rows or deactivations', async () => {
  const admin = await makeUser(db, { badge: '70771', role: 'admin' });
  const person = await makeUser(db, { badge: '70772', role: 'fto' });
  const valid = { badge: '70773', name: 'New' };
  const upload = rows => call(db, admin, 'import_roster', [JSON.stringify(rows), true]);
  for (const row of [
    { badge: '123' }, { badge: admin.badge, role: 'emt', email: '70771@test.local' },
    { badge: person.badge, email: 'new@example.org' },
    { badge: '70774', email: '70772@test.local' },
  ]) {
    const result = await upload([valid, { name: 'Invalid', ...row }]);
    expect(result.value, result.error).toMatchObject({ ok: false });
  }
  expect((await db.query("select active from public.app_users where badge in ('70772','70773')")).rows).toEqual([{ active: true }]);
  const result = await upload([valid, { badge: person.badge, name: 'FTO', role: 'fto', email: '70772@test.local' }]);
  expect(result.value, result.error).toMatchObject({ ok: true, inserted: 1, updated: 1 });
  expect((await db.query("select auth_user_id from public.app_users where badge='70772'")).rows[0].auth_user_id).toBe(person.uid);
  expect((await db.query("select active from public.app_users where badge='70771'")).rows[0].active).toBe(true);
});
