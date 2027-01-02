import { boxesFromPieces, packSize } from './pack.js';

// PAR editor logic, kept pure so it can be unit tested. Mirrors public._par_table().
// Overrides are stored as pieces when pack fields are set. The editor, templates,
// formula PAR, and Use boxes all work in station units (boxes/rolls).

// Default PAR for an item at a station when no override is set. Station units.
export function defaultPar(item, location) {
  if (!item || !location || location.type === 'hub') return null;
  const base = Number(item.par_per_ambulance || 0) * Number(location.ambulance_count || 0);
  const buffer = location.type === 'main' ? Number(item.main_station_buffer || 0) : 0;
  return Math.ceil(base + buffer);
}

// Stored override pieces -> station units for the editor.
// A leftover piece count is not a whole box, so the editor still shows whole boxes
// and the page shows the exact pieces beside it.
export function parEditUnits(pieces, item) {
  if (pieces == null) return pieces;
  const pack = packSize(item);
  if (!pack) return pieces;
  return boxesFromPieces(pieces, item).boxes;
}

export function parHasLoosePieces(pieces, item) {
  const pack = packSize(item);
  return Boolean(pack && pieces != null && Number(pieces) % pack !== 0);
}

// Formula or typed station units -> stored pieces.
export function parStorePieces(units, item) {
  if (units == null) return units;
  const pack = packSize(item);
  return pack ? units * pack : units;
}

export function combinedStationPar(items, locations, overrides) {
  const values = new Map(overrides.map((row) => [`${row.location_id}:${row.item_id}`, row.par]));
  const stations = locations.filter((location) => location.type !== 'hub');
  return Object.fromEntries(items.map((item) => [
    item.id,
    stations.reduce((total, station) => {
      const stored = values.get(`${station.id}:${item.id}`);
      if (stored !== undefined) return total + stored;
      return total + (parStorePieces(defaultPar(item, station), item) ?? 0);
    }, 0),
  ]));
}

// Parses what an admin typed. '' means "no override" (null); otherwise a whole number 0..100000.
export function parseParInput(raw) {
  const s = String(raw ?? '').trim();
  if (s === '') return { ok: true, value: null };
  if (!/^\d+$/.test(s)) return { ok: false, value: null };
  const v = Number(s);
  return v <= 100000 ? { ok: true, value: v } : { ok: false, value: null };
}

// original: { itemId: par|null } as saved; edited: { itemId: string } as typed.
// Returns admin_set_par lines for the items whose value really changed, plus invalid item ids.
export function parChanges(original, edited) {
  const lines = [];
  const invalid = [];
  for (const [itemId, raw] of Object.entries(edited)) {
    const p = parseParInput(raw);
    if (!p.ok) {
      invalid.push(itemId);
      continue;
    }
    const before = original[itemId] ?? null;
    if (p.value !== before) lines.push({ item_id: itemId, par: p.value });
  }
  return { lines, invalid };
}

// Packed editor: typed boxes become pieces, then compare with the stored piece count.
// Saving 1 box is a change when the stored PAR is 150 pieces, even though 150 truncates to 1.
export function packedParChanges(savedPieces, edited, items) {
  const byId = new Map((items || []).map((item) => [item.id, item]));
  const lines = [];
  const invalid = [];
  for (const [itemId, raw] of Object.entries(edited)) {
    const p = parseParInput(raw);
    if (!p.ok) {
      invalid.push(itemId);
      continue;
    }
    const item = byId.get(itemId);
    const before = savedPieces[itemId] ?? null;
    const after = p.value == null ? null : parStorePieces(p.value, item);
    if (after !== before) lines.push({ item_id: itemId, par: p.value });
  }
  return { lines, invalid };
}
