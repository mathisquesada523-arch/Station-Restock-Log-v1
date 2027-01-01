import { checkDates } from './eom-fixture.js';
// Admin "Delete for good" on Activity: a whole saved entry goes, with its reversals and requests.
import { beforeAll, describe, expect, test } from 'vitest';
import { CREW, ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, admin, sup, item;
const j = (v) => JSON.stringify(v);
const onHand = async (loc, it) => (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [loc, it])).rows[0].on_hand;
const lastBatch = async (type) => (await db.query('select id from public.batches where type = $1 order by started_at desc, id limit 1', [type])).rows[0].id;
const count = async (sql, p = []) => Number((await db.query(sql, p)).rows[0].n);

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  item = L.items[0].id;
  admin = await makeUser(db, { badge: '70019', role: 'admin', email: 'a@example.com' });
  sup = await makeUser(db, { badge: '70100', role: 'supervisor', email: 's@example.com' });
}, 120000);

describe('admin delete entry', () => {
  test('a count and its requests are gone; stock goes back; a copy is logged', async () => {
    const st = L.station[21];
    expect((await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, count: 7 }]), true, sid(), null])).ok).toBe(true);
    expect((await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, count: 40 }, { item_id: L.items[1].id, need: 2 }]), true, sid(), null])).ok).toBe(true);
    const b = await lastBatch('walkthrough');
    expect(await onHand(st, item)).toBe(40);

    expect((await call(db, sup, 'admin_delete_entry', [b, 'test entry'])).ok).toBe(false);
    expect((await call(db, admin, 'admin_delete_entry', [b, 'x'])).ok).toBe(false);
    const r = await call(db, admin, 'admin_delete_entry', [b, 'Test entry']);
    expect(r.ok, r.error).toBe(true);
    expect(await onHand(st, item)).toBe(7);
    expect(await count('select count(*) n from public.batches where id = $1', [b])).toBe(0);
    expect(await count('select count(*) n from public.needs where batch_id = $1', [b])).toBe(0);
    expect(await count("select count(*) n from public.config_changes where action = 'admin_delete_entry' and row_id = $1", [b])).toBe(1);
  });

  test('a reversed restock: the reversal goes too; reversals themselves are refused', async () => {
    const st = L.station[22];
    expect((await call(db, sup, 'record_transfer', [L.hub, st, j([{ item_id: item, qty: 3 }]), sid(), null])).ok).toBe(true);
    const b = await lastBatch('transfer');
    const ev = (await db.query('select id from public.stock_events where batch_id = $1', [b])).rows[0].id;
    expect((await call(db, sup, 'void_event', [ev, 'Mistake'])).ok).toBe(true);
    const voidBatch = await lastBatch('void');
    expect((await call(db, admin, 'admin_delete_entry', [voidBatch, 'Try it'])).error).toMatch(/reversal/);
    const r = await call(db, admin, 'admin_delete_entry', [b, 'Test restock']);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.reversals).toBe(1);
    expect(await count('select count(*) n from public.batches where id = any($1)', [[b, voidBatch]])).toBe(0);
  });

  test('a count whose request a later restock filled is refused', async () => {
    const st = L.station[23];
    expect((await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, need: 4 }]), false, sid(), null])).ok).toBe(true);
    const b = await lastBatch('walkthrough');
    const need = (await as(db, sup, 'select need_id from public.open_needs($1)', [st])).rows[0].need_id;
    expect((await call(db, sup, 'record_transfer', [L.hub, st, j([{ item_id: item, qty: 4, need_id: need }]), sid(), null])).ok).toBe(true);
    expect((await call(db, admin, 'admin_delete_entry', [b, 'Test'])).error).toMatch(/Delete that restock first/);
  });

  test('an undone count with requests can still be deleted for good', async () => {
    const st = L.station[31] || L.station[21];
    expect((await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, count: 9 }, { item_id: L.items[2].id, need: 3 }]), true, sid(), null])).ok).toBe(true);
    const b = await lastBatch('walkthrough');
    const u = await call(db, sup, 'undo_count', [b, 'Test']);
    expect(u.ok, u.error).toBe(true);
    const r = await call(db, admin, 'admin_delete_entry', [b, 'Test entry']);
    expect(r.ok, r.error).toBe(true);
    expect(await count('select count(*) n from public.batches where id = $1', [b])).toBe(0);
  });

  test('a crew log with bottle numbers: bottles go back where they were (finding 16)', async () => {
    await makeUser(db, { badge: '70360', role: 'emt', signIn: false });
    const dTank = (await db.query(`select id from public.items where name = '(D) Portable Tank'`)).rows[0].id;
    const bottle = async (n) => (await db.query('select status, location_id from public.oxygen_bottles where number = $1', [n])).rows[0];
    // D0201 was seen at Station 21 earlier; D0202 never seen.
    expect((await call(db, sup, 'mark_oxygen_bottles', [L.station[21], j([{ number: 'D201', status: 'full' }]), null])).ok).toBe(true);
    const before201 = await bottle('D0201');
    const s = sid('crew');
    expect((await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4)', ['70360', L.station[21], j([{ item_id: dTank, qty: 1 }]), s])).ok).toBe(true);
    const c = await as(db, CREW, 'select public.crew_bottle_numbers($1, $2, $3)', ['70360', s, j([{ size: 'D', full: '201', empty: '202' }])]);
    expect(c.ok, c.error).toBe(true);
    expect((await bottle('D0201')).status).toBe('truck');
    const b = await lastBatch('usage');

    const r = await call(db, admin, 'admin_delete_entry', [b, 'Test entry']);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.bottles_back).toBe(2);
    expect(await bottle('D0201')).toEqual(before201);
    expect(await bottle('D0202')).toEqual({ status: 'unknown', location_id: null });
    expect(await count('select count(*) n from public.oxygen_bottle_moves where batch_id = $1', [b])).toBe(0);
  });

  test('deleting a bottle move puts the bottle back where the move found it; a mark stays', async () => {
    const bottle = async (n) => (await db.query(
      'select status, location_id from public.oxygen_bottles where number = $1', [n],
    )).rows[0];
    const history = async (n) => (await db.query(
      `select m.kind, m.batch_id is null as no_batch from public.oxygen_bottle_moves m
       join public.oxygen_bottles b on b.id = m.bottle_id where b.number = $1 order by m.id`, [n],
    )).rows;
    expect(await bottle('D0001')).toEqual({ status: 'unknown', location_id: null });
    expect((await call(db, sup, 'mark_oxygen_bottles', [L.station[22], j([{ number: 'D0001', status: 'full' }]), null])).ok).toBe(true);
    expect(await bottle('D0001')).toEqual({ status: 'full', location_id: L.station[22] });
    const markBatch = (await db.query(
      `select m.batch_id from public.oxygen_bottle_moves m
       join public.oxygen_bottles b on b.id = m.bottle_id where b.number = 'D0001'`,
    )).rows[0];
    expect(markBatch.batch_id).toBeNull();

    const moved = await call(db, sup, 'move_oxygen_bottles', [j([{
      number: 'D0001', status: 'full', from_location_id: L.station[22], to_location_id: L.station[31],
    }]), 'Demo move', sid('move')]);
    expect(moved.ok, moved.error).toBe(true);
    expect(await bottle('D0001')).toEqual({ status: 'full', location_id: L.station[31] });

    const r = await call(db, admin, 'admin_delete_entry', [moved.value.batch_id, 'Demo move']);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.bottles_back).toBe(1);
    expect(await bottle('D0001')).toEqual({ status: 'full', location_id: L.station[22] });
    expect(await history('D0001')).toEqual([{ kind: 'seen', no_batch: true }]);
  });

  test('deleting a move of a never-seen bottle puts it back to not seen', async () => {
    const bottle = async (n) => (await db.query(
      'select status, location_id from public.oxygen_bottles where number = $1', [n],
    )).rows[0];
    expect(await bottle('D0003')).toEqual({ status: 'unknown', location_id: null });
    const moved = await call(db, sup, 'move_oxygen_bottles', [j([{
      number: 'D0003', status: 'full', from_location_id: L.station[22], to_location_id: L.station[31],
    }]), 'Never seen', sid('move')]);
    expect(moved.ok, moved.error).toBe(true);
    const r = await call(db, admin, 'admin_delete_entry', [moved.value.batch_id, 'Never seen']);
    expect(r.ok, r.error).toBe(true);
    expect(await bottle('D0003')).toEqual({ status: 'unknown', location_id: null });
    expect(await count(
      `select count(*) n from public.oxygen_bottle_moves m
       join public.oxygen_bottles b on b.id = m.bottle_id where b.number = 'D0003'`,
    )).toBe(0);
  });

  test('a bottle moved again later stays where it is; only the link goes', async () => {
    const dTank = (await db.query(`select id from public.items where name = '(D) Portable Tank'`)).rows[0].id;
    const s = sid('crew');
    expect((await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4)', ['70360', L.station[22], j([{ item_id: dTank, qty: 1 }]), s])).ok).toBe(true);
    expect((await as(db, CREW, 'select public.crew_bottle_numbers($1, $2, $3)', ['70360', s, j([{ size: 'D', full: '210' }])])).ok).toBe(true);
    const b = await lastBatch('usage');
    expect((await call(db, sup, 'mark_oxygen_bottles', [L.station[23], j([{ number: 'D210', status: 'empty' }]), null])).ok).toBe(true);
    const r = await call(db, admin, 'admin_delete_entry', [b, 'Test entry']);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.bottles_kept).toBe(1);
    expect((await db.query(`select status, location_id from public.oxygen_bottles where number = 'D0210'`)).rows[0])
      .toEqual({ status: 'empty', location_id: L.station[23] });
    expect(await count(`select count(*) n from public.oxygen_bottle_moves m join public.oxygen_bottles o on o.id = m.bottle_id where o.number = 'D0210'`)).toBe(2);
  });

  test('an EOM replacement: the stock use goes, the finding stays (finding 16)', async () => {
    await makeUser(db, { badge: '70361', role: 'emt', signIn: false });
    const board = (await call(db, ANON, 'eom_board', [null])).value;
    const v = board.vehicles.find((x) => x.label === 'SO-60').id;
    const it = L.items[3];
    const before = await onHand(L.station[31], it.id);
    const e = await call(db, CREW, 'submit_eom_check', ['70361', 'driver_int', v, null,
      j([{ key: 'main', ok: false }]), j([{ item: it.name, item_id: it.id, replaced: true, from_location_id: L.station[31] }]),
      j(checkDates('driver_int', v)), null, sid('eom'), null]);
    expect(e.ok, e.error).toBe(true);
    const f = (await db.query('select id, batch_id from public.eom_findings where item_id = $1 and batch_id is not null', [it.id])).rows[0];
    expect(await onHand(L.station[31], it.id)).toBe(before - 1);

    const r = await call(db, admin, 'admin_delete_entry', [f.batch_id, 'Test entry']);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.eom_findings).toBe(1);
    expect(await onHand(L.station[31], it.id)).toBe(before);
    expect((await db.query('select batch_id, replaced from public.eom_findings where id = $1', [f.id])).rows[0])
      .toEqual({ batch_id: null, replaced: true });
  });

  test('the ledger is still locked outside the function', async () => {
    await expect(db.query('delete from public.stock_events where id = (select min(id) from public.stock_events)')).rejects.toThrow(/cannot be edited/);
  });
});

