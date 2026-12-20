// Set aside + Add (owner, Dec 20, 2026): count only to PAR, set the extra aside,
// then Add it at another station (or add from "other"). Reverse / delete puts it back on the list.
import { beforeAll, describe, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, sup, fto, emt, admin, item, item2, tank;
const j = (v) => JSON.stringify(v);
const onHand = async (loc, it) => (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [loc, it])).rows[0]?.on_hand ?? 0;
const list = async (who = sup) => (await as(db, who, 'select * from public.set_aside_list()')).rows;
const lastEvent = async () => (await db.query(`select id, batch_id from public.stock_events where event_type = 'delivery_received' and not is_void order by id desc limit 1`)).rows[0];

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  item = L.items[0].id;
  item2 = L.items[1].id;
  tank = (await db.query(`select id from public.items where name = '(D) Portable Tank'`)).rows[0].id;
  sup = await makeUser(db, { badge: '70200', role: 'supervisor' });
  fto = await makeUser(db, { badge: '70201', role: 'fto' });
  emt = await makeUser(db, { badge: '70202', role: 'emt' });
  admin = await makeUser(db, { badge: '70019', role: 'admin', email: 'a@example.com' });
}, 120000);

describe('set aside and add', () => {
  test('count 14, set 4 aside: the shelf keeps 10 and 4 wait on the list', async () => {
    const st = L.station[22];
    const w = await call(db, sup, 'record_walkthrough', [st, j([{ item_id: item, count: 10 }]), true, sid(), null]);
    expect(w.ok, w.error).toBe(true);
    const s = sid();
    const r = await call(db, sup, 'record_set_aside', [st, j([{ item_id: item, qty: 4 }]), s]);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.set_aside).toBe(1);
    // sending the same thing again adds nothing
    expect((await call(db, sup, 'record_set_aside', [st, j([{ item_id: item, qty: 4 }]), s])).value.set_aside).toBe(0);
    expect(await onHand(st, item)).toBe(10);
    const l = await list();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ qty: 4, qty_left: 4, from_location_id: st, set_by_me: true });
    // FTOs neither see the list nor put items on it (20261220000600).
    expect((await as(db, fto, 'select * from public.set_aside_list()')).ok).toBe(false);
    expect((await call(db, fto, 'record_set_aside', [st, j([{ item_id: item, qty: 1 }]), sid()])).ok).toBe(false);
    expect(await list()).toHaveLength(1);
  });

  test('Add 3 of them at Station 23: 23 goes up, 1 stays on the list; reverse puts 3 back', async () => {
    const dest = L.station[23];
    const sa = (await list())[0];
    const before = await onHand(dest, item);
    // FTOs cannot add or take lines off the list (owner, Dec 20): supervisors and up only
    expect((await call(db, fto, 'add_to_station', [dest, j([{ item_id: item, qty: 3, set_aside_id: sa.id }]), null, sid()])).ok).toBe(false);
    expect((await call(db, fto, 'add_to_station', [dest, j([{ item_id: item, qty: 1 }]), 'Found it', sid()])).ok).toBe(false);
    expect((await call(db, fto, 'close_set_aside', [sa.id, 'Put back'])).ok).toBe(false);
    expect((await call(db, sup, 'add_to_station', [dest, j([{ item_id: item, qty: 5, set_aside_id: sa.id }]), null, sid()])).ok).toBe(false); // more than left
    expect((await call(db, sup, 'add_to_station', [dest, j([{ item_id: item2, qty: 1, set_aside_id: sa.id }]), null, sid()])).ok).toBe(false); // other item
    const a = await call(db, sup, 'add_to_station', [dest, j([{ item_id: item, qty: 3, set_aside_id: sa.id }]), null, sid()]);
    expect(a.ok, a.error).toBe(true);
    expect(await onHand(dest, item)).toBe(before + 3);
    expect(await onHand(L.station[22], item)).toBe(10); // the source is not touched again
    expect((await list())[0].qty_left).toBe(1);
    const ev = await lastEvent();
    const note = (await db.query('select note from public.stock_events where id = $1', [ev.id])).rows[0].note;
    expect(note).toMatch(/^Added: set aside from Station 22/);

    expect((await call(db, sup, 'void_event', [ev.id, 'Wrong station'])).ok).toBe(true);
    expect(await onHand(dest, item)).toBe(before);
    expect((await list())[0].qty_left).toBe(4);
  });

  test('Add from "other" needs no list; admin Delete for good of an Add puts it back too', async () => {
    const dest = L.station[31];
    const before = await onHand(dest, item2);
    const o = await call(db, sup, 'add_to_station', [dest, j([{ item_id: item2, qty: 2 }]), 'Found in the truck', sid()]);
    expect(o.ok, o.error).toBe(true);
    expect(await onHand(dest, item2)).toBe(before + 2);

    const sa = (await list())[0];
    const a = await call(db, sup, 'add_to_station', [dest, j([{ item_id: item, qty: 4, set_aside_id: sa.id }]), null, sid()]);
    expect(a.ok, a.error).toBe(true);
    expect(await list()).toHaveLength(0); // all used up
    const d = await call(db, admin, 'admin_delete_entry', [a.value.batch_id, 'Test entry']);
    expect(d.ok, d.error).toBe(true);
    expect((await list())[0].qty_left).toBe(4);
  });

  test('who can: EMTs cannot; tanks and Freehold are refused; close takes a line off the list', async () => {
    const st = L.station[32];
    expect((await call(db, emt, 'record_set_aside', [st, j([{ item_id: item, qty: 1 }]), sid()])).ok).toBe(false);
    expect((await call(db, emt, 'add_to_station', [st, j([{ item_id: item, qty: 1 }]), null, sid()])).ok).toBe(false);
    expect((await as(db, emt, 'select * from public.set_aside_list()')).ok).toBe(false);
    expect((await as(db, fto, 'select * from public.set_aside_list()')).ok).toBe(false);
    expect((await call(db, sup, 'record_set_aside', [st, j([{ item_id: tank, qty: 1 }]), sid()])).ok).toBe(false);
    expect((await call(db, sup, 'add_to_station', [st, j([{ item_id: tank, qty: 1 }]), null, sid()])).ok).toBe(false);
    expect((await call(db, sup, 'add_to_station', [L.hub, j([{ item_id: item, qty: 1 }]), null, sid()])).ok).toBe(false);
    expect((await call(db, sup, 'add_to_station', [st, j([{ item_id: item, qty: 0 }]), null, sid()])).ok).toBe(false);

    const sa = (await list())[0];
    expect((await call(db, sup, 'close_set_aside', [sa.id, 'Put back on the shelf'])).ok).toBe(true);
    expect(await list()).toHaveLength(0);
    expect((await call(db, sup, 'close_set_aside', [sa.id, 'again'])).ok).toBe(false);
  });

  test('anon cannot see or run any of it', async () => {
    for (const t of ['set_asides', 'set_aside_adds']) {
      expect((await as(db, null, `select * from public.${t}`)).ok).toBe(false);
    }
  });
});
