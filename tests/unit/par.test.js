import { describe, expect, test } from 'vitest';
import { defaultPar, parChanges, parseParInput } from '../../src/lib/par.js';

describe('PAR editor', () => {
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
});
