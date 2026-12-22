import { expect, test } from 'vitest';
import { rollupNeeds, deliveryGroups, deliveryStops } from '../../src/lib/needs.js';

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


test('delivery stops count stations once and skip supplying themselves and checks without needs', () => {
  const groups = deliveryGroups([
    row({ location_id:'31', item_id:'a', needed:2 }),
    row({ location_id:'31', item_id:'b', needed:3 }),
    row({ location_id:'32', item_id:'b', needed:5 }),
    row({ location_id:'34', item_id:'a', needed:0, check_flag:true }),
  ], { b:{ supply:'32' } });
  expect(deliveryStops(groups)).toMatchObject([{ id:'31', needed:5 }]);
});
