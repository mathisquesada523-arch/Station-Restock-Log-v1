import { describe, expect, it } from 'vitest';
import { groupEntries } from '../../src/lib/activity.js';

const ev = (id, batch_id) => ({ id, batch_id });

describe('groupEntries', () => {
  it('groups 4+ lines of one entry, keeps small entries as single rows', () => {
    const rows = [ev(1, 'a'), ev(2, 'a'), ev(3, 'a'), ev(4, 'a'), ev(5, 'b'), ev(6, 'b'), ev(7, null), ev(8, null)];
    const out = groupEntries(rows);
    expect(out.map((g) => g.lines.length)).toEqual([4, 1, 1, 1, 1]);
    expect(out[0].key).toBe('batch-a');
  });
  it('does not merge lines without an entry id or split by other entries', () => {
    const out = groupEntries([ev(1, 'a'), ev(2, 'a'), ev(3, 'b'), ev(4, 'a'), ev(5, 'a')], 2);
    expect(out.map((g) => g.lines.map((l) => l.id))).toEqual([[1, 2], [3], [4, 5]]);
  });
});
