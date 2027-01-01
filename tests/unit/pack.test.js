import { describe, expect, test } from 'vitest';
import { boxesFromPieces, logsPieces, packSize, piecesFromBoxes, stockLabel } from '../../src/lib/pack.js';

const gloves = { unit: 'box', units_per_box: 1, pieces_per_unit: 100 };

describe('pack pieces', () => {
  test('empty pack fields keep today\'s counting', () => {
    expect(packSize({ unit: 'box' })).toBeNull();
    expect(stockLabel(3, { unit: 'box' })).toBe('3 boxes');
    expect(logsPieces({ unit: 'box' })).toBe(false);
  });
  test('station screens show partial boxes', () => {
    expect(packSize(gloves)).toBe(100);
    expect(stockLabel(60, gloves)).toBe('about 0.6 boxes (60 pieces)');
    expect(stockLabel(97, gloves)).toBe('about 0.97 boxes (97 pieces)');
    expect(stockLabel(140, gloves)).toBe('1 box + 40');
    expect(stockLabel(200, gloves)).toBe('2 boxes');
    expect(boxesFromPieces(140, gloves)).toEqual({ boxes: 1, loose: 40 });
    expect(piecesFromBoxes(1, 40, gloves)).toBe(140);
  });
});
