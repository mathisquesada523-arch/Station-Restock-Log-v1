import { describe, expect, test } from 'vitest';
import { backToParLines, changedEntries, draftItemCount, emptyTankChanges, groupForCount, walkthroughLines } from '../../src/lib/walkthrough.js';
import { supplyGroups } from '../../src/lib/usage.js';

const rows = [
  { item_id: 'aed', item_name: 'AED', category: 'Assessment' },
  { item_id: 'pads', item_name: 'Adult AED Pads', category: 'Assessment' },
  { item_id: 'tpod', item_name: 'T-Pod Binder', category: 'Trauma' },
  { item_id: 'gauze', item_name: 'Gauze', category: 'Trauma' },
];
const spots = [{ name: 'Front Closet', item_ids: ['tpod', 'aed', 'missing'] }, { name: 'Empty shelf', item_ids: [] }];

describe('count grouping', () => {
  test('by category ignores spots', () => {
    expect(groupForCount(rows, spots, 'category', supplyGroups).map(([name, list]) => [name, list.length]))
      .toEqual([['Assessment', 2], ['Trauma', 2]]);
  });
  test('by storage spot keeps shelf order and lists every other item, so nothing is lost', () => {
    const g = groupForCount(rows, spots, 'spot', supplyGroups);
    expect(g.map(([name, list]) => [name, list.map((r) => r.item_id)])).toEqual([
      ['Front Closet', ['tpod', 'aed']],
      ['Not in a spot yet · Assessment', ['pads']],
      ['Not in a spot yet · Trauma', ['gauze']],
    ]);
    expect(g.flatMap(([, list]) => list)).toHaveLength(rows.length);
  });
  test('falls back to categories when there are no spots', () => {
    expect(groupForCount(rows, [], 'spot', supplyGroups)[0][0]).toBe('Assessment');
  });
});

describe('backToParLines', () => {
  test('counts every PAR item at its PAR, clears its request, skips no-PAR items and tanks', () => {
    const stock = [
      { item_id: 'a', par: 10, par_set: true, on_hand: 4 },
      { item_id: 'b', par: 2, par_set: true, on_hand: 2 },
      { item_id: 'c', par: 0, par_set: false, on_hand: 3 },
      { item_id: 'tank', par: 4, par_set: true, on_hand: 1 },
      { item_id: 'z', par: 0, par_set: true, on_hand: 1 },
    ];
    const r = backToParLines(stock, ['tank']);
    expect(r.lines).toEqual([
      { item_id: 'a', count: 10, need: 0, source: 'entered' },
      { item_id: 'b', count: 2, need: 0, source: 'entered' },
      { item_id: 'z', count: 0, need: 0, source: 'entered' },
    ]);
    expect(r.changed).toBe(2);
  });

  test('nothing with PAR gives no lines', () => {
    expect(backToParLines([{ item_id: 'a', par_set: false, par: 0, on_hand: 0 }])).toEqual({ lines: [], changed: 0 });
  });
});

describe('emptyTankChanges', () => {
  const oxy = [{ item_id: 'd', empties: 2 }, { item_id: 'm', empties: 0 }];
  test('returns only Empty boxes that differ from today', () => {
    expect(emptyTankChanges({ d: { count: 4, empty: 2 }, m: { empty: 1 } }, oxy)).toEqual([{ item_id: 'm', qty: 1 }]);
  });
  test('ignores blank boxes and items that are not tanks', () => {
    expect(emptyTankChanges({ d: { count: 4 }, x: { empty: 3 } }, oxy)).toEqual([]);
  });
  test('allows 0 to clear empties', () => {
    expect(emptyTankChanges({ d: { empty: 0 } }, oxy)).toEqual([{ item_id: 'd', qty: 0 }]);
  });
  test('keeps an Empty-only entry in the draft and in changed entries', () => {
    expect(draftItemCount({ entries: { d: { empty: 1 } } })).toBe(1);
    expect(Object.keys(changedEntries({ d: { prev: 4, count: 4, empty: 1 } }))).toEqual(['d']);
    expect(walkthroughLines({ d: { empty: 1 } })).toEqual([]);
  });
});
