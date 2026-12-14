import { describe, expect, it } from 'vitest';
import { cleanBadge, cleanPin, isValidBadge, newPinProblem } from '../../src/lib/badge.js';

describe('personal 4-digit PIN', () => {
  it('keeps only up to 4 digits', () => {
    expect(cleanPin('12a3 45')).toBe('1234');
    expect(cleanPin(null)).toBe('');
  });
  it('needs exactly 4 digits typed twice the same', () => {
    expect(newPinProblem('123', '123')).toMatch(/4 digits/);
    expect(newPinProblem('12345', '12345')).toMatch(/4 digits/);
    expect(newPinProblem('1234', '1235')).toMatch(/do not match/);
    expect(newPinProblem('0420', '0420')).toBeNull();
  });
});

describe('badge sign-in helpers', () => {
  it('accepts 70001 to 70999', () => {
    expect(isValidBadge('70001')).toBe(true);
    expect(isValidBadge('70019')).toBe(true);
    expect(isValidBadge('70999')).toBe(true);
  });

  it('rejects anything else', () => {
    for (const b of ['', '7001', '700190', '71001', '69999', 'abcde', '70 19', null, undefined]) {
      expect(isValidBadge(b)).toBe(false);
    }
  });

  it('cleans typed input to at most 5 digits', () => {
    expect(cleanBadge(' 70-019 ')).toBe('70019');
    expect(cleanBadge('7001999')).toBe('70019');
    expect(cleanBadge(null)).toBe('');
  });
});
