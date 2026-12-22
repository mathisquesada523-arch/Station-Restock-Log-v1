import { formatDate, formatTime } from './time.js';

// stock_levels supplies the timestamp of the last non-void count per item.
// Do not substitute on_hand, which includes later transfers and usage.
export function countLines(stock, events, voids, sources) {
  const reversed = new Set(voids.map(v => v.corrects_event_id));
  const latest = new Map();
  for (const e of events) {
    if (reversed.has(e.id)) continue;
    const key = [e.location_id, e.item_id, e.occurred_at].join('/');
    if (!latest.has(key) || latest.get(key).id < e.id) latest.set(key, e);
  }
  return stock.map(r => {
    const key = [r.location_id, r.item_id, r.last_count_at].join('/');
    const qty = latest.get(key)?.quantity;
    if (r.last_count_at && qty == null) throw new Error('Could not verify all counts. Refresh Stations and try again.');
    const gap = qty != null && r.par_set ? Math.max(0, r.par - qty) : null;
    return { ...r, qty, gap, local: sources[r.item_id]?.supply === r.location_id };
  });
}

export function stationReports(lines, locations) {
  const reports = [
    { name: 'Latest counts', keep: () => true },
    { name: 'Below PAR', keep: r => r.gap > 0 },
    { name: 'Restock needed', keep: r => r.gap > 0 && !r.local, delivery: true },
  ];
  return reports.map(({ name, keep, delivery }) => ({
    name,
    columns: ['Supply','Pack','Last count','Counted','PAR','Short', delivery ? 'Packed' : 'Counted by'],
    sheets: locations.map(l => {
      const items = lines.filter(r => r.location_id === l.location_id);
      const missing = items.filter(r => r.qty == null).length;
      const rows = items.filter(keep).map(r => [r.item_name, r.pack_note,
        r.last_count_at ? formatDate(r.last_count_at) + '\n' + formatTime(r.last_count_at) : 'Never',
        r.qty, r.par_set ? r.par : 'Unset', r.gap, delivery ? '□' : r.last_count_by_name]);
      return {
        heading: l.name, rows,
        note: ['Latest count per supply against current PAR. Excludes later movements and requests.',
          missing && missing + ' never counted (no shortage calculated).',
          delivery && 'Excludes items supplied here. Check current needs before delivery.'].filter(Boolean).join(' '),
      };
    }).filter(s => s.rows.length || locations.length === 1),
  }));
}
