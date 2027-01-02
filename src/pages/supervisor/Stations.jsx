import StationPrint from '../../components/StationPrint.jsx';
import { Link } from 'react-router-dom';
import { query, rpc } from '../../lib/supabase.js';
import { deliveryGroups, deliveryStops } from '../../lib/needs.js';
import { useAsync, useItemPacks, useItemUnits, useSupply } from '../../lib/hooks.js';
import { deliveryTotal } from '../../lib/pack.js';
import { groupBy } from '../../lib/usage.js';
import { formatAgo, formatDateTime, hoursSince } from '../../lib/time.js';
import { Badge, Loading, Notice, PageHeader, Stat, RefreshButton } from '../../components/ui.jsx';

export default function Stations() {
  const supply = useSupply(query);
  const summary = useAsync(async () => {
    const [locations, needs] = await Promise.all([rpc('location_summary'), rpc('station_needs')]);
    return { locations, needs };
  }, 'stations');
  const rows = summary.data?.locations || [];
  const stops = deliveryStops(deliveryGroups(summary.data?.needs || [], supply.byItem));
  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const itemOf = (id) => packs[id] || { unit: units[id] };
  const deliveries = new Map(stops.map(s => [s.id, deliveryTotal(s.items, itemOf)]));
  const byRegion = groupBy(rows, (r) => (r.type === 'hub' ? 'Hub' : r.region_name || 'Other'));

  const stale = (at) => hoursSince(at) > 7 * 24;
  const totals = {
    stations: rows.filter((r) => r.type !== 'hub').length,
    stale: rows.filter((r) => stale(r.last_count_at)).length,
    unconfirmed: rows.filter((r) => r.unconfirmed).length,
  };

  return (
    <div className="stack-lg">
      <PageHeader eyebrow="Supervisor" title="Stations" sub="Pick a station to see stock, count supplies, or restock.">
        <RefreshButton source={summary} />
        <StationPrint locations={rows} supply={supply} />
      </PageHeader>
      {summary.error && <Notice kind="error">{summary.error}</Notice>}
      {summary.loading && !summary.data && <Loading />}
      {summary.data && (
        <div className="stats">
          <Stat label="Stations" value={totals.stations} hint="plus the Freehold hub" tone="primary" />
          <Stat label="Restock stops" value={supply.ready ? stops.length : "—"} hint="stations needing supplies" />
          <Stat label="Count overdue" value={totals.stale} hint="not counted in 7 days" tone={totals.stale ? 'danger' : 'ok'} />
          <Stat label="Unconfirmed setup" value={totals.unconfirmed} hint="admin to confirm" tone={totals.unconfirmed ? 'warn' : 'ok'} />
        </div>
      )}
      {[...byRegion.entries()].map(([region, list]) => (
        <section key={region} className="stack-sm">
          <h2 className="section-title">{region}</h2>
          <div className="station-cards">
            {list.map((l) => (
              <Link key={l.location_id} to={`/stations/${l.location_id}`} className={`station-card is-${l.type}`}>
                <span className="station-num" aria-hidden>{l.type === 'hub' ? 'HQ' : l.station_number ?? l.name.replace(/\D/g, '')}</span>
                <span className="station-card-body">
                  <span className="station-card-title">
                    <strong>{l.name}</strong>
                    <Badge>{l.type === 'hub' ? 'Hub' : l.type === 'main' ? 'Main' : 'Sub'}</Badge>
                    {l.unconfirmed && <Badge kind="warn" title="Setup is a best guess until an admin confirms it">Unconfirmed</Badge>}
                  </span>
                  <span className="station-card-meta">
                    <span>
                      <span className={`dot ${stale(l.last_count_at) ? 'danger' : ''}`} aria-hidden />{' '}
                      {l.last_count_at
                        ? <>Counted <b>{formatAgo(l.last_count_at)}</b> by {l.last_count_by_name}</>
                        : <b>Never counted</b>}
                    </span>
                    {l.last_restock_at && <span title={formatDateTime(l.last_restock_at)}>Restocked {formatAgo(l.last_restock_at)} by {l.last_restock_by_name}</span>}
                    {l.type === 'hub' && l.last_delivery_at && <span>Delivery {formatAgo(l.last_delivery_at)}</span>}
                  </span>
                  {supply.ready && deliveries.has(l.id) && <span className="station-card-foot"><Badge kind="accent">{deliveries.get(l.id).toLocaleString()} units to deliver</Badge></span>}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
