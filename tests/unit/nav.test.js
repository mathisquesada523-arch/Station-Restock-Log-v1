import { expect, test } from 'vitest';
import { navGroups } from '../../src/lib/nav.js';

const perms = (...p) => (x) => p.includes(x);
const labels = (g) => ({ crew: g.crew.map((n) => n.label), staff: g.staff.map((n) => n.label) });

test('signed out: only Log supplies', () => {
  expect(labels(navGroups(perms(), false))).toEqual({ crew: ['Log supplies'], staff: [] });
});
test('FTO: crew side only', () => {
  expect(labels(navGroups(perms('stock.read_home'), true))).toEqual({ crew: ['Log supplies', 'My station'], staff: [] });
});
test('supervisor: staff side behind the lock', () => {
  const g = navGroups(perms('stock.read_home', 'stock.read_all', 'logs.read_all', 'walkthrough.write'), true);
  expect(labels(g)).toEqual({ crew: ['Log supplies'], staff: ['Stations', 'Needs', 'Activity'] });
});
test('admin: supplies and PAR too', () => {
  const g = navGroups(perms('stock.read_home', 'stock.read_all', 'logs.read_all', 'walkthrough.write', 'admin.manage'), true);
  expect(g.staff.map((n) => n.label)).toEqual(['Stations', 'Needs', 'Activity', 'People', 'Supplies', 'PAR']);
});
