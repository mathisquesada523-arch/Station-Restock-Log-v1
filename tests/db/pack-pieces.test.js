import { afterAll, beforeAll, expect, test } from 'vitest';
import { CREW, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, admin, sup, item;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: 'A9', role: 'admin' });
  sup = await makeUser(db, { badge: 'S9', role: 'supervisor' });
  await makeUser(db, { badge: '70044', role: 'emt' });
  const cat = (await db.query('select id from public.categories limit 1')).rows[0].id;
  const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
    name: 'QA Pack Gloves', category_id: cat, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
  })]);
  expect(saved.ok, saved.error).toBe(true);
  item = saved.value.id;
}, 60000);
afterAll(async () => { await db?.close(); });

test('items without pack fields stay as today', async () => {
  const plain = L.items[0].id;
  await call(db, sup, 'record_walkthrough', [L.station[32], JSON.stringify([{ item_id: plain, count: 8 }]), true, sid('w'), null]);
  const row = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], plain])).rows[0];
  expect(row.on_hand).toBe(8);
});

test('packed counts, PAR, restock and piece usage store whole pieces', async () => {
  expect((await call(db, admin, 'admin_set_par', [L.station[32], JSON.stringify([{ item_id: item, par: 3 }])])).ok).toBe(true);
  expect((await db.query('select par from public.par_overrides where item_id = $1', [item])).rows[0].par).toBe(300);

  expect((await call(db, sup, 'record_walkthrough', [L.station[32], JSON.stringify([{ item_id: item, count: 2, loose: 40 }]), true, sid('c'), null])).ok).toBe(true);
  let row = (await as(db, sup, 'select on_hand, par from public.stock_levels($1) where item_id = $2', [L.station[32], item])).rows[0];
  expect(row.on_hand).toBe(240);
  expect(row.par).toBe(300);

  expect((await call(db, CREW, 'submit_usage', ['70044', L.station[32], JSON.stringify([{ item_id: item, qty: 40, qty_unit: 'piece' }]), sid('u'), null, false])).ok).toBe(true);
  row = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], item])).rows[0];
  expect(row.on_hand).toBe(200);

  expect((await call(db, CREW, 'submit_usage', ['70044', L.station[32], JSON.stringify([{ item_id: item, qty: 1, qty_unit: 'unit' }]), sid('u2'), null, false])).ok).toBe(true);
  row = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], item])).rows[0];
  expect(row.on_hand).toBe(100);
});

test('public_items tells crews they can log pieces, without pack sizes', async () => {
  const row = (await as(db, sup, 'select logs_pieces, unit from public.public_items() where id = $1', [item])).rows[0];
  expect(row.logs_pieces).toBe(true);
  expect(row.unit).toBe('box');
  expect(row.units_per_box).toBeUndefined();
});
