// Undoing examples and mistakes: the owner's Dec 15 demo, replayed offline.
// Count at Station 12 with a need of 4 XL gloves -> restock from Freehold -> reverse it.
import { beforeAll, describe, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, sup, emt, item, item2;
const j = (v) => JSON.stringify(v);
const summary = async (loc) => (await as(db, sup, 'select * from public.location_summary() where location_id = $1', [loc])).rows[0];
const needAt = async (loc, it) => (await as(db, sup, 'select needed, requested from public.station_needs() where location_id = $1 and item_id = $2', [loc, it])).rows[0];
const onHand = async (loc, it) => (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [loc, it])).rows[0].on_hand;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  item = L.items[0].id;
  item2 = L.items[1].id;
  sup = await makeUser(db, { badge: '70100', role: 'supervisor' });
  emt = await makeUser(db, { badge: '70101', role: 'emt' });
}, 120000);

describe('undo', () => {
  test('a reversed restock no longer shows as Last restocked, and the need can be removed', async () => {
    const st = L.station[12];
    const w = await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, need: 4 }]), false, sid(), null]);
    expect(w.ok, w.error).toBe(true);
    expect((await summary(st)).open_needs).toBe(1);
    const need = (await as(db, sup, 'select need_id from public.open_needs($1)', [st])).rows[0].need_id;
    const t = await call(db, sup, 'record_transfer', [L.hub, st, j([{ item_id: item, qty: 4, need_id: need }]), sid(), null]);
    expect(t.ok, t.error).toBe(true);
    expect((await summary(st)).last_restock_at).not.toBeNull();
    expect((await summary(st)).open_needs).toBe(0);

    const ev = (await db.query(`select id from public.stock_events where event_type = 'transfer' and not is_void order by id desc limit 1`)).rows[0].id;
    expect((await call(db, sup, 'void_event', [ev, 'Example only'])).ok).toBe(true);
    const s = await summary(st);
    expect(s.last_restock_at).toBeNull(); // was the bug: still showed the reversed restock
    expect(s.open_needs).toBe(1); // the need re-opens, as it should for a real mistake
    expect((await needAt(st, item)).needed).toBe(4);

    const c = await call(db, sup, 'cancel_station_needs', [st, item, 'Example only']);
    expect(c.ok, c.error).toBe(true);
    expect((await summary(st)).open_needs).toBe(0);
    expect((await needAt(st, item))?.requested ?? 0).toBe(0);
    const again = await call(db, sup, 'cancel_station_needs', [st, item, 'x']);
    expect(again.ok).toBe(false);
  });

  test('undo a count: on-hand, Last counted and the needs it created all go back', async () => {
    const st = L.station[31];
    const first = await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, count: 5 }]), true, sid(), null]);
    expect(first.ok, first.error).toBe(true);
    const firstAt = (await summary(st)).last_count_at;
    const demo = await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, count: 50 }, { item_id: item2, need: 3 }]), true, sid(), null]);
    expect(demo.ok, demo.error).toBe(true);
    expect(await onHand(st, item)).toBe(50);
    expect((await summary(st)).open_needs).toBe(1);

    const list = await as(db, sup, 'select * from public.recent_counts(14) where location_id = $1 order by counted_at desc', [st]);
    expect(list.rows[0]).toMatchObject({ count_lines: 1, need_lines: 1, open_needs: 1, undone: false });

    expect((await call(db, emt, 'undo_count', [demo.value.batch_id, 'Example only'])).ok).toBe(false); // EMT cannot
    expect((await call(db, sup, 'undo_count', [demo.value.batch_id, 'x'])).ok).toBe(false); // reason needed
    const u = await call(db, sup, 'undo_count', [demo.value.batch_id, 'Example only']);
    expect(u.ok, u.error).toBe(true);
    expect(u.value).toMatchObject({ counts: 1, needs: 1 });

    expect(await onHand(st, item)).toBe(5);
    const s = await summary(st);
    expect(new Date(s.last_count_at).getTime()).toBe(new Date(firstAt).getTime());
    expect(s.open_needs).toBe(0);
    const after = await as(db, sup, 'select * from public.recent_counts(14) where batch_id = $1', [demo.value.batch_id]);
    expect(after.rows[0].undone).toBe(true);
    expect((await call(db, sup, 'undo_count', [demo.value.batch_id, 'Example only'])).ok).toBe(false); // only once

    // A new count right away does not warn "counted recently" because of the undone one... (the first count still does)
    const w = await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, count: 6 }]), false, sid(), null]);
    expect(w.value.status).toBe('confirm_needed');
  });

  test('the history ledger keeps every row (nothing deleted)', async () => {
    const del = await as(db, sup, 'delete from public.stock_events');
    expect(del.ok).toBe(false);
  });
});
