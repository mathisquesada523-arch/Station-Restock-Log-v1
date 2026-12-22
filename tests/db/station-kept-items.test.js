// FTO Station report lists only the items a station keeps (owner, Dec 20, 2026).
import { beforeAll, describe, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, fto, emt, sup;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  fto = await makeUser(db, { badge: '70301', role: 'fto' });
  emt = await makeUser(db, { badge: '70302', role: 'emt' });
  sup = await makeUser(db, { badge: '70303', role: 'supervisor' });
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

  // Test-copy finding (f): accepting a full report left old stock on items with PAR 0.
  test('items with stock here are listed even with PAR 0, and a full report clears them', async () => {
    const st = L.station[23];
    const item = L.items[2].id;
    await db.query('insert into public.par_overrides (location_id, item_id, par) values ($1, $2, 0)', [st, item]);
    const before = await as(db, fto, 'select item_id from public.station_kept_items($1)', [st]);
    expect(before.rows.map((x) => x.item_id)).not.toContain(item);
    const c = await call(db, sup, 'record_walkthrough', [st, JSON.stringify([{ item_id: item, count: 4, source: 'entered' }]), true, sid(), null]);
    expect(c.ok, c.error).toBe(true);
    const after = await as(db, fto, 'select item_id from public.station_kept_items($1)', [st]);
    expect(after.rows.map((x) => x.item_id)).toContain(item);
    expect(after.rows).toHaveLength(before.rows.length + 1);
    const r = await call(db, fto, 'submit_fto_report', [st, JSON.stringify([{ item_id: item, count: 0 }]), null, sid()]);
    const row = (await db.query('select items_total from public.fto_reports where id = $1', [r.value.id])).rows[0];
    expect(row.items_total).toBe(after.rows.length);
    expect((await call(db, sup, 'review_fto_report', [r.value.id, 'accept', null])).ok).toBe(true);
    const left = (await db.query('select on_hand from public._stock_rows($1) where item_id = $2', [st, item])).rows[0];
    expect(Number(left.on_hand)).toBe(0);
  });

  // Test-copy finding (h): tanks get Full + Empty in the FTO report too.
  test('tanks are marked; empty tanks are sent and set when accepted', async () => {
    const st = L.station[23];
    const tank = (await db.query(`select f.id, e.id as empty_id from public.items f join public.items e on e.empty_of = f.id
      where f.active and e.active order by f.name limit 1`)).rows[0];
    await db.query('insert into public.par_overrides (location_id, item_id, par) values ($1, $2, 2) on conflict (location_id, item_id) do update set par = 2', [st, tank.id]);
    const kept = (await as(db, fto, 'select * from public.station_kept_items($1)', [st])).rows;
    expect(kept.find((x) => x.item_id === tank.id)?.tank).toBe(true);
    expect(kept.filter((x) => x.tank).every((x) => x.item_id !== L.items[0].id)).toBe(true);
    // Empty on a non-tank item, or a bad number, is refused.
    expect((await call(db, fto, 'submit_fto_report', [st, JSON.stringify([{ item_id: L.items[0].id, empty: 1 }]), null, sid()])).ok).toBe(false);
    expect((await call(db, fto, 'submit_fto_report', [st, JSON.stringify([{ item_id: tank.id, empty: 1.5 }]), null, sid()])).ok).toBe(false);
    // Full + empty on one line, and an empty-only line.
    const r = await call(db, fto, 'submit_fto_report', [st, JSON.stringify([{ item_id: tank.id, count: 2, empty: 3 }]), null, sid()]);
    expect(r.ok, r.error).toBe(true);
    const list = (await as(db, sup, `select * from public.fto_reports_list('open')`)).rows.find((x) => x.id === r.value.id);
    expect(list.lines[0]).toMatchObject({ count: 2, empty: 3 });
    const acc = await call(db, sup, 'review_fto_report', [r.value.id, 'accept', null]);
    expect(acc.ok, acc.error).toBe(true);
    const onHand = async (item) => Number((await db.query('select on_hand from public._stock_rows($1) where item_id = $2', [st, item])).rows[0]?.on_hand ?? 0);
    expect(await onHand(tank.id)).toBe(2);
    expect(await onHand(tank.empty_id)).toBe(3);
    const undo = await call(db, sup, 'undo_count', [acc.value.walkthrough.batch_id, 'Undo both sides']);
    expect(undo.value.counts).toBe(2);
    expect(await onHand(tank.id)).toBe(0);
    expect(await onHand(tank.empty_id)).toBe(0);
    const send = (line) => call(db, fto, 'submit_fto_report', [st, JSON.stringify([{ item_id: tank.id, ...line }]), null, sid()]);
    const old = await send({ count: 6 });
    const fresh = await send({ count: 2, empty: 3 });
    expect((await call(db, sup, 'review_fto_report', [fresh.value.id, 'accept', null])).ok).toBe(true);
    const stale = await call(db, sup, 'review_fto_report', [old.value.id, 'accept', null]);
    expect(stale.error).toMatch(/Stock changed/);
    expect(await onHand(tank.id)).toBe(2);
    const only = await call(db, fto, 'submit_fto_report', [st, JSON.stringify([{ item_id: tank.id, empty: 1 }]), null, sid()]);
    expect(only.ok, only.error).toBe(true);
    const open = await as(db, sup, "select * from public.fto_reports_list('open')");
    expect(open.rows.find((row) => row.id === only.value.id).lines[0].covered).toBe(false);
    expect(list.lines[0].covered).toBe(true);
    expect((await call(db, sup, 'review_fto_report', [only.value.id, 'accept', null])).ok).toBe(true);
    expect(await onHand(tank.id)).toBe(2);
    expect(await onHand(tank.empty_id)).toBe(1);
  });
});

