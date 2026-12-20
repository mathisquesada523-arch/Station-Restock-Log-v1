// FTO Station report lists only the items a station keeps (owner, Dec 20, 2026).
import { beforeAll, describe, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, fto, emt;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  fto = await makeUser(db, { badge: '70301', role: 'fto' });
  emt = await makeUser(db, { badge: '70302', role: 'emt' });
}, 120000);

describe('station_kept_items', () => {
  test('an FTO gets the items with PAR above 0 at that station', async () => {
    const st = L.station[22];
    await db.query('insert into public.par_overrides (location_id, item_id, par) values ($1, $2, 5), ($1, $3, 0)', [st, L.items[0].id, L.items[1].id]);
    const r = await as(db, fto, 'select item_id from public.station_kept_items($1)', [st]);
    expect(r.ok, r.error).toBe(true);
    const want = (await db.query('select item_id from public._par_table($1) where par > 0', [st])).rows.map((x) => x.item_id).sort();
    expect(r.rows.map((x) => x.item_id).sort()).toEqual(want);
    expect(want).toContain(L.items[0].id);
    expect(want).not.toContain(L.items[1].id);
  });

  test('EMTs are refused, and the Freehold hub is not a station', async () => {
    expect((await as(db, emt, 'select * from public.station_kept_items($1)', [L.station[22]])).ok).toBe(false);
    const hub = (await db.query(`select id from public.locations where type = 'hub'`)).rows[0].id;
    expect((await as(db, fto, 'select * from public.station_kept_items($1)', [hub])).ok).toBe(false);
  });

  test('a report counts Full against the items the station keeps', async () => {
    const st = L.station[22];
    const kept = (await db.query('select count(*)::int n from public._par_table($1) where par > 0', [st])).rows[0].n;
    const r = await call(db, fto, 'submit_fto_report', [st, JSON.stringify([{ item_id: L.items[0].id, count: 3 }]), null, sid()]);
    expect(r.ok, r.error).toBe(true);
    const row = (await db.query('select items_total from public.fto_reports where id = $1', [r.value.id])).rows[0];
    expect(row.items_total).toBe(kept);
  });
});
