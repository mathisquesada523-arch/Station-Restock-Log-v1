import { expect, test } from 'vitest';
import { outOfRange, readingWarning, rigDraftHasContent, rigForm, rigIssue, rigPayload, unitAllowed, unitGroups, vehicleGroups } from '../../src/lib/rigcheck.js';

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
  expect(rigIssue(v, 'MS311', { ...good, meds: false })).toEqual({ field: 'med-0', message: 'Choose or name the expired medication.' });
  expect(rigIssue(v, 'MS311', { ...good, damage: true }).message).toBe('Select the damage location.');
  expect(rigIssue(v, 'MS311', { ...good, damage: true, damage_location: 'Rear', missing: { damage: 'Dent' } })).toBeNull();
  expect(rigIssue(v, 'MS311', { ...good, radio_ids: ' ' }).field).toBe('radio_ids');
  expect(rigIssue(v, 'MS311', { ...good, glucose1: '120' })).toBeNull(); // out of range: saved and flagged
  expect(rigIssue(v, 'MS311', { ...good, glucose1: '5000' }).message).toBe('Check the number for Glucometer control 1.');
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
  // Number order inside a tab, whatever order they come in (SO-23 / SO-24 were last).
  const suv = (label) => ({ ...qrv, id: label, label });
  const [g] = vehicleGroups([suv('SO-23'), suv('SO-24'), suv('SO-20'), suv('SO-28'), suv('66-08')]);
  expect(g.list.map((x) => x.label)).toEqual(['66-08', 'SO-20', 'SO-23', 'SO-24', 'SO-28']);
});

test('SUVs pick supervisor or FTO units; ambulances the MS kits', () => {
  const lists = { sup_units: ['MS101'], fto_units: ['MS110'] };
  expect(unitGroups(qrv, ['MS311'], lists).map((g) => g.label)).toEqual(['Supervisor units', 'FTO units']);
  expect(unitAllowed(qrv, 'MS110', ['MS311'], lists)).toBe(true);
  expect(unitAllowed(qrv, 'MS311', ['MS311'], lists)).toBe(false);
  expect(unitAllowed(v, 'MS101', ['MS311'], lists)).toBe(false);
  expect(unitAllowed(v, 'MS311', ['MS311'], lists)).toBe(true);
});

test('readingWarning: lower or a big jump asks the crew to check, then the tick is sent', () => {
  const v = { label: 'SO-60', info: { type: 'Ambulance' }, last: { miles: 32286, hours: 4882 } };
  expect(readingWarning(v, { ...good, miles: '32300', hours: '4890' })).toBeNull();
  expect(readingWarning(v, { ...good, miles: '32300', hours: '4800' })).toBe('Engine hours 4800 is lower than the last reading (4882).');
  expect(readingWarning(v, { ...good, miles: '40000', hours: '4890' })).toBe('Mileage 40000 is over 1000 more than the last reading (32286).');
  const a = { ...good, miles: '32000', hours: '4890' };
  expect(rigIssue(v, 'MS311', a).field).toBe('reading_confirmed');
  expect(rigIssue(v, 'MS311', { ...a, reading_confirmed: true })).toBeNull();
  expect(rigPayload(v, { ...a, reading_confirmed: true }).reading_confirmed).toBe(true);
  expect(rigPayload(v, { ...good, miles: '32300', hours: '4890', reading_confirmed: true }).reading_confirmed).toBeUndefined();
  expect(readingWarning({ label: 'SO-61', info: {} }, a)).toBeNull(); // no last reading yet
});

test('a restored rig check draft is unfinished only when something is filled in', () => {
  expect(rigDraftHasContent(null)).toBe(false);
  expect(rigDraftHasContent({ badge: '70001', vehicleId: '', unit: '', answers: {}, subId: 'x' })).toBe(false);
  expect(rigDraftHasContent({ vehicleId: 'veh-1', answers: {} })).toBe(true);
  expect(rigDraftHasContent({ unit: 'MS311', answers: {} })).toBe(true);
  expect(rigDraftHasContent({ answers: { miles: '12000' } })).toBe(true);
  expect(rigDraftHasContent({ answers: { ewd: false } })).toBe(true);
  expect(rigDraftHasContent({ answers: { missing: { ewd: '' } } })).toBe(false);
  expect(rigDraftHasContent({ answers: { expired: [{}] } })).toBe(false);
  expect(rigDraftHasContent({ answers: { expired: [{ name: 'Aspirin' }] } })).toBe(true);
});

test('requires complete medication rows and drops stale details after switching back', () => {
  const expired = [{name:'Aspirin',expiry:'2026-03'}, {name:'Other',other:' Example ',expiry:''}];
  const answers = {...good, meds:false, expired, damage:true, damage_location:'Rear', missing:{damage:'Dent'}};
  expect(rigIssue(v, 'MS311', answers).field).toBe('expiry-1');
  expired[1].expiry='2025-12';
  expect(rigIssue(v, 'MS311', answers)).toBeNull();
  expect(rigPayload(v, answers)).toMatchObject({damage_location:'Rear',
    expired:[expired[0],{name:'Example',expiry:'2025-12'}]});
  expect(rigPayload(v, {...answers, damage:false, meds:true})).toEqual(rigPayload(v, good));
});
