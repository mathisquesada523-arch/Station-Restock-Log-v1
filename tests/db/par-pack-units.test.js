import { afterAll, beforeAll, expect, test } from 'vitest';
import { as, call, freshDb, ids, makeUser } from './harness.js';
import { combinedStationPar, packedParChanges, parEditUnits, parHasLoosePieces, parStorePieces } from '../../src/lib/par.js';
import { stockLabel } from '../../src/lib/pack.js';

let db, L, admin, sup, catId;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  admin = await makeUser(db, { badge: 'APU', role: 'admin' });
  sup = await makeUser(db, { badge: 'SPU', role: 'supervisor' });
  catId = (await db.query('select id from public.categories limit 1')).rows[0].id;
}, 60000);
afterAll(async () => { await db?.close(); });

test('packed PAR load and save stay in station units on the editor and pieces in storage', async () => {
  const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
    name: 'QA PAR Pads', category_id: catId, unit: 'each',
  })]);
  const itemId = saved.value.id;
  await call(db, admin, 'admin_set_par', [L.station[31], JSON.stringify([{ item_id: itemId, par: 200 }])]);
  expect((await call(db, admin, 'admin_convert_item_pack', [itemId, 100, null, true, 'box'])).ok).toBe(true);

  const item = (await db.query('select unit, units_per_box, pieces_per_unit, par_per_ambulance from public.items where id = $1', [itemId])).rows[0];
  const stored = (await db.query('select par from public.par_overrides where location_id = $1 and item_id = $2', [L.station[31], itemId])).rows[0].par;
  expect(stored).toBe(200);
  expect(parEditUnits(stored, item)).toBe(2);
  expect(stockLabel(stored, item)).toBe('2 boxes');

  const stationPar = (await as(db, sup, 'select par from public.stock_levels($1) where item_id = $2', [L.station[31], itemId])).rows[0].par;
  const hubPar = (await as(db, sup, 'select par from public.stock_levels($1) where item_id = $2', [L.hub, itemId])).rows[0].par;
  expect(stationPar).toBe(200);
  expect(stockLabel(hubPar, item)).toBe(stockLabel(stationPar, item));

  expect((await call(db, admin, 'admin_set_par', [L.station[31], JSON.stringify([{ item_id: itemId, par: parEditUnits(stored, item) }])])).ok).toBe(true);
  expect((await db.query('select par from public.par_overrides where location_id = $1 and item_id = $2', [L.station[31], itemId])).rows[0].par).toBe(200);

  expect((await call(db, admin, 'admin_set_par', [L.hub, JSON.stringify([{ item_id: itemId, par: 3 }])])).ok).toBe(true);
  expect((await db.query('select par from public.par_overrides where location_id = $1 and item_id = $2', [L.hub, itemId])).rows[0].par).toBe(300);
  expect(parStorePieces(3, item)).toBe(300);
});

test('packed templates and formula PAR stay in station units', async () => {
  const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
    name: 'QA PAR Formula', category_id: catId, unit: 'box', units_per_box: 100, par_per_ambulance: 1,
  })]);
  const itemId = saved.value.id;
  const item = (await db.query('select id, unit, units_per_box, pieces_per_unit, par_per_ambulance, main_station_buffer from public.items where id = $1', [itemId])).rows[0];
  const locations = (await db.query('select id, type, ambulance_count from public.locations where active')).rows;
  const formula = (await as(db, sup, 'select par from public.stock_levels($1) where item_id = $2', [L.station[32], itemId])).rows[0].par;
  const ambs = locations.find((l) => l.id === L.station[32]).ambulance_count;
  expect(formula).toBe(ambs * 100);
  expect(stockLabel(formula, item)).toBe(`${ambs} box${ambs === 1 ? '' : 'es'}`);

  await call(db, admin, 'admin_set_par', [L.station[32], JSON.stringify([{ item_id: itemId, par: 3 }])]);
  const tpl = await call(db, admin, 'admin_save_par_template', ['QA PAR Pack Tpl', L.station[32]]);
  expect(tpl.ok, tpl.error).toBe(true);
  const line = (await db.query('select lines from public.par_templates where id = $1', [tpl.value])).rows[0].lines.find((l) => l.item_id === itemId);
  expect(line.par).toBe(3);

  const overrides = (await db.query('select location_id, item_id, par from public.par_overrides where item_id = $1', [itemId])).rows;
  const totals = combinedStationPar([item], locations, overrides);
  expect(totals[itemId] % 100).toBe(0);
  expect(stockLabel(totals[itemId], item)).toMatch(/box/);
});

test('a singles PAR that is not a whole box stays exact until a whole box count is saved', async () => {
  const saved = await call(db, admin, 'admin_save_item', [JSON.stringify({
    name: 'QA PAR Loose', category_id: catId, unit: 'each',
  })]);
  const itemId = saved.value.id;
  await call(db, admin, 'admin_set_par', [L.station[31], JSON.stringify([{ item_id: itemId, par: 150 }])]);
  expect((await call(db, admin, 'admin_convert_item_pack', [itemId, 100, null, true, 'box'])).ok).toBe(true);
  const item = (await db.query('select id, unit, units_per_box, pieces_per_unit from public.items where id = $1', [itemId])).rows[0];
  const stored = (await db.query('select par from public.par_overrides where location_id = $1 and item_id = $2', [L.station[31], itemId])).rows[0].par;
  expect(stored).toBe(150);
  expect(parHasLoosePieces(stored, item)).toBe(true);
  expect(stockLabel(stored, item)).toBe('1 box + 50 pieces');
  expect(packedParChanges({ [itemId]: stored }, { [itemId]: '1' }, [item]).lines).toEqual([{ item_id: itemId, par: 1 }]);
  expect((await call(db, admin, 'admin_set_par', [L.station[31], JSON.stringify([{ item_id: itemId, par: 1 }])])).ok).toBe(true);
  expect((await db.query('select par from public.par_overrides where location_id = $1 and item_id = $2', [L.station[31], itemId])).rows[0].par).toBe(100);
});
