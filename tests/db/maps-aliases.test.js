import { beforeAll, describe, expect, test } from 'vitest';
import { call, freshDb, ids, makeUser } from './harness.js';

let db, L, admin, sup;
beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: '70019', role: 'admin' });
  sup = await makeUser(db, { badge: '70100', role: 'supervisor' });
}, 120000);

describe('addresses and item codes', () => {
  test('only admins set an address; blank clears it', async () => {
    expect((await call(db, sup, 'admin_set_location_address', [L.station[12], '1 Main St'])).ok).toBe(false);
    expect((await call(db, admin, 'admin_set_location_address', [L.station[12], ' 1 Main St, Town NJ '])).ok).toBe(true);
    expect((await db.query('select address from public.locations where id = $1', [L.station[12]])).rows[0].address).toBe('1 Main St, Town NJ');
    expect((await call(db, admin, 'admin_set_location_address', [L.station[12], ''])).ok).toBe(true);
    expect((await db.query('select address from public.locations where id = $1', [L.station[12]])).rows[0].address).toBeNull();
  });

  test('aliases are cleaned, and a code used by another item is refused', async () => {
    const [a, b] = [L.items[0], L.items[1]];
    const r = await call(db, admin, 'admin_set_item_aliases', [a.id, ['ANC', ' 17492 ', '', 'ANC']]);
    expect(r.ok, r.error).toBe(true);
    expect(r.value.aliases).toEqual(['ANC', '17492']);
    const clash = await call(db, admin, 'admin_set_item_aliases', [b.id, ['anc']]);
    expect(clash.ok).toBe(false);
    expect(clash.error).toMatch(/already used/);
    expect((await call(db, admin, 'admin_set_item_aliases', [b.id, [a.name]])).ok).toBe(false);
    expect((await call(db, sup, 'admin_set_item_aliases', [a.id, ['X']])).ok).toBe(false);
  });
});