// Owner, Dec 21, 2026: the Station report opens at live on-hand for any station.
describe('station_live_counts', () => {
  test('an FTO reads live on-hand at a station that is not home; EMTs and the hub are refused', async () => {
    const st = L.station[31];
    const item = L.items[3].id;
    await db.query('insert into public.par_overrides (location_id, item_id, par) values ($1, $2, 6) on conflict (location_id, item_id) do update set par = 6', [st, item]);
    const c = await call(db, sup, 'record_walkthrough', [st, JSON.stringify([{ item_id: item, count: 7, source: 'entered' }]), true, sid(), null]);
    expect(c.ok, c.error).toBe(true);
    const r = await as(db, fto, 'select item_id, on_hand from public.station_live_counts($1)', [st]);
    expect(r.ok, r.error).toBe(true);
    expect(r.rows.find((x) => x.item_id === item)?.on_hand).toBe(7);
    const kept = await as(db, fto, 'select item_id from public.station_kept_items($1)', [st]);
    expect(r.rows).toHaveLength(kept.rows.length);
    expect((await as(db, emt, 'select * from public.station_live_counts($1)', [st])).ok).toBe(false);
    const hub = (await db.query(`select id from public.locations where type = 'hub'`)).rows[0].id;
    expect((await as(db, fto, 'select * from public.station_live_counts($1)', [hub])).ok).toBe(false);
    expect((await db.query(`select has_function_privilege('anon', 'public.station_live_counts(uuid)', 'execute') ok`)).rows[0].ok).toBe(false);
  });
});

describe('finding 12: below-zero stock is listed so a count can clear it', () => {
  test('an item used at a station that does not keep it shows up in the FTO report list', async () => {
    const st = L.station[22];
    const notKept = (await db.query(`select i.id from public.items i left join public._par_table($1) p on p.item_id = i.id
      where i.active and not i.hub_only and i.empty_of is null and coalesce(p.par, 0) = 0 limit 1`, [st])).rows[0].id;
    const listed = async () => (await as(db, fto, 'select item_id from public.station_kept_items($1)', [st])).rows.map((x) => x.item_id);
    expect(await listed()).not.toContain(notKept);
    await makeUser(db, { badge: '70304', role: 'emt', signIn: false });
    const { CREW } = await import('./harness.js');
    const u = await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4)', ['70304', st, JSON.stringify([{ item_id: notKept, qty: 1 }]), sid()]);
    expect(u.ok, u.error).toBe(true);
    expect(await listed()).toContain(notKept);
  });
});
