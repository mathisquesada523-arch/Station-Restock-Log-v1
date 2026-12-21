import { expect, test } from 'vitest';
import { outOfRange, rigForm, rigIssue, rigPayload, unitAllowed, unitGroups, vehicleGroups } from '../../src/lib/rigcheck.js';

const v = { id: 'a', label: 'SO-50', info: { type: 'Ambulance' } };
const gas = { id: 'b', label: 'SO-80', info: { type: 'Ambulance', fuel: 'Gas', meter: false } };
const qrv = { id: 'c', label: 'SO-21', info: { type: 'QRV', fuel: 'Gas', meter: false } };
const suvGood = { miles: '30000', ewd: true, fuel: true, damage: false, equipment: true, o2_jump: '1500', meds: true };
const good = {
  miles: '20000', hours: '1000', ewd: true, fuel: true, def: true, damage: false, radios: true, radio_ids: '324A',
  unitized: true, aed_pads: true, suction: true, lifting: true, glucose1: '95', glucose2: '240',
  o2_main: '2000', o2_jump: '1800', o2_stretcher: '1900', spares: true, meds: true, cabinet: true,
};

test('glucometer ranges are the owner ranges', () => {
  expect(outOfRange('glucose1', '86')).toBe(true);
  expect(outOfRange('glucose1', '87')).toBe(false);
  expect(outOfRange('glucose1', '109')).toBe(false);
  expect(outOfRange('glucose2', '214')).toBe(true);
  expect(outOfRange('glucose2', '269')).toBe(false);
  expect(outOfRange('glucose2', '')).toBe(false);
});

test('rigIssue finds the first missing answer', () => {
  expect(rigIssue(null, '', good).field).toBe('vehicle');
  expect(rigIssue(v, '', good).field).toBe('unit');
  expect(rigIssue(v, 'MS311', good)).toBeNull();
  expect(rigIssue(v, 'MS311', { ...good, hours: '' }).field).toBe('hours');
  expect(rigIssue(v, 'MS311', { ...good, meds: false })).toEqual({ field: 'missing-meds', message: 'Medications in date: say what is wrong or missing.' });
  expect(rigIssue(v, 'MS311', { ...good, damage: true }).message).toBe('Any new damage: describe the new damage and where it is.');
  expect(rigIssue(v, 'MS311', { ...good, damage: true, missing: { damage: 'Dent' } })).toBeNull();
  expect(rigIssue(v, 'MS311', { ...good, radio_ids: ' ' }).field).toBe('radio_ids');
  expect(rigIssue(v, 'MS311', { ...good, glucose1: '120' }).message).toBe('Glucometer control 1 must be 87 to 109.');
  // Gas, no hour meter: DEF and hours not asked.
  const { def, hours, ...rest } = good;
  void def; void hours;
  expect(rigIssue(gas, 'MS311', rest)).toBeNull();
  expect(rigIssue(v, 'MS311', rest).field).toBe('hours');
});

test('rigPayload sends numbers and only needed notes', () => {
  const p = rigPayload(gas, { ...good, meds: false, missing: { meds: ' Narcan ', ewd: 'ignored' }, concerns: '  ' });
  expect(p.miles).toBe(20000);
  expect(p.hours).toBeUndefined();
  expect(p.def).toBeUndefined();
  expect(p.glucose2).toBe(240);
  expect(p.missing).toEqual({ meds: 'Narcan' });
  expect(p.concerns).toBeUndefined();
});

test('SUVs and QRVs get the short form', () => {
  expect(rigForm(qrv)).toBe('suv');
  expect(rigForm({ label: 'TMU-1', info: {} })).toBe('suv');
  expect(rigForm({ label: 'SO-90', info: { type: 'Transit Van Ambulance' } })).toBe('ambulance');
  expect(rigForm(v)).toBe('ambulance');
  expect(rigIssue(qrv, 'MS311', suvGood)).toBeNull();
  expect(rigIssue(qrv, 'MS311', { ...suvGood, equipment: undefined }).field).toBe('equipment');
  expect(rigIssue(qrv, 'MS311', { ...suvGood, o2_jump: '' }).field).toBe('o2_jump');
  const p = rigPayload(qrv, { ...good, ...suvGood });
  expect(Object.keys(p).sort()).toEqual(['damage', 'equipment', 'ewd', 'fuel', 'meds', 'miles', 'o2_jump']);
  // No DEF on SUVs / QRVs, even diesel ones.
  const dieselQrv = { ...qrv, info: { type: 'QRV', fuel: 'Diesel', meter: false } };
  expect(rigIssue(dieselQrv, 'MS101', suvGood)).toBeNull();
  expect(rigPayload(dieselQrv, { ...suvGood, def: true }).def).toBeUndefined();
});

test('vehicles group like the VPM tabs', () => {
  expect(vehicleGroups([qrv, v]).map((g) => g.tab)).toEqual(['Ambulances', 'SUVs']);
});

test('SUVs pick supervisor or FTO units; ambulances the MS kits', () => {
  const lists = { sup_units: ['MS101'], fto_units: ['MS110'] };
  expect(unitGroups(qrv, ['MS311'], lists).map((g) => g.label)).toEqual(['Supervisor units', 'FTO units']);
  expect(unitAllowed(qrv, 'MS110', ['MS311'], lists)).toBe(true);
  expect(unitAllowed(qrv, 'MS311', ['MS311'], lists)).toBe(false);
  expect(unitAllowed(v, 'MS101', ['MS311'], lists)).toBe(false);
  expect(unitAllowed(v, 'MS311', ['MS311'], lists)).toBe(true);
});
