// E bottles, admin add/rename, MOG multi-fill. Migration 20261231000200, NOT APPLIED.
import { beforeAll, describe, expect, test } from 'vitest';
import { ANON, CREW, as, call, freshDb, ids, makeUser, sid } from './harness.js';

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
    const mismatch = await call(db, admin, 'add_oxygen_bottles', ['D0999', 'E', null]);
    expect(mismatch.ok, mismatch.error).toBe(true);
    expect(mismatch.value.added).toEqual([]);
    expect(mismatch.value.bad).toEqual(['D0999']);
    const matched = await call(db, admin, 'add_oxygen_bottles', ['D0999', 'D', null]);
    expect(matched.ok, matched.error).toBe(true);
    expect(matched.value.added).toEqual(['D0999']);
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

  test('admin sets up E tanks; crew log asks nothing until then, then saves E bottle numbers', async () => {
    const cat = (await db.query(`select id from public.categories where name = 'Oxygen Tanks'`)).rows[0].id;
    expect((await as(db, ANON, `select tank_size from public.public_items() where tank_size = 'E'`)).rows).toEqual([]);
    const full = await call(db, admin, 'admin_save_supply', [j({
      name: '(E) Tank', category_id: cat, unit: 'tank', tank_size: 'E', empty_of: null,
    }), L.station[32], []]);
    expect(full.ok, full.error).toBe(true);
    const empty = await call(db, admin, 'admin_save_supply', [j({
      name: '(E) Tank (empty)', category_id: cat, unit: 'tank', tank_size: 'E', empty_of: full.value.id,
    }), L.station[32], []]);
    expect(empty.ok, empty.error).toBe(true);
    expect((await as(db, ANON, `select name, tank_size from public.public_items() where tank_size = 'E'`)).rows)
      .toEqual([{ name: '(E) Tank', tank_size: 'E' }]);
    expect((await call(db, sup, 'admin_save_item', [j({ id: full.value.id, tank_size: 'E' })])).ok).toBe(false);

    await call(db, admin, 'add_oxygen_bottles', ['E10-E11', 'E', null]);
    await makeUser(db, { badge: '70510', role: 'emt', signIn: false });
    const s = sid('e-crew');
    const used = await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4) as v', [
      '70510', L.station[22], j([{ item_id: full.value.id, qty: 1 }]), s,
    ]);
    expect(used.ok, used.error).toBe(true);
    const bottles = await as(db, CREW, 'select public.crew_bottle_numbers($1, $2, $3) as v', [
      '70510', s, j([{ size: 'E', full: '10', empty: '11' }]),
    ]);
    expect(bottles.ok, bottles.error).toBe(true);
    expect(bottles.rows[0].v.saved).toBe(2);
    expect(await bottle('E0010')).toMatchObject({ status: 'truck' });
    expect(await bottle('E0011')).toMatchObject({ status: 'empty', location_id: L.station[22] });
    const st = (await as(db, sup, `select item_name, empties, fulls from public.oxygen_status($1) where item_name = '(E) Tank'`, [L.station[22]])).rows[0];
    expect(st.empties).toBe(1);
    expect(st.fulls).toBe(-1);
  });

  test('mog_fills can return 51 rows so Load more can tell if more exist', async () => {
    const rows = (await as(db, sup, 'select * from public.mog_fills(51)')).rows;
    expect(rows.length).toBeLessThanOrEqual(51);
  });
});
