// Admin "Delete for good" on Activity: a whole saved entry goes, with its reversals and requests.
import { beforeAll, describe, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser, sid } from './harness.js';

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

  test('the ledger is still locked outside the function', async () => {
    await expect(db.query('delete from public.stock_events where id = (select min(id) from public.stock_events)')).rejects.toThrow(/cannot be edited/);
  });
});
