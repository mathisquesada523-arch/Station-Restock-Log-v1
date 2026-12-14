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
