// Owner, Dec 22, 2026: supplies, rig checks and EOM checks belong to the signed-in account.
import { beforeAll, describe, expect, test } from 'vitest';
import { ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, emt, other, item, vehicle;
const j = (v) => JSON.stringify(v);
const FNS = ['submit_usage', 'crew_bottle_numbers', 'submit_rig_check', 'rig_check_conflicts', 'submit_eom_check'];
// Arguments only need to be well-formed: a refused caller must never reach the body.
const args = (badge) => ({
  submit_usage: [badge, L.station[21], j([{ item_id: item, qty: 1 }]), sid()],
  crew_bottle_numbers: [badge, sid(), j([{ size: 'D', full: '1' }])],
  submit_rig_check: [badge, vehicle, 'MS111', j({}), null, null, sid(), null],
  rig_check_conflicts: [badge, vehicle, 'MS111'],
  submit_eom_check: [badge, 'driver_ext', vehicle, null, j([{ key: 'main', ok: true }]), '[]', '[]', null, sid(), null],
});
const total = async () => (await db.query(`select (select count(*) from public.stock_events) + (select count(*) from public.batches)
  + (select count(*) from public.rig_checks) + (select count(*) from public.eom_checks) + (select count(*) from public.vpm_events)
  + (select count(*) from public.oxygen_bottle_moves) + (select count(*) from public.app_users) as n`)).rows[0].n;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  item = L.items[0].id;
  vehicle = (await db.query(`select id from public.eom_vehicles where label = 'SO-60'`)).rows[0].id;
  emt = await makeUser(db, { badge: '70500', name: 'Eli Emt', role: 'emt' });
  other = await makeUser(db, { badge: '70501', name: 'Olga Other', role: 'supervisor' });
}, 120000);

describe('crew entries need the signed-in person', () => {
  test.each(FNS)('%s: signed out, wrong badge, off the roster and turned off are all refused', async (fn) => {
    const before = await total();
    expect((await call(db, ANON, fn, args('70500')[fn])).error).toMatch(/permission denied/);
    // Not even an admin or supervisor can save under another badge.
    expect((await call(db, emt, fn, args('70501')[fn])).error).toMatch(/signed in as badge 70500/);
    expect((await call(db, other, fn, args('70500')[fn])).error).toMatch(/signed in as badge 70501/);
    for (const b of [null, '', '7050', '70500 or 1=1']) {
      expect((await call(db, emt, fn, args(b)[fn])).error).toMatch(/signed in as badge 70500/);
    }
    expect((await call(db, { role: 'authenticated', uid: null }, fn, args('70500')[fn])).error).toMatch(/sign in first/);
    const stranger = (await db.query('insert into auth.users default values returning id')).rows[0].id;
    expect((await call(db, { role: 'authenticated', uid: stranger }, fn, args('70500')[fn])).error).toMatch(/not on the active roster/);
    await db.query(`update public.app_users set active = false where badge = '70500'`);
    expect((await call(db, emt, fn, args('70500')[fn])).error).toMatch(/not on the active roster/);
    await db.query(`update public.app_users set active = true where badge = '70500'`);
    expect(await total()).toBe(before);
  });

  test.each(FNS)('_%s and _crew_badge cannot be called around the check', async (fn) => {
    for (const who of [ANON, emt, other]) {
      expect((await call(db, who, `_${fn}`, args('70500')[fn])).error).toMatch(/permission denied/);
      expect((await call(db, who, '_crew_badge', ['70500'])).error).toMatch(/permission denied/);
    }
  });

  test('your own badge saves, under your name', async () => {
    const r = await call(db, emt, 'submit_usage', args('70500').submit_usage);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.name).toBe('Eli Emt');
    expect((await call(db, emt, 'rig_check_conflicts', args('70500').rig_check_conflicts)).value).toEqual([]);
  });

  test('signed-out callers can no longer add people to the roster', async () => {
    expect((await as(db, ANON, `select public.crew_badge_ready('70777')`)).error).toMatch(/does not exist/);
  });
});
