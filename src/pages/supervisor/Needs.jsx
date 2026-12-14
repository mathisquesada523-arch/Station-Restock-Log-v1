import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Truck } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { rollupNeeds } from '../../lib/needs.js';
import { Badge, EmptyState, Loading, Notice, PageHeader } from '../../components/ui.jsx';

// What each station needs: PAR minus on hand (EMT usage lowers on hand), or what a
// walkthrough asked for, whichever is more. Grouped region -> station -> items.
export default function Needs({ sampleRows }) {
  const { can } = useAuth();
  const needs = useAsync(() => sampleRows ?? rpc('station_needs'), sampleRows ?? 'station-needs');
  const regions = useMemo(() => rollupNeeds(needs.data), [needs.data]);
  const [regionFilter, setRegionFilter] = useState('all');
  const [showTotals, setShowTotals] = useState({});

  const shown = regions.filter((r) => regionFilter === 'all' || r.name === regionFilter);
  const totalNeeded = regions.reduce((s, r) => s + r.needed, 0);
  const totalChecks = regions.reduce((s, r) => s + r.checks, 0);

  return (
    <div className="stack-lg">
      <PageHeader title="Restock needs" sub="See what to load for each region and where to drop it off.">
        <button type="button" className="btn" onClick={needs.reload}>Refresh</button>
      </PageHeader>
      {needs.error && <Notice kind="error">{needs.error}</Notice>}
      {needs.loading && !needs.data && <Loading />}

      {totalChecks > 0 && (
        <Notice kind="warn" title={`${totalChecks} stock count${totalChecks === 1 ? ' needs' : 's need'} verification`}>
          Open a flagged item below to see why its recorded stock is below zero.
        </Notice>
      )}

      {needs.data && regions.length === 0 && (
        <EmptyState title="Nothing needed right now">Every station is at PAR, or no PAR is set yet.{can('admin.manage') && <> <Link to="/admin/par">Set PAR levels</Link>.</>}</EmptyState>
      )}

      {regions.length > 1 && (
        <div className="chips" role="radiogroup" aria-label="Region">
          {[['all', `All (${totalNeeded})`], ...regions.map((r) => [r.name, `${r.name} (${r.needed})`])].map(([v, l]) => (
            <button key={v} type="button" role="radio" aria-checked={regionFilter === v} className={regionFilter === v ? 'chip on' : 'chip'} onClick={() => setRegionFilter(v)}>{l}</button>
          ))}
        </div>
      )}

      {shown.map((region) => (
        <section key={region.name} className="stack" aria-label={`${region.name} region`}>
          <div className="card-head">
            <div>
              <h2>{region.name}</h2>
              <span className="muted small">
                {region.needed} to bring · {region.stations.filter((s) => s.needed > 0).length} station{region.stations.filter((s) => s.needed > 0).length === 1 ? '' : 's'}
                {region.checks > 0 && ` · ${region.checks} to check`}
              </span>
            </div>
            {region.totals.length > 0 && (
              <button type="button" className="btn btn-sm" aria-expanded={Boolean(showTotals[region.name])}
                onClick={() => setShowTotals((t) => ({ ...t, [region.name]: !t[region.name] }))}>
                {showTotals[region.name] ? 'Hide load list' : 'View load list'}
              </button>
            )}
          </div>

          {showTotals[region.name] && (
            <div className="card stack-sm">
              <strong>{region.name}: total to load</strong>
              <ul className="plain-list">
                {region.totals.map((t) => (
                  <li key={t.item_id} className="need-row">
                    <span>{t.item_name}<div className="muted small">{t.category}{t.pack_note ? ` · ${t.pack_note}` : ''} · {t.stations} station{t.stations === 1 ? '' : 's'}</div></span>
                    <span className="need-qty"><strong>{t.needed}</strong></span>
                    <details className="stock-explanation small">
                      <summary>Station quantities</summary>
                      <ul className="plain-list">
                        {region.stations.flatMap((station) => station.items
                          .filter((row) => row.item_id === t.item_id && row.needed > 0)
                          .map((row) => <li key={station.id}>{station.name}: {row.needed}</li>))}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {region.stations.map((st) => (
            <div key={st.id} className="card stack-sm">
              <div className="card-head">
                <div>
                  <h3>{st.name} {st.type === 'main' && <Badge>Main</Badge>}</h3>
                  <span className="muted small">
                    {st.needed > 0 ? `${st.items.filter((i) => i.needed > 0).length} item${st.items.filter((i) => i.needed > 0).length === 1 ? '' : 's'} · ${st.needed} to bring` : 'Nothing to bring'}
                    {st.checks > 0 && ` · ${st.checks} to check`}
                  </span>
                </div>
                {can('walkthrough.write') && (
                  <span className="row-wrap">
                    {st.checks > 0 && <Link to={`/stations/${st.id}/walkthrough`} className="btn btn-sm">Verify stock</Link>}
                    {st.needed > 0 && <Link to={`/stations/${st.id}/restock`} className="btn btn-sm btn-primary"><Truck size={16} aria-hidden /> Record restock</Link>}
                  </span>
                )}
              </div>
              <ul className="plain-list">
                {st.items.map((r) => (
                  <li key={r.item_id} className="need-row">
                    <span>
                      <strong>{r.item_name}</strong>
                      {r.pack_note && <span className="muted small"> · {r.pack_note}</span>}
                      <div className="muted small">
                        {r.par_set ? `On hand ${r.on_hand} of PAR ${r.par}` : `On hand ${r.on_hand} · PAR not set`}
                        {r.requested > 0 && ` · ${r.requested} requested`}
                      </div>
                      {r.check_flag && (
                        <details className="stock-explanation small">
                          <summary>Why verify stock?</summary>
                          <p>Recorded usage or transfers exceed the stock recorded here. Count what is physically on the shelf before relying on this number.</p>
                          {can('walkthrough.write') && <Link to={`/stations/${st.id}/walkthrough`}>Open station count</Link>}
                          {!r.par_set && can('admin.manage') && <> · <Link to="/admin/par">Set a stock target</Link></>}
                        </details>
                      )}
                    </span>
                    <span className="need-qty">
                      {r.needed > 0 && <strong>{r.needed} to bring</strong>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
