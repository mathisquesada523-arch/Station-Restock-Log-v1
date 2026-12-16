import { beforeAll, describe, expect, test } from 'vitest';
import { call, freshDb, makeUser } from './harness.js';

let db, admin, sup, cat, other;
beforeAll(async () => {
  db = await freshDb();
  admin = await makeUser(db, { badge: '70019', role: 'admin' });
  sup = await makeUser(db, { badge: '70100', role: 'supervisor' });
  const rows = (await db.query('select id, category from public.items order by category, sort_order')).rows;
  const first = rows[0].category;
  cat = rows.filter((r) => r.category === first).map((r) => r.id);
  other = rows.find((r) => r.category !== first).id;
}, 120000);

describe('custom item order', () => {
  test('admin reverses a category; sort_order follows', async () => {
    const wanted = [...cat].reverse();
    const r = await call(db, admin, 'admin_reorder_items', [wanted]);
    expect(r.ok, r.error).toBe(true);
    const got = (await db.query('select id from public.items where id = any($1) order by sort_order', [cat])).rows.map((x) => x.id);
    expect(got).toEqual(wanted);
  });

  test('refused: supervisor, two categories, repeats, empty', async () => {
    expect((await call(db, sup, 'admin_reorder_items', [cat])).ok).toBe(false);
    expect((await call(db, admin, 'admin_reorder_items', [[cat[0], other]])).error).toMatch(/one category/);
    expect((await call(db, admin, 'admin_reorder_items', [[cat[0], cat[0]]])).error).toMatch(/twice/);
    expect((await call(db, admin, 'admin_reorder_items', [[]])).ok).toBe(false);
  });
});
