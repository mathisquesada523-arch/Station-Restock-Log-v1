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
export default function Needs() {
  const { can } = useAuth();
  const needs = useAsync(() => rpc('station_needs'), 'station-needs');
  const regions = useMemo(() => rollupNeeds(needs.data), [needs.data]);
  const [regionFilter, setRegionFilter] = useState('all');
  const [showTotals, setShowTotals] = useState({});

  const shown = regions.filter((r) => regionFilter === 'all' || r.name === regionFilter);
  const totalNeeded = regions.reduce((s, r) => s + r.needed, 0);
  const totalChecks = regions.reduce((s, r) => s + r.checks, 0);

  return (
    <div className="stack-lg">
      <PageHeader title="Needs" sub="What each station needs to get back to PAR, by region.">
        <button type="button" className="btn" onClick={needs.reload}>Refresh</button>
      </PageHeader>
      {needs.error && <Notice kind="error">{needs.error}</Notice>}
      {needs.loading && !needs.data && <Loading />}

      {needs.data && (
        <p className="muted small">
          How it works: an EMT log lowers a station&apos;s on-hand count. Needed = PAR minus on hand.
          A station needs a PAR and a first walkthrough count before the numbers are exact.
        </p>
      )}

      {totalChecks > 0 && (
        <Notice kind="warn" title={`${totalChecks} item${totalChecks === 1 ? '' : 's'} used with no count or PAR yet`}>
          These were logged at a station that was never counted, so on hand is below zero.
          Do a walkthrough count there{can('admin.manage') ? <>, and <Link to="/admin/par">set PAR</Link> for the station</> : ''} so Needs can say how many to bring.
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
                {showTotals[region.name] ? 'Hide region total' : 'Region total'}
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
                    <Link to={`/stations/${st.id}/walkthrough`} className="btn btn-sm">Count</Link>
                    <Link to={`/stations/${st.id}/restock`} className="btn btn-sm btn-primary"><Truck size={16} aria-hidden /> Restock</Link>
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
                    </span>
                    <span className="need-qty">
                      {r.needed > 0 ? <strong>{r.needed}</strong> : <span className="muted">—</span>}
                      {r.check_flag && <Badge kind="danger" title="Used since the last count. Count this item.">check</Badge>}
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
