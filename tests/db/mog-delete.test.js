// Delete for good on a MOG fill. Migration 20270101000200, NOT APPLIED.
import { beforeAll, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser } from './harness.js';

let db, L, admin, sup;
const bottle = async (n) => (await as(db, sup, 'select status, location_id from public.oxygen_bottles() where number = $1', [n])).rows[0];

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: '70601', role: 'admin' });
  sup = await makeUser(db, { badge: '70600', role: 'supervisor' });
  await call(db, sup, 'mark_oxygen_bottles', [L.station[31], JSON.stringify([{ number: 'D50', status: 'empty' }])]);
  await call(db, admin, 'set_bottle_hydro', ['D0050', '2024-01-01', '2029-01-01']);
}, 120000);

test('admin delete of a MOG fill removes the fill; supervisor is refused; reverse still works', async () => {
  const fill = await call(db, sup, 'mog_fill', ['D50', L.station[31], 200, 2000, null]);
  expect(fill.ok, fill.error).toBe(true);
  const batch = fill.value.batch_id;
  expect((await db.query('select count(*)::int as n from public.oxygen_bottle_fills where batch_id = $1', [batch])).rows[0].n).toBe(1);

  expect((await call(db, sup, 'admin_delete_entry', [batch, 'Test fill'])).ok).toBe(false);
  const gone = await call(db, admin, 'admin_delete_entry', [batch, 'Test fill']);
  expect(gone.ok, gone.error).toBe(true);
  expect(gone.value.bottle_fills).toBe(1);
  expect((await db.query('select count(*)::int as n from public.oxygen_bottle_fills where batch_id = $1', [batch])).rows[0].n).toBe(0);
  expect((await db.query('select count(*)::int as n from public.batches where id = $1', [batch])).rows[0].n).toBe(0);
  expect(await bottle('D0050')).toMatchObject({ status: 'empty', location_id: L.station[31] });

  await call(db, admin, 'set_bottle_hydro', ['D0051', '2024-01-01', '2029-01-01']);
  await call(db, sup, 'mark_oxygen_bottles', [L.station[31], JSON.stringify([{ number: 'D51', status: 'empty' }])]);
  const again = await call(db, sup, 'mog_fill', ['D51', L.station[31], 100, 1900, null]);
  expect(again.ok, again.error).toBe(true);
  const ev = (await db.query(
    `select id from public.stock_events where batch_id = $1 and event_type = 'delivery_received' and not is_void`,
    [again.value.batch_id],
  )).rows[0].id;
  const reversed = await call(db, sup, 'void_event', [ev, 'Wrong fill']);
  expect(reversed.ok, reversed.error).toBe(true);
  expect(reversed.value.bottles_back).toBe(1);
  expect(await bottle('D0051')).toMatchObject({ status: 'empty', location_id: L.station[31] });
  // Reverse keeps the fill row; it does not delete the batch.
  expect((await db.query('select count(*)::int as n from public.oxygen_bottle_fills where batch_id = $1', [again.value.batch_id])).rows[0].n).toBe(1);
});
