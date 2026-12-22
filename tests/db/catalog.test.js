// Owner requests of Dec 14, 2026: Station 11 = hub, supplies editor, PAR per station,
// station needs, delivery maths note. Runs against the real SQL.
import { beforeAll, describe, expect, test } from 'vitest';
import { CREW, ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, sup, admin, fto;
const j = (v) => JSON.stringify(v);
const catId = async (name) => (await db.query('select id from public.categories where name = $1', [name])).rows[0]?.id;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  sup = await makeUser(db, { badge: 'S1', name: 'Sam Super', role: 'supervisor' });
  admin = await makeUser(db, { badge: 'A1', name: 'Ada Admin', role: 'admin' });
  fto = await makeUser(db, { badge: 'F1', role: 'fto', home: L.station[32] });
  await makeUser(db, { badge: '70044', role: 'emt', signIn: false });
  await db.query('update public.app_settings set max_submissions_per_badge_per_hour = 1000');
}, 60000);

describe('stations', () => {
  test('Station 11 is the hub, Station 12 is the West main', async () => {
    const rows = (await db.query(`select l.station_number, l.name, l.type, l.parent_location_id, l.active
      from public.locations l where l.station_number in (11, 12)`)).rows;
    const s11 = rows.find((r) => r.station_number === 11);
    const s12 = rows.find((r) => r.station_number === 12);
    expect(s11).toMatchObject({ type: 'hub', name: 'Station 11 / Freehold', active: true });
    expect(s12).toMatchObject({ type: 'main', parent_location_id: null });
    expect(L.station[11]).toBe(L.hub);
    const all = (await db.query('select count(*)::int as n from public.locations')).rows[0].n;
    expect(all).toBe(11); // the old Station 11 row had no history and is gone
  });

  test('the EMT station list leaves the hub out', async () => {
    const r = await as(db, ANON, 'select * from public.public_locations()');
    expect(r.rows.some((l) => l.station_number === 11 || l.type === 'hub')).toBe(false);
    expect(r.rows.length).toBe(10);
  });

  test('FTOs cannot see the hub; supervisors can', async () => {
    expect((await as(db, fto, `select id from public.locations where type = 'hub'`)).rows).toHaveLength(0);
    expect((await as(db, sup, `select id from public.locations where type = 'hub'`)).rows).toHaveLength(1);
  });
});

describe('supplies editor', () => {
  test('categories exist for every item category', async () => {
    const missing = await db.query(`select 1 from public.items i
      where not exists (select 1 from public.categories c where c.name = i.category)`);
    expect(missing.rows).toHaveLength(0);
  });

  test('renaming a category renames it on every item, and it is audited', async () => {
    const id = await catId('Oxygen Tools');
    const r = await call(db, admin, 'admin_save_category', [id, 'Oxygen', null]);
    expect(r.error).toBeUndefined();
    const left = await db.query(`select count(*)::int as n from public.items where category = 'Oxygen Tools'`);
    expect(left.rows[0].n).toBe(0);
    const moved = await as(db, ANON, `select * from public.public_items() where category = 'Oxygen'`);
    expect(moved.rows.length).toBeGreaterThan(0);
    const audit = await db.query(`select 1 from public.config_changes where table_name = 'categories' and action = 'update'`);
    expect(audit.rows.length).toBe(1);
  });

  test('duplicate and blank category names are refused', async () => {
    expect((await call(db, admin, 'admin_save_category', [null, 'airway', null])).error).toMatch(/already a category/);
    expect((await call(db, admin, 'admin_save_category', [null, '   ', null])).error).toMatch(/1 to 60/);
  });

  test('add items to a new category, move them, then delete the empty category', async () => {
    const c = await call(db, admin, 'admin_save_category', [null, 'Tanks', null]);
    const tanks = c.value.id;
    const a = await call(db, admin, 'admin_save_item', [j({ name: 'Portable tanks', category_id: tanks, pack_note: 'D cylinder' })]);
    const b = await call(db, admin, 'admin_save_item', [j({ name: 'Main tanks', category_id: tanks })]);
    expect(a.error).toBeUndefined();
    expect(b.error).toBeUndefined();
    const emt = await as(db, ANON, `select name from public.public_items() where category = 'Tanks'`);
    expect(emt.rows.map((r) => r.name).sort()).toEqual(['Main tanks', 'Portable tanks']);

    const oxygen = await catId('Oxygen');
    const m = await call(db, admin, 'admin_move_items', [[a.value.id, b.value.id], oxygen]);
    expect(m.value.moved).toBe(2);
    expect((await call(db, admin, 'admin_delete_category', [tanks, null])).error).toBeUndefined();
    expect(await catId('Tanks')).toBeUndefined();
  });

  test('deleting a category with items needs a target, then moves them', async () => {
    const c = (await call(db, admin, 'admin_save_category', [null, 'Temp', null])).value.id;
    await call(db, admin, 'admin_save_item', [j({ name: 'Temp item', category_id: c })]);
    expect((await call(db, admin, 'admin_delete_category', [c, null])).error).toMatch(/still has 1 item/);
    const airway = await catId('Airway');
    const r = await call(db, admin, 'admin_delete_category', [c, airway]);
    expect(r.value.moved).toBe(1);
    expect((await db.query(`select category from public.items where name = 'Temp item'`)).rows[0].category).toBe('Airway');
  });

  test('rename, deactivate and remove items', async () => {
    const airway = await catId('Airway');
    const id = (await call(db, admin, 'admin_save_item', [j({ name: 'Spare thing', category_id: airway })])).value.id;
    expect((await call(db, admin, 'admin_save_item', [j({ name: '100 MM OPA', category_id: airway })])).error).toMatch(/already an item/);
    await call(db, admin, 'admin_save_item', [j({ id, name: 'Spare thing 2' })]);
    expect((await db.query('select name, category from public.items where id = $1', [id])).rows[0]).toEqual({ name: 'Spare thing 2', category: 'Airway' });
    await call(db, admin, 'admin_save_item', [j({ id, active: false })]);
    expect((await as(db, ANON, 'select 1 from public.public_items() where id = $1', [id])).rows).toHaveLength(0);
    expect((await call(db, admin, 'admin_delete_item', [id])).error).toBeUndefined();

    const used = L.items[0].id;
    await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4)', ['70044', L.station[32], j([{ item_id: used, qty: 1 }]), sid('u')]);
    expect((await call(db, admin, 'admin_delete_item', [used])).error).toMatch(/Deactivate it instead/);
  });

  test('supervisors cannot edit the supplies list', async () => {
    expect((await call(db, sup, 'admin_save_category', [null, 'Nope', null])).error).toMatch(/do not have access/);
    expect((await call(db, sup, 'admin_save_item', [j({ name: 'Nope', category_id: await catId('Airway') })])).error).toMatch(/do not have access/);
  });
});

