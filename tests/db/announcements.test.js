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
    select id, '{"unit":"MS121","transfer":{"unit":"MS213"},"status":"Reserve"}'::jsonb from public.eom_vehicles where label = 'SO-60'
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
  expect((await page(emt)).units).toContainEqual(expect.objectContaining({ unit: 'MS213', vehicle: 'SO-60', status: 'Reserve', region: 'South' }));
  // Grouped by the unit's first digit, in region order; units without a region come last.
  for (const [label, unit] of [['SO-61', 'Event 1'], ['SO-62', 'MS402'], ['SO-63', 'MS902'], ['SO-64', 'MS121']]) {
    await db.query(`insert into public.vpm_profiles (vehicle, info) select id, $2::jsonb from public.eom_vehicles where label = $1
      on conflict (vehicle) do update set info = excluded.info`, [label, JSON.stringify({ unit })]);
  }
  expect((await page(emt)).units.map((u) => [u.unit, u.region])).toEqual([
    ['MS121', 'West'], ['MS213', 'South'], ['Event 1', null]]);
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

test('supervisors change which vehicle a unit is on; VPM and rig checks follow', async () => {
  const id = Object.fromEntries((await db.query('select id, label from public.eom_vehicles')).rows.map((r) => [r.label, r.id]));
  await db.query(`update public.eom_vehicles set active = true where label = 'SO-60'`);
  await db.query(`update public.vpm_profiles set info = info || '{"type":"QRV"}' where vehicle = $1`, [id['SO-63']]);
  const set = (who, ...changes) => call(db, who, 'set_unit_vehicles', [JSON.stringify(changes)]);
  const on = async () => Object.fromEntries((await page(sup)).units.map((u) => [u.unit, u.vehicle]));
  const before = await on();
  expect(before).toEqual({ MS121: 'SO-64', MS213: 'SO-60', 'Event 1': 'SO-61' });

  // Editors get everything to pick from; crews do not.
  // MS111 is turned off (owner), so it is not offered.
  const p = await page(sup);
  expect(p.all_units).toContainEqual({ unit: 'MS311', suv: false, region: 'Central' });
  expect(p.all_units).toContainEqual({ unit: 'MS310', suv: true, region: 'Central' });
  // Supervisor units are left off; FTO units stay in their region; Other is only the Event units.
  const region = Object.fromEntries(p.all_units.map((u) => [u.unit, u.region]));
  expect(region).not.toHaveProperty('MS111');
  for (const u of ['MS101', 'MS102', 'MS201', 'MS202', 'MS301', 'MS302', 'MS401', 'MS402', 'MS901', 'MS902']) expect(region).not.toHaveProperty(u);
  expect([region.MS110, region.MS210, region.MS310, region.MS410]).toEqual(['West', 'South', 'Central', 'Bayshore']);
  expect(p.all_units.filter((u) => !u.region).map((u) => u.unit)).toEqual(['Event 1', 'Event 2']);
  expect(p.vehicles.find((v) => v.label === 'SO-63').unit).toBe('MS902');
  expect(p.vehicles.find((v) => v.label === 'SO-60')).toMatchObject({ id: id['SO-60'], status: 'Reserve' });
  expect(await page(emt)).not.toHaveProperty('vehicles');

  const move = { unit: 'MS121', vehicle: id['SO-65'], was: [id['SO-64']] };
  for (const who of [ANON, emt, fto, director]) {
    expect((await set(who, move)).error).toMatch(/Only supervisors and admins|permission denied/);
  }
  // One bad line refuses the whole save.
  for (const [bad, why] of [
    [{ unit: 'MS213', vehicle: id['SO-65'], was: [id['SO-60']] }, /same vehicle/],
    [{ unit: 'ms121', vehicle: null, was: [] }, /listed once/],
    [{ unit: 'MS213', vehicle: id['SO-66'], was: [] }, /changed by someone else/],
    [{ unit: 'MS213', vehicle: id['SO-63'], was: [id['SO-60']] }, /cannot go on SO-63/],
    [{ unit: 'MS902', vehicle: id['SO-66'], was: [id['SO-63']] }, /cannot go on SO-66/],
    [{ unit: 'Nope', vehicle: id['SO-66'], was: [] }, /cannot go on/],
    [{ unit: 'MS213', vehicle: '00000000-0000-4000-8000-000000000009', was: [id['SO-60']] }, /vehicle from the list/],
  ]) expect((await set(sup, move, bad)).error).toMatch(why);
  expect((await set(sup)).error).toMatch(/Nothing changed/);
  expect(await on()).toEqual(before);

  // Swap two, take one off, all in one save.
  expect((await set(sup, { unit: 'MS121', vehicle: id['SO-60'], was: [id['SO-64']] },
    { unit: 'MS213', vehicle: id['SO-64'], was: [id['SO-60']] }, { unit: 'Event 1', vehicle: null, was: [id['SO-61']] })).error).toBeFalsy();
  expect(await on()).toEqual({ MS121: 'SO-60', MS213: 'SO-64' });
  // Taking a vehicle another unit had leaves that unit without one.
  expect((await set(admin, { unit: 'MS311', vehicle: id['SO-64'], was: [] })).error).toBeFalsy();
  expect(await on()).toEqual({ MS121: 'SO-60', MS311: 'SO-64' });

  const form = (await call(db, emt, 'rig_check_form')).value;
  expect(form.vehicles.find((v) => v.label === 'SO-60').unit).toBe('MS121');
  const log = (await db.query(`select author, details from public.vpm_events where vehicle = $1 and kind = 'Transfer'`, [id['SO-61']])).rows;
  expect(log).toMatchObject([{ author: 'Sue Super', details: { source: 'Announcement page' } }]);
  expect(log[0].details.note).toMatch(/Event 1 taken off this vehicle/);
});
