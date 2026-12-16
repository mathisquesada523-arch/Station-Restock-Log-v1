import { beforeAll, describe, expect, test } from 'vitest';
import { call, freshDb, ids, makeUser } from './harness.js';

let db, L, admin, sup;
beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: '70019', role: 'admin' });
  sup = await makeUser(db, { badge: '70100', role: 'supervisor' });
}, 120000);

const loc = async (n) => (await db.query(
  'select type, parent_location_id from public.locations where station_number = $1 and active', [n])).rows[0];

describe('choosing the main station of a region', () => {
  test('only admins can switch the main', async () => {
    expect((await call(db, sup, 'admin_set_region_main', [L.station[42]])).ok).toBe(false);
  });

  test('42 becomes main, 41 becomes its sub, and back again', async () => {
    expect((await loc(41)).type).toBe('main');
    const r = await call(db, admin, 'admin_set_region_main', [L.station[42]]);
    expect(r.ok, r.error).toBe(true);
    expect(await loc(42)).toEqual({ type: 'main', parent_location_id: null });
    expect(await loc(41)).toEqual({ type: 'sub', parent_location_id: L.station[42] });
    expect((await call(db, admin, 'admin_set_region_main', [L.station[42]])).value.status).toBe('unchanged');
    expect((await call(db, admin, 'admin_set_region_main', [L.station[41]])).ok).toBe(true);
    expect(await loc(41)).toEqual({ type: 'main', parent_location_id: null });
    expect(await loc(42)).toEqual({ type: 'sub', parent_location_id: L.station[41] });
  });

  test('every sub in the region follows the new main; the hub is refused', async () => {
    const r = await call(db, admin, 'admin_set_region_main', [L.station[32]]);
    expect(r.ok, r.error).toBe(true);
    const region = (await db.query(`select station_number, type, parent_location_id from public.locations
      where active and region_id = (select region_id from public.locations where id = $1) order by station_number`, [L.station[32]])).rows;
    expect(region.filter((x) => x.type === 'main').map((x) => x.station_number)).toEqual([32]);
    for (const x of region.filter((x) => x.type === 'sub')) expect(x.parent_location_id).toBe(L.station[32]);
    const hub = (await db.query("select id from public.locations where type = 'hub'")).rows[0].id;
    expect((await call(db, admin, 'admin_set_region_main', [hub])).ok).toBe(false);
    expect((await call(db, admin, 'admin_set_region_main', [L.station[31]])).ok).toBe(true);
  });
});
