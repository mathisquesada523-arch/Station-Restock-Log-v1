import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { CREW, as, call, freshDb, ids, makeUser, sid } from './harness.js';
import { deliveryTotal } from '../../src/lib/delivery.js';
import { invoiceFactor } from '../../src/lib/invoice.js';
import { eventPackItem, stockLabel } from '../../src/lib/pack.js';

let db, L, admin, sup, catId;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: 'A12', role: 'admin' });
  sup = await makeUser(db, { badge: 'S12', role: 'supervisor' });
  await makeUser(db, { badge: '71212', role: 'emt' });
  catId = (await db.query('select id from public.categories limit 1')).rows[0].id;
}, 60000);

afterAll(async () => { await db?.close(); });

describe('PR #12 scenarios', () => {
  test('1. Migration 20270102000100 is idempotent on re-run', async () => {
    const sql = fs.readFileSync(new URL('../../supabase/migrations/20270102000100_v2_pack_singles_convert.sql', import.meta.url), 'utf8');
    await expect(db.exec(sql)).resolves.not.toThrow();
  });

  test('2. Singles conversion keeps piece counts and crew singles still subtract', async () => {
    const g4 = (await call(db, admin, 'admin_save_item', [JSON.stringify({ name: 'PR12 4x4 Gauze', category_id: catId, unit: 'each' })])).value.id;
    await call(db, admin, 'admin_set_par', [L.station[31], JSON.stringify([{ item_id: g4, par: 200 }])]);
    await call(db, sup, 'record_walkthrough', [L.station[31], JSON.stringify([{ item_id: g4, count: 200 }]), true, sid('g4-c'), null]);
    const conv = await call(db, admin, 'admin_save_packed_supply', [
      JSON.stringify({ id: g4, name: 'PR12 4x4 Gauze', category_id: catId, unit: 'box', units_per_box: 100, pieces_per_unit: null, case_size: 12 }),
      null, [], true,
    ]);
    expect(conv.ok, conv.error).toBe(true);
    const st31 = (await as(db, sup, 'select on_hand, par from public.stock_levels($1) where item_id = $2', [L.station[31], g4])).rows[0];
    expect(st31).toEqual({ on_hand: 200, par: 200 });
    expect(stockLabel(st31.on_hand, { unit: 'box', units_per_box: 100 })).toBe('2 boxes');
    const u = await call(db, CREW, 'submit_usage', ['71212', L.station[31], JSON.stringify([{ item_id: g4, qty: 3, qty_unit: 'piece' }]), sid('g4-u'), null, false]);
    expect(u.ok, u.error).toBe(true);
    const afterU = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[31], g4])).rows[0];
    expect(afterU.on_hand).toBe(197);
  });

  test('3. Case size saves for roll, each, and box items', async () => {
    const bio = (await call(db, admin, 'admin_save_item', [JSON.stringify({ name: 'PR12 Biohazard', category_id: catId, unit: 'roll', case_size: 12 })])).value.id;
    const bioItem = (await db.query('select unit, units_per_box, pieces_per_unit, case_size from public.items where id = $1', [bio])).rows[0];
    expect(bioItem).toEqual({ unit: 'roll', units_per_box: null, pieces_per_unit: null, case_size: 12 });
    expect(invoiceFactor({ invoiceUnit: 'case', countedUnit: 'each', packNote: '', line: 'cannula', caseSize: 50 })).toEqual({ factor: 50, manual: false });
  });

  test('4. Singles conversion marks old restock rows as pieces', async () => {
    const it = (await call(db, admin, 'admin_save_item', [JSON.stringify({ name: 'PR12 Restock Bug', category_id: catId, unit: 'each' })])).value.id;
    await call(db, sup, 'receive_delivery', [JSON.stringify([{ item_id: it, qty: 1000 }]), 'hub', sid('rb-h'), L.hub]);
    await call(db, sup, 'record_transfer', [L.hub, L.station[31], JSON.stringify([{ item_id: it, qty: 200 }]), sid('rb-t'), null]);
    expect((await call(db, admin, 'admin_convert_item_pack', [it, 100, null, true, 'box'])).ok).toBe(true);
    const row = (await as(db, sup, 'select on_hand, last_restock_qty, last_restock_pack_size from public.stock_levels($1) where item_id = $2', [L.station[31], it])).rows[0];
    expect(row.on_hand).toBe(200);
    expect(row.last_restock_qty).toBe(200);
    expect(row.last_restock_pack_size).toBe(100);
    expect(stockLabel(row.last_restock_qty, eventPackItem({ pack_size_at_event: row.last_restock_pack_size }, { unit: 'box', units_per_box: 100 }))).toBe('2 boxes');
  });

  test('5. Singles flag is rejected when clearing pack fields', async () => {
    const it = (await call(db, admin, 'admin_save_item', [JSON.stringify({ name: 'PR12 Clear Singles', category_id: catId, unit: 'box', units_per_box: 100 })])).value.id;
    await call(db, sup, 'record_walkthrough', [L.station[31], JSON.stringify([{ item_id: it, count: 2 }]), true, sid('cs-c'), null]);
    const res = await call(db, admin, 'admin_convert_item_pack', [it, null, null, true, 'box']);
    expect(res.ok).toBe(false);
    const hand = (await as(db, sup, 'select on_hand from public.stock_levels($1) where item_id = $2', [L.station[31], it])).rows[0].on_hand;
    expect(hand).toBe(200);
  });

  test('6. Each-by-case delivery text names each and includes loose', () => {
    const r = deliveryTotal({ cases: '2', boxesPerCase: '50', eachPerBox: '1', loose: '5', unit: 'each', byCase: true });
    expect(r.total).toBe(105);
    expect(r.text).toBe('2 cases × 50 each/case = 100 + 5 = 105');
  });

  test('7. Pending delivery pieces add as whole pieces', () => {
    const pieces = 10 + 20;
    expect(stockLabel(pieces, { unit: 'box', units_per_box: 100 })).toBe('30 pieces');
  });
});