test('void restores crew bottles without overwriting a later move, then admin deletion still works', async () => {
  await makeUser(db, { badge:'70369', role:'emt', signIn:false });
  const tank = (await db.query("select id from items where name='(D) Portable Tank'")).rows[0].id;
  const key = sid('crew');
  const log = await as(db, CREW, 'select public.submit_usage($1,$2,$3,$4) r', ['70369',L.station[21],j([{item_id:tank,qty:1}]),key]);
  const batch = log.rows[0].r.batch_id;
  await as(db, CREW, 'select public.crew_bottle_numbers($1,$2,$3)', ['70369',key,j([{size:'D',full:'215',empty:'216'}])]);
  await call(db, sup, 'mark_oxygen_bottles', [L.station[23],j([{number:'D216',status:'full'}]),null]);
  const event = (await db.query("select id from stock_events where batch_id=$1 and event_type='usage'", [batch])).rows[0];
  const undo = await call(db,sup,'void_event',[event.id,'wrong bottle']);
  expect(undo.value,undo.error).toMatchObject({bottles_back:1,bottles_kept:1});
  const bottles = async () => (await db.query("select status,location_id from oxygen_bottles where number in ('D0215','D0216') order by number")).rows;
  const expected = [{status:'unknown',location_id:null},{status:'full',location_id:L.station[23]}];
  expect(await bottles()).toEqual(expected);
  expect((await call(db,admin,'admin_delete_entry',[batch,'Test entry'])).ok).toBe(true);
  expect(await bottles()).toEqual(expected);
});
