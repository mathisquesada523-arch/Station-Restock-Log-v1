import { expect, test } from 'vitest';
import { landingRoute, navGroups } from '../../src/lib/nav.js';

const perms = (...p) => (x) => p.includes(x);
const labels = (g) => ({ crew: g.crew.map((n) => n.label), fto: g.fto.map((n) => n.label), staff: g.staff.map((n) => n.label), admin: g.admin.map((n) => n.label) });

test('signed out: only Log supplies', () => {
  expect(labels(navGroups(perms(), false))).toEqual({ crew: ['Rig check', 'Log supplies', 'EOM'], fto: [], staff: [], admin: [] });
});
test('landing opens a working screen for the current permissions', () => {
  expect(landingRoute(perms('stock.read_all'), false)).toBe('/log');
  expect(landingRoute(perms('stock.read_home'), true)).toBe('/stock');
  expect(landingRoute(perms('stock.read_all', 'walkthrough.write'), true)).toBe('/needs');
  expect(landingRoute(perms('stock.read_all'), true)).toBe('/stations');
  expect(landingRoute(perms(), true)).toBe('/log');
});
test('FTO: crew side only', () => {
  expect(labels(navGroups(perms('stock.read_home'), true))).toEqual({ crew: ['Rig check', 'Log supplies', 'EOM'], fto: ['My station'], staff: [], admin: [] });
});
test('FTO with report.submit: Station report, landing there', () => {
  const p = perms('stock.read_home', 'report.submit');
  expect(labels(navGroups(p, true))).toEqual({ crew: ['Rig check', 'Log supplies', 'EOM'], fto: ['My station', 'Station report'], staff: [], admin: [] });
  expect(landingRoute(p, true)).toBe('/report');
});
test('supervisor: staff side behind the lock', () => {
  const g = navGroups(perms('stock.read_home', 'stock.read_all', 'logs.read_all', 'walkthrough.write'), true);
  expect(labels(g)).toEqual({ crew: ['Rig check', 'Log supplies', 'EOM'], fto: [], staff: ['Needs', 'Stations', 'Oxygen', 'Activity'], admin: [] });
});
test('admin: PAR lives inside Supplies without a separate tab', () => {
  const g = navGroups(perms('stock.read_home', 'stock.read_all', 'logs.read_all', 'walkthrough.write', 'admin.manage'), true);
  expect(g.staff.map((n) => n.label)).toEqual(['Needs', 'Stations', 'Oxygen', 'Activity']);
  expect(g.admin.map((n) => n.label)).toEqual(['People', 'Supplies']);
  expect(navGroups(perms('stock.read_all', 'logs.read_all', 'admin.manage'), true, 'admin').staff.map((n) => n.label)).toEqual(['Needs', 'Stations', 'Oxygen', 'VPM', 'Activity']);
});
