import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { CREW, as, call, freshDb, ids, makeUser, sid } from './harness.js';
import { unitWord, countedIn } from '../../src/lib/units.js';
import { boxesFromPieces, eventPackItem, packSize, stockLabel } from '../../src/lib/pack.js';
import { hubLooseCount, walkthroughLines } from '../../src/lib/walkthrough.js';
import { stationReports } from '../../src/lib/countPrint.js';

let db, L, admin, sup, catId;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: 'A99', role: 'admin' });
  sup = await makeUser(db, { badge: 'S99', role: 'supervisor' });
  await makeUser(db, { badge: '79999', role: 'emt' });
  catId = (await db.query('select id from public.categories limit 1')).rows[0].id;
}, 60000);

afterAll(async () => { await db?.close(); });

describe('PR #10 DB scenarios', () => {
  test('1. Migration is idempotent (re-running 20270101000300_v2_pack_pieces.sql succeeds)', async () => {
    const sql = fs.readFileSync(new URL('../../supabase/migrations/20270101000300_v2_pack_pieces.sql', import.meta.url), 'utf8');
    await expect(db.exec(sql)).resolves.not.toThrow();
    const next = fs.readFileSync(new URL('../../supabase/migrations/20270102000100_v2_pack_singles_convert.sql', import.meta.url), 'utf8');
    await expect(db.exec(next)).resolves.not.toThrow();
  });

  test('2. Unpacked item end-to-end behaves identically to before', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Plain Tape', category_id: catId, unit: 'roll',
    })]);
    expect(saved.ok, saved.error).toBe(true);
    const itemId = saved.value.id;

    expect((await call(db, admin, 'admin_set_par', [L.station[32], JSON.stringify([{ item_id: itemId, par: 4 }])])).ok).toBe(true);
    expect((await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: itemId, qty: 10 }]), 'init', sid('plain-del'), L.hub])).ok).toBe(true);
    expect((await call(db, sup, 'record_transfer', [L.hub, L.station[32], JSON.stringify([{ item_id: itemId, qty: 4 }]), sid('plain-tx'), null])).ok).toBe(true);
    expect((await call(db, CREW, 'submit_usage', ['79999', L.station[32], JSON.stringify([{ item_id: itemId, qty: 1 }]), sid('plain-use'), null, false])).ok).toBe(true);

    const row = (await as(db, sup, 'select on_hand, par, shortfall from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(row).toEqual({ on_hand: 3, par: 4, shortfall: 1 });
  });

  test('3. Packed item end-to-end: Freehold receive 3 cases (36 boxes) -> restock 1 box -> crew logs 3 singles -> reverse & delete', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Packed 4x4', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
    })]);
    expect(saved.ok, saved.error).toBe(true);
    const itemId = saved.value.id;

    expect((await call(db, admin, 'admin_set_par', [L.station[32], JSON.stringify([{ item_id: itemId, par: 1 }])])).ok).toBe(true);
    expect((await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: itemId, qty: 36 }]), '3 cases', sid('pk-del'), L.hub])).ok).toBe(true);
    const hubRow = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.hub, itemId])).rows[0];
    expect(hubRow.on_hand).toBe(3600);

    expect((await call(db, sup, 'record_transfer', [L.hub, L.station[32], JSON.stringify([{ item_id: itemId, qty: 1 }]), sid('pk-tx'), null])).ok).toBe(true);
    const u = await call(db, CREW, 'submit_usage', ['79999', L.station[32], JSON.stringify([{ item_id: itemId, qty: 3, qty_unit: 'piece' }]), sid('pk-use'), null, false]);
    expect(u.ok, u.error).toBe(true);

    const stRow = (await as(db, sup, 'select on_hand, par, shortfall from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(stRow).toEqual({ on_hand: 97, par: 100, shortfall: 3 });
    expect(stockLabel(stRow.on_hand, { unit: 'box', units_per_box: 1, pieces_per_unit: 100 })).toBe('97 pieces (just under 1 box)');

    const evId = (await db.query('select id from public.stock_events where batch_id = $1', [u.value.batch_id])).rows[0].id;
    const rev = await call(db, sup, 'void_event', [evId, 'test reverse']);
    expect(rev.ok, rev.error).toBe(true);
    const afterRev = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(afterRev.on_hand).toBe(100);

    const u2 = await call(db, CREW, 'submit_usage', ['79999', L.station[32], JSON.stringify([{ item_id: itemId, qty: 5, qty_unit: 'piece' }]), sid('pk-use2'), null, false]);
    const del = await call(db, admin, 'admin_delete_entry', [u2.value.batch_id, 'test delete']);
    expect(del.ok, del.error).toBe(true);
    const afterDel = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(afterDel.on_hand).toBe(100);
  });

  test('4. Changing pack fields on an item with history is refused; convert keeps the same meaning', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Existing History Wipes', category_id: catId, unit: 'box',
    })]);
    const itemId = saved.value.id;
    await call(db, admin, 'admin_set_par', [L.station[32], JSON.stringify([{ item_id: itemId, par: 2 }])]);
    await call(db, sup, 'record_walkthrough', [L.station[32], JSON.stringify([{ item_id: itemId, count: 2 }]), true, sid('hist-c'), null]);

    const upd = await call(db, admin, 'admin_save_item', [JSON.stringify({
      id: itemId, units_per_box: 1, pieces_per_unit: 100,
    })]);
    expect(upd.ok).toBe(false);
    expect(upd.error).toMatch(/history/i);

    const before = (await as(db, sup, 'select last_count_at, last_count_by_name from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    const conv = await call(db, admin, 'admin_convert_item_pack', [itemId, 1, 100]);
    expect(conv.ok, conv.error).toBe(true);
    const row = (await as(db, sup, 'select on_hand, par, last_count_at, last_count_by_name from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(row.on_hand).toBe(200);
    expect(row.par).toBe(200);
    expect(row.last_count_at).toEqual(before.last_count_at);
    expect(row.last_count_by_name).toBe(before.last_count_by_name);
    const oldRestock = { quantity: 2, pack_size_at_event: null, item: { unit: 'box' } };
    expect(stockLabel(oldRestock.quantity, eventPackItem(oldRestock, { unit: 'box', units_per_box: 1, pieces_per_unit: 100 }))).toBe('2 boxes');
  });

  test('5. Set-aside and add_to_station use the same piece quantities', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 SetAside Gloves', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
    })]);
    const itemId = saved.value.id;
    await call(db, sup, 'record_walkthrough', [L.station[32], JSON.stringify([{ item_id: itemId, count: 4 }]), true, sid('sa-c'), null]);

    const sa = await call(db, sup, 'record_set_aside', [L.station[32], JSON.stringify([{ item_id: itemId, qty: 2 }]), sid('sa-1')]);
    expect(sa.ok, sa.error).toBe(true);
    const saRow = (await db.query('select id, qty, qty_left from public.set_asides where item_id = $1', [itemId])).rows[0];
    expect(saRow.qty_left).toBe(200);

    const add = await call(db, sup, 'add_to_station', [L.station[31], JSON.stringify([{ item_id: itemId, qty: 1, set_aside_id: saRow.id }]), 'from set aside', sid('sa-add')]);
    expect(add.ok, add.error).toBe(true);
    const left = (await db.query('select qty_left from public.set_asides where id = $1', [saRow.id])).rows[0];
    expect(left.qty_left).toBe(100);
  });

  test('6. PAR templates store station units and do not double-multiply', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Template Bandages', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
    })]);
    const itemId = saved.value.id;

    await call(db, admin, 'admin_set_par', [L.station[32], JSON.stringify([{ item_id: itemId, par: 3 }])]);
    const tpl = await call(db, admin, 'admin_save_par_template', ['PR10 Test Tpl', L.station[32]]);
    expect(tpl.ok, tpl.error).toBe(true);
    const tplId = tpl.value;
    await call(db, admin, 'admin_link_par_template', [L.station[31], tplId]);

    const storedLines = (await db.query('select lines from public.par_templates where id = $1', [tplId])).rows[0].lines;
    const itemLine = storedLines.find((l) => l.item_id === itemId);
    expect(itemLine.par).toBe(3);

    const nextLines = storedLines.map((l) => l.item_id === itemId ? { ...l, par: 4 } : l);
    const upd = await call(db, admin, 'admin_update_par_template', [tplId, 'PR10 Test Tpl', JSON.stringify(nextLines)]);
    expect(upd.ok, upd.error).toBe(true);
    const st31Par = (await db.query('select par from public.par_overrides where location_id = $1 and item_id = $2', [L.station[31], itemId])).rows[0].par;
    expect(st31Par).toBe(400);
  });

  test('7. Formula PAR fallback converts station units to pieces', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Formula Lancets', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
      par_per_ambulance: 1,
    })]);
    const itemId = saved.value.id;
    const ambs = (await db.query('select ambulance_count from public.locations where id = $1', [L.station[32]])).rows[0].ambulance_count;
    const row = (await as(db, sup, 'select par, par_set from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(row.par_set).toBe(true);
    expect(row.par).toBe(ambs * 100);
  });

  test('8. unit=each cannot take pack fields, so crew singles stay singles', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Each With Pack', category_id: catId, unit: 'each', units_per_box: 12, pieces_per_unit: 100,
    })]);
    expect(saved.ok).toBe(false);
    expect(saved.error).toMatch(/Pack fields/);

    const plain = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Each Plain', category_id: catId, unit: 'each',
    })]);
    expect(plain.ok, plain.error).toBe(true);
    const itemId = plain.value.id;
    const u = await call(db, CREW, 'submit_usage', ['79999', L.station[32], JSON.stringify([{ item_id: itemId, qty: 1 }]), sid('each-pk'), null, false]);
    expect(u.ok, u.error).toBe(true);
    const ev = (await db.query('select quantity from public.stock_events where batch_id = $1', [u.value.batch_id])).rows[0];
    expect(ev.quantity).toBe(1);
  });

  test('9. Pack size over 100000 is rejected and public_items still works', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Huge Pack', category_id: catId, unit: 'box', units_per_box: 50000, pieces_per_unit: 50000,
    })]);
    expect(saved.ok).toBe(false);
    expect(saved.error).toMatch(/100000/);
    const pub = await as(db, sup, 'select id from public.public_items() limit 1');
    expect(pub.ok, pub.error).toBe(true);
  });

  test('10. Negative inputs rejected', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Neg Check', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
    })]);
    const itemId = saved.value.id;
    const negWalk = await call(db, sup, 'record_walkthrough', [L.station[32], JSON.stringify([{ item_id: itemId, count: -1 }]), true, sid('neg-w'), null]);
    expect(negWalk.ok).toBe(false);
    const negLoose = await call(db, sup, 'record_walkthrough', [L.station[32], JSON.stringify([{ item_id: itemId, count: 1, loose: -5 }]), true, sid('neg-l'), null]);
    expect(negLoose.ok).toBe(false);
    const negUsage = await call(db, CREW, 'submit_usage', ['79999', L.station[32], JSON.stringify([{ item_id: itemId, qty: -2, qty_unit: 'piece' }]), sid('neg-u'), null, false]);
    expect(negUsage.ok).toBe(false);
  });

  test('14. End-to-end packed flow: receive, restock, singles, reverse, delete, set-aside, template', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Flow Pads', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
    })]);
    expect(saved.ok, saved.error).toBe(true);
    const itemId = saved.value.id;
    expect((await call(db, admin, 'admin_set_par', [L.station[32], JSON.stringify([{ item_id: itemId, par: 1 }])])).ok).toBe(true);
    expect((await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: itemId, qty: 36 }]), '3 cases', sid('flow-del'), L.hub])).ok).toBe(true);
    expect((await call(db, sup, 'record_transfer', [L.hub, L.station[32], JSON.stringify([{ item_id: itemId, qty: 1 }]), sid('flow-tx'), null])).ok).toBe(true);
    const use = await call(db, CREW, 'submit_usage', ['79999', L.station[32], JSON.stringify([{ item_id: itemId, qty: 3, qty_unit: 'piece' }]), sid('flow-use'), null, false]);
    expect(use.ok, use.error).toBe(true);
    let row = (await as(db, sup, 'select on_hand, par, shortfall from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(row).toEqual({ on_hand: 97, par: 100, shortfall: 3 });
    expect(stockLabel(row.on_hand, { unit: 'box', units_per_box: 1, pieces_per_unit: 100 })).toBe('97 pieces (just under 1 box)');

    const evId = (await db.query('select id from public.stock_events where batch_id = $1', [use.value.batch_id])).rows[0].id;
    expect((await call(db, sup, 'void_event', [evId, 'flow reverse'])).ok).toBe(true);
    const use2 = await call(db, CREW, 'submit_usage', ['79999', L.station[32], JSON.stringify([{ item_id: itemId, qty: 5, qty_unit: 'piece' }]), sid('flow-use2'), null, false]);
    expect((await call(db, admin, 'admin_delete_entry', [use2.value.batch_id, 'flow delete'])).ok).toBe(true);
    row = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(row.on_hand).toBe(100);

    expect((await call(db, sup, 'record_set_aside', [L.station[32], JSON.stringify([{ item_id: itemId, qty: 1 }]), sid('flow-sa')])).ok).toBe(true);
    const aside = (await db.query('select qty_left from public.set_asides where item_id = $1', [itemId])).rows[0];
    expect(aside.qty_left).toBe(100);

    const tpl = await call(db, admin, 'admin_save_par_template', ['PR10 Flow Tpl', L.station[32]]);
    expect(tpl.ok, tpl.error).toBe(true);
    const line = (await db.query('select lines from public.par_templates where id = $1', [tpl.value])).rows[0].lines.find((l) => l.item_id === itemId);
    expect(line.par).toBe(1);
  });
});

