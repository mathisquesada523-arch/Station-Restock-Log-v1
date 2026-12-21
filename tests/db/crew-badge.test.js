// Finding 1 (owner, Dec 21, 2026): crew screens accept any badge 70001-70999; a new one is added as an EMT.
import { beforeAll, describe, expect, test } from 'vitest';
import { ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, item;
const j = (v) => JSON.stringify(v);
const row = async (badge) => (await db.query('select role, display_name, active from public.app_users where badge = $1', [badge])).rows[0];

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  item = L.items[0].id;
  await makeUser(db, { badge: '70500', role: 'fto' });
  await makeUser(db, { badge: '70501', role: 'emt', signIn: false });
  await db.query(`update public.app_users set active = false where badge = '70501'`);
}, 120000);

describe('crew_badge_ready', () => {
  test('an unknown agency badge is added as an EMT, then a crew log saves under it', async () => {
    expect(await row('70777')).toBeUndefined();
    expect((await as(db, ANON, 'select public.submit_usage($1, $2, $3, $4)', ['70777', L.station[21], j([{ item_id: item, qty: 1 }]), sid()])).error)
      .toMatch(/not on the active roster/);
    const r = await call(db, ANON, 'crew_badge_ready', ['70777']);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.added).toBe(true);
    expect(await row('70777')).toEqual({ role: 'emt', display_name: 'Badge 70777', active: true });
    expect((await as(db, ANON, 'select public.submit_usage($1, $2, $3, $4)', ['70777', L.station[21], j([{ item_id: item, qty: 1 }]), sid()])).ok).toBe(true);
    expect((await call(db, ANON, 'crew_badge_ready', ['70777'])).value.added).toBe(false);
  });

  test('a badge on the roster keeps its role; a turned-off badge stays off', async () => {
    expect((await call(db, ANON, 'crew_badge_ready', ['70500'])).value.added).toBe(false);
    expect((await row('70500')).role).toBe('fto');
    expect((await call(db, ANON, 'crew_badge_ready', ['70501'])).error).toMatch(/turned off/);
    expect((await row('70501')).active).toBe(false);
  });

  test('numbers outside 70001-70999 are refused and nothing is added', async () => {
    for (const b of ['70000', '123', '71001', '7001a', '']) {
      expect((await call(db, ANON, 'crew_badge_ready', [b])).error).toMatch(/70001 to 70999/);
    }
    expect(Number((await db.query(`select count(*) n from public.app_users where badge in ('70000','123','71001','7001a','')`)).rows[0].n)).toBe(0);
  });
});
