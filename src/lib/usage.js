// EMT usage-form logic, kept pure so it can be unit tested.
import { readLocal, writeLocal } from './device.js';

const RECENT_KEY = 'restock.recentItems';
const MAX_RECENT = 30;

export function clampQty(n, max = 100) {
  const v = Math.trunc(Number(n));
  if (!Number.isFinite(v) || v < 0) return 0;
  return Math.min(v, max);
}

// recents: [{ id, n, last }] — how often and how recently this device logged an item.
export function bumpRecents(recents, itemIds, now = Date.now()) {
  const map = new Map((recents || []).map((r) => [r.id, { ...r }]));
  for (const id of itemIds) {
    const r = map.get(id) || { id, n: 0, last: 0 };
    r.n += 1;
    r.last = now;
    map.set(id, r);
  }
  return [...map.values()].sort((a, b) => b.last - a.last).slice(0, MAX_RECENT);
}

// Splits the catalog into "Your recent items" (up to `limit`, most used first, then most
// recent) and everything else in catalog order. Unknown or inactive ids are dropped.
export function orderItems(items, recents, limit = 8) {
  const byId = new Map(items.map((i) => [i.id, i]));
  const top = [...(recents || [])]
    .filter((r) => byId.has(r.id))
    .sort((a, b) => b.n - a.n || b.last - a.last)
    .slice(0, limit)
    .map((r) => byId.get(r.id));
  const topIds = new Set(top.map((i) => i.id));
  return { recent: top, rest: items.filter((i) => !topIds.has(i.id)) };
}

export function matchesSearch(item, q) {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  const hay = `${item.name} ${item.category} ${item.pack_note || ''} ${(item.aliases || []).join(' ')}`.toLowerCase();
  return s.split(/\s+/).every((w) => hay.includes(w));
}

export function loadRecents() {
  return readLocal(RECENT_KEY, []);
}

export function saveRecents(recents) {
  writeLocal(RECENT_KEY, recents);
}

// Cart: { [itemId]: qty } -> submit_usage lines.
export function cartLines(cart) {
  return Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([item_id, qty]) => ({ item_id, qty }));
}

const categoryOrder = [
  'Assessment', 'Medications', 'Airway', 'Trauma', 'Suction',
  'Medical PPE/Etc.', 'Oxygen Tanks', 'Oxygen Tools', 'Lifting and Moving',
];

// Keep the catalog's item order within each group and append any new categories.
export function supplyGroups(rows, fallback) {
  const groups = groupBy(rows, (row) => row.category || fallback);
  const rank = (name) => {
    const index = categoryOrder.indexOf(name);
    return index < 0 ? categoryOrder.length : index;
  };
  return [...groups].sort(([a], [b]) => rank(a) - rank(b));
}

// Groups rows by a key, keeping first-seen order.
export function groupBy(rows, keyFn) {
  const out = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(r);
  }
  return out;
}
