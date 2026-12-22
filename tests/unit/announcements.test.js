import { expect, test } from 'vitest';
import { nextStop, showing, unitPlan, unitRows, unitsByRegion, vehiclesFor } from '../../src/lib/announcements.js';

const page = (x) => ({ on: true, show_units: false, announcements: [], units: [], ...x });
const unit = { unit: 'MS311', vehicle: 'SO-58' };

test('the page shows only when it is on and has something to say', () => {
  expect(showing(null)).toBe(false);
  expect(showing(page())).toBe(false);
  expect(showing(page({ announcements: [{ active: false }] }))).toBe(false);
  expect(showing(page({ announcements: [{ active: true }] }))).toBe(true);
  expect(showing(page({ on: false, announcements: [{ active: true }] }))).toBe(false);
  // Editors get the units even when they are switched off.
  expect(showing(page({ units: [unit] }))).toBe(false);
  expect(showing(page({ show_units: true, units: [unit] }))).toBe(true);
});
test('units are grouped by region, the rest under Other', () => {
  const a = { unit: 'MS111', region: 'West' }, b = { unit: 'MS121', region: 'West' }, c = { unit: 'Event 1', region: null };
  expect(unitsByRegion([a, b, c])).toEqual([['West', [a, b]], ['Other', [c]]]);
  expect(unitsByRegion([])).toEqual([]);
});
test('in a region: lowest to highest, then the spare, then the FTO unit', () => {
  const order = (...units) => unitsByRegion(units.map((u) => ({ unit: u, region: 'R' })))[0][1].map((r) => r.unit);
  expect(order('MS110', 'MS124', 'MS131', 'MS111', 'MS121')).toEqual(['MS111', 'MS121', 'MS131', 'MS124', 'MS110']);
  expect(order('MS310', 'MS352', 'MS313', 'MS351', 'MS311')).toEqual(['MS311', 'MS351', 'MS352', 'MS313', 'MS310']);
  expect(order('Event 10', 'Event 2', 'Event 1')).toEqual(['Event 1', 'Event 2', 'Event 10']);
});
test('Continue goes where the person was heading, else their first page', () => {
  const none = () => false;
  expect(nextStop('/rig', none)).toBe('/rig');
  for (const n of [undefined, null, '/', '/signin', '/announcements']) expect(nextStop(n, none)).toBe('/log');
});

const edit = {
  units: [{ unit: 'MS311', vehicle_id: 'a', region: 'Central' }, { unit: 'MS213', vehicle_id: 'b' }, { unit: 'Old 9', vehicle_id: 'c' }, { unit: 'old 9', vehicle_id: 'd' }],
  all_units: [{ unit: 'MS213', suv: false }, { unit: 'MS311', suv: false }, { unit: 'MS101', suv: true }],
  vehicles: [{ id: 'a', label: 'SO-60', info: { type: 'Ambulance' } }, { id: 'q', label: 'SO-20', info: { type: 'QRV' } }],
};
test('editing lists every unit, with or without a vehicle', () => {
  const rows = unitRows(edit);
  expect(rows.map((r) => [r.unit, r.now])).toEqual([['MS213', ['b']], ['MS311', ['a']], ['MS101', []], ['Old 9', ['c', 'd']]]);
  const labels = (r) => vehiclesFor(r, edit.vehicles).flatMap((g) => g.list.map((v) => v.label));
  expect(rows.map(labels)).toEqual([['SO-60'], ['SO-60'], ['SO-20'], []]);
});
test('picks: what is saved, who loses a vehicle, two units on one vehicle', () => {
  const rows = unitRows(edit);
  expect(unitPlan(rows, { MS311: 'a' })).toEqual({ changes: [], lost: [], clash: null });
  expect(unitPlan(rows, { MS311: 'b' })).toEqual({ changes: [{ unit: 'MS311', vehicle: 'b', was: ['a'] }], lost: ['MS213'], clash: null });
  expect(unitPlan(rows, { MS311: 'b', MS213: 'a' })).toMatchObject({ lost: [], clash: null });
  expect(unitPlan(rows, { MS311: '', MS101: 'z', MS213: 'z' }).clash).toEqual({ units: ['MS213', 'MS101'], vehicle: 'z' });
  // A supervisor unit is not listed, but losing its vehicle is still said.
  expect(unitPlan(rows, { MS101: 'q' }, [{ id: 'q', unit: 'MS201' }]).lost).toEqual(['MS201']);
  expect(unitPlan(rows, { 'Old 9': '' }).changes).toEqual([{ unit: 'Old 9', vehicle: null, was: ['c', 'd'] }]);
});
