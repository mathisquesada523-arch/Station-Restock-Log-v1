import { describe, expect, test } from 'vitest';
import { groupForCount } from '../../src/lib/walkthrough.js';
import { groupBy } from '../../src/lib/usage.js';

const rows = [
  { item_id: 'aed', item_name: 'AED', category: 'Assessment' },
  { item_id: 'pads', item_name: 'Adult AED Pads', category: 'Assessment' },
  { item_id: 'tpod', item_name: 'T-Pod Binder', category: 'Trauma' },
  { item_id: 'gauze', item_name: 'Gauze', category: 'Trauma' },
];
const spots = [{ name: 'Front Closet', item_ids: ['tpod', 'aed', 'missing'] }, { name: 'Empty shelf', item_ids: [] }];

describe('count grouping', () => {
  test('by category ignores spots', () => {
    expect(groupForCount(rows, spots, 'category', groupBy).map(([name, list]) => [name, list.length]))
      .toEqual([['Assessment', 2], ['Trauma', 2]]);
  });
  test('by storage spot keeps shelf order and lists every other item, so nothing is lost', () => {
    const g = groupForCount(rows, spots, 'spot', groupBy);
    expect(g.map(([name, list]) => [name, list.map((r) => r.item_id)])).toEqual([
      ['Front Closet', ['tpod', 'aed']],
      ['Not in a spot yet · Assessment', ['pads']],
      ['Not in a spot yet · Trauma', ['gauze']],
    ]);
    expect(g.flatMap(([, list]) => list)).toHaveLength(rows.length);
  });
  test('falls back to categories when there are no spots', () => {
    expect(groupForCount(rows, [], 'spot', groupBy)[0][0]).toBe('Assessment');
  });
});
