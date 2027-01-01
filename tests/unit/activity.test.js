import { describe, expect, it } from 'vitest';
import {
  activityLabel, clearActivityHiddenState, countsCapHit, entryActions, groupActivity, groupEntries,
  markEventsReversed, matchesActivitySearch, printNote, reverseWholeLabel, visibleActivity, visibleNote, withoutBatch,
} from '../../src/lib/activity.js';

const ev = (id, batch_id, extra = {}) => ({ id, batch_id, ...extra });

describe('groupEntries', () => {
  it('folds every saved entry with 2 or more lines, and keeps a single line as its own row', () => {
    const rows = [ev(1, 'a'), ev(2, 'a'), ev(3, 'b'), ev(4, 'b'), ev(5, 'b'), ev(6, 'c'), ev(7, null), ev(8, null)];
    const out = groupEntries(rows);
    expect(out.map((g) => g.lines.length)).toEqual([2, 3, 1, 1, 1]);
    expect(out[0].key).toBe('batch-a');
    expect(out[1].key).toBe('batch-b');
  });
  it('does not merge lines without an entry id or split by other entries', () => {
    const out = groupEntries([ev(1, 'a'), ev(2, 'a'), ev(3, 'b'), ev(4, 'a'), ev(5, 'a')]);
    expect(out.map((g) => g.lines.map((l) => l.id))).toEqual([[1, 2], [3], [4, 5]]);
  });
});

describe('activity labels', () => {
  it('names crew, restock, delivery, added, oxygen move and MOG fill from existing fields', () => {
    expect(activityLabel({ event_type: 'usage' })).toBe('Crew used');
    expect(activityLabel({ event_type: 'transfer', note: 'From Freehold' })).toBe('Restock');
    expect(activityLabel({ event_type: 'delivery_received', note: 'Invoice 12' })).toBe('Delivery');
    expect(activityLabel({ event_type: 'delivery_received', note: 'Added: other (no note)' })).toBe('Added');
    expect(activityLabel({ event_type: 'transfer', note: 'Oxygen move (full): D0001' })).toBe('Oxygen move');
    expect(activityLabel({ event_type: 'delivery_received', note: 'MOG fill: D0001' })).toBe('MOG fill');
    expect(activityLabel({ event_type: 'transfer', note: 'MOG fill (moved full): M012' })).toBe('MOG fill');
  });
  it('drops the repeated Added note and keeps a useful remainder', () => {
    expect(visibleNote({ note: 'Added: other (no note)' })).toBe('');
    expect(visibleNote({ note: 'Added: set aside from Station 22' })).toBe('set aside from Station 22');
    expect(visibleNote({ note: 'Oxygen move (full): D0001' })).toBe('Oxygen move (full): D0001');
  });
  it('prints the same cleaned note as the screen, including a blank Added note', () => {
    expect(printNote({ note: 'Added: other (no note)' })).toBe('');
    expect(printNote({ note: 'Added: set aside from Station 22' })).toBe('set aside from Station 22');
    expect(printNote({ note: 'Oxygen move (full): D0001' })).toBe('Oxygen move (full): D0001');
  });
  it('asks to reverse the whole add, not a delivery', () => {
    expect(reverseWholeLabel({ event_type: 'delivery_received', note: 'Added: other (no note)' }, 3))
      .toBe('Reverse all 3 lines saved together with this one (the whole add)');
  });
});

