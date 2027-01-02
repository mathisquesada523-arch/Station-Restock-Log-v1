import { describe, expect, it } from 'vitest';
import { countBoxes } from '../../src/lib/countBoxes.js';

describe('box counts', () => {
  it('converts inner units to individual items and adds loose items', () => {
    expect(countBoxes({ boxes: '2', unitsPerBox: '4', itemsPerUnit: '10', loose: '3' }))
      .toEqual({ total: 83 });
    expect(countBoxes({ boxes: '2', unitsPerBox: '4', itemsPerUnit: '0', loose: '3' }).error).toBeTruthy();
  });
  it.each([
    ['3', '100', '12', 312],
    ['0', '100', '12', 12],
    ['0', '1', '0', 0],
    ['1000', '100', '0', 100000],
  ])('counts %s boxes at %s plus %s loose', (boxes, unitsPerBox, loose, total) => {
    expect(countBoxes({ boxes, unitsPerBox, loose })).toEqual({ total });
  });

  it.each([
    ['', '10', '0'], ['1', '0', '0'], ['1.5', '10', '0'],
    ['1', '10', '-1'], ['1000', '100', '1'], ['1e2', '10', '0'],
  ])('rejects invalid inputs %s, %s, %s', (boxes, unitsPerBox, loose) => {
    expect(countBoxes({ boxes, unitsPerBox, loose }).error).toBeTruthy();
  });

  it('keeps a box or roll count in that unit and never multiplies down to pieces', () => {
    expect(countBoxes({ boxes: '3', unitsPerBox: '12', itemsPerUnit: '100', loose: '0', unit: 'box' }))
      .toEqual({ total: 36 });
    expect(countBoxes({ boxes: '2', unitsPerBox: '10', loose: '1', unit: 'roll' }))
      .toEqual({ total: 21 });
  });
});
