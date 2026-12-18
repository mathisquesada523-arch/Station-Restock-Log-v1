import { afterAll, beforeAll, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser } from './harness.js';

let db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db?.close(); });

const parAt = async (admin, loc, item) =>
  (await as(db, admin, 'select par from public.par_overrides where location_id = $1 and item_id = $2', [loc, item])).rows[0]?.par ?? null;

test('editing a template updates only the changed items at stations that follow it', async () => {
  const admin = await makeUser(db, { badge: '70019', role: 'admin' });
  const supervisor = await makeUser(db, { badge: '70998', role: 'supervisor' });
  const { station } = await ids(db);
  const { rows: [a, b, c] } = await db.query('select id from public.items where active order by id limit 3');
  const tpl = await call(db, admin, 'admin_create_par_template', ['2 Truck', JSON.stringify([{ item_id: a.id, par: 4 }, { item_id: b.id, par: 2 }])]);
  expect(tpl.ok).toBe(true);

  for (const s of [station[32], station[35]]) {
    expect((await call(db, admin, 'admin_set_par', [s, JSON.stringify([{ item_id: a.id, par: 4 }, { item_id: b.id, par: 2 }])])).ok).toBe(true);
    expect((await call(db, admin, 'admin_link_par_template', [s, tpl.value])).ok).toBe(true);
  }
  expect((await call(db, supervisor, 'admin_link_par_template', [station[34], tpl.value])).ok).toBe(false);
  // Station 35 keeps its own tweak to item b; station 34 does not follow the template.
  expect((await call(db, admin, 'admin_set_par', [station[35], JSON.stringify([{ item_id: b.id, par: 9 }])])).ok).toBe(true);
  expect((await call(db, admin, 'admin_set_par', [station[34], JSON.stringify([{ item_id: a.id, par: 1 }])])).ok).toBe(true);

  // a: 4 -> 6, b unchanged, c added.
  const edit = JSON.stringify([{ item_id: a.id, par: 6 }, { item_id: b.id, par: 2 }, { item_id: c.id, par: 3 }]);
  expect((await call(db, admin, 'admin_update_par_template', [tpl.value, '2 Truck', edit])).ok).toBe(true);
  expect(await parAt(admin, station[32], a.id)).toBe(6);
  expect(await parAt(admin, station[32], c.id)).toBe(3);
  expect(await parAt(admin, station[35], a.id)).toBe(6);
  expect(await parAt(admin, station[35], b.id)).toBe(9);
  expect(await parAt(admin, station[34], a.id)).toBe(1);

  // b taken out of the template: back to the default where it follows.
  expect((await call(db, admin, 'admin_update_par_template', [tpl.value, '2 Truck', JSON.stringify([{ item_id: a.id, par: 6 }, { item_id: c.id, par: 3 }])])).ok).toBe(true);
  expect(await parAt(admin, station[32], b.id)).toBe(null);

  // Stop following: later edits leave the station alone.
  expect((await call(db, admin, 'admin_link_par_template', [station[32], null])).ok).toBe(true);
  expect((await call(db, admin, 'admin_update_par_template', [tpl.value, '2 Truck', JSON.stringify([{ item_id: a.id, par: 8 }, { item_id: c.id, par: 3 }])])).ok).toBe(true);
  expect(await parAt(admin, station[32], a.id)).toBe(6);
  expect(await parAt(admin, station[35], a.id)).toBe(8);

  // Deleting the template unlinks stations; their numbers stay.
  expect((await call(db, admin, 'admin_delete_par_template', [tpl.value])).ok).toBe(true);
  expect((await db.query('select par_template_id from public.locations where id = $1', [station[35]])).rows[0].par_template_id).toBe(null);
  expect(await parAt(admin, station[35], a.id)).toBe(8);
});

test('removing an item from Supplies takes it out of every template', async () => {
  const admin = await makeUser(db, { badge: '70031', role: 'admin' });
  const { rows: [cat] } = await db.query('select id from public.categories limit 1');
  const made = await call(db, admin, 'admin_save_item', [JSON.stringify({ name: 'Template test item', category_id: cat.id })]);
  expect(made.ok).toBe(true);
  const { rows: [item] } = await db.query("select id from public.items where name = 'Template test item'");
  const { rows: [other] } = await db.query('select id from public.items where active and id <> $1 limit 1', [item.id]);
  const tpl = await call(db, admin, 'admin_create_par_template', ['Mixed', JSON.stringify([{ item_id: item.id, par: 1 }, { item_id: other.id, par: 2 }])]);
  expect(tpl.ok).toBe(true);
  expect((await call(db, admin, 'admin_delete_item', [item.id])).ok).toBe(true);
  const { rows: [t] } = await db.query('select lines from public.par_templates where id = $1', [tpl.value]);
  expect(t.lines).toEqual([{ item_id: other.id, par: 2 }]);
});

test('every station setup is confirmed', async () => {
  const { rows } = await db.query('select count(*)::int n from public.locations where unconfirmed');
  expect(rows[0].n).toBe(0);
});
