import { describe, expect, test } from 'vitest';
import { boxesFromPieces, crewQtyLabel, crewSubmitLabel, deliveryLabel, logsPieces, packSize, piecesFromBoxes, stationUnits, stockLabel, structuredPack } from '../../src/lib/pack.js';

const gloves = { unit: 'box', units_per_box: 1, pieces_per_unit: 100 };

describe('pack pieces', () => {
  test('empty pack fields keep today\'s counting', () => {
    expect(packSize({ unit: 'box' })).toBeNull();
    expect(stockLabel(3, { unit: 'box' })).toBe('3 boxes');
    expect(logsPieces({ unit: 'box' })).toBe(false);
  });
  test('station screens show partial boxes', () => {
    expect(packSize(gloves)).toBe(100);
    expect(stockLabel(60, gloves)).toBe('60 pieces');
    expect(stockLabel(97, gloves)).toBe('97 pieces (just under 1 box)');
    expect(stockLabel(140, gloves)).toBe('1 box + 40 pieces');
    expect(stockLabel(1195, { unit: 'box', units_per_box: 12, pieces_per_unit: 100 })).toBe('1,195 pieces (just under 1 box)');
    expect(deliveryLabel(1205, { unit: 'box', units_per_box: 12, pieces_per_unit: 100 })).toBe('2 boxes');
    expect(stationUnits(1200, { unit: 'box', units_per_box: 12, pieces_per_unit: 100 })).toBe(1);
    expect(stationUnits(4, { unit: 'box' })).toBe(4);
    expect(structuredPack({ unit: 'box', units_per_box: 12, pieces_per_unit: 100 })).toBe('12 units per box, 100 per unit');
    const packed = { id: 'p', unit: 'box', logs_pieces: true };
    expect(crewQtyLabel(5, packed, 'piece')).toBe('5 pieces');
    expect(crewSubmitLabel([{ item_id: 'p', qty: 5 }], new Map([['p', packed]]), { p: 'piece' })).toBe('Submit 5 pieces');
    expect(crewSubmitLabel([{ item_id: 'e', qty: 5 }], new Map([['e', { unit: 'each' }]]), {})).toBe('Submit 5 items');
    expect(stockLabel(200, gloves)).toBe('2 boxes');
    expect(boxesFromPieces(140, gloves)).toEqual({ boxes: 1, loose: 40 });
    expect(piecesFromBoxes(1, 40, gloves)).toBe(140);
  });
});
