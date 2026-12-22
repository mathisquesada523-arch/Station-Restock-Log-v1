// "Freehold only" items: kept and counted only at the hub, hidden from crews and stations.
import { beforeAll, describe, expect, test } from 'vitest';
import { CREW, ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, admin, sup, jumpBag, gloves;
const j = (v) => JSON.stringify(v);

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: '70019', role: 'admin' });
  sup = await makeUser(db, { badge: '70100', role: 'supervisor' });
  await makeUser(db, { badge: '70300', role: 'emt', signIn: false });
  [jumpBag, gloves] = [L.items[0].id, L.items[1].id];
  await db.query('update public.items set par_per_ambulance = 2 where id = any($1)', [[jumpBag, gloves]]);
}, 120000);

describe('Freehold only items', () => {
  test('only an admin can mark items, and marking hides them from crews and stations', async () => {
    expect((await call(db, sup, 'admin_set_items_hub_only', [[jumpBag], true])).ok).toBe(false);
    const r = await call(db, admin, 'admin_set_items_hub_only', [[jumpBag], true]);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.changed).toBe(1);

    const pub = await as(db, ANON, 'select id from public.public_items()');
    expect(pub.rows.map((x) => x.id)).not.toContain(jumpBag);
    expect(pub.rows.map((x) => x.id)).toContain(gloves);

    const station = await as(db, sup, 'select item_id from public.stock_levels($1)', [L.station[12]]);
    expect(station.rows.map((x) => x.item_id)).not.toContain(jumpBag);
    const hub = await as(db, sup, 'select item_id from public.stock_levels($1)', [L.hub]);
    expect(hub.rows.map((x) => x.item_id)).toContain(jumpBag);

    const needs = await as(db, sup, 'select item_id from public.station_needs() where location_id = $1', [L.station[12]]);
    expect(needs.rows.map((x) => x.item_id)).not.toContain(jumpBag);
  });

  test('crews cannot log a Freehold-only item, but the hub can count it', async () => {
    const u = await call(db, CREW, 'submit_usage', ['70300', L.station[12], j([{ item_id: jumpBag, qty: 1 }]), sid('u'), null, false]);
    expect(u.ok).toBe(false);
    const w = await call(db, sup, 'record_walkthrough', [L.hub, j([{ item_id: jumpBag, count: 12 }]), true, sid(), null]);
    expect(w.ok, w.error).toBe(true);
    const hub = await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.hub, jumpBag]);
    expect(hub.rows[0].on_hand).toBe(12);
  });

  test('admin_save_item keeps and sets the flag; unmarking brings the item back', async () => {
    const keep = await call(db, admin, 'admin_save_item', [j({ id: jumpBag, pack_note: 'one bag' })]);
    expect(keep.ok, keep.error).toBe(true);
    expect((await db.query('select hub_only from public.items where id = $1', [jumpBag])).rows[0].hub_only).toBe(true);
    const off = await call(db, admin, 'admin_save_item', [j({ id: jumpBag, hub_only: false })]);
    expect(off.ok, off.error).toBe(true);
    const pub = await as(db, ANON, 'select id from public.public_items()');
    expect(pub.rows.map((x) => x.id)).toContain(jumpBag);
  });
});
