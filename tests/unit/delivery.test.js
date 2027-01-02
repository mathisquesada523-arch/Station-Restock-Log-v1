import { describe, expect, test } from 'vitest';
import { deliveryText, deliveryTotal } from '../../src/lib/delivery.js';

describe('delivery case maths', () => {
  test('cases x boxes x each', () => {
    expect(deliveryTotal({ cases: 3, boxesPerCase: 4, eachPerBox: 50 })).toMatchObject({ total: 600, valid: true });
  });
  test('any level can be 1', () => {
    expect(deliveryTotal({ cases: 5, boxesPerCase: 1, eachPerBox: 1 }).total).toBe(5);
    expect(deliveryTotal({ cases: 1, boxesPerCase: 1, eachPerBox: 24 }).total).toBe(24);
    expect(deliveryTotal({ cases: 1, boxesPerCase: 1, eachPerBox: 1 }).total).toBe(1);
  });
  test('typed strings work', () => {
    expect(deliveryTotal({ cases: '2', boxesPerCase: '12', eachPerBox: '144' }).total).toBe(3456);
  });
  test('blank, zero, negative and fractions are refused', () => {
    for (const bad of ['', 0, -1, 1.5, 'x', null]) {
      expect(deliveryTotal({ cases: bad, boxesPerCase: 1, eachPerBox: 1 }).valid).toBe(false);
    }
  });
  test('more than a million in one line is refused', () => {
    const r = deliveryTotal({ cases: 1000, boxesPerCase: 100, eachPerBox: 100 });
    expect(r.valid).toBe(false);
    expect(r.error).toMatch(/most in one line/);
  });
  test('the maths text leaves out levels of 1', () => {
    expect(deliveryText(3, 4, 50)).toBe('3 cases × 4 boxes/case × 50 each/box = 600');
    expect(deliveryText(1, 1, 24)).toBe('1 case × 24 each/box = 24');
    expect(deliveryText(6, 1, 1)).toBe('6 cases = 6');
  });
  test('each items can use cases times per case plus loose', () => {
    expect(deliveryTotal({ cases: 2, boxesPerCase: 50, loose: 0, unit: 'each', byCase: true })).toMatchObject({ total: 100, text: '2 cases × 50 each/case = 100' });
    expect(deliveryTotal({ cases: '2', boxesPerCase: '50', loose: '5', unit: 'each', byCase: true }).text).toBe('2 cases × 50 each/case = 100 + 5 = 105');
    expect(deliveryTotal({ cases: 1, boxesPerCase: 4, loose: 2, unit: 'each', byCase: true }).total).toBe(6);
    expect(deliveryTotal({ cases: 3, boxesPerCase: 1, loose: 0, unit: 'each', byCase: true }).total).toBe(3);
  });
  test('a box or roll item stays in that unit', () => {
    expect(deliveryTotal({ cases: 3, boxesPerCase: 12, eachPerBox: 100, loose: 0, unit: 'box' }))
      .toMatchObject({ total: 36, valid: true });
    expect(deliveryTotal({ cases: 2, boxesPerCase: 10, loose: 1, unit: 'roll' }).total).toBe(21);
    expect(deliveryText(3, 12, 1, 36, { unit: 'box' })).toBe('3 cases × 12 boxes/case = 36 boxes');
  });
});
