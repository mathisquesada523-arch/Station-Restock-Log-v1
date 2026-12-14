// Hub receiving maths: cases x boxes per case x each per box. Any level may be 1.
const MAX_TOTAL = 1000000;

function whole(n) {
  if (n === '' || n === null || n === undefined) return null;
  const v = Number(n);
  return Number.isInteger(v) && v >= 1 ? v : null;
}

// Returns { total, valid, error, text } for one delivery line.
export function deliveryTotal({ cases, boxesPerCase, eachPerBox }) {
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

// "3 cases × 4 boxes × 50 each = 600". Levels that are 1 are left out to keep it short.
export function deliveryText(cases, boxesPerCase, eachPerBox, total = cases * boxesPerCase * eachPerBox) {
  const parts = [];
  parts.push(`${cases} case${cases === 1 ? '' : 's'}`);
  if (boxesPerCase !== 1) parts.push(`${boxesPerCase} boxes/case`);
  if (eachPerBox !== 1) parts.push(`${eachPerBox} each/box`);
  return `${parts.join(' × ')} = ${total}`;
}