describe('activity filters, reversed rows and search', () => {
  const rows = [
    { id: 1, event_type: 'usage', flagged: true, item: { name: 'Gloves' }, location: { name: 'Station 22' }, actor: { badge: '70111' }, note: null, void: null },
    { id: 2, event_type: 'transfer', item: { name: 'Gauze' }, location: { name: 'Station 31' }, from_location: { name: 'Freehold' }, note: 'Restock', void: null },
    { id: 3, event_type: 'delivery_received', item: { name: 'Tape' }, location: { name: 'Station 22' }, note: 'Added: other (no note)', void: null },
    { id: 4, event_type: 'transfer', item: { name: 'D tank' }, location: { name: 'Station 31' }, from_location: { name: 'Station 22' }, note: 'Oxygen move (full): D0001', void: null },
    { id: 5, event_type: 'delivery_received', item: { name: 'D tank' }, location: { name: 'Station 22' }, note: 'MOG fill: M012', void: { note: 'oops' } },
    { id: 6, event_type: 'usage', item: { name: 'Pads' }, location: { name: 'Station 22' }, note: 'Crew used D0008', void: { note: 'dup' } },
  ];

  it('hides reversed rows until Show reversed is on', () => {
    expect(visibleActivity(rows).map((e) => e.id)).toEqual([1, 2, 3, 4]);
    expect(visibleActivity(rows, { showReversed: true }).map((e) => e.id)).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it('filters by type chips, keeping oxygen off Restocks and Deliveries', () => {
    expect(visibleActivity(rows, { filter: 'usage' }).map((e) => e.id)).toEqual([1]);
    expect(visibleActivity(rows, { filter: 'restock' }).map((e) => e.id)).toEqual([2]);
    expect(visibleActivity(rows, { filter: 'delivery' }).map((e) => e.id)).toEqual([3]);
    expect(visibleActivity(rows, { filter: 'oxygen' }).map((e) => e.id)).toEqual([4]);
    expect(visibleActivity(rows, { filter: 'oxygen', showReversed: true }).map((e) => e.id)).toEqual([4, 5]);
    expect(visibleActivity(rows, { filter: 'flagged' }).map((e) => e.id)).toEqual([1]);
  });
  it('searches notes and bottle numbers on the loaded lines', () => {
    expect(matchesActivitySearch(rows[3], 'd0001')).toBe(true);
    expect(matchesActivitySearch(rows[4], 'M012')).toBe(true);
    expect(visibleActivity(rows, { search: 'D0008', showReversed: true }).map((e) => e.id)).toEqual([6]);
    expect(visibleActivity(rows, { search: 'Station 31' }).map((e) => e.id)).toEqual([2, 4]);
  });
});

describe('admin-only delete and leftover hide keys', () => {
  it('lets supervisors reverse, and only admins delete for good', () => {
    expect(entryActions({ canVoid: true, isAdmin: false, reversed: false, batchId: 'b1' }))
      .toEqual({ reverse: true, deleteForGood: false });
    expect(entryActions({ canVoid: true, isAdmin: true, reversed: false, batchId: 'b1' }))
      .toEqual({ reverse: true, deleteForGood: true });
    expect(entryActions({ canVoid: true, isAdmin: true, reversed: true, batchId: 'b1' }))
      .toEqual({ reverse: false, deleteForGood: true });
  });
  it('clears old device-hide keys so those entries are not stuck hidden', () => {
    const store = new Map([
      ['restock.activity-hidden.user-1', '[]'],
      ['restock.activity-hidden.user-1.removed', '[]'],
      ['restock.device', '"dev-1"'],
    ]);
    const storage = {
      get length() { return store.size; },
      key: (i) => [...store.keys()][i],
      removeItem: (key) => { store.delete(key); },
    };
    expect(clearActivityHiddenState(storage).sort()).toEqual([
      'restock.activity-hidden.user-1',
      'restock.activity-hidden.user-1.removed',
    ]);
    expect([...store.keys()]).toEqual(['restock.device']);
  });
  it('reports the 200-count cap and keeps folded groups together when sorting', () => {
    expect(countsCapHit(Array.from({ length: 199 }))).toBe(false);
    expect(countsCapHit(Array.from({ length: 200 }))).toBe(true);
    const grouped = groupActivity(
      [ev(1, 'a', { item: { name: 'Zinc' } }), ev(2, 'a', { item: { name: 'Zinc' } }), ev(3, 'b', { item: { name: 'Airway' } })],
      { key: 'item', dir: 'asc' },
      { item: (e) => e.item?.name },
    );
    expect(grouped.map((g) => g.lines.map((l) => l.id))).toEqual([[3], [1, 2]]);
  });
  it('drops a deleted batch and marks reversed lines before the list reloads', () => {
    const rows = [ev(1, 'a'), ev(2, 'a'), ev(3, 'b')];
    expect(withoutBatch(rows, 'a').map((r) => r.id)).toEqual([3]);
    const marked = markEventsReversed(rows, [1, 2], { note: 'Example' });
    expect(marked[0].void.note).toBe('Example');
    expect(marked[2].void).toBeUndefined();
  });
});
