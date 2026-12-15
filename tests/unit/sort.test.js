import { describe, expect, it, test } from 'vitest';
import { compareValues, naturalByGroup, nextSort, sortRows } from '../../src/lib/sort.js';

const rows = [
  { name: 'XL Nitrile Gloves', badge: '70100', qty: 4 },
  { name: 'adult NC', badge: '70019', qty: null },
  { name: 'Item 10', badge: '70002', qty: 12 },
  { name: 'Item 2', badge: '70020', qty: 1 },
];
const getters = { name: (r) => r.name, badge: (r) => r.badge, qty: (r) => r.qty };

describe('sort', () => {
  it('sorts names A to Z, ignoring case, with numbers in natural order', () => {
    expect(sortRows(rows, getters, { key: 'name', dir: 'asc' }).map((r) => r.name))
      .toEqual(['adult NC', 'Item 2', 'Item 10', 'XL Nitrile Gloves']);
  });
  it('sorts badges numerically and reverses on desc', () => {
    expect(sortRows(rows, getters, { key: 'badge', dir: 'desc' }).map((r) => r.badge))
      .toEqual(['70100', '70020', '70019', '70002']);
  });
  it('puts empty values last in both directions', () => {
    expect(sortRows(rows, getters, { key: 'qty', dir: 'asc' }).map((r) => r.qty)).toEqual([1, 4, 12, null]);
    expect(sortRows(rows, getters, { key: 'qty', dir: 'desc' }).map((r) => r.qty)).toEqual([12, 4, 1, null]);
  });
  it('keeps the original order with no sort', () => {
    expect(sortRows(rows, getters, null)).toBe(rows);
  });
  it('cycles asc, desc, then back to the starting order', () => {
    const a = nextSort(null, 'name');
    expect(a).toEqual({ key: 'name', dir: 'asc' });
    const b = nextSort(a, 'name');
    expect(b).toEqual({ key: 'name', dir: 'desc' });
    expect(nextSort(b, 'name')).toBe(null);
    expect(nextSort(b, 'badge')).toEqual({ key: 'badge', dir: 'asc' });
  });
  it('compares numbers as numbers', () => {
    expect(compareValues(9, 10)).toBeLessThan(0);
  });
});

describe('naturalByGroup', () => {
  test('keeps category order and sorts names with numbers the way people read them', () => {
    const rows = [
      { c: 'Airway', n: '100 MM OPA' }, { c: 'Airway', n: '14 NPA' }, { c: 'Trauma', n: 'Burn Sheets' },
      { c: 'Airway', n: '40 MM OPA' }, { c: 'Trauma', n: '4x4 Dressings' }, { c: 'Airway', n: 'Adult NC' },
    ];
    expect(naturalByGroup(rows, (r) => r.c, (r) => r.n).map((r) => r.n))
      .toEqual(['14 NPA', '40 MM OPA', '100 MM OPA', 'Adult NC', '4x4 Dressings', 'Burn Sheets']);
  });
});
