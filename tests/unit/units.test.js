import { describe, expect, test } from 'vitest';
import { countedIn, unitPlural, unitWord } from '../../src/lib/units.js';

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
});
