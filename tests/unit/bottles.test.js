import { describe, expect, test } from 'vitest';
import { bottleNumber, bottleSummary, filterBottles, inferAddBottleSize, parseBottles, parseBottleRange } from '../../src/lib/bottles.js';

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
    expect(bottleNumber('12', 'E')).toBe('E0012');
    expect(bottleNumber('e-12')).toBe('E0012');
    expect(bottleNumber('E12', 'D')).toBe(null);
  });

  test('a range or a typed list can add E bottles', () => {
    expect(parseBottleRange('E1-E3', 'E').numbers).toEqual(['E0001', 'E0002', 'E0003']);
    expect(parseBottleRange('1-2', 'E').numbers).toEqual(['E0001', 'E0002']);
    expect(parseBottleRange('E1, E3', 'E').numbers).toEqual(['E0001', 'E0003']);
    expect(bottleNumber('12', 'E')).toBe('E0012');
    expect(bottleNumber('E12')).toBe('E0012');
  });

  test('Add bottles infers D/M/E from a typed letter and keeps E as 4 digits', () => {
    expect(inferAddBottleSize('D0999', 'E')).toEqual({ size: 'D', mixed: false });
    expect(inferAddBottleSize('m7', 'E')).toEqual({ size: 'M', mixed: false });
    expect(inferAddBottleSize('E1-E3', 'D')).toEqual({ size: 'E', mixed: false });
    expect(inferAddBottleSize('D1-D3', 'E')).toEqual({ size: 'D', mixed: false });
    expect(inferAddBottleSize('0999', 'E')).toEqual({ size: 'E', mixed: false });
    expect(inferAddBottleSize('D1 M2', 'E')).toEqual({ size: 'E', mixed: true });
    expect(inferAddBottleSize('', 'E')).toEqual({ size: 'E', mixed: false });
    expect(parseBottleRange('D0999', inferAddBottleSize('D0999', 'E').size).numbers).toEqual(['D0999']);
    expect(parseBottleRange('D1-D2', 'D').numbers).toEqual(['D0001', 'D0002']);
    expect(parseBottleRange('12', 'E').numbers).toEqual(['E0012']);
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

describe('oxygen table', () => {
  const now = Date.UTC(2026, 11, 20);
  const rows = [
    ['D0007', 'full', 'Station 12', 1, 'aluminum'], ['M007', 'empty', 'Station 2', 6, 'steel'],
    ['D0010', 'truck', null, 29, 'steel'], ['D0009', 'vendor', null, 31, null], ['M001', 'unknown', null, null, 'steel'],
  ].map(([number, status, location, days, material]) => ({
    number, size: number[0], status, location_id: location, location_name: location, material,
    updated_at: days == null ? null : new Date(now - days * 86400000).toISOString(),
  }));
  const find = (filters, search = '', sort) => filterBottles(rows, filters, search, sort, now).map(b => b.number);
  test('search across sizes and narrow by station, status and size', () => {
    expect(find({}, '7')).toEqual(['D0007', 'M007']);
    expect(find({ number: 'M', where: 'Station 2', status: 'empty' }, '7')).toEqual(['M007']);
    expect(find({ number: 'M' }, 'd7')).toEqual([]);
    expect(find({}, 'm-7')).toEqual(['M007']);
    for (const where of ['truck', 'vendor', 'unknown']) expect(find({ where })).toHaveLength(1);
  });
  test('filter by type, not set included', () => {
    expect(find({ type: 'steel' })).toEqual(['M007', 'D0010', 'M001']);
    expect(find({ type: 'aluminum' })).toEqual(['D0007']);
    expect(find({ type: 'none' })).toEqual(['D0009']);
    expect(find({ type: 'steel', number: 'D' })).toEqual(['D0010']);
  });
  test('rolling windows include the boundary and exclude unseen bottles', () => {
    expect(find({ changed: 'never' })).toEqual(['M001']);
    for (const [changed, count] of [['1', 1], ['7', 2], ['30', 3]]) expect(find({ changed })).toHaveLength(count);
  });
  test.each([
    ['number', 'D0007', 'M007'], ['status', 'M007', 'D0009'],
    ['where', 'M001', 'D0007'], ['changed', 'D0009', 'D0007'], ['type', 'D0007', 'D0010'],
  ])('orders %s both ways', (column, first, last) => {
    expect(find({}, '', { column, direction: 1 })[0]).toBe(first);
    expect(find({}, '', { column, direction: -1 })[0]).toBe(last);
    if (column === 'changed') for (const direction of [1, -1]) expect(find({}, '', { column, direction }).at(-1)).toBe('M001');
  });
});

test('all stations start at zero and only assigned bottles affect their own station', () => {
  const stations = [42, 11].map(n => ({ location_id: String(n), station_number: n, name: 'Station ' + n }));
  const { rows, other } = bottleSummary([{ status: 'unknown' }], stations);
  expect(rows.map(r => r.station_number)).toEqual([11, 42]);
  for (const r of rows) expect([r.D.full, r.D.empty, r.M.full, r.M.empty]).toEqual([0, 0, 0, 0]);
  expect(other.unknown).toBe(1);
  const next = bottleSummary([{ location_id: '42', size: 'D', status: 'full' }], stations);
  expect(next.rows.map(r => r.D.full)).toEqual([0, 1]);
});
