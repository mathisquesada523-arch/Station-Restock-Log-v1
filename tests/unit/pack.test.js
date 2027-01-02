import { describe, expect, test } from 'vitest';
import { bestStockExample, boxesFromPieces, conversionExample, crewQtyLabel, crewSubmitLabel, deliveryLabel, logsPieces, packSize, piecesFromBoxes, stationUnits, stockLabel, structuredPack } from '../../src/lib/pack.js';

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
  test('conversion example uses the location with the most stock', () => {
    expect(bestStockExample([
      { item_id: 'g', location_name: 'Station 12', on_hand: 0 },
      { item_id: 'g', location_name: 'Station 31', on_hand: 195 },
      { item_id: 'g', location_name: 'Freehold', on_hand: 40 },
    ], 'g')).toEqual({ name: 'Station 31', qty: 195 });
    expect(conversionExample({ name: 'Station 31', qty: 195 }, 100, 'box', 'pieces'))
      .toBe(' Station 31: 195 stays 195 pieces (1 box + 95 pieces).');
    expect(conversionExample({ name: 'Station 31', qty: 195 }, 100, 'box', 'boxes'))
      .toBe(' Station 31: 195 becomes 19,500 pieces (195 boxes).');
  });
  test('partial Freehold stock uses the same pieces hint as stations', () => {
    expect(stockLabel(1200, gloves)).toBe('12 boxes');
    expect(stockLabel(1250, gloves)).toBe('12 boxes + 50 pieces');
  });
});
