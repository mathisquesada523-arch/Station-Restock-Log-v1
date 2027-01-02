import { afterAll, beforeAll, expect, test } from 'vitest';
import { call, freshDb, makeUser } from './harness.js';

let db, admin, catId;

beforeAll(async () => {
  db = await freshDb();
  admin = await makeUser(db, { badge: 'APN', role: 'admin' });
  catId = (await db.query('select id from public.categories limit 1')).rows[0].id;
}, 60000);
afterAll(async () => { await db?.close(); });

test('saving a supply keeps the existing pack note', async () => {
  const note = '1 box, 12 units, 100 per unit';
  const saved = await call(db, admin, 'admin_save_supply', [JSON.stringify({
    name: 'QA Pack Note Keep', category_id: catId, unit: 'box', pack_note: note,
  }), null, []]);
  expect(saved.ok, saved.error).toBe(true);
  const id = saved.value.id;
  const again = await call(db, admin, 'admin_save_supply', [JSON.stringify({
    id, name: 'QA Pack Note Keep', category_id: catId, unit: 'box', pack_note: note, units_per_box: 100,
  }), null, []]);
  expect(again.ok, again.error).toBe(true);
  const row = (await db.query('select pack_note, unit, units_per_box from public.items where id = $1', [id])).rows[0];
  expect(row).toEqual({ pack_note: note, unit: 'box', units_per_box: 100 });
});

test('a custom unit stays selectable and saves unchanged', async () => {
  const saved = await call(db, admin, 'admin_save_supply', [JSON.stringify({
    name: 'QA Custom Unit', category_id: catId, unit: 'sleeve', pack_note: 'old sleeve note',
  }), null, []]);
  expect(saved.ok, saved.error).toBe(true);
  const again = await call(db, admin, 'admin_save_supply', [JSON.stringify({
    id: saved.value.id, name: 'QA Custom Unit', category_id: catId, unit: 'sleeve', pack_note: 'old sleeve note',
  }), null, []]);
  expect(again.ok, again.error).toBe(true);
  const row = (await db.query('select unit, pack_note from public.items where id = $1', [saved.value.id])).rows[0];
  expect(row).toEqual({ unit: 'sleeve', pack_note: 'old sleeve note' });
});
