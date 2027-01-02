// What an item is counted in. Most items are counted one by one ("each"). Some are counted
// in a bigger unit nobody opens to count: Biohazard Bags by the roll, gloves by the box.
// PAR, counts, restocks and crew usage for that item are all in that unit.
export const UNIT_CHOICES = ['each', 'box', 'roll', 'bag', 'pack', 'bottle', 'kit', 'tank'];

// Keep a custom or retired unit, such as case, so saving an old item does not change it.
export function unitSelectOptions(current) {
  const raw = String(current || 'each').trim() || 'each';
  const lower = raw.toLowerCase();
  if (UNIT_CHOICES.includes(lower)) return UNIT_CHOICES;
  return [...UNIT_CHOICES, raw];
}

export function unitSelectValue(current) {
  const raw = String(current || 'each').trim() || 'each';
  const lower = raw.toLowerCase();
  return UNIT_CHOICES.includes(lower) ? lower : raw;
}

const IRREGULAR = { box: 'boxes', each: 'each' };

export function unitPlural(unit) {
  const u = (unit || 'each').trim().toLowerCase();
  if (IRREGULAR[u]) return IRREGULAR[u];
  if (/(s|x|ch|sh)$/.test(u)) return `${u}es`;
  return `${u}s`;
}

export function unitWord(unit, n) {
  const u = (unit || 'each').trim().toLowerCase();
  if (u === 'each') return '';
  return n === 1 ? u : unitPlural(u);
}

// "Counted in rolls", or null for items counted one by one.
export function countedIn(unit) {
  const u = (unit || 'each').trim().toLowerCase();
  return u === 'each' ? null : `Counted in ${unitPlural(u)}`;
}

export function countedAsEach(unit) {
  return !unit || String(unit).trim().toLowerCase() === 'each';
}

// "3" for each, "1 box", "2 rolls". Empty or missing numbers stay as they are.
export function qtyLabel(n, unit) {
  if (n === null || n === undefined || n === '') return n;
  const word = unitWord(unit, Number(n));
  return word ? `${n} ${word}` : String(n);
}

// Activity-style: "× 1" or "× 1 box".
export function qtyTimes(n, unit) {
  return `× ${qtyLabel(n, unit)}`;
}

const BULK_NAME = /glove|gauze|bandaid|band-aid|biohazard|lancet|alcohol pad|alcohol prep/i;
const BULK_NOTE = /\b(case|box|roll|pack)\s+of\s+\d+/i;

// Bulk supplies still counted as each, so an admin can switch them to box or roll.
export function bulkCountedAsEach(item) {
  if (!countedAsEach(item?.unit)) return false;
  if (BULK_NAME.test(item?.name || '')) return true;
  return BULK_NOTE.test(item?.pack_note || '');
}
