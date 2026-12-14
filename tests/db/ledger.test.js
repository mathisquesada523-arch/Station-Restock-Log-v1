// Ledger maths, PAR, and EMT submission rules, against the real SQL (TEST-PLAN.md §1).
import { beforeAll, describe, expect, test } from 'vitest';
import { ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, sup, admin, emt;
let nextItem = 0;
const item = () => L.items[nextItem++].id; // a fresh item per test keeps tests independent

async function onHand(loc, itemId) {
  const r = await as(db, sup, 'select * from public.stock_levels($1) where item_id = $2', [loc, itemId]);
  expect(r.error).toBeUndefined();
  return r.rows[0];
}
const lines = (arr) => JSON.stringify(arr);
const walk = (loc, arr, confirm = true) => call(db, sup, 'record_walkthrough', [loc, lines(arr), confirm, sid('w'), null]);
const transfer = (from, to, arr) => call(db, sup, 'record_transfer', [from, to, lines(arr), sid('t'), null]);
const usage = (badge, loc, arr, extra = {}) =>
  call(db, ANON, 'submit_usage', [badge, loc, lines(arr), extra.id ?? sid('u'), extra.device ?? null, extra.earlier ?? false]);

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  sup = await makeUser(db, { badge: 'S1', name: 'Sam Super', role: 'supervisor' });
  admin = await makeUser(db, { badge: 'A1', name: 'Ada Admin', role: 'admin' });
  emt = await makeUser(db, { badge: '70044', name: 'Eli Emt', role: 'emt', signIn: false });
  await db.query('update public.app_settings set max_submissions_per_badge_per_hour = 1000');
}, 60000);

