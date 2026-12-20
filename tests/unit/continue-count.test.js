import { expect, test } from 'vitest';
import { asideLines, badAsides, changedEntries, lastCountEntries, onHandEntries, walkthroughLines } from '../../src/lib/walkthrough.js';

const ev = (item_id, quantity, recorded_at, extra = {}) => ({ item_id, quantity, recorded_at, event_type: 'count', is_void: false, ...extra });

test('the last count session is every count within 12 hours of the latest, newest number per item', () => {
  const { entries, at } = lastCountEntries([
    ev('a', 5, '2026-12-18T04:16:00Z'),
    ev('b', 2, '2026-12-18T03:50:00Z'),
    ev('a', 9, '2026-12-18T03:49:00Z'),
    ev('c', 7, '2026-12-16T10:00:00Z'),
    ev('d', 1, '2026-12-18T04:00:00Z', { is_void: true }),
  ]);
  expect(at).toBe('2026-12-18T04:16:00Z');
  expect(entries).toEqual({ a: { count: 5, prev: 5 }, b: { count: 2, prev: 2 } });
});

test('no counts: nothing filled in', () => {
  expect(lastCountEntries([])).toEqual({ entries: {}, at: null });
});

test('only new or changed numbers are saved', () => {
  const entries = { a: { count: 5, prev: 5 }, b: { count: 3, prev: 2 }, c: { count: 4 }, d: { count: 1, prev: 1, need: 2 } };
  expect(walkthroughLines(changedEntries(entries)).map((l) => l.item_id).sort()).toEqual(['b', 'c', 'd']);
});

test('edit count: every item filled with today\'s on-hand, expiry from the last count, below zero left blank', () => {
  const rows = [
    { item_id: 'a', on_hand: 4 },
    { item_id: 'b', on_hand: 0 },
    { item_id: 'c', on_hand: -2 },
    { item_id: 'd', on_hand: null },
  ];
  const last = { entries: { a: { count: 6, prev: 6, expiry: '2027-03-01' } } };
  expect(onHandEntries(rows, last)).toEqual({
    a: { count: 4, prev: 4, expiry: '2027-03-01' },
    b: { count: 0, prev: 0 },
  });
  // nothing changed: nothing to save
  expect(walkthroughLines(changedEntries(onHandEntries(rows, last)))).toEqual([]);
});

test('set aside: the count saves what stays on the shelf, extras become set-aside lines', () => {
  const entries = {
    a: { count: 14, prev: 14, aside: 4 }, // edit: unchanged count but 4 taken out -> saved as 10
    b: { count: 3, prev: 3 }, // unchanged, nothing to save
    c: { count: 2, aside: 5 }, // more set aside than counted
  };
  const lines = walkthroughLines(changedEntries(entries));
  expect(lines.find((l) => l.item_id === 'a').count).toBe(10);
  expect(lines.some((l) => l.item_id === 'b')).toBe(false);
  expect(asideLines(entries)).toEqual([{ item_id: 'a', qty: 4 }, { item_id: 'c', qty: 5 }]);
  expect(badAsides(entries)).toEqual(['c']);
});
