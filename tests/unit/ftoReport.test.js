import { expect, test } from 'vitest';
import { looksOff, reportRows, stockLookup } from '../../src/lib/ftoReport.js';

test('a count far above PAR and on-hand looks off; normal counts do not', () => {
  const s = { par_set: true, par: 10, on_hand: 4 };
  expect(looksOff(100000, s)).toBe(true);
  expect(looksOff(30, s)).toBe(true);
  expect(looksOff(12, s)).toBe(false);
  expect(looksOff(0, s)).toBe(false);
  // small PARs need a real gap, not just 3x
  expect(looksOff(6, { par_set: true, par: 2, on_hand: 1 })).toBe(false);
  // no PAR and nothing on hand: only big numbers are flagged
  expect(looksOff(40, { par_set: false, par: 0, on_hand: 0 })).toBe(false);
  expect(looksOff(60, undefined)).toBe(true);
  // high on-hand (overstocked station) raises the bar
  expect(looksOff(150, { par_set: true, par: 10, on_hand: 100 })).toBe(false);
});

test('report rows get today\'s on-hand and PAR only when stock is given', () => {
  const report = { location_id: 'L', lines: [{ item_id: 'a', item_name: 'Pads', count: 100000 }, { item_id: 'b', item_name: 'Tape', count: 3 }] };
  const lookup = stockLookup([{ location_id: 'L', item_id: 'a', on_hand: 5, par: 6, par_set: true }]);
  expect(reportRows(report, lookup)).toEqual([
    { item_id: 'a', item_name: 'Pads', count: 100000, now: 5, par: 6, off: true },
    { item_id: 'b', item_name: 'Tape', count: 3, now: null, par: null, off: false },
  ]);
  expect(reportRows(report, null)[0]).toMatchObject({ now: null, par: null, off: false });
});
