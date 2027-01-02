import PrintReport, { ReportPicker } from '../../components/PrintReport.jsx';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, ClipboardList, Truck } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { GOOGLE_MAX_WAYPOINTS, googleRouteUrl, loadAddresses } from '../../lib/maps.js';
import { loadNeeds, removeNeedPrompt } from '../../lib/needs.js';
import { useAsync, useItemPacks, useItemUnits, useSort, useSupply } from '../../lib/hooks.js';
import { deliveryLabel, deliveryTotal, packCaption, stockLabel } from '../../lib/pack.js';
import { qtyLabel } from '../../lib/units.js';
import { sortRows } from '../../lib/sort.js';
import { useAuth } from '../../auth/context.js';
import { deliveryGroups, deliveryStops } from '../../lib/needs.js';
import { tankCount } from '../../lib/oxygen.js';
import { EmptyState, Loading, MapButtons, Notice, PageHeader, SortBar, Stat, RefreshButton } from '../../components/ui.jsx';

const LINE_SORT = { item: (r) => r.item_name, qty: (r) => r.needed };
const STOP_SORT = { station: (st) => st.name, qty: (st) => st.needed };
const REGIONS = ['West', 'South', 'Central', 'Bayshore'];

export default function Needs() {
  const { can } = useAuth();
  const snapshot = useAsync(() => loadNeeds(rpc), 'station-needs');
  const needs = { ...snapshot, data: snapshot.data?.rows };
  const [params, setParams] = useSearchParams();
  const [checksOpen, setChecksOpen] = useState(false);
  const { sort, onSort } = useSort();
  const addresses = useAsync(() => loadAddresses(query), 'addresses');
  // Oxygen: items restocked from another station (Station 32), and empty tanks waiting for pickup.
  const supply = useSupply(query);
  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const itemOf = (id) => packs[id] || { unit: units[id] };
  const places = snapshot;
  const [removeMsg, setRemoveMsg] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [openStops, setOpenStops] = useState(() => new Set());
  const toggleStop = (id, open) => setOpenStops((prev) => {
    if (prev.has(id) === open) return prev;
    const next = new Set(prev);
    if (open) next.add(id); else next.delete(id);
    return next;
  });
  const removeNeed = async (station, item) => {
    const reason = await removeNeedPrompt(station.name, item.item_name, item.requested);
    if (reason === null) return;
    setBusyKey(`${station.id}:${item.item_id}`);
    setRemoveMsg(null);
    try {
      await rpc('cancel_station_needs', { p_location_id: station.id, p_item_id: item.item_id, p_reason: reason });
      setRemoveMsg({ kind: 'ok', text: `Removed the request for ${item.item_name} at ${station.name}.` });
      reload();
    } catch (err) {
      setRemoveMsg({ kind: 'error', text: err.message });
    } finally {
      setBusyKey(null);
    }
  };
  const selected = params.get('region');
  const tab = params.get('view') === 'stops' ? 'stops' : 'load';
  const { reload } = needs;
  const returnState = { needsSearch: params.toString() };
  useEffect(() => {
    const refreshWhenVisible = () => { if (!document.hidden) reload(); };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [reload]);
  // A station never needs to be brought what it supplies itself (Station 32 and its oxygen tanks).
  const groups = deliveryGroups(needs.data || [], supply.byItem);
  const region = groups.find((group) => group.name === selected);
  const regionNames = [...new Set([...REGIONS, ...groups.map((group) => group.name)])];
  const title = (name) => REGIONS.includes(name) ? `Region ${REGIONS.indexOf(name) + 1} · ${name}` : name;
  const hasChecks = Boolean(region?.checks);
  const stops = (region?.stations ?? []).filter((station) => station.needed > 0);
  const stationRows = (region?.stations ?? []).filter((station) => station.needed > 0 || station.checks > 0);
  const placeName = (lid) => places.data?.summary.find((l) => l.location_id === lid)?.name || 'another station';
  const emptiesAt = (lid) => (places.data?.oxygen || []).filter((r) => r.location_id === lid && r.empties > 0);
  const emptiesText = (lid) => emptiesAt(lid).map((r) => tankCount(r.empties, r.item_name)).join(' · ');
  const regionEmpties = (places.data?.summary || []).filter((l) => l.region_name === selected && emptiesAt(l.location_id).length > 0);
  const sourceOf = (itemId) => supply.byItem[itemId]?.supply || null;
  // One load list per place things come from: Freehold first, then e.g. Station 32 for oxygen.
  const loadLists = (() => {
    if (!supply.ready) return [];
    const map = new Map();
    for (const t of region?.totals || []) {
      if (supply.byItem[t.item_id]?.emptyOf) continue;
      const key = sourceOf(t.item_id) || 'hub';
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(t);
    }
    return [...map.entries()].sort(([a], [b]) => (a === 'hub' ? -1 : b === 'hub' ? 1 : 0));
  })();

  const pickupName = (from) => from === 'hub' ? 'Freehold' : placeName(from);
  const pickup = loadLists.length === 1 ? pickupName(loadLists[0][0]) : null;

  return (
    <div className="stack-lg operations-page">
      <PageHeader eyebrow={selected ? 'Restock run' : 'Supervisor'} title={selected ? title(selected) : 'Restock needs'}
        sub={!selected ? 'Choose a region to see pickups and station drop-offs.'
          : pickup ? `Load at ${pickup}, then check each stop.` : 'Check each pickup location before heading to the stations.'}>
        <RefreshButton source={needs} />
        <PrintReport title="Restock needs" disabled={!supply.ready || !snapshot.data || !!snapshot.error}>
          {props => <NeedsPrint {...props} groups={groups} selected={selected}
            pickupFor={id => pickupName(sourceOf(id) || 'hub')} units={units} packs={packs} />}
        </PrintReport>
      </PageHeader>
      <div className="row-wrap needs-mode">
        {can('walkthrough.write') && (
          <Link className="btn needs-reports" to={{ pathname: '/needs/fto-reports', search: params.toString() }}>
            <ClipboardList size={18} aria-hidden /> FTO reports <ArrowRight size={16} aria-hidden />
          </Link>
        )}
      </div>
      {needs.data && !selected && (
        <div className="stats">
          <Stat label="Units to deliver" value={groups.reduce((sum, g) => sum + g.stations.reduce((n, station) => n + deliveryTotal(station.items, itemOf), 0), 0).toLocaleString()} hint="across all regions" tone="primary" />
          <Stat label="Stops" value={deliveryStops(groups).length} hint="stations needing supplies" />
          <Stat label="Supply lines" value={groups.reduce((sum, g) => sum + g.totals.length, 0)} hint="item × region" />
          {<Stat label="Count discrepancies" value={groups.reduce((sum, g) => sum + g.checks, 0)} hint="balance below zero" tone={groups.some((g) => g.checks) ? 'danger' : 'ok'} />}
        </div>
      )}
      {needs.data && selected && region && (
        <div className="stats">
          <Stat label="Units to load" value={region.stations.reduce((n, station) => n + deliveryTotal(station.items, itemOf), 0).toLocaleString()} hint={`${region.totals.length} supply line${region.totals.length === 1 ? '' : 's'}`} tone="primary" />
          <Stat label="Stops" value={stops.length} hint="stations on this run" />
          {<Stat label="Count discrepancies" value={region.checks} hint="balance below zero" tone={region.checks ? 'danger' : 'ok'} />}
        </div>
      )}
      {needs.error && <Notice kind="error">{needs.error}</Notice>}
      {removeMsg && <Notice kind={removeMsg.kind}>{removeMsg.text}</Notice>}
      {!needs.data && !needs.error && <Loading />}
      {needs.data && !selected && (
        <div className="region-cards">
          {regionNames.map((name) => {
            const group = groups.find((entry) => entry.name === name);
            const stationCount = group?.stations.filter((station) => station.needed > 0).length ?? 0;
            return <Link className="region-card" key={name} to={`?region=${encodeURIComponent(name)}`}>
              <span className="region-card-head">
                <span>
                  <span className="eyebrow">{REGIONS.includes(name) ? `Region ${REGIONS.indexOf(name) + 1}` : 'Region'}</span>
                  <strong>{name}</strong>
                </span>
                <Truck size={22} aria-hidden className="muted" />
              </span>
              <span className="region-card-nums">
                <div><b>{(group?.stations ?? []).reduce((n, station) => n + deliveryTotal(station.items, itemOf), 0).toLocaleString()}</b><span>units</span></div>
                <div><b>{stationCount}</b><span>stop{stationCount === 1 ? '' : 's'}</span></div>
                {<div className={group?.checks ? 'warn' : ''}><b>{group?.checks ?? 0}</b><span>to check</span></div>}
              </span>
              <span className="region-card-cta">{stationCount ? 'Open load list' : 'Nothing to load'} <ArrowRight size={16} aria-hidden /></span>
            </Link>;
          })}
        </div>
      )}
      {needs.data && selected && <>
        <Link className="back-link" to="/needs">← All regions</Link>
        <div className="segmented" role="group" aria-label="Regional restock view">
          {[['load', pickup ? `${pickup} load list` : 'Load list'], ['stops', 'Station drop-offs']].map(([value, label]) =>
            <button className={tab === value ? 'seg on' : 'seg'} type="button" key={value}
              aria-pressed={tab === value} onClick={() => setParams({ region: selected, view: value })}>{label}</button>)}
        </div>
        {!supply.ready && <Notice kind="warn">Waiting for pickup locations. Reload the page if they don’t appear.</Notice>}
        {tab === 'load' && stops.length === 0 && <EmptyState title='No quantities calculated for this region'>
          {hasChecks ? 'Open Station drop-offs to see which supplies were used and where. Set a PAR for these items to calculate what to bring.'
            : 'Supplies appear when a station has an open request or falls below a stock target.'}
        </EmptyState>}
        {tab === 'load' && stops.length > 0 && loadLists.map(([from, totals]) => (
          <section key={from} className="card stack-sm" aria-label={`${pickupName(from)} load list`}>
            <h2>Load at {pickupName(from)}</h2>
            <p className="muted small">To take off a request entered by mistake (or as an example), open Station drop-offs and press Remove request.</p>
            <ul className="plain-list">
              {sortRows(totals, LINE_SORT, sort).map((item) => <li key={item.item_id} className="need-row">
                <span><strong>{item.item_name}</strong>{packCaption({ ...item, ...itemOf(item.item_id) }) && <div className="muted small">{packCaption({ ...item, ...itemOf(item.item_id) })}</div>}</span>
                <span className="qty-pill">{qtyLabel(stops.reduce((sum, station) => sum + deliveryTotal(station.items.filter((row) => row.item_id === item.item_id), itemOf), 0), itemOf(item.item_id).unit)}</span>
                <details className="stock-explanation small">
                  <summary>Station quantities</summary>
                  <ul className="plain-list">
                    {stops.flatMap((station) => station.items
                      .filter((row) => row.item_id === item.item_id && row.needed > 0)
                      .map((row) => <li key={station.id}>{station.name}: {deliveryLabel(row.needed, itemOf(item.item_id))}</li>))}
                  </ul>
                </details>
              </li>)}
            </ul>
          </section>
        ))}
        {tab === 'stops' && stationRows.length === 0 && <EmptyState title="No station drop-offs to plan">
          No stations below PAR and no below-zero stock balances in this region.
        </EmptyState>}
        {(stops.length > 0 || stationRows.length > 0) && <SortBar sort={sort} onSort={onSort}
          options={tab === 'load' ? [['item', 'Item'], ['qty', 'Quantity']] : [['station', 'Station'], ['qty', 'Quantity'], ['item', 'Item']]} />}
        {tab === 'stops' && stops.length > 0 && (() => {
          const withAddress = sortRows(stops, STOP_SORT, sort).map((st) => addresses.data?.[st.id]).filter(Boolean);
          const url = googleRouteUrl(addresses.data?.hub, withAddress);
          const missing = stops.length - withAddress.length;
          return <p className="small row-wrap">
            {url && <a className="btn btn-sm" href={url} target="_blank" rel="noopener noreferrer">Whole run in Google Maps ({Math.min(withAddress.length, GOOGLE_MAX_WAYPOINTS + 1)} stop{withAddress.length === 1 ? '' : 's'})</a>}
            <span className="muted">
              {url ? 'Apple Maps takes one stop at a time: use the buttons on each station.' : 'Add station addresses (on each station page) to get directions here.'}
              {url && missing > 0 && ` ${missing} stop${missing === 1 ? ' has' : 's have'} no address yet.`}
              {withAddress.length > GOOGLE_MAX_WAYPOINTS + 1 && ` Google takes ${GOOGLE_MAX_WAYPOINTS + 1} stops at most; the rest are left off.`}
            </span>
          </p>;
        })()}
        {regionEmpties.length > 0 && <section className="card stack-sm" aria-label="Empty tanks to pick up">
          <h2>Empty tanks to pick up</h2>
          <p className="muted small">Not a need: crews left these after using a tank. Take them all back to {emptiesAt(regionEmpties[0].location_id)[0]?.supply_name || 'Station 32'} and drop the same number of full ones.</p>
          <ul className="plain-list">
            {regionEmpties.map((l) => <li key={l.location_id} className="need-row">
              <span><strong>{l.name}</strong><div className="muted small">{emptiesText(l.location_id)}</div></span>
              <span className="row-wrap">
                <span className="qty-pill">{emptiesAt(l.location_id).reduce((n, r) => n + r.empties, 0)} <small>empty</small></span>
                {can('walkthrough.write') && <Link className="btn btn-sm" state={returnState} to={`/stations/${l.location_id}/oxygen`}>Oxygen swap</Link>}
              </span>
            </li>)}
          </ul>
        </section>}
        {tab === 'stops' && stationRows.length > 1 && <p className="small row-wrap">
          <button type="button" className="link-btn" onClick={() => setOpenStops(new Set(stationRows.map((st) => st.id)))}>Open all</button>
          <button type="button" className="link-btn" onClick={() => setOpenStops(new Set())}>Close all</button>
        </p>}
        {tab === 'stops' && sortRows(stationRows, STOP_SORT, sort).map((station) => <details key={station.id} className="card stack-sm stop-drop"
          open={openStops.has(station.id)} onToggle={(event) => toggleStop(station.id, event.currentTarget.open)}>
          <summary className="stop-summary">
            <strong>{station.name}</strong>
            <span className="muted small">
              {station.needed > 0 ? `${deliveryTotal(station.items, itemOf).toLocaleString()} to bring · ${station.items.filter((i) => i.needed > 0).length} item${station.items.filter((i) => i.needed > 0).length === 1 ? '' : 's'}` : 'Nothing calculated'}
              {station.checks > 0 && ` · ${station.checks} to check`}
            </span>
          </summary>
          <div className="card-head">
            <MapButtons address={addresses.data?.[station.id]} />
            {can('walkthrough.write') && (!station.items.some((i) => i.needed > 0) || station.items.some((i) => i.needed > 0 && !sourceOf(i.item_id))) && <Link className="btn btn-primary btn-sm" state={returnState} to={`/stations/${station.id}/restock?source=hub`}>Record drop-off</Link>}
            {can('walkthrough.write') && (station.items.some((i) => i.needed > 0 && sourceOf(i.item_id)) || emptiesAt(station.id).length > 0) &&
              <Link className="btn btn-sm" state={returnState} to={`/stations/${station.id}/oxygen`}>Oxygen swap</Link>}
          </div>
          {emptiesAt(station.id).length > 0 && <p className="small"><strong>Empty tanks to pick up:</strong> {emptiesText(station.id)}</p>}
          <ul className="plain-list">
            {sortRows(station.items.filter((item) => item.needed > 0 || item.check_flag), LINE_SORT, sort?.key === 'station' ? null : sort).map((item) => <li key={item.item_id} className="need-row">
              <div>
                <strong>{item.item_name}</strong>
                {item.check_flag && <div className="muted small">Recorded stock balance: {stockLabel(item.on_hand, itemOf(item.item_id))}.</div>}
                {item.requested > 0 && <div className="muted small">
                  Requested on an older count: {stockLabel(item.requested, itemOf(item.item_id))}{item.shortfall > item.requested ? ` · below PAR by ${stockLabel(item.shortfall, itemOf(item.item_id))}` : ''}
                  {can('walkthrough.write') && <> · <button type="button" className="link-btn" disabled={busyKey === `${station.id}:${item.item_id}`}
                    onClick={() => removeNeed(station, item)}>Remove request</button></>}
                </div>}
              </div>
              {item.needed > 0 ? <span className="qty-pill">{deliveryLabel(item.needed, itemOf(item.item_id))} <small>to bring</small></span> : <span className="muted small">Quantity to bring unknown</span>}
            </li>)}
          </ul>
        </details>)}
        {tab === 'load' && hasChecks && <details className="card" open={checksOpen} onToggle={(event) => setChecksOpen(event.currentTarget.open)}>
          <summary>{region.checks} below-zero stock balance{region.checks === 1 ? '' : 's'}</summary>
          <p className="muted small">The log shows more items leaving than were recorded in stock. Count stock if the recorded balance is wrong, or record the actual quantity delivered if you restocked.</p>
          {region.stations.filter((station) => station.checks > 0).map((station) => <div className="need-row" key={station.id}>
            <div>
              <strong>{station.name}</strong>
              <ul className="plain-list small">
                {station.items.filter((item) => item.check_flag).map((item) =>
                  <li className="muted" key={item.item_id}>{item.item_name} · Recorded balance {stockLabel(item.on_hand, itemOf(item.item_id))}</li>)}
              </ul>
            </div>
            {can('walkthrough.write') && <div className="row-wrap">
              <Link className="btn btn-sm" state={returnState} to={`/stations/${station.id}/count`}>Count stock</Link>
              <Link className="btn btn-sm" state={returnState} to={`/stations/${station.id}/restock?source=hub`}>Record restock</Link>
            </div>}
          </div>)}
        </details>}
      </>}
    </div>
  );
}

function NeedsPrint({ groups, selected, pickupFor, units = {}, packs = {}, ...props }) {
  const [region, setRegion] = useState(selected || '');
  const [station, setStation] = useState('');
  const [pickup, setPickup] = useState('');
  const [reason, setReason] = useState('');
  const stations = groups.filter(g => !region || g.name === region).flatMap(g => g.stations)
    .filter(s => s.items.some(i => i.needed > 0));
  const lines = stations.filter(s => !station || s.name === station).flatMap(s =>
    s.items.filter(i => i.needed > 0).map(i => ({ stationName: s.name, item: i, from: pickupFor(i.item_id) })));
  const field = (label, value, options, change) => <label className="field">{label}
    <select value={value} onChange={e => change(e.target.value)}>
      <option value="">All</option>
      {options.map(x => <option key={x}>{x}</option>)}
    </select>
  </label>;
  const controls = <div className="print-filters">
    {field('Region', region, groups.map(g => g.name), x => { setRegion(x); setStation(''); setPickup(''); })}
    {field('Station', station, stations.map(s => s.name), x => { setStation(x); setPickup(''); })}
    {field('Pick up at', pickup, [...new Set(lines.map(l => l.from))], setPickup)}
    {field('Reason', reason, ['Below PAR', 'Open requests'], setReason)}
  </div>;
  const rows = lines.filter(({ item, from }) => (!pickup || from === pickup) &&
    (!reason || (reason === 'Below PAR' ? item.shortfall > 0 : item.requested > 0)))
    .map(({ stationName, item, from }) => [stationName, item.item_name, packCaption({ ...item, ...(packs[item.item_id] || { unit: units[item.item_id] }) }) || '', from, deliveryLabel(item.needed, packs[item.item_id] || { unit: units[item.item_id] }), '□']);
  return <ReportPicker {...props} controls={controls} reports={[{
    name: [region || 'All regions', station, pickup && 'Pickup at ' + pickup, reason].filter(Boolean).join(' · '),
    note: 'Needed shows the full delivery quantity including open requests. Check off each delivery.',
    columns: ['Station','Supply','Pack','Pick up at','Needed','Done'], rows,
  }]} />;
}
