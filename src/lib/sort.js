// Click-to-sort for tables. Text sorts A→Z, numbers and badges sort low→high
// ("Item 2" before "Item 10"). Empty values always go last.
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareValues(a, b) {
  const emptyA = a === null || a === undefined || a === '';
  const emptyB = b === null || b === undefined || b === '';
  if (emptyA || emptyB) return emptyA === emptyB ? 0 : emptyA ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return collator.compare(String(a), String(b));
}

// rows: array. getters: { key: (row) => value }. sort: { key, dir } or null (keep order).
export function sortRows(rows, getters, sort) {
  if (!sort?.key || !getters[sort.key]) return rows;
  const get = getters[sort.key];
  const sign = sort.dir === 'desc' ? -1 : 1;
  return rows
    .map((row, index) => ({ row, index, value: get(row) }))
    .sort((x, y) => {
      const emptyX = x.value === null || x.value === undefined || x.value === '';
      const emptyY = y.value === null || y.value === undefined || y.value === '';
      if (emptyX !== emptyY) return emptyX ? 1 : -1; // empties last in both directions
      return sign * compareValues(x.value, y.value) || x.index - y.index;
    })
    .map((entry) => entry.row);
}

// First click sorts ascending, second descending, third goes back to the page's own order.
export function nextSort(current, key, initial = null) {
  if (current?.key !== key) return { key, dir: 'asc' };
  if (current.dir === 'asc') return { key, dir: 'desc' };
  return initial;
}

// Keep groups (categories) in the order they first appear, and sort names inside each group
// the way people read them: "14 NPA" before "100 MM OPA".
export function naturalByGroup(rows, groupOf, nameOf) {
  const first = new Map();
  rows.forEach((row, index) => { const g = groupOf(row); if (!first.has(g)) first.set(g, index); });
  return rows
    .map((row, index) => ({ row, index, group: first.get(groupOf(row)) }))
    .sort((a, b) => a.group - b.group || compareValues(nameOf(a.row), nameOf(b.row)) || a.index - b.index)
    .map((entry) => entry.row);
}
