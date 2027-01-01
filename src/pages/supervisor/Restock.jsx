import { useMemo, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Search, X } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useItemPacks, useItemUnits, useSupply } from '../../lib/hooks.js';
import { deliveryLabel, packSize, stockLabel } from '../../lib/pack.js';
import { qtyLabel } from '../../lib/units.js';
import { newSubmissionId } from '../../lib/device.js';
import { matchesSearch, supplyGroups } from '../../lib/usage.js';
import { formatAgo } from '../../lib/time.js';
import { defaultSource, restockNeeds, transferLines } from '../../lib/walkthrough.js';
import { naturalByGroup } from '../../lib/sort.js';
import { CategoryList, CategorySection, EmptyState, Loading, Modal, Notice, PageHeader, Stepper, UnitNote } from '../../components/ui.jsx';

// Restock / transfer to one station. Fill needs fully or partly; whatever isn't brought stays open.
export default function Restock() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const fromHub = params.get('source') === 'hub';
  // ?source=<location id>: e.g. a tank drop-off from Station 32.
  const fromId = /^[0-9a-f-]{36}$/i.test(params.get('source') || '') ? params.get('source') : null;
  const [visit, setVisit] = useState(0);
  const [retry, setRetry] = useState(null);
  const restart = (draft = null) => {
    setRetry(draft);
    setVisit(n => n + 1);
  };
  return <RestockStation key={`${id}-${visit}-${fromHub}-${fromId}`} id={id} fromHub={fromHub} fromId={fromId} retry={retry?.id === id ? retry : null} onRestart={restart} />;
}

