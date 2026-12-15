// Storage spots at Freehold: count by where things sit, without losing items.
import { beforeAll, describe, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser } from './harness.js';

let db, L, sup, fto, it;
const layout = async (who = sup) => (await call(db, who, 'storage_layout', [L.hub]));

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  sup = await makeUser(db, { badge: '70100', role: 'supervisor' });
  fto = await makeUser(db, { badge: '70200', role: 'fto', home: L.station[12] });
  it = L.items.slice(0, 5).map((x) => x.id);
}, 120000);

describe('storage spots', () => {
  test('supervisors add spots and place items; an FTO cannot', async () => {
    expect((await call(db, fto, 'save_storage_spot', [null, L.hub, 'Front Closet', null])).ok).toBe(false);
    const front = await call(db, sup, 'save_storage_spot', [null, L.hub, 'Front Closet', null]);
    const back = await call(db, sup, 'save_storage_spot', [null, L.hub, 'Back Room', null]);
    expect(front.ok && back.ok).toBe(true);
    expect((await call(db, sup, 'save_storage_spot', [null, L.hub, 'front closet', null])).ok).toBe(false); // duplicate name

    expect((await call(db, sup, 'set_storage_spot_items', [front.value, [it[0], it[1], it[2]]])).ok).toBe(true);
    expect((await call(db, sup, 'set_storage_spot_items', [back.value, [it[2], it[3]]])).ok).toBe(true); // it[2] moves
    const l = (await layout()).value;
    expect(l.map((s) => s.name)).toEqual(['Front Closet', 'Back Room']);
    expect(l[0].item_ids).toEqual([it[0], it[1]]);
    expect(l[1].item_ids).toEqual([it[2], it[3]]);
    expect((await layout(fto)).ok).toBe(false);
  });

  test('reorder, rename, and deleting a spot keeps its items (they become unplaced)', async () => {
    const l = (await layout()).value;
    expect((await call(db, sup, 'save_storage_spot', [l[1].id, L.hub, 'Back Room (left)', 1])).ok).toBe(true);
    const re = (await layout()).value;
    expect(re[0].name).toBe('Back Room (left)');
    const d = await call(db, sup, 'delete_storage_spot', [re[0].id]);
    expect(d.ok, d.error).toBe(true);
    expect(d.value.unplaced).toBe(2);
    const after = (await layout()).value;
    expect(after).toHaveLength(1);
    const still = await db.query('select count(*)::int n from public.items where id = any($1)', [[it[2], it[3]]]);
    expect(still.rows[0].n).toBe(2);
    expect((await as(db, sup, 'select count(*)::int n from public.storage_spot_items')).rows[0].n).toBe(2);
  });
});
