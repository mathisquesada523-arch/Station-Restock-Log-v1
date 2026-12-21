import { expect, test } from 'vitest';
import { landingRoute, navGroups } from '../../src/lib/nav.js';

const perms = (...p) => (x) => p.includes(x);
const labels = (g) => ({ crew: g.crew.map((n) => n.label), staff: g.staff.map((n) => n.label) });

test('signed out: only Log supplies', () => {
  expect(labels(navGroups(perms(), false))).toEqual({ crew: ['Log supplies', 'Rig check', 'EOM'], staff: [] });
});
test('landing opens a working screen for the current permissions', () => {
  expect(landingRoute(perms('stock.read_all'), false)).toBe('/log');
  expect(landingRoute(perms('stock.read_home'), true)).toBe('/stock');
  expect(landingRoute(perms('stock.read_all', 'walkthrough.write'), true)).toBe('/needs');
  expect(landingRoute(perms('stock.read_all'), true)).toBe('/stations');
  expect(landingRoute(perms(), true)).toBe('/log');
});
test('FTO: crew side only', () => {
  expect(labels(navGroups(perms('stock.read_home'), true))).toEqual({ crew: ['Log supplies', 'Rig check', 'EOM', 'My station'], staff: [] });
});
test('FTO with report.submit: Station report, landing there', () => {
  const p = perms('stock.read_home', 'report.submit');
  expect(labels(navGroups(p, true))).toEqual({ crew: ['Log supplies', 'Rig check', 'EOM', 'My station', 'Station report'], staff: [] });
  expect(landingRoute(p, true)).toBe('/report');
});
test('supervisor: staff side behind the lock', () => {
  const g = navGroups(perms('stock.read_home', 'stock.read_all', 'logs.read_all', 'walkthrough.write'), true);
  expect(labels(g)).toEqual({ crew: ['Log supplies', 'Rig check', 'EOM'], staff: ['Stations', 'Needs', 'Oxygen', 'Activity'] });
});
test('admin: PAR lives inside Supplies without a separate tab', () => {
  const g = navGroups(perms('stock.read_home', 'stock.read_all', 'logs.read_all', 'walkthrough.write', 'admin.manage'), true);
  expect(g.staff.map((n) => n.label)).toEqual(['Stations', 'Needs', 'Oxygen', 'Activity', 'People', 'Supplies']);
});
