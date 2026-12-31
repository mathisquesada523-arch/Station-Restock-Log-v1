// Crew rig check (start of every shift). Same rules as submit_rig_check in the database.
import { KIT_DATES } from './eom.js';
import { fleetTab } from './vpm.js';
import { compareValues } from './sort.js';
import { unitName } from './unitNames.js';

// good = the answer that needs nothing more; the other answer asks what is wrong or missing.
export const YES_NO = {
  ewd: { label: 'EWDs and sirens working?', good: true },
  fuel: { label: 'Fuel above 3/4?', good: true },
  def: { label: 'DEF above 1/2?', good: true, diesel: true },
  damage: { label: 'Any new damage?', good: false, ask: 'Describe the new damage' },
  radios: { label: 'Two portable radios present?', good: true },
  unitized: { label: 'All unitized items accounted for?', good: true },
  equipment: { label: 'All equipment accounted for?', good: true },
  aed_pads: { label: 'AED pads in date?', good: true },
  suction: { label: 'Portable suction supplies present?', good: true },
  lifting: { label: 'All lifting and moving devices accounted for?', good: true },
  spares: { label: 'Two spare portables present?', good: true },
  meds: { label: 'Medications in date?', good: true },
  cabinet: { label: 'All cabinet supplies present and in date?', good: true },
};

export const NUMBERS = {
  // flag: outside the range is saved and shown to the supervisor (owner, Dec 21, 2026), not blocked.
  glucose1: { label: 'Glucometer control 1', min: 87, max: 109, flag: true },
  glucose2: { label: 'Glucometer control 2', min: 215, max: 269, flag: true },
  o2_main: { label: 'Main O2', min: 0, max: 3000, unit: 'PSI' },
  o2_jump: { label: 'Jump bag portable O2', min: 0, max: 3000, unit: 'PSI' },
  o2_stretcher: { label: 'Stretcher portable O2', min: 0, max: 3000, unit: 'PSI' },
};

// Which questions each form asks. SUVs and QRVs (VPM tab "SUVs") get the shorter form; everything else the ambulance form.
export const FORMS = {
  ambulance: {
    yesNo: ['ewd', 'fuel', 'def', 'damage', 'radios', 'unitized', 'aed_pads', 'suction', 'lifting', 'spares', 'meds', 'cabinet'],
    numbers: ['glucose1', 'glucose2', 'o2_main', 'o2_jump', 'o2_stretcher'],
    radios: true,
  },
  suv: { yesNo: ['ewd', 'fuel', 'damage', 'equipment', 'meds'], numbers: ['o2_jump'], radios: false },
};
export const rigForm = (v) => (fleetTab(v || {}) === 'SUVs' ? 'suv' : 'ambulance');

// Units offered for a vehicle: ambulances the MS kits, SUVs / QRVs the supervisor and FTO units (rig check lists).
export function unitGroups(vehicle, units, lists = {}) {
  if (rigForm(vehicle) !== 'suv') return [{ label: null, list: units }];
  return [{ label: 'Supervisor units', list: lists.sup_units || [] }, { label: 'FTO units', list: lists.fto_units || [] }]
    .filter((g) => g.list.length);
}
export const unitAllowed = (vehicle, unit, units, lists) =>
  !!unit && unitGroups(vehicle, units, lists).some((g) => g.list.includes(unit));

export const SWITCH_REASONS = ['Broke down', 'Supervisor reassigned', 'Other'];

export const hasMeter = (v) => v?.info?.meter !== false;
export const isDiesel = (v) => v?.info?.fuel !== 'Gas';
export const asked = (key, v) => FORMS[rigForm(v)].yesNo.includes(key) && (!YES_NO[key].diesel || isDiesel(v));
const numbersFor = (v) => FORMS[rigForm(v)].numbers;

const blank = (x) => x === '' || x == null || (typeof x === 'string' && !x.trim());
export const outOfRange = (key, value) => {
  if (blank(value)) return false;
  const n = Number(value);
  return !Number.isFinite(n) || n < NUMBERS[key].min || n > NUMBERS[key].max;
};
export const needsMore = (key, answers) => answers[key] !== undefined && answers[key] !== YES_NO[key].good;

// Readings that look off against the vehicle's last reading (lower, or a big jump), as one sentence, or null.
export function readingWarning(vehicle, a) {
  const last = vehicle?.last || {};
  const parts = [];
  const check = (key, label, jump) => {
    if (blank(a[key]) || last[key] == null) return;
    const n = Number(a[key]);
    const prev = Number(last[key]);
    if (!Number.isFinite(n) || !Number.isFinite(prev)) return;
    if (n < prev) parts.push(`${label} ${n} is lower than the last reading (${prev})`);
    else if (n > prev + jump) parts.push(`${label} ${n} is over ${jump} more than the last reading (${prev})`);
  };
  check('miles', 'Mileage', 1000);
  if (hasMeter(vehicle)) check('hours', 'Engine hours', 100);
  return parts.length ? parts.join('. ') + '.' : null;
}

export const damageLocations = ['Front','Rear','Driver side','Passenger side','Roof','Cab','Patient compartment','Other'];
export const medications = KIT_DATES.filter(x => x.section === 'meds').map(x => x.label);
export function oxygenAlert(key, raw) {
  const psi = Number(raw);
  if (!key.startsWith('o2_') || blank(raw) || !Number.isFinite(psi) || psi < 0 || psi > 700) return '';
  return psi < 500 || (psi === 500 && key !== 'o2_main') ? 'Replace' : 'Low';
}

