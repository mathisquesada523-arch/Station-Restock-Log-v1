import { describe, expect, test } from 'vitest';
import { invoiceRowTotal, matchItem, parseInvoice, packSizeFrom, perBoxFrom, quantityFrom } from '../../src/lib/invoice.js';

const items = [
  { item_id: 'g', item_name: 'XL Nitrile Gloves', aliases: ['NGL-XL', '448812'], pack_note: '100/box' },
  { item_id: 'z', item_name: 'Gauze 4x4', aliases: [], pack_note: null },
  { item_id: 's', item_name: '18 FR Suction Catheter', aliases: [], pack_note: null },
  { item_id: 'b', item_name: 'Adult BVM', aliases: ['bag valve mask adult'], pack_note: '' },
];

describe('invoice matching', () => {
  test('alias code wins', () => {
    expect(matchItem('448812  GLOVE NITRILE XLG  10 BX  $8.99', items)).toMatchObject({ item: { item_id: 'g' }, exact: true });
  });
  test('name inside the line', () => {
    expect(matchItem('Gauze 4x4 sterile 5 cs', items).item.item_id).toBe('z');
  });
  test('longest alias wins', () => {
    expect(matchItem('Bag valve mask adult 2 ea', items).item.item_id).toBe('b');
  });
  test('fuzzy word match is marked not exact', () => {
    expect(matchItem('Nitrile gloves size XL qty 3', items)).toMatchObject({ item: { item_id: 'g' }, exact: false });
  });
  test('unrelated line has no match', () => {
    expect(matchItem('Description  Qty  Price', items)).toBeNull();
  });
});

describe('invoice quantities', () => {
  test('number with unit', () => {
    expect(quantityFrom('10 BX $8.99')).toEqual({ qty: 10, unit: 'box' });
    expect(quantityFrom('2 ea')).toEqual({ qty: 2, unit: 'each' });
  });
  test('qty label and x', () => {
    expect(quantityFrom('qty: 4 12.50')).toEqual({ qty: 4, unit: null });
    expect(quantityFrom('x 6')).toEqual({ qty: 6, unit: null });
  });
  test('box size is not the quantity', () => {
    expect(perBoxFrom('100/box')).toBe(100);
    expect(perBoxFrom('50 per bx')).toBe(50);
    expect(quantityFrom('100/bx 3 BX')).toEqual({ qty: 3, unit: 'box' });
  });
});

describe('parseInvoice', () => {
  test('fills items per box from the pack note, and sizes in names are not quantities', () => {
    const rows = parseInvoice('Description Qty\n448812 GLOVE 10 BX $8.99\nGauze 4x4 5\n18 FR Suction Catheter 2 ea\n', items);
    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({ itemId: null });
    expect(rows[1]).toMatchObject({ itemId: 'g', qty: '10', perBox: '100' });
    expect(rows[2]).toMatchObject({ itemId: 'z', qty: '5', perBox: '1' });
    expect(rows[3]).toMatchObject({ itemId: 's', qty: '2', perBox: '1' });
  });
  test('row totals', () => {
    expect(invoiceRowTotal({ itemId: 'g', qty: '10', perBox: '100' })).toMatchObject({ total: 1000 });
    expect(invoiceRowTotal({ itemId: null, qty: '1', perBox: '1' })).toEqual({ skip: true });
    expect(invoiceRowTotal({ itemId: 'g', qty: '', perBox: '1' }).error).toBeTruthy();
  });
});

describe('pack notes written the app way ("case of 50, box of 10")', () => {
  const kit = [{ item_id: 'k', item_name: 'Test Airway Kit', aliases: ['99901'], pack_note: 'case of 50, box of 10' }];
  test('packSizeFrom reads the box size, or the case size for a line in cases', () => {
    expect(packSizeFrom('case of 50, box of 10', 'box')).toBe(10);
    expect(packSizeFrom('case of 50, box of 10', null)).toBe(10);
    expect(packSizeFrom('case of 50, box of 10', 'case')).toBe(50);
    expect(packSizeFrom('case of 24', 'box')).toBeNull();
    expect(packSizeFrom(null, 'box')).toBeNull();
  });
  test('a pasted line uses the item pack note when the line gives no box size', () => {
    expect(parseInvoice('99901 Test kit 2 BX', kit)[0]).toMatchObject({ itemId: 'k', qty: '2', perBox: '10' });
    expect(parseInvoice('99901 3 CS', kit)[0]).toMatchObject({ qty: '3', perBox: '50' });
    expect(parseInvoice('99901 4 EA', kit)[0]).toMatchObject({ qty: '4', perBox: '1' });
    expect(parseInvoice('99901 2 BX 25/bx', kit)[0]).toMatchObject({ perBox: '25' });
  });
});

describe('invoice lines land in the supply counted unit', () => {
  const gloves = [{ item_id: 'g', item_name: 'XL Nitrile Gloves', aliases: [], pack_note: 'case of 10', unit: 'box' }];
  const gauze = [{ item_id: 'z', item_name: 'Gauze 4x4', aliases: [], pack_note: 'case of 1200, box of 100', unit: 'box' }];
  const eachGloves = [{ item_id: 'g', item_name: 'XL Nitrile Gloves', aliases: [], pack_note: 'case of 10', unit: 'each' }];
  const mystery = [{ item_id: 'g', item_name: 'XL Nitrile Gloves', aliases: [], pack_note: 'blue wrap', unit: 'box' }];

  test('gloves counted in boxes: 3 CS of 10 is 30 boxes', () => {
    const row = parseInvoice('XL Nitrile Gloves 3 CS', gloves)[0];
    expect(row).toMatchObject({ itemId: 'g', qty: '3', perBox: '10', needsManual: false });
    expect(invoiceRowTotal(row)).toMatchObject({ total: 30 });
  });
  test('4x4 counted in boxes: 3 CS of 1200/100 is 36 boxes', () => {
    const row = parseInvoice('Gauze 4x4 3 CS', gauze)[0];
    expect(row).toMatchObject({ itemId: 'z', qty: '3', perBox: '12', needsManual: false });
    expect(invoiceRowTotal(row)).toMatchObject({ total: 36 });
  });
  test('an item counted as each still converts to pieces', () => {
    const row = parseInvoice('XL Nitrile Gloves 3 CS', eachGloves)[0];
    expect(row).toMatchObject({ qty: '3', perBox: '10' });
    expect(invoiceRowTotal(row)).toMatchObject({ total: 30 });
  });
  test('an unreadable pack note is flagged for manual entry', () => {
    const row = parseInvoice('XL Nitrile Gloves 3 CS', mystery)[0];
    expect(row.needsManual).toBe(true);
    expect(invoiceRowTotal(row).error).toMatch(/hand|pack note/i);
  });
});
