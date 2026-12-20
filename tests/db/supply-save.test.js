import { afterAll, beforeAll, expect, test } from 'vitest';
import { ANON, call, freshDb, ids, makeUser } from './harness.js';

let db, admin, category, station;
beforeAll(async () => {
  db = await freshDb();
  admin = await makeUser(db, { badge: '70019', role: 'admin' });
  category = (await db.query('select id from public.categories limit 1')).rows[0].id;
  station = (await ids(db)).station[32];
});
afterAll(async () => { await db?.close(); });

const save = (item, source = null, aliases = [], user = admin) =>
  call(db, user, 'admin_save_supply', [JSON.stringify({ category_id: category, ...item }), source, aliases]);

test('only admins can save supplies', async () => {
  const sup = await makeUser(db, { badge: '70998', role: 'supervisor' });
  for (const user of [ANON, sup]) expect((await save({ name: 'Unauthorized' }, null, [], user)).ok).toBe(false);
});

test('alias failures roll back new items and edits including a source change', async () => {
  const a = await save({ name: 'QA Alpha' }, null, ['QA-code']);
  expect(a.ok, a.error).toBe(true);
  expect((await save({ name: 'QA Beta' }, station, ['QA-code'])).error).toMatch(/already used/);
  const retry = await save({ name: 'QA Beta' }, station, ['QA-B']);
  expect(retry.ok, retry.error).toBe(true);
  const id = retry.value.id;
  expect((await save({ id, name: 'Wrong', hub_only: true }, null, ['QA-code'])).error).toMatch(/already used/);
  expect((await db.query('select name, hub_only, supply_location_id, aliases from public.items where id=$1', [id])).rows)
    .toEqual([{ name: 'QA Beta', hub_only: false, supply_location_id: station, aliases: ['QA-B'] }]);
  expect((await save({ id, hub_only: true })).ok).toBe(true);
  expect((await save({ id, hub_only: false }, station)).ok).toBe(true);
});

test('inconsistent sources fail for individual saves, direct changes and mixed batches', async () => {
  expect((await save({ name: 'QA Conflict', hub_only: true }, station)).error).toMatch(/Freehold/);
  const a = (await save({ name: 'QA Local' }, station)).value.id;
  const b = (await save({ name: 'QA Default' })).value.id;
  expect((await call(db, admin, 'admin_set_items_hub_only', [[b, a], true])).error).toMatch(/Freehold/);
  expect((await db.query('select hub_only from public.items where id=$1', [b])).rows[0].hub_only).toBe(false);
  expect((await call(db, admin, 'admin_set_items_hub_only', [[b], true])).ok).toBe(true);
  expect((await call(db, admin, 'admin_set_item_supply', [b, station])).error).toMatch(/Freehold/);
});
