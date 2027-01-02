// Walkthrough and restock helpers, pure so they can be unit tested.

// entries: { itemId: { count?, need?, expiry?, source? } } -> record_walkthrough lines.
// Blank (null/undefined) values are skipped; an item with neither is left out.
// Freehold "Add loose items" adds loose station units (boxes/rolls) to the boxed count.
// Packed loose pieces stay on entry.loose and are not mixed into this total.
export function hubLooseCount(entry, hubLoose) {
  const base = entry?.boxed ?? entry?.count ?? 0;
  return { boxed: base, hubLoose, count: base + hubLoose };
}

export function walkthroughLines(entries) {
  const lines = [];
  for (const [item_id, e] of Object.entries(entries || {})) {
    const line = { item_id };
    if (Number.isInteger(e?.count) && e.count >= 0) {
      // Extras set aside are taken off the shelf: the count saves what stays.
      line.count = Math.max(e.count - asideQty(e), 0);
      if (e.expiry) line.expiry = e.expiry;
      if (Number.isInteger(e?.loose) && e.loose >= 0) line.loose = e.loose;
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
  return rows.flatMap(splitRestock)
    .filter((r) => Number.isInteger(r.qty) && r.qty > 0)
    .map((r) => (r.need_id ? {
      item_id: r.item_id, qty: r.qty, need_id: r.need_id,
      ...(r.remaining != null ? { expected_remaining: r.remaining } : {}),
    } : {
      item_id: r.item_id, qty: r.qty,
      ...(r.expected_on_hand != null ? { expected_on_hand: r.expected_on_hand } : {}),
    }));
}

// One Restock row per item: what was asked (oldest request first) plus what is still short of PAR.
// The amount brought fills the requests first, then the PAR top-up; anything over goes on the
// PAR line (or the last request when the item has no PAR line), so every request is still closed.
export function splitRestock(row) {
  if (!row.parts) return [row];
  let left = Number.isInteger(row.qty) ? row.qty : 0;
  const out = row.parts.map((part) => {
    const take = Math.min(left, part.remaining);
    left -= take;
    return { ...part, qty: take };
  });
  if (left > 0 && out.length) out[out.length - 1].qty += left;
  return out;
}

// Walkthrough requests already cover part or all of the PAR shortfall: one row per item with
// asked (open requests) + par (the rest of the PAR shortfall) = remaining.
export function restockNeeds(requests, stock) {
  const byItem = new Map();
  const rowFor = (src) => {
    if (!byItem.has(src.item_id)) {
      byItem.set(src.item_id, {
        key: `item-${src.item_id}`, item_id: src.item_id, item_name: src.item_name,
        category: src.category, pack_note: src.pack_note, requests: [], par: 0, parPart: null,
      });
    }
    return byItem.get(src.item_id);
  };
  for (const req of requests) rowFor(req).requests.push({ ...req, key: req.need_id });

  for (const st of stock) {
    if (!st.par_set) continue;
    const asked = byItem.get(st.item_id)?.requests.reduce((sum, r) => sum + r.remaining, 0) || 0;
    const remaining = st.par - st.on_hand - asked;
    if (remaining <= 0) continue;
    const row = rowFor(st);
    row.par = remaining;
    row.parPart = { key: `par-${st.item_id}`, item_id: st.item_id, expected_on_hand: st.on_hand, remaining };
  }

  return [...byItem.values()].map(({ requests: reqs, parPart, ...row }) => {
    const sorted = [...reqs].sort((x, y) => String(x.created_at || '').localeCompare(String(y.created_at || '')));
    const asked = sorted.reduce((sum, r) => sum + r.remaining, 0);
    const one = sorted.length === 1 ? sorted[0] : null;
    return {
      ...row,
      asked,
      asked_at: sorted[0]?.created_at || null,
      // "(of 8)" only when one request was partly filled before.
      asked_of: one && one.filled > 0 ? one.quantity_needed : null,
      remaining: asked + row.par,
      parts: [...sorted, ...(parPart ? [parPart] : [])],
    };
  });
}

// Count page grouping. By category: [category, rows]. By storage spot: each spot's rows in
// shelf order, then every item in no spot under "Not in a spot yet · <category>", so no item
// is ever dropped when switching views. rows are already filtered (search etc.).
export function groupForCount(rows, spots, mode, groupCategories) {
  if (mode !== 'spot' || !spots?.length) return groupCategories(rows);
  const byId = new Map(rows.map((r) => [r.item_id, r]));
  const placed = new Set();
  const groups = [];
  for (const spot of spots) {
    const list = spot.item_ids.map((itemId) => byId.get(itemId)).filter(Boolean);
    spot.item_ids.forEach((itemId) => placed.add(itemId));
    if (list.length) groups.push([spot.name, list]);
  }
  const rest = rows.filter((r) => !placed.has(r.item_id));
  for (const [cat, list] of groupCategories(rest)) groups.push([`Not in a spot yet · ${cat}`, list]);
  return groups;
}

// "Back up to PAR": a supervisor restocked a station by eye because crews forgot to log.
// Every item with a PAR at the station is counted at its PAR, and its open request is
// cleared (need 0). Items without a PAR, and oxygen tanks (own swap flow), are left alone.
// Returns record_walkthrough lines plus how many items actually change.
export function backToParLines(stock, skipIds = []) {
  const skip = new Set(skipIds);
  const lines = [];
  let changed = 0;
  for (const r of stock || []) {
    if (!r.par_set || skip.has(r.item_id) || !Number.isInteger(r.par) || r.par < 0) continue;
    lines.push({ item_id: r.item_id, count: r.par, need: 0, source: 'entered' });
    if (r.on_hand !== r.par) changed += 1;
  }
  return { lines, changed };
}

// Where an unfinished count (or jotted needs list) is kept on this device, per signed-in
// person and station, so a count can be left (a call comes in) and finished later.
export function countDraftKey(userId, locationId, jot = false) {
  return userId ? `restock.count-draft.${userId}.${locationId}${jot ? '.need' : ''}` : null;
}

// How many items an unfinished count holds (counts or needs typed in).
export function draftItemCount(draft) {
  if (!draft?.entries) return 0;
  return Object.values(draft.entries).filter((e) => e && (e.count != null || e.need != null || e.empty != null)).length;
}

// "Continue count": the station's latest count session as count entries. A session is
// every count saved at the station within 12 hours of the latest one (a count saved in
// parts). Each item keeps its newest number; `prev` marks it as already counted.
export function lastCountEntries(events) {
  const live = (events || []).filter((e) => !e.is_void && e.event_type === 'count');
  if (!live.length) return { entries: {}, at: null };
  const latest = live.reduce((m, e) => (e.recorded_at > m ? e.recorded_at : m), live[0].recorded_at);
  const from = new Date(new Date(latest).getTime() - 12 * 3600 * 1000).toISOString();
  const entries = {};
  for (const e of [...live].sort((a, b) => (a.recorded_at < b.recorded_at ? 1 : -1))) {
    if (new Date(e.recorded_at) < new Date(from) || entries[e.item_id]) continue;
    entries[e.item_id] = { count: e.quantity, prev: e.quantity, ...(e.expiry_date ? { expiry: e.expiry_date } : {}) };
  }
  return { entries, at: latest };
}

// "Edit count": every item at the station filled with what should be there now (its last
// count, minus crew use, plus restocks: `on_hand` from stock_levels). `prev` marks the
// number as already known, so only numbers that are changed get saved. Expiry dates come
// from the last count. An item below zero (stock went missing) is left blank to count.
export function onHandEntries(rows, last) {
  const entries = {};
  for (const r of rows || []) {
    const n = r.on_hand;
    if (!Number.isInteger(n) || n < 0) continue;
    const expiry = last?.entries?.[r.item_id]?.expiry;
    entries[r.item_id] = { count: n, prev: n, ...(expiry ? { expiry } : {}) };
  }
  return entries;
}

// Only numbers that are new or changed: an item still at its live number is not saved again,
// unless it was confirmed with Same (counted, same number) or some of it is set aside.
export function changedEntries(entries) {
  return Object.fromEntries(Object.entries(entries || {}).filter(([, e]) =>
    !(e?.prev != null && e.count === e.prev && (e.prevLoose == null || e.loose === e.prevLoose) && e.need == null && e.empty == null && !e.confirm && !asideQty(e))));
}

// Set aside (count only to PAR): how many of an item are taken out of this count.
export function asideQty(e) {
  return Number.isInteger(e?.aside) && e.aside > 0 && Number.isInteger(e?.count) ? e.aside : 0;
}

// record_set_aside lines for a count: [{ item_id, qty }].
export function asideLines(entries) {
  return Object.entries(entries || {}).filter(([, e]) => asideQty(e) > 0)
    .map(([item_id, e]) => ({ item_id, qty: asideQty(e) }));
}

// Items where more is set aside than was counted (Save stays off until fixed).
export function badAsides(entries) {
  return Object.entries(entries || {}).filter(([, e]) => asideQty(e) > e.count).map(([id]) => id);
}

// Oxygen in a count: each tank size has a Full box (the normal count line) and an Empty box.
// Empties are not stock (no PAR, no needs); a typed Empty number only fixes the pickup count.
// Returns [{ item_id: <full tank item>, qty }] for every Empty box that differs from today.
export function emptyTankChanges(entries, oxyRows) {
  const out = [];
  for (const r of oxyRows || []) {
    const v = entries?.[r.item_id]?.empty;
    if (Number.isInteger(v) && v >= 0 && v !== r.empties) out.push({ item_id: r.item_id, qty: v });
  }
  return out;
}
