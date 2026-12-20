// Turns station_needs() rows into region -> station -> items, plus a per-region total per item.
export function rollupNeeds(rows) {
  const regions = new Map();
  for (const r of rows || []) {
    const regionKey = r.region_name || 'Other';
    if (!regions.has(regionKey)) regions.set(regionKey, { name: regionKey, stations: new Map(), totals: new Map(), needed: 0, checks: 0 });
    const region = regions.get(regionKey);
    if (!region.stations.has(r.location_id)) {
      region.stations.set(r.location_id, {
        id: r.location_id, name: r.location_name, type: r.location_type, items: [], needed: 0, checks: 0,
      });
    }
    const station = region.stations.get(r.location_id);
    station.items.push(r);
    if (r.needed > 0) {
      station.needed += r.needed;
      region.needed += r.needed;
      const t = region.totals.get(r.item_id) || { item_id: r.item_id, item_name: r.item_name, category: r.category, pack_note: r.pack_note, needed: 0, stations: 0 };
      t.needed += r.needed;
      t.stations += 1;
      region.totals.set(r.item_id, t);
    }
    if (r.check_flag) {
      station.checks += 1;
      region.checks += 1;
    }
  }
  return [...regions.values()].map((g) => ({
    ...g,
    stations: [...g.stations.values()],
    totals: [...g.totals.values()].sort((a, b) => b.needed - a.needed || a.item_name.localeCompare(b.item_name)),
  }));
}

// Asks before removing a station's open request. Returns the reason, or null if cancelled.
export function removeNeedPrompt(stationName, itemName, qty) {
  const ok = window.confirm(`Remove the open request for ${qty ? `${qty} × ` : ''}${itemName} at ${stationName}? `
    + 'It stops showing in Needs and on the station. The record of who entered it is kept.');
  return ok ? 'Removed from Needs' : null;
}

// "Temporarily: Inventory Needs" (until every station has a full count): the Needs page shows only
// what supervisors wrote down at the station, and ignores PAR and on-hand counts.
export const NEEDS_MODE_KEY = 'restock.needs-mode';
export const JOTTED = 'jotted';

// Turns open_needs() rows into station_needs()-shaped rows so rollupNeeds() can group them.
// `places` is location_summary(): it gives each station's region, type and sort order. The hub is skipped.
export function jottedRows(openNeeds, places) {
  const byId = new Map((places || []).map((p) => [p.location_id, p]));
  const rows = [];
  for (const n of openNeeds || []) {
    const place = byId.get(n.location_id);
    if (place?.type === 'hub' || !(n.remaining > 0)) continue;
    rows.push({
      location_id: n.location_id, location_name: place?.name || n.location_name, location_type: place?.type || null,
      location_sort: place?.sort_order ?? 9999, region_name: place?.region_name || null,
      item_id: n.item_id, item_name: n.item_name, category: n.category, pack_note: n.pack_note,
      on_hand: null, par: null, par_set: false, shortfall: 0,
      requested: n.remaining, needed: n.remaining, check_flag: false,
    });
  }
  // Two open requests for the same station and item (rare) become one line.
  const merged = new Map();
  for (const r of rows) {
    const k = `${r.location_id}:${r.item_id}`;
    const prev = merged.get(k);
    if (prev) { prev.requested += r.requested; prev.needed += r.needed; } else merged.set(k, r);
  }
  return [...merged.values()].sort((a, b) => a.location_sort - b.location_sort
    || (a.category || '').localeCompare(b.category || '') || a.item_name.localeCompare(b.item_name));
}


// Refresh the load list and empty pickups together. Never show a failed oxygen lookup as zero.
export async function loadNeeds(rpc, jotted) {
  const [rows, summary, oxygen] = await Promise.all([
    rpc(jotted ? 'open_needs' : 'station_needs'), rpc('location_summary'), rpc('oxygen_status'),
  ]);
  return { rows: jotted ? jottedRows(rows, summary) : rows, summary, oxygen };
}
