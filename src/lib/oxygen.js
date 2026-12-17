// Oxygen tanks: "(D) Portable Tank" or the older "D Tank (full)" -> "D". Any other name is kept as is.
export function tankSize(name) {
  const n = name || '';
  const lead = n.match(/^\(([A-Z])\)\s.*tank\s*$/i);
  if (lead) return lead[1].toUpperCase();
  const short = n.replace(/\s*tank\s*\(full\)\s*$/i, '').trim();
  return short || n;
}

// "2 D tanks", "1 M tank".
export function tankCount(n, name) {
  const size = tankSize(name);
  const isTank = size !== name;
  return `${n} ${size}${isTank ? (n === 1 ? ' tank' : ' tanks') : ''}`;
}

// Full tanks to drop: one for each empty taken (the swap), or more if the station is below PAR.
export function suggestFulls(row) {
  return Math.max(row.empties || 0, (row.par || 0) - (row.fulls || 0), 0);
}

// Swap lines to save: only sizes with something dropped or picked up. The supervisor takes
// every empty, so empties default to all of them.
export function swapLines(rows, values = {}) {
  return rows
    .map((r) => ({
      item_id: r.item_id,
      fulls: toInt(values[r.item_id]?.fulls ?? suggestFulls(r)),
      empties: toInt(values[r.item_id]?.empties ?? r.empties),
    }))
    .filter((l) => l.fulls > 0 || l.empties > 0);
}

function toInt(v) {
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
