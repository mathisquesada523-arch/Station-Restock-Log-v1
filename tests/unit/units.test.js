import { describe, expect, test } from 'vitest';
import { bulkCountedAsEach, countedIn, qtyLabel, qtyTimes, unitPlural, unitWord } from '../../src/lib/units.js';

describe('item units', () => {
  test('plurals', () => {
    expect(unitPlural('roll')).toBe('rolls');
    expect(unitPlural('box')).toBe('boxes');
    expect(unitPlural('Pack')).toBe('packs');
    expect(unitPlural('each')).toBe('each');
  });
  test('words and notes', () => {
    expect(unitWord('roll', 1)).toBe('roll');
    expect(unitWord('roll', 3)).toBe('rolls');
    expect(unitWord('each', 3)).toBe('');
    expect(countedIn('roll')).toBe('Counted in rolls');
    expect(countedIn('each')).toBeNull();
    expect(countedIn(null)).toBeNull();
  });
  test('quantity labels stay compact and skip each', () => {
    expect(qtyLabel(1, 'box')).toBe('1 box');
    expect(qtyLabel(2, 'roll')).toBe('2 rolls');
    expect(qtyLabel(3, 'each')).toBe('3');
    expect(qtyTimes(1, 'box')).toBe('× 1 box');
    expect(qtyTimes(4, 'each')).toBe('× 4');
  });
  test('bulk items still counted as each', () => {
    expect(bulkCountedAsEach({ name: 'XL Nitrile Gloves', unit: 'each' })).toBe(true);
    expect(bulkCountedAsEach({ name: 'XL Nitrile Gloves', unit: 'box' })).toBe(false);
    expect(bulkCountedAsEach({ name: 'Adult BVM', unit: 'each', pack_note: 'case of 6' })).toBe(true);
    expect(bulkCountedAsEach({ name: 'Adult BVM', unit: 'each' })).toBe(false);
  });
});
