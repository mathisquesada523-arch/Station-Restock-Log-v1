// Announcement page (owner, Dec 22, 2026): supervisors and admins edit it, everyone signed in reads it.
import { beforeAll, expect, test } from 'vitest';
import { ANON, as, call, freshDb, makeUser } from './harness.js';

let db, emt, fto, sup, admin, director;
const page = async (who) => (await call(db, who, 'announcement_page')).value;

beforeAll(async () => {
  db = await freshDb();
  emt = await makeUser(db, { badge: '70501', role: 'emt' });
  fto = await makeUser(db, { badge: '70502', role: 'fto' });
  sup = await makeUser(db, { badge: '70503', name: 'Sue Super', role: 'supervisor' });
  admin = await makeUser(db, { badge: '70504', role: 'admin' });
  director = await makeUser(db, { badge: '70505', role: 'director' });
  await db.query(`insert into public.vpm_profiles (vehicle, info)
    select id, '{"unit":"MS111","transfer":{"unit":"MS213"},"status":"Reserve"}'::jsonb from public.eom_vehicles where label = 'SO-60'
    on conflict (vehicle) do update set info = excluded.info`);
}, 120000);

test('starts off and empty', async () => {
  expect(await page(emt)).toEqual({ on: false, show_units: false, can_edit: false, announcements: [], units: [] });
});

test('only supervisors and admins can change it; signed out sees nothing', async () => {
  for (const who of [ANON, emt, fto, director]) {
    for (const [fn, args] of [['save_announcement', [null, 'No', '', true]], ['set_announcement_page', [true, true]],
      ['delete_announcement', ['00000000-0000-4000-8000-000000000009']]]) {
      expect((await call(db, who, fn, args)).error).toMatch(/Only supervisors and admins|permission denied/);
    }
  }
  expect((await call(db, ANON, 'announcement_page')).error).toMatch(/permission denied/);
  expect((await call(db, { role: 'authenticated', uid: null }, 'announcement_page')).error).toMatch(/sign in first/);
  for (const t of ['announcements', 'announcement_settings']) {
    expect((await as(db, admin, `select * from public.${t}`)).error).toMatch(/permission denied/);
  }
});

test('crews see only what is on; editors always see everything', async () => {
  const on = (await call(db, sup, 'save_announcement', [null, ' Start EOM today ', 'Line 1\nLine 2\n', true])).value;
  const off = (await call(db, admin, 'save_announcement', [null, 'Draft', '', false])).value;
  expect((await page(emt)).announcements).toEqual([]); // the page is still off
  expect((await page(sup)).announcements).toHaveLength(2);

  expect((await call(db, sup, 'set_announcement_page', [true, false])).ok).toBe(true);
  for (const who of [emt, fto, director]) {
    const p = await page(who);
    expect(p.on).toBe(true);
    expect(p.announcements).toMatchObject([{ id: on, title: 'Start EOM today', body: 'Line 1\nLine 2', by: 'Sue Super' }]);
    expect(p.units).toEqual([]);
  }
  await call(db, sup, 'set_announcement_page', [true, true]);
  // The current unit (after a transfer), not the home one.
  expect((await page(emt)).units).toContainEqual({ unit: 'MS213', vehicle: 'SO-60', status: 'Reserve', region: 'South' });
  // Grouped by the unit's first digit, in region order; units without a region come last.
  for (const [label, unit] of [['SO-61', 'Event 1'], ['SO-62', 'MS402'], ['SO-63', 'MS902'], ['SO-64', 'MS111']]) {
    await db.query(`insert into public.vpm_profiles (vehicle, info) select id, $2::jsonb from public.eom_vehicles where label = $1
      on conflict (vehicle) do update set info = excluded.info`, [label, JSON.stringify({ unit })]);
  }
  expect((await page(emt)).units.map((u) => [u.unit, u.region])).toEqual([
    ['MS111', 'West'], ['MS213', 'South'], ['MS402', 'Bayshore'], ['Event 1', null], ['MS902', null]]);
  await db.query(`update public.eom_vehicles set active = false where label = 'SO-60'`);
  expect((await page(emt)).units.map((u) => u.vehicle)).not.toContain('SO-60');

  await call(db, sup, 'save_announcement', [on, 'Start EOM today', 'Line 1', false]);
  expect((await page(emt)).announcements).toEqual([]);
  await call(db, sup, 'delete_announcement', [off]);
  expect((await page(admin)).announcements.map((a) => a.id)).toEqual([on]);
  expect((await call(db, sup, 'save_announcement', [off, 'Gone', '', true])).error).toMatch(/was deleted/);
});

test('limits, and every change is kept in the audit log', async () => {
  expect((await call(db, sup, 'save_announcement', [null, '  ', '', true])).error).toMatch(/title/);
  expect((await call(db, sup, 'save_announcement', [null, 'x'.repeat(81), '', true])).error).toMatch(/title/);
  expect((await call(db, sup, 'save_announcement', [null, 'x', 'y'.repeat(2001), true])).error).toMatch(/2,000/);
  expect((await call(db, sup, 'set_announcement_page', [null, true])).error).toMatch(/on or off/);
  const n = (await db.query(`select count(*)::int as n from public.config_changes where table_name = 'announcements' and changed_by is not null`)).rows[0].n;
  expect(n).toBe(4);
});
