import { describe, expect, test } from 'vitest';
import {
  MOG_DEFAULT_STATION, MOG_SIZES,   defaultMogLocation, fillHistoryHasMore, mogBottleNumber, mogFillProblem, mogFillWarnings, parsePsi, takeFillPage,
} from '../../src/lib/mog.js';

const today = '2026-12-31';
const bottle = (over = {}) => ({ number: 'D0012', size: 'D', status: 'empty', hydro_due: '2029-01-01', ...over });

describe('MOG fill checks', () => {
  test('D, M and E are enabled; bare digits use the picked size', () => {
    expect(MOG_SIZES).toEqual(['D', 'M', 'E']);
    expect(MOG_DEFAULT_STATION).toBe(31);
    expect(mogBottleNumber('12')).toBe('D0012');
    expect(mogBottleNumber('12', 'M')).toBe('M012');
    expect(mogBottleNumber('12', 'E')).toBe('E0012');
    expect(mogBottleNumber('d-12')).toBe('D0012');
    expect(mogBottleNumber('m7')).toBe('M007');
  });

  test('PSI is a whole number', () => {
    expect(parsePsi('2000')).toBe(2000);
    expect(parsePsi('')).toBe(null);
    expect(parsePsi('20.5')).toBe(null);
  });

  test('expired hydro and end PSI not above start are blocked', () => {
    expect(mogFillProblem({ number: '12', bottle: bottle({ hydro_due: '2026-12-30' }), startPsi: 200, endPsi: 2000, today }))
      .toMatch(/expired/);
    expect(mogFillProblem({ number: '12', bottle: bottle(), startPsi: 2000, endPsi: 2000, today }))
      .toMatch(/higher/);
    expect(mogFillProblem({ number: '12', bottle: bottle(), startPsi: 100, endPsi: 3001, today }))
      .toMatch(/0 to 3000/);
    expect(mogFillProblem({ number: '12', bottle: bottle(), startPsi: 100, endPsi: 1700, today })).toBe(null);
  });

  test('due, missing dates and low end PSI warn but do not block', () => {
    expect(mogFillWarnings({ bottle: bottle({ hydro_due: today }), endPsi: 2000, today }).join(' ')).toMatch(/due today/);
    expect(mogFillWarnings({ bottle: bottle({ hydro_due: null }), endPsi: 2000, today }).join(' ')).toMatch(/missing/);
    expect(mogFillWarnings({ bottle: bottle(), endPsi: 1700, today }).join(' ')).toMatch(/below 1800/);
    expect(mogFillProblem({ number: '12', bottle: bottle({ hydro_due: null }), startPsi: 50, endPsi: 1700, today })).toBe(null);
    expect(mogFillProblem({
      number: '7', size: 'M', bottle: { number: 'M007', size: 'M', hydro_due: '2029-01-01' },
      startPsi: 100, endPsi: 2000, today,
    })).toBe(null);
  });

  test('MOG location defaults to station 31, or the saved station', () => {
    const locations = [{ id: 'a', station_number: 21 }, { id: 'b', station_number: 31 }];
    expect(defaultMogLocation(locations, null)).toBe('b');
    expect(defaultMogLocation(locations, 'a')).toBe('a');
    expect(defaultMogLocation(locations, 'gone')).toBe('b');
  });

  test('Load more only when an extra fill was fetched', () => {
    expect(takeFillPage(Array.from({ length: 50 }, (_, i) => i)).hasMore).toBe(false);
    expect(takeFillPage(Array.from({ length: 51 }, (_, i) => i))).toEqual({
      rows: Array.from({ length: 50 }, (_, i) => i), hasMore: true,
    });
    // A fresh History tab starts with an unused extra page. Seven fills must not show Load more.
    expect(fillHistoryHasMore({ firstRows: Array.from({ length: 7 }, (_, i) => i), extraReady: false })).toBe(false);
    expect(fillHistoryHasMore({ firstRows: Array.from({ length: 51 }, (_, i) => i), extraReady: false })).toBe(true);
    expect(fillHistoryHasMore({ firstRows: [], extraReady: true, extraHasMore: false })).toBe(false);
  });
});
