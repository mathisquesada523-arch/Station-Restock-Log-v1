// E bottles, admin add/rename, MOG multi-fill. Migration 20261231000200, NOT APPLIED.
import { beforeAll, describe, expect, test } from 'vitest';
import { ANON, as, call, freshDb, ids, makeUser } from './harness.js';

let db, L, sup, admin, emt;
const j = (v) => JSON.stringify(v);
const bottle = async (n) => (await as(db, sup, 'select * from public.oxygen_bottles() where number = $1', [n])).rows[0];

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  sup = await makeUser(db, { badge: '70500', role: 'supervisor' });
  admin = await makeUser(db, { badge: '70501', role: 'admin' });
  emt = await makeUser(db, { badge: '70502', role: 'emt' });
}, 120000);

describe('E bottles', () => {
  test('E numbers pad to 4 digits; admin adds a range and skips existing', async () => {
    expect((await db.query(`select public._bottle_number('12', 'E') as v`)).rows[0].v).toBe('E0012');
    expect((await call(db, sup, 'add_oxygen_bottles', ['E1-E3', 'E', null])).ok).toBe(false);
    expect((await call(db, emt, 'add_oxygen_bottles', ['E1-E3', 'E', null])).ok).toBe(false);
    expect((await call(db, ANON, 'add_oxygen_bottles', ['E1-E3', 'E', null])).ok).toBe(false);
    const first = await call(db, admin, 'add_oxygen_bottles', ['E1-E3', 'E', 'steel']);
    expect(first.ok, first.error).toBe(true);
    expect(first.value.added).toEqual(['E0001', 'E0002', 'E0003']);
    const again = await call(db, admin, 'add_oxygen_bottles', ['E2-E4', 'E', null]);
    expect(again.value.added).toEqual(['E0004']);
    expect(again.value.skipped).toEqual(['E0002', 'E0003']);
    expect(await bottle('E0001')).toMatchObject({ size: 'E', material: 'steel', status: 'unknown' });
  });

  test('E mark and MOG fill work without an E tank item', async () => {
    const before = (await db.query(`select count(*)::int as n from public.stock_events`)).rows[0].n;
    expect((await call(db, sup, 'mark_oxygen_bottles', [L.station[31], j([{ number: 'E1', status: 'empty' }])])).ok).toBe(true);
    await call(db, admin, 'set_bottle_hydro', ['E0001', '2024-01-01', '2029-01-01']);
    const r = await call(db, sup, 'mog_fill', ['E1', L.station[31], 200, 2000, null]);
    expect(r.ok, r.error).toBe(true);
    expect(await bottle('E0001')).toMatchObject({ status: 'full', location_id: L.station[31] });
    expect((await db.query(`select count(*)::int as n from public.stock_events`)).rows[0].n).toBe(before);
  });

  test('admin rename keeps history; others refused; clash refused', async () => {
    await call(db, sup, 'mark_oxygen_bottles', [L.station[21], j([{ number: 'D30', status: 'full' }])]);
    expect((await call(db, sup, 'rename_bottle', ['D0030', 'D0330'])).ok).toBe(false);
    expect((await call(db, admin, 'rename_bottle', ['D0030', 'D0001'])).ok).toBe(false);
    const r = await call(db, admin, 'rename_bottle', ['D0030', 'E0030']);
    expect(r.ok, r.error).toBe(true);
    expect(await bottle('E0030')).toMatchObject({ size: 'E', status: 'full', location_id: L.station[21] });
    expect(await bottle('D0030')).toBeUndefined();
    const h = (await as(db, sup, 'select * from public.oxygen_bottle_history($1)', ['E0030'])).rows;
    expect(h[0]).toMatchObject({ kind: 'rename', note: 'D0030 → E0030' });
    expect(h.some((x) => x.kind === 'seen')).toBe(true);
  });

  test('multi-fill is transactional and reports each row', async () => {
    await call(db, admin, 'set_bottle_hydro', ['D0040', '2024-01-01', '2029-01-01']);
    await call(db, admin, 'set_bottle_hydro', ['D0041', '2020-01-01', '2021-01-01']);
    const bad = await call(db, sup, 'mog_fill_many', [L.station[31], j([
      { number: 'D40', start_psi: 100, end_psi: 2000 },
      { number: 'D41', start_psi: 100, end_psi: 2000 },
    ]), null]);
    expect(bad.ok, bad.error).toBe(true);
    expect(bad.value.saved).toBe(false);
    expect(bad.value.rows[1].ok).toBe(false);
    expect((await bottle('D0040')).status).toBe('unknown');
    await call(db, admin, 'set_bottle_hydro', ['D0041', '2024-01-01', '2029-01-01']);
    const ok = await call(db, sup, 'mog_fill_many', [L.station[31], j([
      { number: 'D40', start_psi: 100, end_psi: 2000 },
      { number: 'D41', start_psi: 80, end_psi: 1700 },
    ]), 'rack']);
    expect(ok.value.saved).toBe(true);
    expect(ok.value.rows).toHaveLength(2);
    expect(await bottle('D0040')).toMatchObject({ status: 'full', location_id: L.station[31] });
    expect(await bottle('D0041')).toMatchObject({ status: 'full', location_id: L.station[31] });
  });
});
