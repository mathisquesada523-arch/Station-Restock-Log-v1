// Oxygen tanks: supplied from Station 32, empties counted but hidden from the crew log.
import { beforeAll, describe, expect, test } from 'vitest';
import { CREW, ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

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
    expect(Object.keys(tanks).sort()).toEqual(['(D) Portable Tank', '(D) Portable Tank (empty)', '(M) Main Tank', '(M) Main Tank (empty)']);
    for (const t of Object.values(tanks)) {
      expect(t.unit).toBe('tank');
      expect(t.supply_location_id).toBe(L.station[32]);
    }
    expect(tanks['(D) Portable Tank (empty)'].empty_of).toBe(tanks['(D) Portable Tank'].id);
  });

  test('crews see full tanks only', async () => {
    const names = (await as(db, ANON, `select name from public.public_items() where category = 'Oxygen Tanks'`)).rows.map((r) => r.name).sort();
    expect(names).toEqual(['(D) Portable Tank', '(M) Main Tank']);
  });

  test('Station 32 receives an oxygen delivery', async () => {
    const r = await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: tanks['(D) Portable Tank'].id, qty: 12 }]), null, 'oxy-delivery-0001', L.station[32]]);
    expect(r.ok, r.error).toBe(true);
    const oh = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], tanks['(D) Portable Tank'].id])).rows[0].on_hand;
    expect(oh).toBe(12);
  });

  test('empties are not supplies: no PAR, no count line, no need; tank items leave Freehold lists', async () => {
    const at22 = (await as(db, sup, 'select item_id from public.stock_levels($1)', [L.station[22]])).rows.map((r) => r.item_id);
    expect(at22).toContain(tanks['(D) Portable Tank'].id);
    expect(at22).not.toContain(tanks['(D) Portable Tank (empty)'].id);
    const hub = (await as(db, sup, 'select item_id from public.stock_levels($1)', [L.hub])).rows.map((r) => r.item_id);
    expect(hub).not.toContain(tanks['(D) Portable Tank'].id);
    expect(hub).not.toContain(tanks['(D) Portable Tank (empty)'].id);
  });

  const status = async (loc) => Object.fromEntries((await as(db, sup, 'select * from public.oxygen_status($1)', [loc])).rows.map((r) => [r.item_name, r]));

  test('a crew using a full tank leaves an empty for pickup; voiding the use takes it back off', async () => {
    await makeUser(db, { badge: '70150', role: 'emt', signIn: false });
    const r = await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4) as v', ['70150', L.station[22],
      JSON.stringify([{ item_id: tanks['(D) Portable Tank'].id, qty: 2 }, { item_id: tanks['(M) Main Tank'].id, qty: 1 }]), sid('oxy')]);
    expect(r.ok, r.error).toBe(true);
    let s = await status(L.station[22]);
    expect(s['(D) Portable Tank'].empties).toBe(2);
    expect(s['(M) Main Tank'].empties).toBe(1);
    expect(s['(D) Portable Tank'].fulls).toBe(-2);

    const ev = (await db.query(`select id from public.stock_events where batch_id = $1 and item_id = $2 and event_type = 'usage'`,
      [r.rows[0].v.batch_id, tanks['(M) Main Tank'].id])).rows[0].id;
    expect((await call(db, sup, 'void_event', [ev, 'wrong tank'])).ok).toBe(true);
    s = await status(L.station[22]);
    expect(s['(M) Main Tank'].empties).toBe(0);
    expect(s['(D) Portable Tank'].empties).toBe(2);
  });

  test('Station 32 is not on the pickup list for its own tanks', async () => {
    const rows = (await as(db, sup, 'select location_id from public.oxygen_status()')).rows;
    expect(rows.some((r) => r.location_id === L.station[32])).toBe(false);
    expect(rows.some((r) => r.location_id === L.hub)).toBe(false);
  });

  test('oxygen swap: fulls from 32 to the station, all empties back; Reverse undoes it', async () => {
    const before32 = (await status(L.station[22]))['(D) Portable Tank'];
    const r = await call(db, sup, 'oxygen_swap', [L.station[22], JSON.stringify([{ item_id: tanks['(D) Portable Tank'].id, fulls: 2, empties: 2 }]), sid('swap')]);
    expect(r.ok, r.error).toBe(true);
    const s = (await status(L.station[22]))['(D) Portable Tank'];
    expect(s.fulls).toBe(before32.fulls + 2);
    expect(s.empties).toBe(0);
    const at32 = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], tanks['(D) Portable Tank'].id])).rows[0].on_hand;
    expect(at32).toBe(10);

    const events = (await db.query('select id from public.stock_events where batch_id = $1 order by id', [r.value.batch_id])).rows;
    expect(events).toHaveLength(2);
    for (const e of events) expect((await call(db, sup, 'void_event', [e.id, 'test reverse'])).ok).toBe(true);
    expect((await status(L.station[22]))['(D) Portable Tank'].empties).toBe(2);
  });

  test('supervisor fixes the empties number; crews and FTOs cannot', async () => {
    expect((await call(db, sup, 'set_empty_tanks', [L.station[22], tanks['(D) Portable Tank'].id, 5])).ok).toBe(true);
    expect((await status(L.station[22]))['(D) Portable Tank'].empties).toBe(5);
    expect((await call(db, ANON, 'set_empty_tanks', [L.station[22], tanks['(D) Portable Tank'].id, 0])).ok).toBe(false);
    expect((await call(db, ANON, 'oxygen_swap', [L.station[22], JSON.stringify([{ item_id: tanks['(D) Portable Tank'].id, fulls: 1, empties: 1 }])])).ok).toBe(false);
    expect((await as(db, ANON, 'select * from public.oxygen_status()')).ok).toBe(false);
  });

  test('admin deletes a crew entry with a tank in it: its empties go too', async () => {
    const r = await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4) as v', ['70150', L.station[23],
      JSON.stringify([{ item_id: tanks['(D) Portable Tank'].id, qty: 1 }]), sid('oxy')]);
    expect((await status(L.station[23]))['(D) Portable Tank'].empties).toBe(1);
    const d = await call(db, admin, 'admin_delete_entry', [r.rows[0].v.batch_id, 'test entry']);
    expect(d.ok, d.error).toBe(true);
    expect((await status(L.station[23]))['(D) Portable Tank'].empties).toBe(0);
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
