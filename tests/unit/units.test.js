import { describe, expect, test } from 'vitest';
import { UNIT_CHOICES, bulkCountedAsEach, countedIn, qtyLabel, qtyTimes, unitPlural, unitSelectOptions, unitSelectValue, unitWord } from '../../src/lib/units.js';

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
  test('unit select keeps a custom or retired unit', () => {
    expect(UNIT_CHOICES).toEqual(['each', 'box', 'roll', 'bag', 'pack', 'bottle', 'kit', 'tank']);
    expect(UNIT_CHOICES).not.toContain('case');
    expect(unitSelectOptions('case')).toEqual([...UNIT_CHOICES, 'case']);
    expect(unitSelectValue('case')).toBe('case');
    expect(unitSelectOptions('sleeve')).toEqual([...UNIT_CHOICES, 'sleeve']);
    expect(unitSelectValue('Box')).toBe('box');
    expect(unitSelectOptions('box')).toEqual(UNIT_CHOICES);
  });
  test('bulk items still counted as each', () => {
    expect(bulkCountedAsEach({ name: 'XL Nitrile Gloves', unit: 'each' })).toBe(true);
    expect(bulkCountedAsEach({ name: 'XL Nitrile Gloves', unit: 'box' })).toBe(false);
    expect(bulkCountedAsEach({ name: 'Adult BVM', unit: 'each', pack_note: 'case of 6' })).toBe(true);
    expect(bulkCountedAsEach({ name: 'Adult BVM', unit: 'each' })).toBe(false);
  });
});
