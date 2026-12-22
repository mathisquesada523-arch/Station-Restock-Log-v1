import { VEHICLE_DATES, KIT_DATES } from '../../src/lib/eom.js';

// Fill the normal answers for tests focused on other workflows. Pass rawDates for validation tests.
export function checkDates(piece, vehicle, extra = {}) {
  if (extra.rawDates) return extra.rawDates;
  const dates = extra.dates || [];
  const required = [...(vehicle ? VEHICLE_DATES : []), ...KIT_DATES].filter(d => !d.piece || d.piece === piece);
  return [...dates, ...required.filter(d => !dates.some(row => row.key === d.key))
    .map(d => d.bool ? {key:d.key, present:true} : {key:d.key, month:'2029-04'})];
}
