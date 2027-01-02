import { afterAll, beforeAll, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, admin, sup, catId;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: 'A8', role: 'admin' });
  sup = await makeUser(db, { badge: 'S8', role: 'supervisor' });
  catId = (await db.query('select id from public.categories limit 1')).rows[0].id;
}, 60000);
afterAll(async () => { await db?.close(); });

test('singles conversion keeps 200 pads as 200 pieces and PAR 200', async () => {
  const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
    name: 'QA Singles Pads', category_id: catId, unit: 'each',
  })]);
  expect(saved.ok, saved.error).toBe(true);
  const itemId = saved.value.id;
  await call(db, admin, 'admin_set_par', [L.station[31], JSON.stringify([{ item_id: itemId, par: 200 }])]);
  await call(db, sup, 'record_walkthrough', [L.station[31], JSON.stringify([{ item_id: itemId, count: 200 }]), true, sid('sing-c'), null]);

  const conv = await call(db, admin, 'admin_save_packed_supply', [
    JSON.stringify({ id: itemId, name: 'QA Singles Pads', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100 }),
    null, [], true,
  ]);
  expect(conv.ok, conv.error).toBe(true);
  const row = (await as(db, sup, 'select on_hand, par, unit from public.stock_levels($1) s join public.items i on i.id = s.item_id where s.item_id = $2', [L.station[31], itemId])).rows[0];
  expect(row.on_hand).toBe(200);
  expect(row.par).toBe(200);
  expect(row.unit).toBe('box');
});

test('already-in-boxes conversion still multiplies by the pack size', async () => {
  const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
    name: 'QA Boxes Pads', category_id: catId, unit: 'box',
  })]);
  const itemId = saved.value.id;
  await call(db, admin, 'admin_set_par', [L.station[31], JSON.stringify([{ item_id: itemId, par: 2 }])]);
  await call(db, sup, 'record_walkthrough', [L.station[31], JSON.stringify([{ item_id: itemId, count: 2 }]), true, sid('box-c'), null]);
  const conv = await call(db, admin, 'admin_convert_item_pack', [itemId, 1, 100, false, 'box']);
  expect(conv.ok, conv.error).toBe(true);
  const row = (await as(db, sup, 'select on_hand, par from public.stock_levels($1) where item_id = $2', [L.station[31], itemId])).rows[0];
  expect(row.on_hand).toBe(200);
  expect(row.par).toBe(200);
});

test('unit and pack fields save together', async () => {
  const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
    name: 'QA Atomic Pads', category_id: catId, unit: 'each',
  })]);
  const itemId = saved.value.id;
  const bad = await call(db, admin, 'admin_save_packed_supply', [
    JSON.stringify({ id: itemId, name: 'QA Atomic Pads', category_id: catId, unit: 'each', units_per_box: 1, pieces_per_unit: 100 }),
    null, [], true,
  ]);
  expect(bad.ok).toBe(false);
  const row = (await db.query('select unit, units_per_box, pieces_per_unit from public.items where id = $1', [itemId])).rows[0];
  expect(row).toEqual({ unit: 'each', units_per_box: null, pieces_per_unit: null });
});

test('receive accepts a different pieces-per-box as exact pieces', async () => {
  const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
    name: 'QA Receive Pads', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
  })]);
  const itemId = saved.value.id;
  const got = await call(db, sup, 'receive_delivery', [
    JSON.stringify([{ item_id: itemId, pieces: 5000 }]), '25 x 200', sid('rx-p'), L.hub,
  ]);
  expect(got.ok, got.error).toBe(true);
  const row = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.hub, itemId])).rows[0];
  expect(row.on_hand).toBe(5000);
});

test('owner pack scenarios store case size and optional pieces', async () => {
  const scenarios = [
    { name: 'QA 4x4', unit: 'box', pieces: 100, caseSize: 12 },
    { name: 'QA Bags', unit: 'roll', pieces: null, caseSize: 12 },
    { name: 'QA Cannula', unit: 'each', pieces: null, caseSize: 50 },
    { name: 'QA CPAP', unit: 'each', pieces: null, caseSize: 4 },
    { name: 'QA Reeves', unit: 'each', pieces: null, caseSize: 1 },
    { name: 'QA Gloves', unit: 'box', pieces: null, caseSize: 10 },
  ];
  for (const scenario of scenarios) {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: scenario.name, category_id: catId, unit: scenario.unit,
      units_per_box: scenario.pieces, pieces_per_unit: null, case_size: scenario.caseSize,
    })]);
    expect(saved.ok, saved.error).toBe(true);
    const row = (await db.query('select unit, units_per_box, pieces_per_unit, case_size from public.items where id = $1', [saved.value.id])).rows[0];
    expect(row.unit).toBe(scenario.unit);
    expect(row.units_per_box).toBe(scenario.pieces);
    expect(row.pieces_per_unit).toBeNull();
    expect(row.case_size).toBe(scenario.caseSize);
  }
});

test('items without pack fields still receive station units', async () => {
  const plain = L.items[0].id;
  const before = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.hub, plain])).rows[0]?.on_hand || 0;
  expect((await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: plain, qty: 4 }]), 'plain', sid('rx-plain'), L.hub])).ok).toBe(true);
  const after = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.hub, plain])).rows[0].on_hand;
  expect(after).toBe(before + 4);
});