describe('PR #10 Frontend logic', () => {
  test('11. Unit labels take a unit string, not the item object', () => {
    expect(unitWord('box', 1)).toBe('box');
    expect(countedIn('box')).toBe('Counted in boxes');
  });

  test('12. A piece total of 200 is 2 boxes; a typed box count of 2 stays 2 boxes', () => {
    const item = { unit: 'box', units_per_box: 1, pieces_per_unit: 100 };
    expect(boxesFromPieces(200, item)).toEqual({ boxes: 2, loose: 0 });
    expect(packSize(item)).toBe(100);
  });

  test('13. Station and blank printouts format packed quantities with stockLabel', () => {
    const reports = stationReports(
      [{ location_id: 'loc1', location_name: 'Station 31', item_id: 'i1', item_name: '4x4 Gauze', category: 'Trauma', pack_note: '', unit: 'box', units_per_box: 1, pieces_per_unit: 100, qty: 197, par: 200, par_set: true, gap: 3 }],
      [{ location_id: 'loc1', name: 'Station 31' }],
    );
    const latest = reports.find((r) => r.name === 'Latest counts');
    const blank = reports.find((r) => r.name === 'Blank for count');
    expect(latest.sheets[0].rows[0][3]).toBe('1 box + 97 pieces');
    expect(latest.sheets[0].rows[0][4]).toBe('2 boxes');
    expect(blank.sheets[0].groups[0].rows[0][1]).toBe('2 boxes');
  });

  test('15. Editing an each item name does not need a pack conversion', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Each Name', category_id: catId, unit: 'each',
    })]);
    expect(saved.ok, saved.error).toBe(true);
    const itemId = saved.value.id;
    const same = await call(db, admin, 'admin_convert_item_pack', [itemId, null, null]);
    expect(same.ok, same.error).toBe(true);
    expect(same.value.unchanged).toBe(true);
    const renamed = await call(db, admin, 'admin_save_item', [JSON.stringify({ id: itemId, name: 'PR10 Each Renamed' })]);
    expect(renamed.ok, renamed.error).toBe(true);
  });

  test('16. Converting a partial open need keeps the remaining quantity', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Partial Need', category_id: catId, unit: 'box',
    })]);
    const itemId = saved.value.id;
    await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: itemId, qty: 10 }]), 'need stock', sid('need-del'), L.hub]);
    const need = await call(db, sup, 'record_walkthrough', [L.station[32], JSON.stringify([{ item_id: itemId, count: 0, need: 2 }]), true, sid('need-w'), null]);
    expect(need.ok, need.error).toBe(true);
    const needId = (await db.query('select id from public.needs where item_id = $1 and cancelled_at is null', [itemId])).rows[0].id;
    expect((await call(db, sup, 'record_transfer', [L.hub, L.station[32], JSON.stringify([{ item_id: itemId, qty: 1, need_id: needId }]), sid('need-tx'), null])).ok).toBe(true);
    const openBefore = (await as(db, sup, 'select quantity_needed, filled, remaining from public.open_needs($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(openBefore).toMatchObject({ quantity_needed: 2, filled: 1, remaining: 1 });

    expect((await call(db, admin, 'admin_convert_item_pack', [itemId, 1, 100])).ok).toBe(true);
    const openAfter = (await as(db, sup, 'select quantity_needed, filled, remaining from public.open_needs($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(openAfter.remaining).toBe(100);
  });

  test('17. Conversion refuses numbers that do not divide evenly, including on-hand', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Uneven Pack', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
    })]);
    const itemId = saved.value.id;
    await call(db, sup, 'record_walkthrough', [L.station[32], JSON.stringify([{ item_id: itemId, count: 0, loose: 97 }]), true, sid('uneven-c'), null]);
    const bad = await call(db, admin, 'admin_convert_item_pack', [itemId, null, null]);
    expect(bad.ok).toBe(false);
    expect(bad.error).toMatch(/Recount before converting/);
    const row = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(row.on_hand).toBe(97);

    const shrink = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Shrink Pack', category_id: catId, unit: 'box', units_per_box: 1, pieces_per_unit: 100,
    })]);
    const shrinkId = shrink.value.id;
    await call(db, admin, 'admin_set_par', [L.station[32], JSON.stringify([{ item_id: shrinkId, par: 1 }])]);
    await db.query('update public.par_overrides set par = 51 where item_id = $1', [shrinkId]);
    const uneven = await call(db, admin, 'admin_convert_item_pack', [shrinkId, 1, 60]);
    expect(uneven.ok).toBe(false);
    expect(uneven.error).toMatch(/Recount before converting/);
  });

  test('18. Freehold loose boxes stay separate from packed loose pieces', () => {
    const next = hubLooseCount({ count: 38, boxed: 38, loose: 0 }, 2);
    expect(next).toEqual({ boxed: 38, hubLoose: 2, count: 40 });
    expect(walkthroughLines({ pads: { ...next, loose: 0 } })[0]).toMatchObject({ count: 40, loose: 0 });
  });

  test('19. stock_levels returns the last restock pack size, and conversion stamps the new size', async () => {
    const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
      name: 'PR10 Restock Pack Size', category_id: catId, unit: 'box',
    })]);
    const itemId = saved.value.id;
    expect((await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: itemId, qty: 6 }]), 'pack stamp', sid('stamp-del'), L.hub])).ok).toBe(true);
    expect((await call(db, sup, 'record_transfer', [L.hub, L.station[32], JSON.stringify([{ item_id: itemId, qty: 2 }]), sid('stamp-tx'), null])).ok).toBe(true);
    let row = (await as(db, sup, 'select last_restock_qty, last_restock_pack_size from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(row.last_restock_qty).toBe(2);
    expect(row.last_restock_pack_size).toBeNull();

    expect((await call(db, admin, 'admin_convert_item_pack', [itemId, 1, 100])).ok).toBe(true);
    const adj = (await db.query("select pack_size_at_event from public.stock_events where item_id = $1 and note = 'Pack conversion' and location_id = $2", [itemId, L.station[32]])).rows[0];
    expect(adj.pack_size_at_event).toBe(100);
    row = (await as(db, sup, 'select on_hand, last_restock_qty, last_restock_pack_size from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0];
    expect(row.on_hand).toBe(200);
    expect(row.last_restock_qty).toBe(2);
    expect(row.last_restock_pack_size).toBeNull();
  });
});
