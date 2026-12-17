import { expect, test } from 'vitest';
import { rollupNeeds } from '../../src/lib/needs.js';

const row = (o) => ({ region_name: 'West', location_type: 'sub', category: 'Airway', pack_note: null, check_flag: false, ...o });

test('needs roll up by region, station and item', () => {
  const out = rollupNeeds([
    row({ location_id: 's12', location_name: 'Station 12', item_id: 'i1', item_name: 'Gauze', needed: 4 }),
    row({ location_id: 's12', location_name: 'Station 12', item_id: 'i2', item_name: 'Tape', needed: 0, check_flag: true }),
    row({ location_id: 's13', location_name: 'Station 13', item_id: 'i1', item_name: 'Gauze', needed: 6 }),
    row({ region_name: 'South', location_id: 's21', location_name: 'Station 21', item_id: 'i2', item_name: 'Tape', needed: 2 }),
  ]);
  expect(out.map((r) => r.name)).toEqual(['West', 'South']);
  const west = out[0];
  expect(west.needed).toBe(10);
  expect(west.checks).toBe(1);
  expect(west.stations.map((s) => [s.name, s.needed, s.items.length])).toEqual([['Station 12', 4, 2], ['Station 13', 6, 1]]);
  expect(west.totals).toEqual([{ item_id: 'i1', item_name: 'Gauze', category: 'Airway', pack_note: null, needed: 10, stations: 2 }]);
});

test('empty input', () => {
  expect(rollupNeeds([])).toEqual([]);
  expect(rollupNeeds(null)).toEqual([]);
});

test('jotted needs ignore PAR, skip the hub and roll up like PAR needs', async () => {
  const { jottedRows } = await import('../../src/lib/needs.js');
  const places = [
    { location_id: 'hub', name: 'Freehold', type: 'hub', region_name: null, sort_order: 0 },
    { location_id: 's12', name: 'Station 12', type: 'main', region_name: 'West', sort_order: 2 },
    { location_id: 's21', name: 'Station 21', type: 'sub', region_name: 'South', sort_order: 5 },
  ];
  const open = [
    { location_id: 's21', item_id: 'i2', item_name: 'Tape', category: 'Wound', remaining: 2 },
    { location_id: 's12', item_id: 'i1', item_name: 'Gauze', category: 'Wound', remaining: 3 },
    { location_id: 's12', item_id: 'i1', item_name: 'Gauze', category: 'Wound', remaining: 1 },
    { location_id: 's12', item_id: 'i3', item_name: 'Filled', category: 'Wound', remaining: 0 },
    { location_id: 'hub', item_id: 'i1', item_name: 'Gauze', category: 'Wound', remaining: 9 },
  ];
  const rows = jottedRows(open, places);
  expect(rows.map((r) => [r.location_name, r.item_name, r.needed, r.check_flag])).toEqual([
    ['Station 12', 'Gauze', 4, false], ['Station 21', 'Tape', 2, false],
  ]);
  const out = rollupNeeds(rows);
  expect(out.map((g) => [g.name, g.needed, g.checks])).toEqual([['West', 4, 0], ['South', 2, 0]]);
  expect(jottedRows(null, null)).toEqual([]);
});
