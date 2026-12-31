import { describe, expect, test } from 'vitest';
import { suggestFulls, swapLines, tankCount, tankSize } from '../../src/lib/oxygen.js';

describe('oxygen helpers', () => {
  test('tank names', () => {
    expect(tankSize('D Tank (full)')).toBe('D');
    expect(tankSize('M tank (FULL)')).toBe('M');
    expect(tankSize('Oxygen bottle')).toBe('Oxygen bottle');
    expect(tankCount(1, 'D Tank (full)')).toBe('1 D tank');
    expect(tankCount(3, 'M Tank (full)')).toBe('3 M tanks');
    expect(tankSize('(D) Portable Tank')).toBe('D');
    expect(tankSize('(M) Main Tank')).toBe('M');
    expect(tankSize('(E) Tank')).toBe('E');
    expect(tankCount(2, '(M) Main Tank')).toBe('2 M tanks');
  });

  test('fulls to drop: one per empty, or up to PAR if more are missing', () => {
    expect(suggestFulls({ empties: 2, par: 4, fulls: 2 })).toBe(2);
    expect(suggestFulls({ empties: 1, par: 4, fulls: 0 })).toBe(4);
    expect(suggestFulls({ empties: 0, par: 0, fulls: 3 })).toBe(0);
  });

  test('swap takes every empty by default; typed numbers win; empty lines are dropped', () => {
    const rows = [
      { item_id: 'd', empties: 2, par: 4, fulls: 2 },
      { item_id: 'm', empties: 0, par: 0, fulls: 0 },
    ];
    expect(swapLines(rows)).toEqual([{ item_id: 'd', fulls: 2, empties: 2 }]);
    expect(swapLines(rows, { d: { empties: 1 }, m: { fulls: 1 } })).toEqual([
      { item_id: 'd', fulls: 2, empties: 1 },
      { item_id: 'm', fulls: 1, empties: 0 },
    ]);
  });
});
