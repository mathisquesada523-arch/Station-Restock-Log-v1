// Oxygen bottles tracked by number (owner, Dec 20, 2026): D0001-D0326, M001-M053.
import { beforeAll, describe, expect, test } from 'vitest';
import { CREW, ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, sup, fto, director, tanks;
const j = (v) => JSON.stringify(v);
const bottle = async (n) => (await as(db, sup, 'select * from public.oxygen_bottles() where number = $1', [n])).rows[0];
const onHand = async (loc, name) => (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [loc, tanks[name]])).rows[0]?.on_hand ?? 0;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  sup = await makeUser(db, { badge: '70300', role: 'supervisor' });
  fto = await makeUser(db, { badge: '70301', role: 'fto' });
  director = await makeUser(db, { badge: '70302', role: 'director' });
  await makeUser(db, { badge: '70350', role: 'emt', signIn: false });
  tanks = Object.fromEntries((await db.query(`select name, id from public.items where category = 'Oxygen Tanks'`)).rows.map((r) => [r.name, r.id]));
}, 120000);

describe('oxygen bottles', () => {
  test('379 bottles seeded, all not seen yet; tank items know their size', async () => {
    const all = (await as(db, sup, 'select * from public.oxygen_bottles()')).rows;
    expect(all).toHaveLength(379);
    expect(all.filter((b) => b.size === 'D')).toHaveLength(326);
    expect(all.map((b) => b.number)).toEqual(expect.arrayContaining(['D0001', 'D0326', 'M001', 'M053']));
    expect(all.every((b) => b.status === 'unknown' && !b.location_id)).toBe(true);
    const sizes = (await db.query(`select name, tank_size from public.items where category = 'Oxygen Tanks'`)).rows;
    expect(sizes.every((r) => r.tank_size === r.name.slice(1, 2))).toBe(true);
  });

  test('bottle type from D4H: M all steel, 30 D steel, 5 D not set, the rest aluminum', async () => {
    const all = (await as(db, sup, 'select number, size, material from public.oxygen_bottles()')).rows;
    const count = (size, material) => all.filter((b) => b.size === size && b.material === material).length;
    expect(count('M', 'steel')).toBe(53);
    expect(count('D', 'steel')).toBe(30);
    expect(all.filter((b) => !b.material).map((b) => b.number)).toEqual(['D0009', 'D0036', 'D0182', 'D0183', 'D0185']);
    expect(count('D', 'aluminum')).toBe(291);
    expect(all.find((b) => b.number === 'D0010').material).toBe('steel');
    expect(all.find((b) => b.number === 'D0011').material).toBe('aluminum');
  });

  test('only admins set a bottle type; each change is recorded', async () => {
    const admin = await makeUser(db, { badge: '70303', role: 'admin' });
    expect((await call(db, sup, 'set_bottle_type', ['D0009', 'steel'])).ok).toBe(false);
    expect((await call(db, ANON, 'set_bottle_type', ['D0009', 'steel'])).ok).toBe(false);
    expect((await call(db, admin, 'set_bottle_type', ['D0009', 'brass'])).ok).toBe(false);
    expect((await call(db, admin, 'set_bottle_type', ['D9999', 'steel'])).ok).toBe(false);
    const r = await call(db, admin, 'set_bottle_type', ['d0009', 'Steel']);
    expect(r.ok, r.error).toBe(true);
    expect((await bottle('D0009')).material).toBe('steel');
    expect((await call(db, admin, 'set_bottle_type', ['D0009', null])).ok).toBe(true);
    expect((await bottle('D0009')).material).toBe(null);
    const log = (await db.query(`select before, after from public.config_changes where table_name = 'oxygen_bottles' and row_id = 'D0009' order by id`)).rows;
    expect(log).toEqual([{ before: { material: null }, after: { material: 'steel' } }, { before: { material: 'steel' }, after: { material: null } }]);
  });

  test('typed numbers: digits only get the size and leading zeros', async () => {
    const n = async (raw, size) => (await db.query('select public._bottle_number($1, $2) as v', [raw, size])).rows[0].v;
    expect(await n('12', 'D')).toBe('D0012');
    expect(await n('d-0012')).toBe('D0012');
    expect(await n('7', 'M')).toBe('M007');
    expect(await n('M12', 'D')).toBe(null); // size does not match
    expect(await n('12345', 'D')).toBe(null);
    expect(await n('abc', 'D')).toBe(null);
    expect(await n('0', 'D')).toBe(null);
  });

  test('who can see and change bottles', async () => {
    expect((await as(db, ANON, 'select * from public.oxygen_bottles()')).ok).toBe(false);
    expect((await as(db, fto, 'select * from public.oxygen_bottles()')).ok).toBe(false);
    expect((await as(db, director, 'select * from public.oxygen_bottles()')).ok).toBe(true);
    expect((await call(db, director, 'mark_oxygen_bottles', [L.station[21], j([{ number: '1', status: 'full' }])])).ok).toBe(false);
    expect((await call(db, fto, 'mark_oxygen_bottles', [L.station[21], j([{ number: '1', status: 'full' }])])).ok).toBe(false);
    expect((await as(db, ANON, 'select * from public.oxygen_bottles')).ok).toBe(false);
    expect((await as(db, sup, 'select * from public.oxygen_bottle_moves')).ok).toBe(false);
  });

  test('mark bottles seen at a station: places them, tank counts unchanged, says what was elsewhere', async () => {
    const before = await onHand(L.station[21], '(D) Portable Tank');
    const r = await call(db, sup, 'mark_oxygen_bottles', [L.station[21], j([
      { number: '1', size: 'D', status: 'full' }, { number: 'D2', status: 'full' }, { number: '3', size: 'M', status: 'empty' },
    ])]);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.marked).toBe(3);
    expect(r.value.was_elsewhere).toEqual([]);
    expect(await bottle('D0001')).toMatchObject({ status: 'full', location_id: L.station[21], location_name: 'Station 21', last_kind: 'seen' });
    expect(await bottle('M003')).toMatchObject({ status: 'empty', location_id: L.station[21] });
    expect(await onHand(L.station[21], '(D) Portable Tank')).toBe(before);

    const again = await call(db, sup, 'mark_oxygen_bottles', [L.station[23], j([{ number: 'D1', status: 'full' }])]);
    expect(again.value.was_elsewhere).toEqual([{ number: 'D0001', was: 'Station 21', was_status: 'full' }]);
    await call(db, sup, 'mark_oxygen_bottles', [L.station[21], j([{ number: 'D1', status: 'full' }])]);

    expect((await call(db, sup, 'mark_oxygen_bottles', [L.station[21], j([{ number: 'D999', status: 'full' }])])).error).toMatch(/not on the bottle list/);
    expect((await call(db, sup, 'mark_oxygen_bottles', [L.station[21], j([{ number: 'D1', status: 'full' }, { number: '1', size: 'D', status: 'empty' }])])).error).toMatch(/typed twice/);
    expect((await call(db, sup, 'mark_oxygen_bottles', [L.hub, j([{ number: 'D1', status: 'full' }])])).ok).toBe(false);
  });

  test('a trip: fulls 21 -> 23, empties 23 -> 32; bottles and tank counts move, history kept', async () => {
    await call(db, sup, 'mark_oxygen_bottles', [L.station[23], j([{ number: 'D10', status: 'empty' }])]);
    const full21 = await onHand(L.station[21], '(D) Portable Tank');
    const full23 = await onHand(L.station[23], '(D) Portable Tank');
    const s = sid('move');
    const moves = [
      { number: 'D1', status: 'full', from_location_id: L.station[21], to_location_id: L.station[23] },
      { number: 'D2', status: 'full', from_location_id: L.station[21], to_location_id: L.station[23] },
      { number: 'D10', status: 'empty', from_location_id: L.station[23], to_location_id: L.station[32] },
      { number: 'D20', status: 'empty', from_location_id: L.station[23], to_location_id: L.station[32] },
    ];
    const r = await call(db, sup, 'move_oxygen_bottles', [j(moves), 'Morning run', s]);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.moved).toBe(4);
    expect(r.value.was_elsewhere).toEqual([]); // D20 was never seen: no warning
    expect((await call(db, sup, 'move_oxygen_bottles', [j(moves), 'Morning run', s])).value.duplicate).toBe(true);

    expect(await bottle('D0001')).toMatchObject({ status: 'full', location_id: L.station[23], last_kind: 'move' });
    expect(await bottle('D0010')).toMatchObject({ status: 'empty', location_id: L.station[32] });
    expect(await onHand(L.station[21], '(D) Portable Tank')).toBe(full21 - 2);
    expect(await onHand(L.station[23], '(D) Portable Tank')).toBe(full23 + 2);
    const ev = (await db.query(`select note from public.stock_events where batch_id = $1 order by id`, [r.value.batch_id])).rows.map((x) => x.note);
    expect(ev).toEqual(['Oxygen move (empty): D0010, D0020', 'Oxygen move (full): D0001, D0002']);

    const h = (await as(db, sup, 'select * from public.oxygen_bottle_history($1)', ['d1'])).rows;
    expect(h.map((x) => x.kind)).toEqual(['move', 'seen', 'seen', 'seen']);
    expect(h[0]).toMatchObject({ from_name: 'Station 21', to_name: 'Station 23', to_status: 'full', note: 'Morning run' });

    // moving a bottle recorded somewhere else still follows the supervisor, with a warning
    const w = await call(db, sup, 'move_oxygen_bottles', [j([{ number: 'D1', status: 'full', from_location_id: L.station[21], to_location_id: L.station[22] }]), null, sid('move')]);
    expect(w.value.was_elsewhere).toEqual([{ number: 'D0001', was: 'Station 23', was_status: 'full' }]);
    expect((await call(db, sup, 'move_oxygen_bottles', [j([{ number: 'D1', status: 'full', from_location_id: L.station[22], to_location_id: L.station[22] }]), null, null])).ok).toBe(false);
    expect((await call(db, sup, 'move_oxygen_bottles', [j([{ number: 'D1', status: 'full', from_location_id: L.station[22], to_location_id: L.hub }]), null, null])).ok).toBe(false);
  });

  test('vendor swap at Station 32: empties out for fill, the same bottles come back full', async () => {
    const full32 = await onHand(L.station[32], '(D) Portable Tank');
    const r = await call(db, sup, 'oxygen_vendor_swap', [L.station[32], j(['D10', 'D20']), j(['5', 'D6']), sid('vendor')]);
    // digits only for "back" needs a letter: "5" alone has no size
    expect(r.ok).toBe(false);
    const ok = await call(db, sup, 'oxygen_vendor_swap', [L.station[32], j(['D10', 'D20']), j(['D5', 'D6']), sid('vendor')]);
    expect(ok.ok, ok.error).toBe(true);
    expect(ok.value).toMatchObject({ out: 2, back: 2 });
    expect(await bottle('D0010')).toMatchObject({ status: 'vendor', location_id: null });
    expect(await bottle('D0005')).toMatchObject({ status: 'full', location_id: L.station[32], last_kind: 'vendor_back' });
    expect(await onHand(L.station[32], '(D) Portable Tank')).toBe(full32 + 2);
    expect((await call(db, sup, 'oxygen_vendor_swap', [L.station[21], j(['D10']), j([]), sid('vendor')])).error).toMatch(/oxygen station/);
    // a failed swap changed nothing
    expect((await bottle('D0010')).status).toBe('vendor');
  });

  test('crew: bottle taken goes on the truck, the empty left is placed at the station; never blocks', async () => {
    const s = sid('crew');
    const u = await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4) as v', ['70350', L.station[23],
      j([{ item_id: tanks['(D) Portable Tank'], qty: 1 }]), s]);
    expect(u.ok, u.error).toBe(true);
    const r = await as(db, CREW, 'select public.crew_bottle_numbers($1, $2, $3) as v', ['70350', s,
      j([{ size: 'D', full: '2', empty: '0040' }, { size: 'M', full: '9' }, { size: 'D', full: '9999' }])]);
    expect(r.ok, r.error).toBe(true);
    // M was not used in this log: ignored. 9999 is not a bottle: returned, not an error.
    expect(r.rows[0].v).toMatchObject({ saved: 2, unknown: ['D9999'] });
    expect(await bottle('D0002')).toMatchObject({ status: 'truck', location_id: null, last_kind: 'crew' });
    expect(await bottle('D0040')).toMatchObject({ status: 'empty', location_id: L.station[23] });
    expect((await bottle('M009')).status).toBe('unknown');

    // someone else's log, or no log: refused
    await makeUser(db, { badge: '70351', role: 'emt', signIn: false });
    expect((await as(db, CREW, 'select public.crew_bottle_numbers($1, $2, $3)', ['70351', s, j([{ size: 'D', full: '3' }])])).ok).toBe(false);
    expect((await as(db, CREW, 'select public.crew_bottle_numbers($1, $2, $3)', ['70350', 'no-such-log-123', j([{ size: 'D', full: '3' }])])).ok).toBe(false);
  });

  test('anon runs only the crew function', async () => {
    const fns = ['oxygen_bottles()', `oxygen_bottle_history('D1')`, `mark_oxygen_bottles(null, '[]')`, `move_oxygen_bottles('[]')`,
      `oxygen_vendor_swap(null, '[]', '[]')`, `_bottle_set(null, 'full', null, null, 'seen')`, `_bottle_find('D1')`];
    for (const f of fns) {
      const r = await as(db, ANON, `select public.${f}`);
      expect(r.ok, f).toBe(false);
      expect(r.error, f).toMatch(/permission denied|do not have access/);
    }
  });
});

test('hydro dates are admin-only, audited and independent of bottle moves', async () => {
  const admin = await makeUser(db, { badge: '70333', role: 'admin' });
  const save = (user, due) => call(db, user, 'set_bottle_hydro', ['D0009','2024-02-29',due]);
  const before = await bottle('D0009');
  for (const user of [sup, fto, ANON]) expect((await save(user, '2029-03-01')).ok).toBe(false);
  for (const due of [null,'2020-01-01','2024-02-29']) expect((await save(admin, due)).ok).toBe(false);
  const result = await save(admin,'2029-03-01');
  expect(result.ok, result.error).toBe(true);
  await save(admin,'2029-03-01');
  expect(await bottle('D0009')).toEqual({...before, hydro_last: expect.anything(), hydro_due: expect.anything()});
  const {rows} = await db.query("select after from config_changes where action='set_hydro'");
  expect(rows).toEqual([{after:{hydro_last:'2024-02-29',hydro_due:'2029-03-01'}}]);
});
