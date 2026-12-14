import { afterAll, beforeAll, expect, test } from 'vitest';
import { ANON, as, call, freshDb, ids, makeUser } from './harness.js';

let db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db?.close(); });

test('admins can save named station targets including explicit zero; other roles cannot read or save', async () => {
  const admin = await makeUser(db, { badge: '70019', role: 'admin' });
  const supervisor = await makeUser(db, { badge: '70020', role: 'supervisor' });
  const { station } = await ids(db);
  const { rows: [item] } = await db.query('select id from public.items where active limit 1');
  const lines = JSON.stringify([{ item_id: item.id, par: 0 }]);
  expect((await call(db, admin, 'admin_set_par', [station[31], lines])).ok).toBe(true);
  expect((await call(db, supervisor, 'admin_save_par_template', ['3 rigs', station[31]])).ok).toBe(false);
  expect((await call(db, admin, 'admin_save_par_template', ['3 rigs', station[31]])).ok).toBe(true);
  expect((await call(db, admin, 'admin_save_par_template', ['3 RIGS', station[31]])).ok).toBe(false);
  const saved = await as(db, admin, 'select name, lines from public.par_templates');
  expect(saved.rows[0]).toMatchObject({ name: '3 rigs' });
  expect(saved.rows[0].lines).toContainEqual({ item_id: item.id, par: 0 });
  expect((await as(db, supervisor, 'select * from public.par_templates')).rows).toEqual([]);
  expect((await as(db, ANON, 'select * from public.par_templates')).ok).toBe(false);
});