describe('PAR per station and needs', () => {
  const par = async (loc, item) => (await as(db, sup, 'select par, par_set from public.stock_levels($1) where item_id = $2', [loc, item])).rows[0];

  test('set PAR, change it, clear it back to the default', async () => {
    const i = L.items[10].id;
    const r = await call(db, admin, 'admin_set_par', [L.station[22], j([{ item_id: i, par: 6 }])]);
    expect(r.value.set).toBe(1);
    expect(await par(L.station[22], i)).toEqual({ par: 6, par_set: true });
    await call(db, admin, 'admin_set_par', [L.station[22], j([{ item_id: i, par: 8 }])]);
    expect((await par(L.station[22], i)).par).toBe(8);
    const c = await call(db, admin, 'admin_set_par', [L.station[22], j([{ item_id: i, par: null }])]);
    expect(c.value.cleared).toBe(1);
    expect(await par(L.station[22], i)).toEqual({ par: 0, par_set: false });
  });

  test('bad PAR values are refused', async () => {
    const i = L.items[11].id;
    expect((await call(db, admin, 'admin_set_par', [L.station[22], j([{ item_id: i, par: -1 }])])).error).toMatch(/whole number/);
    expect((await call(db, admin, 'admin_set_par', [L.station[22], j([{ item_id: i, par: 2.5 }])])).error).toMatch(/whole number/);
    expect((await call(db, sup, 'admin_set_par', [L.station[22], j([{ item_id: i, par: 3 }])])).error).toMatch(/do not have access/);
  });

  test('EMT usage at a station shows up as a need (PAR minus on hand), with the region', async () => {
    const i = L.items[12].id;
    await call(db, admin, 'admin_set_par', [L.station[23], j([{ item_id: i, par: 10 }])]);
    await call(db, sup, 'record_walkthrough', [L.station[23], j([{ item_id: i, count: 10 }]), true, sid('w'), null]);
    let n = (await as(db, sup, 'select * from public.station_needs() where location_id = $1 and item_id = $2', [L.station[23], i])).rows;
    expect(n).toHaveLength(0); // at PAR: nothing needed
    await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4)', ['70044', L.station[23], j([{ item_id: i, qty: 3 }]), sid('u')]);
    n = (await as(db, sup, 'select * from public.station_needs() where location_id = $1 and item_id = $2', [L.station[23], i])).rows;
    expect(n[0]).toMatchObject({ on_hand: 7, par: 10, needed: 3, region_name: 'South', check_flag: false });
  });

  test('usage with no PAR and no count is shown as a check, not hidden', async () => {
    const i = L.items[13].id;
    await as(db, CREW, 'select public.submit_usage($1, $2, $3, $4)', ['70044', L.station[35], j([{ item_id: i, qty: 2 }]), sid('u')]);
    const n = (await as(db, sup, 'select * from public.station_needs() where location_id = $1 and item_id = $2', [L.station[35], i])).rows[0];
    expect(n).toMatchObject({ on_hand: -2, par_set: false, needed: 0, check_flag: true });
  });

  test('an open walkthrough request counts when it is larger than the PAR gap', async () => {
    const i = L.items[14].id;
    await call(db, sup, 'record_walkthrough', [L.station[42], j([{ item_id: i, need: 5 }]), true, sid('w'), null]);
    const n = (await as(db, sup, 'select * from public.station_needs() where location_id = $1 and item_id = $2', [L.station[42], i])).rows[0];
    expect(n).toMatchObject({ requested: 5, needed: 5 });
  });

  test('the hub is never listed as a station that needs things', async () => {
    const n = await as(db, sup, 'select * from public.station_needs() where location_id = $1', [L.hub]);
    expect(n.rows).toHaveLength(0);
    expect((await as(db, fto, 'select * from public.station_needs()')).error).toMatch(/do not have access/);
  });
});

test('a delivery keeps its cases x boxes x each note per line', async () => {
  const i = L.items[20].id;
  const r = await call(db, sup, 'receive_delivery', [j([{ item_id: i, qty: 600, note: '3 cases x 4 boxes x 50 each' }]), 'Vendor X', sid('d'), null]);
  expect(r.value.status).toBe('ok');
  const e = (await db.query(`select location_id, quantity, note from public.stock_events where item_id = $1 and event_type = 'delivery_received'`, [i])).rows[0];
  expect(e).toEqual({ location_id: L.hub, quantity: 600, note: '3 cases x 4 boxes x 50 each' });
});
