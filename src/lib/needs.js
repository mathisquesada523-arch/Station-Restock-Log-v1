import { askConfirm } from './ask.js';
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
export async function removeNeedPrompt(stationName, itemName, qty) {
  const ok = await askConfirm(`Remove the open request for ${qty ? `${qty} × ` : ''}${itemName} at ${stationName}? `
    + 'It stops showing in Needs and on the station. The record of who entered it is kept.', 'Remove request');
  return ok ? 'Removed from Needs' : null;
}

// Refresh the load list and empty pickups together. Never show a failed oxygen lookup as zero.
export async function loadNeeds(rpc) {
  const [rows, summary, oxygen] = await Promise.all([
    rpc('station_needs'), rpc('location_summary'), rpc('oxygen_status'),
  ]);
  return { rows, summary, oxygen };
}

export function deliveryGroups(rows, byItem) {
  return rollupNeeds(rows.filter(r => byItem[r.item_id]?.supply !== r.location_id));
}

export function deliveryStops(groups) {
  return groups.flatMap(group => group.stations.filter(station => station.needed > 0));
}
