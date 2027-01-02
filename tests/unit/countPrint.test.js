import { describe, expect, it } from 'vitest';
import { blankCountPairs, countLines, stationReports } from '../../src/lib/countPrint.js';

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
    expect(stationReports(lines, [station])[2].sheets[0].rows[0][5]).toBe('6');
  });

  it('keeps zero counts, never guesses missing counts or targets, and omits self-supplied deliveries', () => {
    const lines = countLines([item, { ...item, par_set: false }, { ...item, last_count_at: null }],
      [{ ...event, quantity: 0 }], [], { x: { supply: 'a' } });
    expect(lines.map(r => r.gap)).toEqual([10, null, null]);
    expect(stationReports(lines, [station]).map(r => r.sheets[0].rows.length)).toEqual([3, 1, 0, 3]);
  });

  it('blocks an incomplete ledger instead of printing misleading shortages', () => {
    expect(() => countLines([item], [], [], {})).toThrow(/verify/);
  });

  it('keeps Restock needed as Below PAR minus items this station supplies itself', () => {
    const local = { ...item, item_id: 'local', item_name: 'Local kit' };
    const remote = { ...item, item_id: 'remote', item_name: 'Remote gauze' };
    const lines = countLines(
      [local, remote],
      [{ ...event, item_id: 'local', quantity: 2 }, { ...event, item_id: 'remote', quantity: 2, id: 2 }],
      [],
      { local: { supply: 'a' } },
    );
    const reports = stationReports(lines, [station]);
    expect(reports.map(r => r.name)).toEqual(['Latest counts', 'Below PAR', 'Restock needed', 'Blank for count']);
    expect(reports[1].sheets[0].rows.map(r => r[0])).toEqual(['Local kit', 'Remote gauze']);
    expect(reports[2].sheets[0].rows.map(r => r[0])).toEqual(['Remote gauze']);
    expect(reports[2].columns.at(-1)).toBe('Packed');
    expect(reports[1].columns.at(-1)).toBe('Counted by');
  });

  it('lists every supply on a blank count sheet, grouped like the count page, with an empty count box', () => {
    const trauma = { ...item, item_id: 't', item_name: '10x10 gauze', category: 'Trauma', pack_note: 'box of 10' };
    const airway = { ...item, item_id: 'a1', item_name: '100 MM OPA', category: 'Airway', pack_note: '', par_set: false, last_count_at: null };
    const laterAirway = { ...item, item_id: 'a2', item_name: '14 NPA', category: 'Airway', par: 4, last_count_at: null };
    const atPar = { ...item, item_id: 'ok', item_name: 'Gloves', category: 'Medical PPE/Etc.', last_count_at: time };
    const lines = countLines(
      [trauma, airway, laterAirway, atPar],
      [
        { ...event, item_id: 't', quantity: 2 },
        { ...event, item_id: 'ok', quantity: 10, id: 2 },
      ],
      [],
      {},
    );
    const blank = stationReports(lines, [station]).find(r => r.name === 'Blank for count');
    expect(blank.blankHeader).toBe(true);
    expect(blank.writeIn).toBe(true);
    expect(blank.twoColumn).toBe(true);
    expect(blank.columns).toEqual(['Supply', 'PAR', 'Count']);
    expect(blank.sheets[0].notes).toBe(true);
    expect(blank.sheets[0].note).toBe('Write the count beside each supply.');
    expect(blank.sheets[0].groups.map(g => g.name)).toEqual(['Airway', 'Trauma', 'Medical PPE/Etc.']);
    expect(blank.sheets[0].groups[0].rows.map(r => r[0])).toEqual(['14 NPA', '100 MM OPA']);
    expect(blank.sheets[0].rows).toHaveLength(4);
    expect(blank.sheets[0].rows.every(r => r[2] === '')).toBe(true);
    expect(blank.sheets[0].rows.find(r => r[0] === '100 MM OPA')[1]).toBe('—');
    expect(blank.sheets[0].rows.find(r => r[0] === 'Gloves')[1]).toBe('10');
    expect(blank.sheets[0].rows.find(r => r[0] === '10x10 gauze')).toEqual(['10x10 gauze', '10', '']);
    expect(JSON.stringify(blank.sheets[0].rows)).not.toMatch(/box of 10/);
    const pairs = blankCountPairs(blank.sheets[0].groups);
    expect(pairs[0]).toEqual({ type: 'cat', name: 'Airway' });
    expect(pairs[1].left[0]).toBe('14 NPA');
    expect(pairs[1].right[0]).toBe('100 MM OPA');
    const down = blankCountPairs([{ name: 'Airway', rows: [['A'], ['B'], ['C'], ['D'], ['E']] }]);
    expect(down.filter(entry => entry.type === 'pair').map(entry => [entry.left[0], entry.right?.[0] || null]))
      .toEqual([['A', 'D'], ['B', 'E'], ['C', null]]);
  });
});
