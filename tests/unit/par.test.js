import { describe, expect, test } from 'vitest';
import { combinedStationPar, defaultPar, packedParChanges, parChanges, parEditUnits, parHasLoosePieces, parStorePieces, parseParInput } from '../../src/lib/par.js';
import { stockLabel } from '../../src/lib/pack.js';

describe('PAR editor', () => {
  test('Freehold fallback adds station targets and respects explicit zero', () => {
    const item = { id: 'gauze', par_per_ambulance: 4, main_station_buffer: 2 };
    const locations = [
      { id: 'main', type: 'main', ambulance_count: 2 },
      { id: 'sub', type: 'sub', ambulance_count: 1 },
      { id: 'hub', type: 'hub', ambulance_count: 0 },
    ];
    expect(combinedStationPar([item], locations, [
      { location_id: 'sub', item_id: 'gauze', par: 0 },
      { location_id: 'hub', item_id: 'gauze', par: 500 },
    ])).toEqual({ gauze: 10 });
  });
  test('default PAR follows the database rule', () => {
    const item = { par_per_ambulance: 1.5, main_station_buffer: 4 };
    expect(defaultPar(item, { type: 'sub', ambulance_count: 2 })).toBe(3);
    expect(defaultPar(item, { type: 'main', ambulance_count: 1 })).toBe(6);
    expect(defaultPar(item, { type: 'hub', ambulance_count: 0 })).toBeNull();
  });
  test('typed values', () => {
    expect(parseParInput('')).toEqual({ ok: true, value: null });
    expect(parseParInput(' 12 ')).toEqual({ ok: true, value: 12 });
    expect(parseParInput('0')).toEqual({ ok: true, value: 0 });
    expect(parseParInput('-1').ok).toBe(false);
    expect(parseParInput('2.5').ok).toBe(false);
    expect(parseParInput('100001').ok).toBe(false);
  });
  test('only real changes are sent; clearing sends null', () => {
    const original = { a: 5, b: null, c: 3 };
    const edited = { a: '5', b: '7', c: '', d: 'x' };
    expect(parChanges(original, edited)).toEqual({
      lines: [{ item_id: 'b', par: 7 }, { item_id: 'c', par: null }],
      invalid: ['d'],
    });
  });
  test('packed PAR overrides stay pieces in totals and boxes in the editor', () => {
    const item = { id: 'gauze', unit: 'box', units_per_box: 100, par_per_ambulance: 1, main_station_buffer: 0 };
    const locations = [
      { id: 'main', type: 'main', ambulance_count: 2 },
      { id: 'hub', type: 'hub', ambulance_count: 0 },
    ];
    expect(parEditUnits(200, item)).toBe(2);
    expect(parStorePieces(2, item)).toBe(200);
    expect(parStorePieces(defaultPar(item, locations[0]), item)).toBe(200);
    expect(combinedStationPar([item], locations, [
      { location_id: 'main', item_id: 'gauze', par: 200 },
    ])).toEqual({ gauze: 200 });
    expect(stockLabel(200, item)).toBe('2 boxes');
    expect(parChanges({ gauze: 2 }, { gauze: '3' })).toEqual({
      lines: [{ item_id: 'gauze', par: 3 }],
      invalid: [],
    });
    expect(parStorePieces(3, item)).toBe(300);
  });
  test('a leftover piece PAR is not treated as an unchanged whole box', () => {
    const item = { id: 'gauze', unit: 'box', units_per_box: 100 };
    expect(parEditUnits(150, item)).toBe(1);
    expect(parHasLoosePieces(150, item)).toBe(true);
    expect(stockLabel(150, item)).toBe('1 box + 50 pieces');
    expect(packedParChanges({ gauze: 150 }, { gauze: '1' }, [item])).toEqual({
      lines: [{ item_id: 'gauze', par: 1 }],
      invalid: [],
    });
    expect(packedParChanges({ gauze: 200 }, { gauze: '2' }, [item])).toEqual({ lines: [], invalid: [] });
  });
});