describe('on-hand from the ledger', () => {
  test('no events: zero and never counted', async () => {
    const r = await onHand(L.station[32], item());
    expect(r.on_hand).toBe(0);
    expect(r.last_count_at).toBeNull();
  });

  test('a count sets the quantity, it never adds', async () => {
    const i = item();
    await walk(L.station[32], [{ item_id: i, count: 10 }]);
    await walk(L.station[32], [{ item_id: i, count: 7 }]);
    const r = await onHand(L.station[32], i);
    expect(r.on_hand).toBe(7);
    expect(r.last_count_by_name).toBe('Sam Super');
  });

  test('usage after a count subtracts', async () => {
    const i = item();
    await walk(L.station[32], [{ item_id: i, count: 10 }]);
    const u = await usage('70044', L.station[32], [{ item_id: i, qty: 3 }]);
    expect(u.error).toBeUndefined();
    expect((await onHand(L.station[32], i)).on_hand).toBe(7);
  });

  test('usage that happened before the latest count is already inside the count', async () => {
    const i = item();
    await db.query(
      `insert into public.stock_events (event_type, item_id, location_id, quantity, occurred_at)
       values ('usage', $1, $2, 4, now() - interval '2 hours')`, [i, L.station[32]]);
    await walk(L.station[32], [{ item_id: i, count: 9 }]);
    expect((await onHand(L.station[32], i)).on_hand).toBe(9);
  });

  test('transfer moves stock between locations', async () => {
    const i = item();
    await walk(L.station[31], [{ item_id: i, count: 20 }]);
    await walk(L.station[32], [{ item_id: i, count: 1 }]);
    const t = await transfer(L.station[31], L.station[32], [{ item_id: i, qty: 4 }]);
    expect(t.value.status).toBe('ok');
    expect((await onHand(L.station[31], i)).on_hand).toBe(16);
    const dest = await onHand(L.station[32], i);
    expect(dest.on_hand).toBe(5);
    expect(dest.last_restock_by_name).toBe('Sam Super');
    expect(dest.last_restock_qty).toBe(4);
  });

  test('partial restock leaves the remainder open, the second fill closes it', async () => {
    const i = item();
    await walk(L.station[32], [{ item_id: i, need: 10 }]);
    let needs = (await call(db, sup, 'open_needs', [L.station[32]])).value;
    const n = (await as(db, sup, 'select * from public.open_needs($1) where item_id = $2', [L.station[32], i])).rows[0];
    expect(n.remaining).toBe(10);
    await transfer(L.station[31], L.station[32], [{ item_id: i, qty: 6, need_id: n.need_id }]);
    let after = (await as(db, sup, 'select * from public.open_needs($1) where item_id = $2', [L.station[32], i])).rows[0];
    expect(after.filled).toBe(6);
    expect(after.remaining).toBe(4);
    await transfer(L.station[31], L.station[32], [{ item_id: i, qty: 4, need_id: n.need_id }]);
    after = (await as(db, sup, 'select * from public.open_needs($1) where item_id = $2', [L.station[32], i])).rows;
    expect(after).toHaveLength(0);
    needs = null;
  });

  test('over-filling a need closes it without error and stock still lands', async () => {
    const i = item();
    await walk(L.station[34], [{ item_id: i, need: 5 }]);
    const n = (await as(db, sup, 'select * from public.open_needs($1) where item_id = $2', [L.station[34], i])).rows[0];
    const t = await transfer(L.station[31], L.station[34], [{ item_id: i, qty: 8, need_id: n.need_id }]);
    expect(t.value.status).toBe('ok');
    expect((await as(db, sup, 'select * from public.open_needs($1) where item_id = $2', [L.station[34], i])).rows).toHaveLength(0);
    expect((await onHand(L.station[34], i)).on_hand).toBe(8);
  });

  test('a newer need replaces the older open one (visible, not silent)', async () => {
    const i = item();
    await walk(L.station[35], [{ item_id: i, need: 5 }]);
    const r = await walk(L.station[35], [{ item_id: i, need: 3 }]);
    expect(r.value.replaced).toBe(1);
    const open = (await as(db, sup, 'select * from public.open_needs($1) where item_id = $2', [L.station[35], i])).rows;
    expect(open.map((o) => o.quantity_needed)).toEqual([3]);
  });

  test('void reverses a usage; voiding twice is refused; counts cannot be voided', async () => {
    const i = item();
    await walk(L.station[32], [{ item_id: i, count: 10 }]);
    await usage('70044', L.station[32], [{ item_id: i, qty: 3 }]);
    expect((await onHand(L.station[32], i)).on_hand).toBe(7);
    const ev = (await db.query(`select id from public.stock_events where item_id = $1 and event_type = 'usage'`, [i])).rows[0].id;
    const v = await call(db, sup, 'void_event', [ev, 'Wrong item picked']);
    expect(v.error).toBeUndefined();
    expect((await onHand(L.station[32], i)).on_hand).toBe(10);
    expect((await call(db, sup, 'void_event', [ev, 'again'])).error).toMatch(/already voided/);
    const c = (await db.query(`select id from public.stock_events where item_id = $1 and event_type = 'count'`, [i])).rows[0].id;
    expect((await call(db, sup, 'void_event', [c, 'nope'])).error).toMatch(/counting again/);
  });

  test('void of a usage logged before the latest count does not inflate stock', async () => {
    const i = item();
    await usage('70044', L.station[32], [{ item_id: i, qty: 5 }]);
    await walk(L.station[32], [{ item_id: i, count: 12 }]);
    const ev = (await db.query(`select id from public.stock_events where item_id = $1 and event_type = 'usage'`, [i])).rows[0].id;
    await call(db, sup, 'void_event', [ev, 'Duplicate entry']);
    expect((await onHand(L.station[32], i)).on_hand).toBe(12);
  });

  test('void of a transfer puts stock back at both ends and reopens the need', async () => {
    const i = item();
    await walk(L.station[31], [{ item_id: i, count: 10 }]);
    await walk(L.station[32], [{ item_id: i, count: 0, need: 4 }]);
    const n = (await as(db, sup, 'select * from public.open_needs($1) where item_id = $2', [L.station[32], i])).rows[0];
    await transfer(L.station[31], L.station[32], [{ item_id: i, qty: 4, need_id: n.need_id }]);
    const ev = (await db.query(`select id from public.stock_events where item_id = $1 and event_type = 'transfer'`, [i])).rows[0].id;
    await call(db, sup, 'void_event', [ev, 'Went to the wrong station']);
    expect((await onHand(L.station[31], i)).on_hand).toBe(10);
    expect((await onHand(L.station[32], i)).on_hand).toBe(0);
    expect((await as(db, sup, 'select * from public.open_needs($1) where item_id = $2', [L.station[32], i])).rows[0].remaining).toBe(4);
  });

  test('delivery adds to the hub', async () => {
    const i = item();
    const d = await call(db, sup, 'receive_delivery', [lines([{ item_id: i, qty: 100 }]), 'Vendor', sid('d'), null]);
    expect(d.value.status).toBe('ok');
    expect((await onHand(L.hub, i)).on_hand).toBe(100);
  });

  test('negative on-hand is flagged, never blocked', async () => {
    const i = item();
    await walk(L.station[22], [{ item_id: i, count: 2 }]);
    const u = await usage('70044', L.station[22], [{ item_id: i, qty: 5 }]);
    expect(u.error).toBeUndefined();
    const r = await onHand(L.station[22], i);
    expect(r.on_hand).toBe(-3);
    expect(r.check_flag).toBe(true);
    const t = await transfer(L.station[22], L.station[23], [{ item_id: i, qty: 1 }]);
    expect(t.value.source_negative).toHaveLength(1);
  });

  test('recount within 48 hours asks first, names who counted, writes nothing', async () => {
    const i = item();
    await walk(L.station[41], [{ item_id: i, count: 5 }]);
    const r = await walk(L.station[41], [{ item_id: i, count: 9 }], false);
    expect(r.value.status).toBe('confirm_needed');
    expect(r.value.last_count_by).toBe('Sam Super');
    expect((await onHand(L.station[41], i)).on_hand).toBe(5);
    await walk(L.station[41], [{ item_id: i, count: 9 }], true);
    expect((await onHand(L.station[41], i)).on_hand).toBe(9);
  });

  test('ledger rows cannot be edited or deleted, even by the table owner', async () => {
    await expect(db.query('update public.stock_events set quantity = 999')).rejects.toThrow(/cannot be edited/);
    await expect(db.query('delete from public.stock_events')).rejects.toThrow(/cannot be edited/);
  });

  test('the same submission sent twice is stored once', async () => {
    const i = item();
    const id = sid('dup');
    const a = await usage('70044', L.station[42], [{ item_id: i, qty: 1 }], { id });
    const b = await usage('70044', L.station[42], [{ item_id: i, qty: 1 }], { id });
    expect(a.value.duplicate).toBe(false);
    expect(b.value.duplicate).toBe(true);
    expect(b.value.batch_id).toBe(a.value.batch_id);
    expect((await onHand(L.station[42], i)).on_hand).toBe(-1);
  });
});