export function medicationName(row) {
  return row.name === 'Other' ? row.other?.trim() : row.name;
}

// First thing missing, as { field, message }, or null when the check can be saved.
export function rigIssue(vehicle, unit, a) {
  if (!vehicle) return { field: 'vehicle', message: 'Pick your vehicle.' };
  if (!unit) return { field: 'unit', message: 'Pick your unit number.' };
  const num = (x) => !blank(x) && Number.isFinite(Number(x)) && Number(x) >= 0;
  if (!num(a.miles)) return { field: 'miles', message: 'Enter the mileage.' };
  if (hasMeter(vehicle) && !num(a.hours)) return { field: 'hours', message: 'Enter the engine hours.' };
  if (readingWarning(vehicle, a) && !a.reading_confirmed) {
    return { field: 'reading_confirmed', message: 'Check the mileage and engine hours, then tick "I checked, the numbers are right".' };
  }
  for (const key of Object.keys(YES_NO)) {
    if (!asked(key, vehicle)) continue;
    if (typeof a[key] !== 'boolean') return { field: key, message: 'Answer: ' + YES_NO[key].label };
    if (key === 'damage' && a.damage && !damageLocations.includes(a.damage_location)) {
      return { field: 'damage_location', message: 'Select the damage location.' };
    }
    if (key === 'meds' && a.meds === false) {
      const rows = a.expired?.length ? a.expired : [{}];
      for (const [i, row] of rows.entries()) {
        if (!medicationName(row)) return { field: 'med-' + i, message: 'Choose or name the expired medication.' };
        if (!/^[1-9]\d{3}-(0[1-9]|1[012])$/.test(row.expiry)) return { field: 'expiry-' + i, message: 'Enter the expiration month and year.' };
      }
      continue;
    }
    if (needsMore(key, a) && blank(a.missing?.[key])) {
      return { field: 'missing-' + key, message: YES_NO[key].label.replace('?', '') + ': ' + (YES_NO[key].ask || 'say what is wrong or missing').replace(/^D/, 'd') + '.' };
    }
    if (key === 'radios' && blank(a.radio_ids)) return { field: 'radio_ids', message: 'Say which portable radios you have.' };
  }
  for (const key of numbersFor(vehicle)) {
    const n = NUMBERS[key];
    if (blank(a[key])) return { field: key, message: 'Enter ' + n.label + '.' };
    if (n.flag) {
      const value = Number(a[key]);
      if (!Number.isFinite(value) || value < 0 || value > 1000) return { field: key, message: 'Check the number for ' + n.label + '.' };
    } else if (outOfRange(key, a[key])) {
      return { field: key, message: `${n.label} must be ${n.min} to ${n.max}.` };
    }
  }
  return null;
}

// What is sent: numbers as numbers, only the questions asked, only the needed "what is missing" notes.
export function rigPayload(vehicle, a) {
  const out = { miles: Number(a.miles) };
  if (FORMS[rigForm(vehicle)].radios) out.radio_ids = String(a.radio_ids || '').trim();
  if (hasMeter(vehicle)) out.hours = Number(a.hours);
  if (a.reading_confirmed && readingWarning(vehicle, a)) out.reading_confirmed = true;
  const missing = {};
  for (const key of Object.keys(YES_NO)) {
    if (!asked(key, vehicle)) continue;
    out[key] = a[key];
    if (needsMore(key, a)) missing[key] = String(a.missing?.[key] || '').trim();
  }
  if (out.damage) out.damage_location = a.damage_location;
  if (out.meds === false && a.expired?.length) {
    out.expired = a.expired.map(row => ({ name: medicationName(row), expiry: row.expiry }));
    delete missing.meds;
  }
  for (const key of numbersFor(vehicle)) out[key] = Number(a[key]);
  if (!blank(a.concerns)) out.concerns = String(a.concerns).trim();
  if (Object.keys(missing).length) out.missing = missing;
  return out;
}

// Vehicles grouped like the VPM board tabs.
export function vehicleGroups(vehicles) {
  return ['Ambulances', 'SUVs', 'Other'].map((tab) => ({ tab, list: vehicles.filter((v) => fleetTab(v) === tab)
    .sort((a, b) => compareValues(a.label, b.label)) }))
    .filter((g) => g.list.length);
}

// "SO-50 was already checked at 7:12 AM (MS311, badge 70123)."
export function conflictText(c, time) {
  return `${c.vehicle} was already checked at ${time} (${unitName(c.unit)}, badge ${c.badge}).`;
}

// A saved draft is worth telling the crew about only when they actually filled something in.
// Empty vehicle/unit and blank answers are just the page opening, not an unfinished check.
export function rigDraftHasContent(draft) {
  if (!draft || typeof draft !== 'object') return false;
  if (String(draft.vehicleId || '').trim() || String(draft.unit || '').trim()) return true;
  return answerHasContent(draft.answers);
}

function answerHasContent(value) {
  if (value == null || value === '') return false;
  if (Array.isArray(value)) return value.some(answerHasContent);
  if (typeof value === 'object') return Object.values(value).some(answerHasContent);
  return true;
}
