import { useState } from 'react';
import { useAsync, useItemPacks, useItemUnits } from '../lib/hooks.js';
import { query } from '../lib/supabase.js';
import { countLines, stationReports } from '../lib/countPrint.js';
import PrintReport, { ReportPicker } from './PrintReport.jsx';

async function pages(build) {
  const out = [];
  for (let offset = 0; ; offset += 500) {
    const page = await query(sb => build(sb).range(offset, offset + 499));
    out.push(...page);
    if (page.length < 500) return out;
  }
}

async function loadCounts(id, sources) {
  const stock = await pages(sb => sb.rpc('stock_levels', { p_location: id || null })
    .order('location_id').order('category').order('item_sort').order('item_id'));
  const first = stock.map(r => r.last_count_at).filter(Boolean).sort()[0];
  if (!first) return countLines(stock, [], [], sources);
  const events = await pages(sb => {
    const q = sb.from('stock_events').select('id,item_id,location_id,occurred_at,quantity')
      .eq('event_type','count').eq('is_void',false).gte('occurred_at',first).order('id');
    return id ? q.eq('location_id',id) : q;
  });
  const voids = await pages(sb => sb.from('stock_events').select('corrects_event_id').eq('is_void',true).order('id'));
  return countLines(stock, events, voids, sources);
}

function Counts({ locations, sources, ...props }) {
  const [id, setId] = useState(locations.length === 1 ? locations[0].location_id : '');
  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const result = useAsync(() => loadCounts(id, sources), 'station-print');
  const lines = (result.data || []).map((row) => ({ ...row, ...(packs[row.item_id] || {}), unit: packs[row.item_id]?.unit || units[row.item_id] || 'each' }));
  const scope = locations.filter(l => !id || id === l.location_id);
  return <ReportPicker {...props} loading={result.loading} error={result.error}
    controls={locations.length > 1 && <label className="field">Location
      <select value={id} onChange={e => setId(e.target.value)}>
        <option value="">All locations</option>
        {locations.map(l => <option key={l.location_id} value={l.location_id}>{l.name}</option>)}
      </select>
    </label>}
    reports={stationReports(lines, scope)} />;
}

export default function StationPrint({ locations, supply }) {
  return <PrintReport title="Station stock" disabled={!locations.length || !supply.ready}>
    {props => <Counts {...props} locations={locations} sources={supply.byItem} />}
  </PrintReport>;
}
