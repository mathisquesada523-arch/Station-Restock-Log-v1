import { sortRows } from './sort.js';

// Activity list: lines saved together (one restock, delivery or crew entry) sit next to each
// other. A run of `min` or more lines from the same entry becomes one group, so a 2-line
// restock is one closed row instead of pushing everything else off the page.
// Returns [{ key, lines }]: groups have lines.length >= min, the rest are single lines.
export function groupEntries(rows, min = 2) {
  const runs = [];
  for (const row of rows) {
    const last = runs[runs.length - 1];
    if (last && row.batch_id && last.lines[0].batch_id === row.batch_id) last.lines.push(row);
    else runs.push({ lines: [row] });
  }
  const out = [];
  for (const run of runs) {
    if (run.lines.length >= min) out.push({ key: `batch-${run.lines[0].batch_id}`, lines: run.lines });
    else for (const line of run.lines) out.push({ key: `event-${line.id}`, lines: [line] });
  }
  return out;
}

// A line limit must not turn a large restock into a misleading partial total.
// Try the query that reads a newer column, then the older query if that column is missing.
// The fallback wraps the whole pager. Catching inside each page would return a full page
// forever when the first page is full.
export async function recentEntriesOrFallback(fetchWithColumn, fetchWithoutColumn, size = 500) {
  try {
    return await recentEntries(fetchWithColumn, size);
  } catch {
    return await recentEntries(fetchWithoutColumn, size);
  }
}

export async function recentEntries(fetchPage, size = 500) {
  const rows = await fetchPage(null, 0, size);
  const batch = rows.at(-1)?.batch_id;
  if (!batch || rows.length < size) return rows;
  const seen = new Set(rows.map((row) => row.id));
  for (let offset = 0; ; offset += size) {
    const page = await fetchPage(batch, offset, size);
    for (const row of page) {
      if (!seen.has(row.id)) rows.push(row);
      seen.add(row.id);
    }
    if (page.length < size) return rows;
  }
}

export const ACTIVITY_PAGE_SIZE = 18;
export const COUNTS_CAP = 200;
export const HIDDEN_KEY_PREFIX = 'restock.activity-hidden.';

const BOTTLE_IN_TEXT = /\b[DME]\d{3,4}\b/gi;

export function isOxygenLine(entry) {
  const note = String(entry?.note || '');
  return /^Oxygen move\b/i.test(note) || /^MOG fill\b/i.test(note);
}

export function isAddedLine(entry) {
  return entry?.event_type === 'delivery_received' && /^Added\b/i.test(String(entry?.note || ''));
}

export function activityKind(entry) {
  if (isOxygenLine(entry)) return /^MOG fill\b/i.test(String(entry?.note || '')) ? 'mog' : 'oxygen';
  if (entry?.event_type === 'usage') return 'usage';
  if (isAddedLine(entry)) return 'added';
  if (entry?.event_type === 'delivery_received') return 'delivery';
  if (entry?.event_type === 'transfer') return 'restock';
  return entry?.event_type || '';
}

const KIND_LABEL = {
  usage: 'Crew used',
  restock: 'Restock',
  delivery: 'Delivery',
  added: 'Added',
  oxygen: 'Oxygen move',
  mog: 'MOG fill',
};

export function activityLabel(entry) {
  return KIND_LABEL[activityKind(entry)] || entry?.event_type || '';
}

export function entryWhat(entry) {
  const kind = activityKind(entry);
  if (kind === 'added') return 'add';
  if (kind === 'delivery') return 'delivery';
  if (kind === 'usage') return 'crew entry';
  if (kind === 'oxygen') return 'oxygen move';
  if (kind === 'mog') return 'MOG fill';
  return 'restock';
}

export function reverseWholeLabel(entry, count) {
  return `Reverse all ${count} lines saved together with this one (the whole ${entryWhat(entry)})`;
}

// Hide notes that only repeat the Added label. Keep bottle numbers and other useful text.
export function visibleNote(entry) {
  const note = String(entry?.note || '').trim();
  if (!note) return '';
  if (/^Added\b/i.test(note)) {
    const rest = note.replace(/^Added:?\s*/i, '').trim();
    if (!rest || /^other \(no note\)$/i.test(rest)) return '';
    return rest;
  }
  return note;
}

// Print uses the same cleaned note as the screen, including a blank Added note.
export function printNote(entry) {
  return visibleNote(entry);
}

export function bottleNumbersIn(entry) {
  return String(entry?.note || '').match(BOTTLE_IN_TEXT) || [];
}

export function matchesActivitySearch(entry, term) {
  const needle = String(term || '').trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    entry?.item?.name,
    entry?.location?.name,
    entry?.from_location?.name,
    entry?.actor?.badge,
    entry?.actor?.display_name,
    entry?.note,
    ...bottleNumbersIn(entry),
  ].map((value) => String(value ?? '').toLowerCase()).join(' ');
  return hay.includes(needle);
}

export function matchesActivityFilter(entry, filter) {
  if (filter === 'usage') return entry.event_type === 'usage';
  if (filter === 'flagged') return entry.event_type === 'usage' && Boolean(entry.flagged);
  if (filter === 'oxygen') return isOxygenLine(entry);
  if (filter === 'restock') return entry.event_type === 'transfer' && !isOxygenLine(entry);
  if (filter === 'delivery') return entry.event_type === 'delivery_received' && !isOxygenLine(entry);
  return true;
}

// Drop a deleted entry from the list right away, before the reload finishes.
export function withoutBatch(rows, batchId) {
  return (rows || []).filter((row) => row.batch_id !== batchId);
}

// Mark reversed lines immediately so they leave the default list (or show as reversed).
export function markEventsReversed(rows, ids, reversal) {
  const set = new Set(ids);
  return (rows || []).map((row) => (set.has(row.id) ? { ...row, void: row.void || reversal } : row));
}

export function visibleActivity(rows, { showReversed = false, filter = 'all', search = '' } = {}) {
  return (rows || []).filter((entry) => (showReversed || !entry.void)
    && matchesActivityFilter(entry, filter)
    && matchesActivitySearch(entry, search));
}

export function groupActivity(rows, sort, getters) {
  const groups = groupEntries(rows);
  if (!sort || !getters) return groups;
  const wrapped = groups.map((group) => ({ group }));
  return sortRows(wrapped, Object.fromEntries(
    Object.entries(getters).map(([key, get]) => [key, (row) => get(row.group.lines[0])]),
  ), sort).map((row) => row.group);
}

export function entryActions({ canVoid, isAdmin, reversed, batchId }) {
  return {
    reverse: Boolean(canVoid) && !reversed,
    deleteForGood: Boolean(isAdmin) && Boolean(batchId),
  };
}

export function countsCapHit(list) {
  return Array.isArray(list) && list.length >= COUNTS_CAP;
}

// Old History / hide-on-this-device keys must not keep entries invisible after the change.
export function clearActivityHiddenState(storage) {
  if (!storage) return [];
  const keys = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key && key.startsWith(HIDDEN_KEY_PREFIX)) keys.push(key);
  }
  for (const key of keys) storage.removeItem(key);
  return keys;
}
