// Hub receiving maths. Items counted one by one: cases x boxes per case x each per box.
// Items counted in a box, roll, or other pack unit stay in that unit: cases x units per case
// + loose units. Any multiply level may be 1. Loose may be 0.
import { countedAsEach, qtyLabel, unitPlural } from './units.js';

const MAX_TOTAL = 1000000;

function whole(n, { min = 1 } = {}) {
  if (n === '' || n === null || n === undefined) return null;
  const v = Number(n);
  return Number.isInteger(v) && v >= min ? v : null;
}

// Returns { total, valid, error, text } for one delivery line.
export function deliveryTotal({ cases, boxesPerCase, eachPerBox, loose = 0, unit = 'each', byCase = false }) {
  if (!countedAsEach(unit) || byCase) {
    const c = whole(cases);
    const b = whole(boxesPerCase);
    const extra = loose === '' || loose == null ? 0 : whole(loose, { min: 0 });
    if (c === null || b === null || extra === null) {
      return { total: 0, valid: false, error: 'Each number must be a whole number. Cases and the count per case must be 1 or more.', text: '' };
    }
    const total = c * b + extra;
    if (total > MAX_TOTAL) {
      return { total, valid: false, error: `That is ${qtyLabel(total.toLocaleString(), unit)}. The most in one line is ${MAX_TOTAL.toLocaleString()}.`, text: '' };
    }
    return { total, valid: true, error: null, text: deliveryText(c, b, 1, total, { unit, loose: extra, byCase }) };
  }

  const c = whole(cases);
  const b = whole(boxesPerCase);
  const e = whole(eachPerBox);
  if (c === null || b === null || e === null) {
    return { total: 0, valid: false, error: 'Each number must be a whole number of 1 or more.', text: '' };
  }
  const total = c * b * e;
  if (total > MAX_TOTAL) {
    return { total, valid: false, error: `That is ${total.toLocaleString()} each. The most in one line is ${MAX_TOTAL.toLocaleString()}.`, text: '' };
  }
  return { total, valid: true, error: null, text: deliveryText(c, b, e, total) };
}

// "3 cases × 4 boxes/case × 50 each/box = 600". Levels that are 1 are left out to keep it short.
export function deliveryText(cases, boxesPerCase, eachPerBox, total = cases * boxesPerCase * eachPerBox, extra = {}) {
  const unit = extra.unit;
  if ((unit && !countedAsEach(unit)) || extra.byCase) {
    const word = countedAsEach(unit) ? 'each' : unitPlural(unit);
    const parts = [`${cases} case${cases === 1 ? '' : 's'}`];
    if (boxesPerCase !== 1) parts.push(`${boxesPerCase} ${word}/case`);
    const loose = extra.loose || 0;
    const core = `${parts.join(' × ')} = ${qtyLabel(total - loose, unit)}`;
    return loose ? `${core} + ${qtyLabel(loose, unit)} = ${qtyLabel(total, unit)}` : `${parts.join(' × ')} = ${qtyLabel(total, unit)}`;
  }
  const parts = [];
  parts.push(`${cases} case${cases === 1 ? '' : 's'}`);
  if (boxesPerCase !== 1) parts.push(`${boxesPerCase} boxes/case`);
  if (eachPerBox !== 1) parts.push(`${eachPerBox} each/box`);
  return `${parts.join(' × ')} = ${total}`;
}