describe('EMT submit_usage validation', () => {
  test('unknown or inactive badge is refused in plain English', async () => {
    expect((await usage('99999', L.station[32], [{ item_id: item(), qty: 1 }])).error).toMatch(/not on the active roster/);
    await makeUser(db, { badge: '70099', role: 'emt', signIn: false });
    await db.query(`update public.app_users set active = false where badge = '70099'`);
    expect((await usage('70099', L.station[32], [{ item_id: item(), qty: 1 }])).error).toMatch(/not on the active roster/);
  });

  test('hub, inactive station and inactive item are refused', async () => {
    expect((await usage('70044', L.hub, [{ item_id: item(), qty: 1 }])).error).toMatch(/station is not available/);
    const inactive = (await db.query('select id from public.items where not active limit 1')).rows[0].id;
    expect((await usage('70044', L.station[32], [{ item_id: inactive, qty: 1 }])).error).toMatch(/no longer available/);
  });

  test('quantity limits: 0, negative and above the hard max are refused', async () => {
    for (const qty of [0, -2, 101]) {
      expect((await usage('70044', L.station[32], [{ item_id: item(), qty }])).error).toMatch(/must be between 1 and 100/);
    }
  });

  test('an unusually high quantity is accepted but flagged for review', async () => {
    const i = item();
    const r = await usage('70044', L.station[32], [{ item_id: i, qty: 25 }]);
    expect(r.value.flagged).toBe(1);
    const ev = (await db.query('select flagged, flag_reason from public.stock_events where item_id = $1', [i])).rows[0];
    expect(ev.flagged).toBe(true);
  });

  test('rate limit per badge', async () => {
    await makeUser(db, { badge: '70100', role: 'emt', signIn: false });
    await db.query('update public.app_settings set max_submissions_per_badge_per_hour = 2');
    const i = item();
    expect((await usage('70100', L.station[32], [{ item_id: i, qty: 1 }])).ok).toBe(true);
    expect((await usage('70100', L.station[32], [{ item_id: i, qty: 1 }])).ok).toBe(true);
    expect((await usage('70100', L.station[32], [{ item_id: i, qty: 1 }])).error).toMatch(/Too many entries/);
    await db.query('update public.app_settings set max_submissions_per_badge_per_hour = 1000');
  });

  test('the receipt contains no stock numbers', async () => {
    const r = await usage('70044', L.station[32], [{ item_id: item(), qty: 1 }]);
    expect(Object.keys(r.value).sort()).toEqual(['batch_id', 'duplicate', 'flagged', 'lines', 'name', 'recorded_at']);
  });

  test('"used earlier this shift" dates the usage at the shift start', async () => {
    const r = await db.query(`select public._shift_start('2026-12-14 03:30:00+00', 'America/New_York') as a,
      public._shift_start('2026-12-14 15:00:00+00', 'America/New_York') as b,
      public._shift_start('2026-12-15 01:00:00+00', 'America/New_York') as c`);
    // 22:30 local on Dec 13 -> 19:00 Dec 13; 10:00 local -> 07:00; 20:00 local -> 19:00
    expect(new Date(r.rows[0].a).toISOString()).toBe('2026-12-14T00:00:00.000Z');
    expect(new Date(r.rows[0].b).toISOString()).toBe('2026-12-14T12:00:00.000Z');
    expect(new Date(r.rows[0].c).toISOString()).toBe('2026-12-15T00:00:00.000Z');
  });
});

