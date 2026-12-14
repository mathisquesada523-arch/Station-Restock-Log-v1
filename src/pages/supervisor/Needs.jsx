import { Link } from 'react-router-dom';
import { Truck } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { groupBy } from '../../lib/usage.js';
import { formatAge, hoursSince } from '../../lib/time.js';
import { Badge, EmptyState, Loading, Notice, PageHeader } from '../../components/ui.jsx';

// Everything stations asked for, grouped by station so a supervisor at the main can load up and go.
export default function Needs() {
  const { can } = useAuth();
  const needs = useAsync(() => rpc('open_needs', { p_location: null }), 'needs');
  const rows = needs.data || [];
  const byStation = groupBy(rows, (r) => r.location_id);

  return (
    <div className="stack-lg">
      <PageHeader title="Needs" sub="Open requests from walkthroughs, with what's still left to bring.">
        <button type="button" className="btn" onClick={needs.reload}>Refresh</button>
      </PageHeader>
      {needs.error && <Notice kind="error">{needs.error}</Notice>}
      {needs.loading && !needs.data && <Loading />}
      {needs.data && rows.length === 0 && <EmptyState title="No open needs">Needs appear here after a walkthrough.</EmptyState>}

      {[...byStation.entries()].map(([locId, list]) => {
        const total = list.reduce((s, r) => s + r.remaining, 0);
        return (
          <section key={locId} className="card stack-sm">
            <div className="card-head">
              <div>
                <h2>{list[0].location_name}</h2>
                <span className="muted small">{list.length} item{list.length === 1 ? '' : 's'} · {total} total to bring</span>
              </div>
              {can('walkthrough.write') && (
                <Link to={`/stations/${locId}/restock`} className="btn btn-primary"><Truck size={20} aria-hidden /> Restock</Link>
              )}
            </div>
            <ul className="plain-list">
              {list.map((r) => (
                <li key={r.need_id} className="need-row">
                  <span>
                    <strong>{r.item_name}</strong>
                    {r.pack_note && <span className="muted small"> · {r.pack_note}</span>}
                    <div className="muted small">
                      Asked {formatAge(r.created_at)} ago{r.created_by_name ? ` by ${r.created_by_name}` : ''}
                      {r.filled > 0 && ` · ${r.filled} of ${r.quantity_needed} brought`}
                      {r.source === 'computed_from_par' && ' · from PAR'}
                    </div>
                  </span>
                  <span className="need-qty">
                    <strong>{r.remaining}</strong>
                    {hoursSince(r.created_at) > 72 && <Badge kind="warn">old</Badge>}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
