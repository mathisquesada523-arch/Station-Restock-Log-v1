// MOG fills: supervisors refill D bottles in-house. Migration 20261231000100, NOT APPLIED on live.
import { beforeAll, describe, expect, test } from 'vitest';
import { ANON, as, call, freshDb, ids, makeUser } from './harness.js';

let db, L, sup, emt, fto, admin, tanks;
const bottle = async (n) => (await as(db, sup, 'select * from public.oxygen_bottles() where number = $1', [n])).rows[0];
const onHand = async (loc, name) => (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [loc, tanks[name]])).rows[0]?.on_hand ?? 0;
const empties = async (loc) => (await as(db, sup, 'select empties from public.oxygen_status($1) where item_name = $2', [loc, '(D) Portable Tank'])).rows[0]?.empties ?? 0;
const fill = (who, number, loc, start, end, note = null) => call(db, who, 'mog_fill', [number, loc, start, end, note]);

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  sup = await makeUser(db, { badge: '70400', role: 'supervisor', name: 'Test Supervisor' });
  emt = await makeUser(db, { badge: '70401', role: 'emt' });
  fto = await makeUser(db, { badge: '70402', role: 'fto', home: L.station[31] });
  admin = await makeUser(db, { badge: '70403', role: 'admin' });
  tanks = Object.fromEntries((await db.query(`select name, id from public.items where category = 'Oxygen Tanks'`)).rows.map((r) => [r.name, r.id]));
  await call(db, sup, 'mark_oxygen_bottles', [L.station[31], JSON.stringify([
    { number: 'D12', status: 'empty' }, { number: 'D13', status: 'full' }, { number: 'D14', status: 'empty' },
  ])]);
  await call(db, admin, 'set_bottle_hydro', ['D0012', '2024-01-01', '2029-01-01']);
  await call(db, admin, 'set_bottle_hydro', ['D0013', '2024-01-01', '2029-01-01']);
  await call(db, admin, 'set_bottle_hydro', ['D0015', '2020-01-01', '2021-01-01']);
  await call(db, sup, 'set_empty_tanks', [L.station[31], tanks['(D) Portable Tank'], 3]);
  await call(db, sup, 'set_empty_tanks', [L.station[21], tanks['(D) Portable Tank'], 2]);
}, 120000);

describe('MOG fill', () => {
  test('supervisor fill: empty D at the same station becomes full, counts move empty to full', async () => {
    const emptyBefore = await empties(L.station[31]);
    const fullBefore = await onHand(L.station[31], '(D) Portable Tank');
    const r = await fill(sup, '12', L.station[31], 400, 2000, 'Rack 1');
    expect(r.ok, r.error).toBe(true);
    expect(r.value).toMatchObject({ number: 'D0012', start_psi: 400, end_psi: 2000, low_end: false });
    expect(await bottle('D0012')).toMatchObject({ status: 'full', location_id: L.station[31], last_kind: 'mog_fill' });
    expect(await empties(L.station[31])).toBe(emptyBefore - 1);
    expect(await onHand(L.station[31], '(D) Portable Tank')).toBe(fullBefore + 1);
    const hist = (await as(db, sup, 'select * from public.mog_fills($1, $2, $3)', [50, null, '12'])).rows;
    expect(hist[0]).toMatchObject({ number: 'D0012', start_psi: 400, end_psi: 2000, filled_by_name: 'Test Supervisor', note: 'Rack 1' });
  });

  test('admin can fill; EMT, FTO and anon are refused', async () => {
    expect((await fill(admin, 'D13', L.station[31], 1500, 2000)).ok).toBe(true);
    expect((await fill(emt, 'D14', L.station[31], 100, 2000)).ok).toBe(false);
    expect((await fill(fto, 'D14', L.station[31], 100, 2000)).ok).toBe(false);
    expect((await fill(ANON, 'D14', L.station[31], 100, 2000)).ok).toBe(false);
    expect((await as(db, ANON, 'select * from public.mog_fills()')).ok).toBe(false);
    expect((await as(db, emt, 'select * from public.mog_fills()')).ok).toBe(false);
    expect((await as(db, fto, 'select * from public.oxygen_bottle_fills')).ok).toBe(false);
    expect((await as(db, sup, 'select * from public.oxygen_bottle_fills')).ok).toBe(false);
  });

  test('expired hydro is blocked; end PSI not above start is blocked; low end PSI is allowed', async () => {
    expect((await fill(sup, 'D15', L.station[31], 100, 2000)).error).toMatch(/expired/);
    expect((await bottle('D0015')).status).toBe('unknown');
    expect((await fill(sup, 'D14', L.station[31], 1800, 1800)).error).toMatch(/higher/);
    expect((await fill(sup, 'D14', L.station[31], 1800, 1700)).error).toMatch(/higher/);
    expect((await fill(sup, 'D14', L.station[31], 100, 3001)).ok).toBe(false);
    const low = await fill(sup, 'D14', L.station[31], 100, 1700);
    expect(low.ok, low.error).toBe(true);
    expect(low.value.low_end).toBe(true);
    expect(await bottle('D0014')).toMatchObject({ status: 'full', location_id: L.station[31] });
  });

  test('empty at another station: empty leaves there, full arrives at the MOG station', async () => {
    await call(db, admin, 'set_bottle_hydro', ['D0020', '2024-01-01', '2029-01-01']);
    await call(db, sup, 'mark_oxygen_bottles', [L.station[21], JSON.stringify([{ number: 'D20', status: 'empty' }])]);
    const empty21 = await empties(L.station[21]);
    const full31 = await onHand(L.station[31], '(D) Portable Tank');
    const r = await fill(sup, 'D20', L.station[31], 200, 2050);
    expect(r.ok, r.error).toBe(true);
    expect(await bottle('D0020')).toMatchObject({ status: 'full', location_id: L.station[31] });
    expect(await empties(L.station[21])).toBe(empty21 - 1);
    expect(await onHand(L.station[31], '(D) Portable Tank')).toBe(full31 + 1);
  });

  test('M bottles can be filled', async () => {
    await call(db, admin, 'set_bottle_hydro', ['M001', '2024-01-01', '2029-01-01']);
    const r = await fill(sup, 'M1', L.station[31], 100, 2000);
    expect(r.ok, r.error).toBe(true);
    expect(await bottle('M001')).toMatchObject({ status: 'full', location_id: L.station[31], last_kind: 'mog_fill' });
  });
});
