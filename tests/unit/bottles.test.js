import { describe, expect, test } from 'vitest';
import { bottleNumber, bottleSummary, parseBottles } from '../../src/lib/bottles.js';

describe('bottle numbers', () => {
  test('digits take the size and leading zeros, letters keep theirs', () => {
    expect(bottleNumber('12', 'D')).toBe('D0012');
    expect(bottleNumber('7', 'M')).toBe('M007');
    expect(bottleNumber('d-0012')).toBe('D0012');
    expect(bottleNumber('M12', 'D')).toBe(null);
    expect(bottleNumber('12345', 'D')).toBe(null);
    expect(bottleNumber('0', 'D')).toBe(null);
    expect(bottleNumber('x1')).toBe(null);
    expect(bottleNumber('12')).toBe(null); // digits with no size
  });

  test('a typed list: spaces or commas, mixed sizes, bad and doubles reported', () => {
    expect(parseBottles('12, 15 d0300 m7 zz 12', 'D')).toEqual({
      numbers: ['D0012', 'D0015', 'D0300', 'M007'], bad: ['zz'], twice: ['D0012'],
    });
    expect(parseBottles('', 'D')).toEqual({ numbers: [], bad: [], twice: [] });
    expect(parseBottles('4', 'M').numbers).toEqual(['M004']);
  });

  test('summary per station', () => {
    const s = bottleSummary([
      { number: 'D0001', size: 'D', status: 'full', location_id: 'a', location_name: 'Station 21', station_number: 21 },
      { number: 'D0002', size: 'D', status: 'empty', location_id: 'a', location_name: 'Station 21', station_number: 21 },
      { number: 'M001', size: 'M', status: 'full', location_id: 'b', location_name: 'Station 12', station_number: 12 },
      { number: 'D0003', size: 'D', status: 'truck' },
      { number: 'D0004', size: 'D', status: 'unknown' },
    ]);
    expect(s.rows.map((r) => r.name)).toEqual(['Station 12', 'Station 21']);
    expect(s.rows[1].D).toEqual({ full: 1, empty: 1 });
    expect(s.other).toEqual({ truck: 1, vendor: 0, unknown: 1 });
  });
});
