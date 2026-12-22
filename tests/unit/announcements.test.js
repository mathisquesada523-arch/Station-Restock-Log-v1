import { expect, test } from 'vitest';
import { nextStop, showing, unitsByRegion } from '../../src/lib/announcements.js';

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
test('Continue goes where the person was heading, else their first page', () => {
  const none = () => false;
  expect(nextStop('/rig', none)).toBe('/rig');
  for (const n of [undefined, null, '/', '/signin', '/announcements']) expect(nextStop(n, none)).toBe('/log');
});
