import { describe, expect, test } from 'vitest';
import { spareTag, unitCode, unitName } from '../../src/lib/unitNames.js';

describe('spare unit names', () => {
  test('shown the way the owner asked, everything else unchanged', () => {
    expect(['MS124', 'MS313', 'MS422', 'MS352', 'Event 1'].map(unitName))
      .toEqual(['West Spare / MS129', 'Central Spare / MS313', 'Bayshore Spare / MS422', 'MS352', 'Event 1']);
    expect(unitName(undefined)).toBeUndefined();
  });
  test('inside a sentence, and never twice', () => {
    expect(unitName('Crew moved off SO-74 (MS313)')).toBe('Crew moved off SO-74 (Central Spare / MS313)');
    expect(unitName(unitName('MS313'))).toBe('Central Spare / MS313');
  });
  test('a typed name is saved as the number', () => {
    expect(['West Spare / MS129', 'ms129', 'MS124', 'Central Spare / MS313', 'MS352', ''].map(unitCode))
      .toEqual(['MS124', 'MS124', 'MS124', 'MS313', 'MS352', '']);
  });
  test('Spare tag only when the name does not say it', () => {
    expect(spareTag({ label: 'MS313', is_spare: true })).toBe(false);
    expect(spareTag({ label: 'MS214', is_spare: true })).toBe(true);
  });
});
