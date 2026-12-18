import { expect, test } from 'vitest';
import { changedEntries, lastCountEntries, walkthroughLines } from '../../src/lib/walkthrough.js';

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
