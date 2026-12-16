// What an item is counted in. Most items are counted one by one ("each"). Some are counted
// in a bigger unit nobody opens to count: Biohazard Bags by the roll, gloves by the box.
// PAR, counts, restocks and crew usage for that item are all in that unit.
export const UNIT_CHOICES = ['each', 'roll', 'box', 'pack', 'bag', 'bottle', 'kit', 'case', 'tank'];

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
