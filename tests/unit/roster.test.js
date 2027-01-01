import { expect, test } from 'vitest';
import { badgeFormatOk, badgeFormatRequired, parseRosterCsv, toImportRows } from '../../src/lib/roster.js';

test('reads a normal file with quotes and blank lines', () => {
  const csv = 'badge,name,role,email,home_station\n70001,"Smith, Jane",emt,,\n\n70002,Sam Lee,FTO,Sam.Lee@Agency.org,32\n';
  const r = parseRosterCsv(csv);
  expect(r.ok).toBe(true);
  expect(r.rows).toHaveLength(2);
  expect(r.rows[0]).toMatchObject({ badge: '70001', name: 'Smith, Jane', role: 'emt', email: '' });
  expect(r.rows[1]).toMatchObject({ role: 'fto', email: 'sam.lee@agency.org', home_station: '32' });
});

test('accepts friendly header names and a BOM', () => {
  const r = parseRosterCsv('﻿Badge Number,Full Name,Role,E-mail,Home Station\n70003,Ann,emt,,\n');
  expect(r.ok).toBe(true);
  expect(r.rows[0]).toMatchObject({ badge: '70003', name: 'Ann' });
});

test('flags duplicate badges and a supervisor without email', () => {
  const r = parseRosterCsv('badge,name,role,email\n70001,A,emt,\n70001,B,emt,\n70009,C,supervisor,\n');
  expect(r.ok).toBe(false);
  expect(r.rows[1].problems.join()).toMatch(/twice/);
  expect(r.rows[2].problems.join()).toMatch(/Email is required/);
});

test('flags a bad role, bad email and missing columns', () => {
  const r = parseRosterCsv('badge,name,role,email\n70001,A,chief,x@\n');
  expect(r.rows[0].problems).toEqual(expect.arrayContaining(['Role must be emt, fto, supervisor or admin', 'Email looks wrong']));
  expect(parseRosterCsv('name\nA\n').fileErrors).toContain('The file needs a "badge" column.');
  expect(parseRosterCsv('').ok).toBe(false);
});

test('role defaults to emt; import rows use nulls for blanks', () => {
  const r = parseRosterCsv('badge,name\n70001,A\n');
  expect(r.rows[0].role).toBe('emt');
  expect(toImportRows(r.rows)).toEqual([{ badge: '70001', name: 'A', role: 'emt', email: null, home_station: null }]);
});

test('CSV badge format matches the People editor', () => {
  for (const badge of ['123', '71001', '70abc', '700000']) {
    expect(parseRosterCsv('badge,name\n' + badge + ',Person').ok).toBe(false);
  }
});

test('People editor checks badge format only for a new person or a changed badge', () => {
  expect(badgeFormatOk('70001')).toBe(true);
  expect(badgeFormatOk('123')).toBe(false);
  expect(badgeFormatRequired({ badge: '' })).toBe(true);
  expect(badgeFormatRequired({ id: 'p1', badge: '123', originalBadge: '123' })).toBe(false);
  expect(badgeFormatRequired({ id: 'p1', badge: '70001', originalBadge: '123' })).toBe(true);
  expect(badgeFormatRequired({ id: 'p1', badge: '70002', originalBadge: '70001' })).toBe(true);
});

test('rejects the retired Director role during CSV validation', () => {
  const result = parseRosterCsv('badge,name,role,email\n70001,A,director,a@example.org\n');
  expect(result.ok).toBe(false);
  expect(result.rows[0].problems).toContain('Role must be emt, fto, supervisor or admin');
});
