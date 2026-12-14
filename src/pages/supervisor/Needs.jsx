import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { rollupNeeds } from '../../lib/needs.js';
import { EmptyState, Loading, Notice, PageHeader } from '../../components/ui.jsx';

const REGIONS = ['West', 'South', 'Central', 'Bayshore'];

export default function Needs({ sampleRows }) {
  const { can } = useAuth();
  const needs = useAsync(() => sampleRows ?? rpc('station_needs'), sampleRows ?? 'station-needs');
  const [params, setParams] = useSearchParams();
  const [checksOpen, setChecksOpen] = useState(false);
  const selected = params.get('region');
  const tab = params.get('view') === 'stops' ? 'stops' : 'load';
  const { reload } = needs;
  const returnState = { needsSearch: params.toString() };
  useEffect(() => {
    if (sampleRows) return;
    const refreshWhenVisible = () => { if (!document.hidden) reload(); };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [reload, sampleRows]);
  const groups = rollupNeeds(needs.data);
  const region = groups.find((group) => group.name === selected);
  const regionNames = [...new Set([...REGIONS, ...groups.map((group) => group.name)])];
  const title = (name) => REGIONS.includes(name) ? `Region ${REGIONS.indexOf(name) + 1} · ${name}` : name;
  const hasChecks = Boolean(region?.checks);
  const stops = (region?.stations ?? []).filter((station) => station.needed > 0);
  const stationRows = (region?.stations ?? []).filter((station) => station.needed > 0 || station.checks > 0);

  return (
    <div className="stack-lg operations-page">
      <PageHeader title={selected ? title(selected) : 'Restock needs'}
        sub={selected ? 'Load at Freehold, then check what goes to each stop.' : 'Choose a region to see its Freehold load and station drop-offs.'}>
        <button type="button" className="btn" onClick={needs.reload}>Refresh</button>
      </PageHeader>
      {needs.error && <Notice kind="error">{needs.error}</Notice>}
      {!needs.data && !needs.error && <Loading />}
      {needs.data && !selected && (
        <div className="card-list">
          {regionNames.map((name) => {
            const group = groups.find((entry) => entry.name === name);
            const stationCount = group?.stations.filter((station) => station.needed > 0).length ?? 0;
            return <Link className="row-link" key={name} to={`?region=${encodeURIComponent(name)}`}>
              <span className="stack-xs">
                <strong>{title(name)}</strong>
                <span className="muted small">
                  {stationCount ? `${group.totals.length} supply lines · ${stationCount} stop${stationCount === 1 ? '' : 's'}` : 'No quantities calculated'}
                  {group?.checks > 0 && ` · ${group.checks} count discrepancies`}
                </span>
              </span>
              <span aria-hidden>›</span>
            </Link>;
          })}
        </div>
      )}
      {needs.data && selected && <>
        <Link className="back-link" to="/needs">← All regions</Link>
        <div className="segmented" role="group" aria-label="Regional restock view">
          {[['load', 'Freehold load list'], ['stops', 'Station drop-offs']].map(([value, label]) =>
            <button className={tab === value ? 'seg on' : 'seg'} type="button" key={value}
              aria-pressed={tab === value} onClick={() => setParams({ region: selected, view: value })}>{label}</button>)}
        </div>
        {tab === 'load' && stops.length === 0 && <EmptyState title="No quantities calculated for this region">
          {hasChecks ? 'Open Station drop-offs to see which supplies were used and where. Set a stock target or enter a request to calculate what to bring.'
            : 'Supplies appear when a station has an open request or falls below a stock target.'}
        </EmptyState>}
        {tab === 'load' && stops.length > 0 && (
          <section className="card stack-sm" aria-label="Freehold load list">
            <h2>Load at Freehold</h2>
            <ul className="plain-list">
              {region.totals.map((item) => <li key={item.item_id} className="need-row">
                <span><strong>{item.item_name}</strong>{item.pack_note && <div className="muted small">{item.pack_note}</div>}</span>
                <strong>{item.needed}</strong>
                <details className="stock-explanation small">
                  <summary>Station quantities</summary>
                  <ul className="plain-list">
                    {stops.flatMap((station) => station.items
                      .filter((row) => row.item_id === item.item_id && row.needed > 0)
                      .map((row) => <li key={station.id}>{station.name}: {row.needed}</li>))}
                  </ul>
                </details>
              </li>)}
            </ul>
          </section>
        )}
        {tab === 'stops' && stationRows.length === 0 && <EmptyState title="No station drop-offs to plan">
          No open requests, calculated shortages, or below-zero stock balances in this region.
        </EmptyState>}
        {tab === 'stops' && stationRows.map((station) => <section key={station.id} className="card stack-sm">
          <div className="card-head">
            <h2>{station.name}</h2>
            {can('walkthrough.write') && <Link className="btn btn-primary btn-sm" state={returnState} to={`/stations/${station.id}/restock?source=hub`}>Record drop-off</Link>}
          </div>
          <ul className="plain-list">
            {station.items.filter((item) => item.needed > 0 || item.check_flag).map((item) => <li key={item.item_id} className="need-row">
              <div>
                <strong>{item.item_name}</strong>
                {item.check_flag && <div className="muted small">Recorded stock balance: {item.on_hand}.</div>}
              </div>
              {item.needed > 0 ? <strong>{item.needed} to bring</strong> : <span className="muted small">Quantity to bring unknown</span>}
            </li>)}
          </ul>
        </section>)}
        {tab === 'load' && hasChecks && <details className="card" open={checksOpen} onToggle={(event) => setChecksOpen(event.currentTarget.open)}>
          <summary>{region.checks} below-zero stock balance{region.checks === 1 ? '' : 's'}</summary>
          <p className="muted small">The log shows more items leaving than were recorded in stock. Count stock if the recorded balance is wrong, or record the actual quantity delivered if you restocked.</p>
          {region.stations.filter((station) => station.checks > 0).map((station) => <div className="need-row" key={station.id}>
            <div>
              <strong>{station.name}</strong>
              <ul className="plain-list small">
                {station.items.filter((item) => item.check_flag).map((item) =>
                  <li className="muted" key={item.item_id}>{item.item_name} · Recorded balance {item.on_hand}</li>)}
              </ul>
            </div>
            {can('walkthrough.write') && <div className="row-wrap">
              <Link className="btn btn-sm" state={returnState} to={`/stations/${station.id}/walkthrough`}>Count stock</Link>
              <Link className="btn btn-sm" state={returnState} to={`/stations/${station.id}/restock?source=hub`}>Record restock</Link>
            </div>}
          </div>)}
        </details>}
      </>}
    </div>
  );
}
