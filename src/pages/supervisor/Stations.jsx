import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { groupBy } from '../../lib/usage.js';
import { formatAge, formatDateTime, hoursSince } from '../../lib/time.js';
import { Badge, Loading, Notice, PageHeader, Stat } from '../../components/ui.jsx';

export default function Stations() {
  const summary = useAsync(() => rpc('location_summary'), 'stations');
  const rows = summary.data || [];
  const byRegion = groupBy(rows, (r) => (r.type === 'hub' ? 'Hub' : r.region_name || 'Other'));

  const stale = (at) => hoursSince(at) > 7 * 24;
  const totals = {
    stations: rows.filter((r) => r.type !== 'hub').length,
    needs: rows.reduce((sum, r) => sum + (r.open_needs || 0), 0),
    stale: rows.filter((r) => stale(r.last_count_at)).length,
    unconfirmed: rows.filter((r) => r.unconfirmed).length,
  };

  return (
    <div className="stack-lg">
      <PageHeader eyebrow="Supervisor" title="Stations" sub="Pick a station to see stock, count supplies, or restock.">
        <button type="button" className="btn" onClick={summary.reload}><RefreshCw size={16} aria-hidden /> Refresh</button>
      </PageHeader>
      {summary.error && <Notice kind="error">{summary.error}</Notice>}
      {summary.loading && !summary.data && <Loading />}
      {summary.data && (
        <div className="stats">
          <Stat label="Stations" value={totals.stations} hint="plus the Freehold hub" tone="primary" />
          <Stat label="Open needs" value={totals.needs} hint="waiting for a restock" tone={totals.needs ? 'warn' : 'ok'} />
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
                        ? <>Counted <b>{formatAge(l.last_count_at)} ago</b> by {l.last_count_by_name}</>
                        : <b>Never counted</b>}
                    </span>
                    {l.last_restock_at && <span title={formatDateTime(l.last_restock_at)}>Restocked {formatAge(l.last_restock_at)} ago by {l.last_restock_by_name}</span>}
                    {l.type === 'hub' && l.last_delivery_at && <span>Delivery {formatAge(l.last_delivery_at)} ago</span>}
                  </span>
                  {l.open_needs > 0 && <span className="station-card-foot"><Badge kind="accent">{l.open_needs} open need{l.open_needs === 1 ? '' : 's'}</Badge></span>}
                </span>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
