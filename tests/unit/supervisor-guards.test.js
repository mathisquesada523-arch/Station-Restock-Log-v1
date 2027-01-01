import { expect, test } from 'vitest';
import { countCovered, coverage, reportRows } from '../../src/lib/ftoReport.js';
import { loadNeeds } from '../../src/lib/needs.js';
import { recentEntries, recentEntriesOrFallback, groupEntries } from '../../src/lib/activity.js';

test('empty tanks trigger the same supervisor warning even when the full count is ordinary', () => {
  const lookup = new Map([['s|d', { on_hand: 3, par_set: true, par: 8 }]]);
  const report = { location_id: 's', lines: [{ item_id: 'd', count: 2, empty: 999 }, { item_id: 'd', empty: 0 }] };
  expect(reportRows(report, lookup).map(x => x.off)).toEqual([true, false]);
});

test('extras and half-filled tanks cannot stand in for required items', () => {
  const required = [{ id: 'd' }, { id: 'a' }];
  const entries = { extra: { count: 1 }, d: { empty: 0 } };
  const check = () => countCovered(required, new Set(['d']), entries);
  expect(check()).toBe(0);
  entries.d.count = 0;
  expect(check()).toBe(1);
  entries.a = { count: 1 };
  expect(check()).toBe(2);
  expect(coverage({ lines: [{ covered: false }, { covered: true }] })).toBe(1);
  expect(coverage({ lines: [{ count: 1 }] })).toBeNull();
});

test('Needs refreshes oxygen and does not treat failures as zero', async () => {
  let empties = 3;
  const rpc = async name => name === 'oxygen_status' ? [{ empties }] : [];
  expect((await loadNeeds(rpc)).oxygen[0].empties).toBe(3);
  empties = 0;
  expect((await loadNeeds(rpc)).oxygen[0].empties).toBe(0);
  await expect(loadNeeds(async name => {
    if (name === 'oxygen_status') throw Error('offline');
    return [];
  })).rejects.toThrow('offline');
});

test('Activity completes a batch split at 500, including multiple pages, without duplicates', async () => {
  const data = Array.from({ length: 1010 }, (_, id) => ({ id, batch_id: id < 490 ? 'a' : id < 1005 ? 'b' : 'c' }));
  const rows = await recentEntries(async (batch, offset, size) =>
    data.filter(x => !batch || x.batch_id === batch).slice(offset, offset + size));
  expect(groupEntries(rows).map(g => g.lines.length)).toEqual([490, 515]);
  expect(new Set(rows.map(x => x.id)).size).toBe(1005);
});

test('Activity fallback for a missing pack column finishes when the first page is full', async () => {
  const data = Array.from({ length: 510 }, (_, id) => ({ id, batch_id: 'same' }));
  let calls = 0;
  const rows = await recentEntriesOrFallback(
    async () => {
      calls += 1;
      throw new Error('column stock_events.pack_size_at_event does not exist');
    },
    async (batch, offset, size) => {
      calls += 1;
      if (calls > 8) throw new Error('pager did not stop');
      return data.filter((row) => !batch || row.batch_id === batch).slice(offset, offset + size);
    },
  );
  expect(rows).toHaveLength(510);
  expect(calls).toBe(4);
});
