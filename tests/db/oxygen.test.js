// Oxygen tanks: supplied from Station 32, empties counted but hidden from the crew log.
import { beforeAll, describe, expect, test } from 'vitest';
import { ANON, as, call, freshDb, ids, makeUser } from './harness.js';

let db, L, admin, sup, tanks;
beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: '70019', role: 'admin', email: 'a@example.com' });
  sup = await makeUser(db, { badge: '70100', role: 'supervisor', email: 's@example.com' });
  tanks = Object.fromEntries((await db.query(`select name, id, unit, supply_location_id, empty_of from public.items where category = 'Oxygen Tanks'`)).rows.map((r) => [r.name, r]));
}, 120000);

describe('oxygen tanks', () => {
  test('four tank items, counted in tanks, supplied from Station 32; empties point at their full tank', () => {
    expect(Object.keys(tanks).sort()).toEqual(['D Tank (empty)', 'D Tank (full)', 'M Tank (empty)', 'M Tank (full)']);
    for (const t of Object.values(tanks)) {
      expect(t.unit).toBe('tank');
      expect(t.supply_location_id).toBe(L.station[32]);
    }
    expect(tanks['D Tank (empty)'].empty_of).toBe(tanks['D Tank (full)'].id);
  });

  test('crews see full tanks only', async () => {
    const names = (await as(db, ANON, `select name from public.public_items() where category = 'Oxygen Tanks'`)).rows.map((r) => r.name).sort();
    expect(names).toEqual(['D Tank (full)', 'M Tank (full)']);
  });

  test('Station 32 receives an oxygen delivery', async () => {
    const r = await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: tanks['D Tank (full)'].id, qty: 12 }]), null, 'oxy-delivery-0001', L.station[32]]);
    expect(r.ok, r.error).toBe(true);
    const oh = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], tanks['D Tank (full)'].id])).rows[0].on_hand;
    expect(oh).toBe(12);
  });

  test('admin sets where an item comes from; Freehold is stored as null', async () => {
    const id = L.items[0].id;
    expect((await call(db, sup, 'admin_set_item_supply', [id, L.station[32]])).ok).toBe(false);
    expect((await call(db, admin, 'admin_set_item_supply', [id, L.station[32]])).ok).toBe(true);
    expect((await db.query('select supply_location_id from public.items where id = $1', [id])).rows[0].supply_location_id).toBe(L.station[32]);
    expect((await call(db, admin, 'admin_set_item_supply', [id, L.hub])).ok).toBe(true);
    expect((await db.query('select supply_location_id from public.items where id = $1', [id])).rows[0].supply_location_id).toBeNull();
  });
});