function RestockStation({ id, fromHub, fromId, retry, onRestart }) {
  const { state } = useLocation();
  const summary = useAsync(() => rpc('location_summary'), 'summary');
  const needs = useAsync(async () => {
    const [requests, stock] = await Promise.all([
      rpc('open_needs', { p_location: id }),
      rpc('stock_levels', { p_location: id }),
    ]);
    // Older open requests (from before counts replaced them) still close when restocked.
    return restockNeeds(requests, import.meta.env.MODE === 'demo' ? stock.filter(r => r.last_count_at) : stock);
  }, id);
  const catalog = useAsync(() => rpc('public_items'), 'items');
  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const itemOf = (id) => packs[id] || { unit: units[id] };

  const locations = useMemo(() => summary.data || [], [summary.data]);
  const dest = locations.find((l) => l.location_id === id);
  const [sourceChoice, setSourceChoice] = useState(retry?.source ?? null);
  const supply = useSupply(query);
  const source = sourceChoice ?? fromId ?? (fromHub
    ? locations.find((location) => location.type === 'hub')?.location_id
    : defaultSource(dest, locations));

  const [qty, setQty] = useState({}); // row key -> qty (default: remaining)
  const [extras, setExtras] = useState([]); // { key, item_id, name, qty }
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState(retry?.note ?? '');
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  // Items restocked from somewhere else (oxygen tanks from Station 32) only show when restocking
  // from that place; a supplier station shows only its own items. Empty tanks never show here.
  const fromSupplier = Boolean(source) && supply.suppliers.has(source);
  const belongs = (n) => {
    const s = supply.byItem[n.item_id];
    if (s?.emptyOf) return false;
    return fromSupplier ? s?.supply === source : !s?.supply;
  };
  const allNeeds = needs.data || [];
  const otherSource = allNeeds.filter((n) => !belongs(n) && !supply.byItem[n.item_id]?.emptyOf);
  const needRows = naturalByGroup(allNeeds.filter(belongs), (n) => n.category, (n) => n.item_name).map((n) => {
    const pack = packSize(itemOf(n.item_id));
    const remainingUnits = pack ? Math.ceil(n.remaining / pack) : n.remaining;
    return { ...n, remainingUnits, qty: qty[n.key] ?? remainingUnits };
  });
  const rows = [...needRows, ...extras];
  const lines = transferLines(rows);
  const touch = () => { setSubmissionId(null); setError(null); };

  const send = async () => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('record_transfer', {
        p_from_location_id: source,
        p_to_location_id: id,
        p_lines: lines,
        p_client_submission_id: sid,
        p_note: note.trim() || null,
      });
      const left = needRows.filter((n) => n.remaining - (n.qty || 0) > 0).length;
      setDone({ ...r, left, from: locations.find((l) => l.location_id === source)?.name });
      setQty({});
      setExtras([]);
      setSubmissionId(null);
    } catch (err) {
      if (err.message.includes('Stock changed')) setStale(true);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if ((summary.loading && !summary.data) || (needs.loading && !needs.data)) return <Loading />;
  const loadError = summary.error || needs.error;
  if (loadError && !needs.data) return <Notice kind="error">{loadError}</Notice>;

  const name = dest?.name || 'Station';
  if (dest?.type === 'hub') {
    return <Notice kind="info" title="The hub is restocked by deliveries"><Link to={`/stations/${id}/receive`}>Receive a delivery</Link> instead.</Notice>;
  }

  if (done) {
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Restock saved">
          {done.duplicate ? 'This restock was already saved.' : `${done.lines} line${done.lines === 1 ? '' : 's'} moved from ${done.from} to ${name}.`}
          {done.left > 0 && ` ${done.left} need${done.left === 1 ? ' is' : 's are'} still partly open.`}
        </Notice>
        {done.source_negative?.length > 0 && (
          <Notice kind="warn" title={`${done.source_negative.length} item${done.source_negative.length === 1 ? '' : 's'} at ${done.from} now below zero`}>
            Nothing was blocked. Count {done.source_negative.length === 1 ? 'it' : 'them'} at {done.from} when you can.
            {done.source_negative.length <= 3
              ? <> ({done.source_negative.map((n) => `${n.name}: ${stockLabel(n.on_hand, itemOf(n.item_id))}`).join(', ')})</>
              : <details className="negative-list">
                  <summary>Show the {done.source_negative.length} items</summary>
                  <ul className="plain-list small">
                    {done.source_negative.map((n) => <li key={n.item_id || n.name}>{n.name}: {stockLabel(n.on_hand, itemOf(n.item_id))}</li>)}
                  </ul>
                </details>}
          </Notice>
        )}
        <Link to={`/stations/${id}`} className="btn btn-primary btn-xl">Back to {name}</Link>
        <Link to={{ pathname: '/needs', search: state?.needsSearch || '' }} className="btn btn-xl">{state?.needsSearch ? 'Back to regional needs' : 'All needs'}</Link>
        <button type="button" className="btn" onClick={() => onRestart()}>Restock more</button>
      </div>
    );
  }

  return (
    <div className="stack restock">
      <p><Link to={`/stations/${id}`} className="back-link">← {name}</Link></p>
      <PageHeader eyebrow="Restock" title={name} sub="Enter what you brought. Anything short stays on Needs." />

      <label className="field field-narrow">
        <span>Taking stock from</span>
        <select value={source || ''} onChange={(e) => { touch(); setSourceChoice(e.target.value || null); }}>
          <option value="">Pick a location…</option>
          {locations.filter((l) => l.location_id !== id).map((l) => (
            <option key={l.location_id} value={l.location_id}>{l.name}{l.type === 'hub' ? '' : ` (${l.type})`}</option>
          ))}
        </select>
      </label>

      {otherSource.length > 0 && (() => {
        const from = [...new Set(otherSource.map((n) => supply.byItem[n.item_id]?.supply || 'hub'))];
        return <Notice kind="info">
          {otherSource.length} item{otherSource.length === 1 ? '' : 's'} ({otherSource.slice(0, 3).map((n) => n.item_name).join(', ')}{otherSource.length > 3 ? '…' : ''}) come{otherSource.length === 1 ? 's' : ''} from somewhere else.
          {' '}{from.map((f) => {
            const loc = f === 'hub' ? locations.find((l) => l.type === 'hub') : locations.find((l) => l.location_id === f);
            return loc ? <button key={f} type="button" className="link-btn" onClick={() => { touch(); setSourceChoice(loc.location_id); }}>Restock those from {loc.name}</button> : null;
          })}
        </Notice>;
      })()}
      {needRows.length === 0 && extras.length === 0 && (
        <EmptyState title={`No restock suggestions at ${name}`}>Count stock and set PAR to see shortages, or add items below.</EmptyState>
      )}

      {needRows.length > 0 && (
        <>
          <div className="row-wrap">
            <button type="button" className="btn" onClick={() => { touch(); setQty({}); }}>Fill all</button>
            <button type="button" className="btn" onClick={() => { touch(); setQty(Object.fromEntries(needRows.map((n) => [n.key, 0]))); }}>Clear all</button>
          </div>
          <CategoryList open={needRows.length <= 8}>
          {supplyGroups(needRows, 'Other').map(([cat, list]) => (
          <CategorySection key={cat} title={cat} group="restock-category" open={needRows.length <= 8} count={list.length}
            done={list.filter((n) => n.qty > 0).length} doneLabel="to restock">
          <ul className="item-list">
            {list.map((n) => (
              <li key={n.key} className={n.qty > 0 ? 'item-row on' : 'item-row'}>
                <div className="item-name static">
                  <span>{n.item_name}</span>
                  <UnitNote unit={itemOf(n.item_id)?.unit} />
                  <span className="muted small">
                    Needs {deliveryLabel(n.remaining, itemOf(n.item_id))}
                    {n.asked > 0 && ` · ${n.par > 0 ? `${deliveryLabel(n.asked, itemOf(n.item_id))} ` : ''}asked${n.asked_of ? ` (of ${deliveryLabel(n.asked_of, itemOf(n.item_id))})` : ''} ${formatAgo(n.asked_at)}`}
                    {n.par > 0 && (n.asked > 0 ? ` + ${deliveryLabel(n.par, itemOf(n.item_id))} to reach PAR` : ' · to reach PAR')}
                    {n.qty > n.remainingUnits && <strong> · {qtyLabel(n.qty - n.remainingUnits, itemOf(n.item_id)?.unit)} extra</strong>}
                    {n.qty > 0 && n.qty < n.remainingUnits && <strong> · {qtyLabel(n.remainingUnits - n.qty, itemOf(n.item_id)?.unit)} stays open</strong>}
                  </span>
                </div>
                <Stepper value={n.qty} unit={itemOf(n.item_id)?.unit} label={`quantity of ${n.item_name}`} onChange={(v) => { touch(); setQty((q) => ({ ...q, [n.key]: v })); }} />
              </li>
            ))}
          </ul>
          </CategorySection>
          ))}
          </CategoryList>
        </>
      )}

      {extras.length > 0 && (
        <section className="stack-sm">
          <h2 className="section-title">Extra items (no need entered)</h2>
          <ul className="item-list">
            {extras.map((x) => (
              <li key={x.key} className="item-row on">
                <div className="item-name static">
                  <span>{x.name}</span>
                  <button type="button" className="link-btn small" onClick={() => { touch(); setExtras((e) => e.filter((y) => y.key !== x.key)); }}>Remove</button>
                </div>
                <Stepper value={x.qty} unit={units[x.item_id]} label={`quantity of ${x.name}`} onChange={(v) => { touch(); setExtras((e) => e.map((y) => (y.key === x.key ? { ...y, qty: v } : y))); }} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <button type="button" className="btn" onClick={() => setPicking(true)}><Plus size={20} aria-hidden /> Add an item</button>

      <div className="submit-bar">
        {stale ? <Notice kind="warn">Stock changed. Refresh to reset quantities and added items. Your note and source are kept.</Notice>
          : error && <Notice kind="error">{error}</Notice>}
        <label className="field small">
          <span>Note (optional)</span>
          <input value={note} maxLength={500} placeholder="Note (optional)" onChange={(e) => setNote(e.target.value)} />
        </label>
        {stale ? <button type="button" className="btn btn-primary btn-xl" onClick={() => onRestart({ id, source, note })}>Refresh quantities</button>
          : <button type="button" className="btn btn-primary btn-xl" disabled={busy || !source || lines.length === 0} onClick={send}>
          {busy ? 'Saving…' : !source ? 'Pick where the stock comes from' : lines.length === 0 ? 'Nothing to restock' : `Restock ${lines.length} item${lines.length === 1 ? '' : 's'}`}
        </button>}
      </div>

      <ItemPicker open={picking} items={catalog.data || []} onClose={() => setPicking(false)}
        onPick={(item) => {
          touch();
          setExtras((e) => [...e, { key: `${item.id}-${Date.now()}`, item_id: item.id, name: item.name, qty: 1 }]);
          setPicking(false);
        }} />
    </div>
  );
}

function ItemPicker({ open, items, onClose, onPick }) {
  const [q, setQ] = useState('');
  const shown = items.filter((i) => matchesSearch(i, q)).slice(0, 40);
  return (
    <Modal open={open} onClose={onClose} title="Add an item"
      actions={<button type="button" className="btn" onClick={onClose}><X size={18} aria-hidden /> Close</button>}>
      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" placeholder="Search items" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search items" />
      </div>
      <ul className="plain-list picker-list">
        {shown.map((i) => (
          <li key={i.id}>
            <button type="button" className="row-link" onClick={() => onPick(i)}>
              <span>{i.name} <span className="muted small">· {i.category}</span></span>
              <Plus size={20} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
