import { describe, expect, it } from 'vitest';
import { countLines, stationReports } from '../../src/lib/countPrint.js';

const time = '2026-12-18T14:00:00+00:00';
const station = { location_id: 'a', name: 'Station A' };
const item = { location_id: 'a', item_id: 'x', item_name: 'Gauze', last_count_at: time,
  on_hand: 15, par: 10, par_set: true };
const event = { location_id: 'a', item_id: 'x', occurred_at: time, quantity: 3, id: 1 };

describe('station printouts', () => {
  it('uses the latest valid physical count, ignoring later deliveries and reversed counts', () => {
    const lines = countLines([item], [
      { ...event, id: 3, quantity: 0 }, { ...event, id: 2, quantity: 4 }, event,
      { ...event, id: 4, quantity: 2, location_id: 'b' },
    ], [{ corrects_event_id: 3 }], {});
    expect(lines[0]).toMatchObject({ qty: 4, gap: 6 });
    expect(stationReports(lines, [station])[2].sheets[0].rows[0][5]).toBe(6);
  });

  it('keeps zero counts, never guesses missing counts or targets, and omits self-supplied deliveries', () => {
    const lines = countLines([item, { ...item, par_set: false }, { ...item, last_count_at: null }],
      [{ ...event, quantity: 0 }], [], { x: { supply: 'a' } });
    expect(lines.map(r => r.gap)).toEqual([10, null, null]);
    expect(stationReports(lines, [station]).map(r => r.sheets[0].rows.length)).toEqual([3, 1, 0]);
  });

  it('blocks an incomplete ledger instead of printing misleading shortages', () => {
    expect(() => countLines([item], [], [], {})).toThrow(/verify/);
  });
});
