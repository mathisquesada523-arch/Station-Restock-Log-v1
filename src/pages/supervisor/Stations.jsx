import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { groupBy } from '../../lib/usage.js';
import { formatAge, formatDateTime } from '../../lib/time.js';
import { Badge, Loading, Notice, PageHeader } from '../../components/ui.jsx';

export default function Stations() {
  const summary = useAsync(() => rpc('location_summary'), 'stations');
  const rows = summary.data || [];
  const byRegion = groupBy(rows, (r) => (r.type === 'hub' ? 'Hub' : r.region_name || 'Other'));

  return (
    <div className="stack-lg">
      <PageHeader title="Stations" sub="Select a station to view stock, count supplies, or restock.">
        <button type="button" className="btn" onClick={summary.reload}>Refresh</button>
      </PageHeader>
      {summary.error && <Notice kind="error">{summary.error}</Notice>}
      {summary.loading && !summary.data && <Loading />}
      {[...byRegion.entries()].map(([region, list]) => (
        <section key={region} className="stack-sm">
          <h2 className="section-title">{region}</h2>
          <div className="card-list">
            {list.map((l) => (
              <Link key={l.location_id} to={`/stations/${l.location_id}`} className="row-link station-row">
                <span className="stack-xs">
                  <span className="row-title">
                    <strong>{l.name}</strong>
                    <Badge>{l.type === 'hub' ? 'Hub' : l.type === 'main' ? 'Main' : 'Sub'}</Badge>
                    {l.unconfirmed && <Badge kind="warn" title="Setup is a best guess until an admin confirms it">UNCONFIRMED</Badge>}
                    {l.open_needs > 0 && <Badge kind="accent">{l.open_needs} need{l.open_needs === 1 ? '' : 's'}</Badge>}
                  </span>
                  <span className="muted small">
                    {l.last_count_at
                      ? <>Counted {formatDateTime(l.last_count_at)} by {l.last_count_by_name} ({formatAge(l.last_count_at)} ago)</>
                      : 'Never counted'}
                    {l.last_restock_at && <> · Restocked {formatAge(l.last_restock_at)} ago by {l.last_restock_by_name}</>}
                    {l.type === 'hub' && l.last_delivery_at && <> · Delivery {formatAge(l.last_delivery_at)} ago</>}
                  </span>
                </span>
                <ChevronRight size={22} aria-hidden />
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