describe('PAR', () => {
  async function par(loc, itemId) {
    return (await onHand(loc, itemId)).par;
  }

  test('sub: per-ambulance x ambulances; main adds the buffer; fractions round up', async () => {
    const i = item();
    await db.query('update public.items set par_per_ambulance = 3, main_station_buffer = 5 where id = $1', [i]);
    await db.query('update public.locations set ambulance_count = 2 where station_number in (31, 32)');
    expect(await par(L.station[32], i)).toBe(6);
    expect(await par(L.station[31], i)).toBe(11);
    const f = item();
    await db.query('update public.items set par_per_ambulance = 0.5 where id = $1', [f]);
    await db.query('update public.locations set ambulance_count = 3 where station_number = 34');
    expect(await par(L.station[34], f)).toBe(2);
    await db.query('update public.locations set ambulance_count = 1 where station_number in (31, 32, 34)');
  });

  test('an override wins; removing it goes back to the default', async () => {
    const i = item();
    await db.query('update public.items set par_per_ambulance = 2 where id = $1', [i]);
    await db.query('insert into public.par_overrides (location_id, item_id, par) values ($1, $2, 20)', [L.station[12], i]);
    expect(await par(L.station[12], i)).toBe(20);
    await db.query('delete from public.par_overrides where location_id = $1 and item_id = $2', [L.station[12], i]);
    expect(await par(L.station[12], i)).toBe(2);
  });

  test('hub default is the sum of active station PARs; inactive stations do not count', async () => {
    const i = item();
    await db.query('update public.items set par_per_ambulance = 1, main_station_buffer = 2 where id = $1', [i]);
    // 11 stations x 1 ambulance x 1, plus 4 mains x buffer 2 = 19
    expect(await par(L.hub, i)).toBe(19);
    await db.query('update public.locations set active = false where station_number = 42');
    expect(await par(L.hub, i)).toBe(18);
    await db.query('update public.locations set active = true where station_number = 42');
  });

  test('shortfall is PAR minus on-hand, never below zero; PAR not set is reported', async () => {
    const i = item();
    await db.query('update public.items set par_per_ambulance = 10 where id = $1', [i]);
    await walk(L.station[21], [{ item_id: i, count: 4 }]);
    const r = await onHand(L.station[21], i);
    expect(r.shortfall).toBe(6 + 0); // main: 10 + buffer 0
    expect(r.par_set).toBe(true);
    const unset = await onHand(L.station[21], item());
    expect(unset.par_set).toBe(false);
    expect(unset.shortfall).toBe(0);
  });
});

test('admin can see stock too', async () => {
  const r = await as(db, admin, 'select count(*)::int as n from public.stock_levels($1)', [L.station[32]]);
  expect(r.rows[0].n).toBeGreaterThan(50);
  expect(emt.userId).toBeTruthy();
});
