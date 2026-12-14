// Walkthrough and restock helpers, pure so they can be unit tested.

// entries: { itemId: { count?, need?, expiry?, source? } } -> record_walkthrough lines.
// Blank (null/undefined) values are skipped; an item with neither is left out.
export function walkthroughLines(entries) {
  const lines = [];
  for (const [item_id, e] of Object.entries(entries || {})) {
    const line = { item_id };
    if (Number.isInteger(e?.count) && e.count >= 0) {
      line.count = e.count;
      if (e.expiry) line.expiry = e.expiry;
    }
    if (Number.isInteger(e?.need) && e.need >= 0) {
      line.need = e.need;
      line.source = e.source || 'entered';
    }
    if ('count' in line || 'need' in line) lines.push(line);
  }
  return lines;
}

// Default restock source: a sub restocks from its main, a main from the hub.
export function defaultSource(dest, locations) {
  if (!dest) return null;
  if (dest.type === 'sub' && dest.parent_location_id) return dest.parent_location_id;
  if (dest.type === 'main') return locations.find((l) => l.type === 'hub')?.location_id ?? null;
  return null;
}

// Restock form rows -> record_transfer lines. Rows with qty 0 are skipped (left open).
export function transferLines(rows) {
  return rows
    .filter((r) => Number.isInteger(r.qty) && r.qty > 0)
    .map((r) => (r.need_id ? { item_id: r.item_id, qty: r.qty, need_id: r.need_id } : { item_id: r.item_id, qty: r.qty }));
}
