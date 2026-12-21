import { expect, test } from 'vitest';
import { bumpRecents, cartLines, clampQty, matchesSearch, orderItems } from '../../src/lib/usage.js';
import { defaultSource, restockNeeds, transferLines, walkthroughLines } from '../../src/lib/walkthrough.js';

test('restock shows one row per item: asked + the rest of PAR, split again on save', () => {
  const requests = [
    { need_id: 'second', item_id: 'pads', remaining: 1, created_at: '2026-12-20T10:00:00Z' },
    { need_id: 'first', item_id: 'pads', remaining: 2, created_at: '2026-12-19T10:00:00Z' },
    { need_id: 'third', item_id: 'masks', remaining: 5, created_at: '2026-12-19T10:00:00Z' },
  ];
  const stock = [
    { item_id: 'pads', par_set: true, par: 10, on_hand: 3 },
    { item_id: 'masks', par_set: true, par: 10, on_hand: 8 },
    { item_id: 'gloves', par_set: false, par: 0, on_hand: -2 },
  ];
  const rows = restockNeeds(requests, stock);
  expect(rows.map((r) => [r.item_id, r.asked, r.par, r.remaining])).toEqual([['pads', 3, 4, 7], ['masks', 5, 0, 5]]);
  expect(rows[0].asked_at).toBe('2026-12-19T10:00:00Z');
  expect(transferLines(rows.map((row) => ({ ...row, qty: row.remaining })))).toEqual([
    { item_id: 'pads', qty: 2, need_id: 'first', expected_remaining: 2 },
    { item_id: 'pads', qty: 1, need_id: 'second', expected_remaining: 1 },
    { item_id: 'pads', qty: 4, expected_on_hand: 3 },
    { item_id: 'masks', qty: 5, need_id: 'third', expected_remaining: 5 },
  ]);
  // Bringing less fills the oldest request first; the rest stays open.
  expect(transferLines([{ ...rows[0], qty: 2 }])).toEqual([{ item_id: 'pads', qty: 2, need_id: 'first', expected_remaining: 2 }]);
  // Bringing more: the extra goes on the PAR line, or on the last request when there is none.
  expect(transferLines([{ ...rows[0], qty: 9 }]).at(-1)).toEqual({ item_id: 'pads', qty: 6, expected_on_hand: 3 });
  expect(transferLines([{ ...rows[1], qty: 7 }])).toEqual([{ item_id: 'masks', qty: 7, need_id: 'third', expected_remaining: 5 }]);
});

test('restock PAR suggestions keep their category so Restock groups them (not all under Other)', () => {
  const rows = restockNeeds([], [{ item_id: 'pads', item_name: 'Pads', category: 'Trauma', pack_note: 'box of 10', par_set: true, par: 5, on_hand: 1 }]);
  expect(rows[0]).toMatchObject({ category: 'Trauma', pack_note: 'box of 10', remaining: 4 });
});
import { passwordProblem } from '../../src/lib/password.js';

const items = [
  { id: 'a', name: 'Adult NRB', category: 'Airway' },
  { id: 'b', name: 'Gauze 4x4', category: 'Trauma', pack_note: 'box of 50' },
  { id: 'c', name: 'Gloves L', category: 'PPE' },
];

test('clamps quantities', () => {
  expect(clampQty(5)).toBe(5);
  expect(clampQty(-2)).toBe(0);
  expect(clampQty('7')).toBe(7);
  expect(clampQty(500, 100)).toBe(100);
  expect(clampQty('x')).toBe(0);
  expect(clampQty(2.9)).toBe(2);
});

test('recent items come first, most used then most recent', () => {
  let r = bumpRecents([], ['c'], 1);
  r = bumpRecents(r, ['b'], 2);
  r = bumpRecents(r, ['c'], 3);
  const { recent, rest } = orderItems(items, r);
  expect(recent.map((i) => i.id)).toEqual(['c', 'b']);
  expect(rest.map((i) => i.id)).toEqual(['a']);
});

test('recents for removed items are ignored, and the list is capped', () => {
  const { recent } = orderItems(items, [{ id: 'gone', n: 9, last: 9 }, { id: 'a', n: 1, last: 1 }], 1);
  expect(recent.map((i) => i.id)).toEqual(['a']);
});

test('search matches every word across name, category and pack note', () => {
  expect(matchesSearch(items[1], 'gauze box')).toBe(true);
  expect(matchesSearch(items[1], 'trauma 4x4')).toBe(true);
  expect(matchesSearch(items[1], 'gloves')).toBe(false);
  expect(matchesSearch(items[1], '  ')).toBe(true);
});

test('cart lines skip zero quantities', () => {
  expect(cartLines({ a: 2, b: 0, c: 1 })).toEqual([{ item_id: 'a', qty: 2 }, { item_id: 'c', qty: 1 }]);
});

test('walkthrough lines skip blanks and keep 0 (clears a need / counts empty)', () => {
  expect(walkthroughLines({
    a: { count: 0 },
    b: { count: null, need: 4 },
    c: {},
    d: { count: 3, expiry: '2027-01-31', need: 0, source: 'computed_from_par' },
  })).toEqual([
    { item_id: 'a', count: 0 },
    { item_id: 'b', need: 4, source: 'entered' },
    { item_id: 'd', count: 3, expiry: '2027-01-31', need: 0, source: 'computed_from_par' },
  ]);
});

test('restock source: sub from its main, main from the hub', () => {
  const locs = [{ location_id: 'hub', type: 'hub' }, { location_id: 'm', type: 'main' }];
  expect(defaultSource({ type: 'sub', parent_location_id: 'm' }, locs)).toBe('m');
  expect(defaultSource({ type: 'main' }, locs)).toBe('hub');
  expect(defaultSource({ type: 'hub' }, locs)).toBe(null);
  expect(defaultSource(undefined, locs)).toBe(null);
});

test('transfer lines: partial fills keep the need id, zero lines are left open', () => {
  expect(transferLines([
    { item_id: 'a', qty: 6, need_id: 'n1' },
    { item_id: 'b', qty: 0, need_id: 'n2' },
    { item_id: 'c', qty: 2 },
  ])).toEqual([{ item_id: 'a', qty: 6, need_id: 'n1' }, { item_id: 'c', qty: 2 }]);
});

test('password rules', () => {
  expect(passwordProblem('short', 'short')).toMatch(/at least/);
  expect(passwordProblem('longenough1', 'longenough2')).toMatch(/match/);
  expect(passwordProblem('longenough1', 'longenough1')).toBe(null);
});
