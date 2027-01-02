import { naturalByGroup } from './sort.js';
import { formatDate, formatTime } from './time.js';
import { supplyGroups } from './usage.js';
import { deliveryLabel, packCaption, stockLabel } from './pack.js';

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

function countSheetRows(items, keep, delivery) {
  return items.filter(keep).map(r => [r.item_name, packCaption(r) || '',
    r.last_count_at ? formatDate(r.last_count_at) + '\n' + formatTime(r.last_count_at) : 'Never',
    r.qty == null ? r.qty : stockLabel(r.qty, r), r.par_set ? stockLabel(r.par, r) : 'Unset',
    r.gap == null ? r.gap : (delivery ? deliveryLabel(r.gap, r) : stockLabel(r.gap, r)), delivery ? '□' : r.last_count_by_name]);
}

// Blank count sheets follow the station count page: categories in count order,
// then supply names the way people read them.
function blankCountSheet(location, items) {
  const ordered = naturalByGroup(items, r => r.category, r => r.item_name);
  const groups = supplyGroups(ordered, 'Other').map(([name, list]) => ({
    name,
    rows: list.map(r => [r.item_name, r.par_set ? stockLabel(r.par, r) : '—', '']),
  }));
  return {
    heading: location.name,
    groups,
    rows: groups.flatMap(g => g.rows),
    notes: true,
    note: 'Write the count beside each supply.',
  };
}

// Pair each category down the left column, then down the right, so a counter
// can follow the same order as the count page.
export function blankCountPairs(groups) {
  const out = [];
  for (const group of groups || []) {
    if (group.name) out.push({ type: 'cat', name: group.name });
    const rows = group.rows || [];
    const mid = Math.ceil(rows.length / 2);
    for (let i = 0; i < mid; i += 1) {
      out.push({ type: 'pair', left: rows[i], right: rows[i + mid] || null });
    }
  }
  return out;
}

export function stationReports(lines, locations) {
  const reports = [
    { name: 'Latest counts', keep: () => true },
    { name: 'Below PAR', keep: r => r.gap > 0 },
    { name: 'Restock needed', keep: r => r.gap > 0 && !r.local, delivery: true },
  ];
  const counted = reports.map(({ name, keep, delivery }) => ({
    name,
    columns: ['Supply','Pack','Last count','Counted','PAR','Short', delivery ? 'Packed' : 'Counted by'],
    sheets: locations.map(l => {
      const items = lines.filter(r => r.location_id === l.location_id);
      const missing = items.filter(r => r.qty == null).length;
      return {
        heading: l.name, rows: countSheetRows(items, keep, delivery),
        note: ['Latest count per supply against current PAR. Excludes later movements and requests.',
          missing && missing + ' never counted (no shortage calculated).',
          delivery && 'Excludes items supplied here. Check current needs before delivery.'].filter(Boolean).join(' '),
      };
    }).filter(s => s.rows.length || locations.length === 1),
  }));
  counted.push({
    name: 'Blank for count',
    blankHeader: true,
    writeIn: true,
    twoColumn: true,
    columns: ['Supply', 'PAR', 'Count'],
    sheets: locations.map(l => blankCountSheet(l, lines.filter(r => r.location_id === l.location_id)))
      .filter(s => s.rows.length || locations.length === 1),
  });
  return counted;
}
