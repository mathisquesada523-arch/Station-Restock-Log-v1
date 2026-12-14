// PAR editor logic, kept pure so it can be unit tested. Mirrors public._par_table().

// Default PAR for an item at a station when no override is set.
export function defaultPar(item, location) {
  if (!item || !location || location.type === 'hub') return null;
  const base = Number(item.par_per_ambulance || 0) * Number(location.ambulance_count || 0);
  const buffer = location.type === 'main' ? Number(item.main_station_buffer || 0) : 0;
  return Math.ceil(base + buffer);
}

export function combinedStationPar(items, locations, overrides) {
  const values = new Map(overrides.map((row) => [`${row.location_id}:${row.item_id}`, row.par]));
  const stations = locations.filter((location) => location.type !== 'hub');
  return Object.fromEntries(items.map((item) => [
    item.id,
    stations.reduce((total, station) => total + (values.get(`${station.id}:${item.id}`) ?? defaultPar(item, station)), 0),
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
