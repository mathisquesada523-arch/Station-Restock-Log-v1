import { useEffect, useState } from 'react';
import { ArrowRightLeft, MinusCircle, PackagePlus, RefreshCw, Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useSort } from '../../lib/hooks.js';
import { sortRows } from '../../lib/sort.js';
import { useAuth } from '../../auth/context.js';
import { formatDateTime } from '../../lib/time.js';
import { readLocal, writeLocal } from '../../lib/device.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader, SortBar } from '../../components/ui.jsx';

const EVENT_SORT = {
  time: (e) => e.occurred_at,
  item: (e) => e.item?.name,
  station: (e) => e.location?.name,
  badge: (e) => e.actor?.badge,
  qty: (e) => e.quantity,
};
const DAYS = 14;
const PAGE_SIZE = 25;
const FILTERS = [
  ['all', 'All activity'],
  ['usage', 'Crew usage'],
  ['restock', 'Restocks & deliveries'],
  ['flagged', 'Flagged'],
  ['history', 'History'],
];
const TYPE_LABEL = { usage: 'Used', transfer: 'Restock', delivery_received: 'Delivery' };
const TYPE_ICON = { usage: MinusCircle, transfer: ArrowRightLeft, delivery_received: PackagePlus };

function readRecentPreferences(key) {
  const saved = key ? readLocal(key, []) : [];
  const cutoff = Date.now() - DAYS * 86_400_000;
  return Array.isArray(saved) ? saved.filter((entry) => entry?.at >= cutoff) : [];
}

async function loadEvents(filter) {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const events = await query((sb) => {
    let q = sb
      .from('stock_events')
      .select(`id, event_type, quantity, occurred_at, recorded_at, flagged, flag_reason, device_label, note,
        item:items(name),
        location:locations!stock_events_location_id_fkey(name),
        from_location:locations!stock_events_from_location_id_fkey(name),
        actor:app_users!stock_events_actor_user_id_fkey(display_name, badge)`)
      .eq('is_void', false)
      .gte('occurred_at', since)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(200);
    if (filter === 'flagged') q = q.eq('event_type', 'usage').eq('flagged', true);
    else if (filter === 'usage') q = q.eq('event_type', 'usage');
    else if (filter === 'restock') q = q.in('event_type', ['transfer', 'delivery_received']);
    else q = q.in('event_type', ['usage', 'transfer', 'delivery_received']);
    return q;
  });
  const ids = events.map((e) => e.id);
  const voids = ids.length
    ? await query((sb) => sb
      .from('stock_events')
      .select('corrects_event_id, recorded_at, note, actor:app_users!stock_events_actor_user_id_fkey(display_name)')
      .eq('is_void', true)
      .in('corrects_event_id', ids))
    : [];
  const voidBy = new Map(voids.map((v) => [v.corrects_event_id, v]));
  return events.map((e) => ({ ...e, void: voidBy.get(e.id) || null }));
}

// Flagged EMT entries and recent activity, with one-tap voids for supervisors.
export default function Review() {
  const { can, session } = useAuth();
  const key = session?.user?.id ? `restock.activity-hidden.${session.user.id}` : null;
  return <Activity key={key ?? 'preview'} can={can} hiddenKey={key} />;
}

function Activity({ can, hiddenKey }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const events = useAsync(async () => ({
    filter,
    rows: await loadEvents(filter),
  }), filter);
  const [voiding, setVoiding] = useState(null);
  const [reasonType, setReasonType] = useState('Accidental entry');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const removedKey = hiddenKey ? `${hiddenKey}.removed` : null;
  const [hidden, setHidden] = useState(() => readRecentPreferences(hiddenKey));
  const [removed, setRemoved] = useState(() => readRecentPreferences(removedKey));
  const [showRemoved, setShowRemoved] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState([]);
  const [limit, setLimit] = useState(PAGE_SIZE);
  const { sort, onSort } = useSort();

  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timeout);
  }, [message]);

  const doVoid = async () => {
    setBusy(true);
    setError(null);
    try {
      await rpc('void_event', { p_event_id: voiding.id, p_reason: reasonType === 'Other' ? reason.trim() : reasonType });
      setMessage(`Entry reversed: ${voiding.item?.name} × ${voiding.quantity}. The stock adjustment was reversed.`);
      setVoiding(null);
      setReason('');
      events.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const openReversal = (entry) => {
    setVoiding(entry);
    setReasonType('Accidental entry');
    setReason('');
    setError(null);
  };

  const loaded = events.data?.filter === filter;
  const recent = loaded ? events.data.rows : [];
  const term = search.trim().toLowerCase();
  const hiddenIds = new Set(hidden.map((entry) => entry.id));
  const removedIds = new Set(removed.map((entry) => entry.id));
  const history = filter === 'history';
  const rows = sortRows(recent.filter((e) => Boolean(e.void || hiddenIds.has(e.id)) === history
    && (!history || removedIds.has(e.id) === showRemoved)
    && [e.item?.name, e.location?.name, e.from_location?.name, e.actor?.badge]
      .some((value) => String(value ?? '').toLowerCase().includes(term))), EVENT_SORT, sort);
  const shown = rows.slice(0, limit);
  const resetList = () => { setSelected([]); setSelecting(false); setLimit(PAGE_SIZE); };
  const updateHidden = (next) => {
    setHidden(next);
    if (hiddenKey) writeLocal(hiddenKey, next);
  };
  const updateRemoved = (next) => {
    setRemoved(next);
    if (removedKey) writeLocal(removedKey, next);
  };
  const removeFromHistory = (entries) => {
    updateRemoved([...removed, ...entries.map((entry) => ({ id: entry.id, at: Date.parse(entry.occurred_at) }))]);
  };
  const hideSelected = () => {
    const selectedIds = new Set(selected);
    const additions = shown.filter((entry) => selectedIds.has(entry.id))
      .map((entry) => ({ id: entry.id, at: Date.parse(entry.occurred_at) }));
    updateHidden([...hidden, ...additions]);
    resetList();
    setMessage(`${additions.length} entr${additions.length === 1 ? 'y' : 'ies'} moved to History in this browser.`);
  };
  return (
    <div className="stack-lg activity-page">
      <PageHeader eyebrow="Supervisor" title="Supply activity" sub={`Up to 200 recent entries from the last ${DAYS} days.`}>
        <button type="button" className="btn" onClick={events.reload}><RefreshCw size={16} aria-hidden /> Refresh</button>
      </PageHeader>
      <div className="segmented" role="radiogroup" aria-label="Show">
        {FILTERS.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={filter === v} className={filter === v ? 'seg on' : 'seg'}
            onClick={() => {
              if (filter !== v) setMessage(null);
                if (filter !== v) resetList();
              setFilter(v);
            }}>{l}</button>
        ))}
      </div>
      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" aria-label="Filter loaded activity" value={search}
          onChange={(e) => { setSearch(e.target.value); resetList(); }} placeholder="Filter by item, station, or badge" />
      </div>
      {history && <>
        <p className="muted small">Reversed and hidden entries appear here. Removing them tidies this browser’s history view and leaves stock records intact.</p>
        <div className="row-wrap">
          {!showRemoved && shown.length > 0 && <button type="button" className="btn btn-sm" onClick={() => removeFromHistory(shown)}>
            Clear visible history ({shown.length})
          </button>}
          <button type="button" className="btn btn-sm" aria-pressed={showRemoved}
            onClick={() => { setShowRemoved(!showRemoved); setLimit(PAGE_SIZE); }}>
            {showRemoved ? 'Back to History' : 'Show removed'}
          </button>
        </div>
      </>}
      {!history && loaded && shown.length > 0 && (
        <div className="row-wrap">
          <button type="button" className="btn btn-sm" onClick={() => { setSelecting(!selecting); setSelected([]); }}>
            {selecting ? 'Cancel selection' : 'Select entries to hide'}
          </button>
          {selecting && <>
            <button type="button" className="btn btn-sm" onClick={() => setSelected(shown.map((entry) => entry.id))}>Select visible</button>
            <button type="button" className="btn btn-primary btn-sm" disabled={!selected.length} onClick={hideSelected}>Hide selected ({selected.length})</button>
          </>}
        </div>
      )}
      {loaded && rows.length > 1 && <SortBar sort={sort} onSort={onSort}
        options={[['time', 'Date'], ['item', 'Item'], ['station', 'Station'], ['badge', 'Badge'], ['qty', 'Quantity']]} />}
      {message && <Notice kind="ok">{message}</Notice>}
      {events.error && <Notice kind="error">{events.error}</Notice>}
      {!loaded && !events.error && <Loading />}
      {loaded && rows.length === 0 && (
        <EmptyState title={term ? 'No matching activity' : history ? (showRemoved ? 'No removed entries' : 'History is clear') : filter === 'flagged' ? 'Nothing flagged' : 'No recent activity'}>
          {term ? 'Try another item, station, or badge.' : history ? (showRemoved ? 'Entries removed from History appear here.' : 'New reversals and hidden entries will appear here.') : filter === 'flagged' ? 'Unusually high usage entries appear here.' : 'Crew usage, restocks, and deliveries appear after they are recorded.'}
        </EmptyState>
      )}
      <ul className="plain-list event-list">
        {shown.map((e) => history ? (
          <li key={e.id} className="history-row">
            <details>
              <summary>
                <strong>{e.item?.name} × {e.quantity}</strong>
                <span className="history-meta">{e.location?.name} · {formatDateTime(e.occurred_at)}</span>
                <Badge>{e.void ? 'Reversed' : 'Hidden'}</Badge>
              </summary>
              <div className="history-detail stack-sm small">
                <span>{TYPE_LABEL[e.event_type] || e.event_type}{e.from_location?.name ? ` from ${e.from_location.name}` : ''}{e.actor?.display_name ? ` · ${e.actor.display_name}` : ''}</span>
                {e.note && <span>Note: {e.note}</span>}
                {e.void && <span>Reversed {formatDateTime(e.void.recorded_at)} by {e.void.actor?.display_name || 'Unknown'}: {e.void.note}</span>}
                <div className="row-wrap">
                  {can('events.void') && !e.void && (
                    <button type="button" className="btn btn-sm" onClick={() => openReversal(e)}>Reverse entry</button>
                  )}
                  {showRemoved ? (
                    <button type="button" className="btn btn-sm" onClick={() => updateRemoved(removed.filter((entry) => entry.id !== e.id))}>Restore to History</button>
                  ) : <>
                    {!e.void && <button type="button" className="btn btn-sm" onClick={() => updateHidden(hidden.filter((entry) => entry.id !== e.id))}>Show in Activity</button>}
                    <button type="button" className="btn btn-sm" onClick={() => removeFromHistory([e])}>Remove from History</button>
                  </>}
                </div>
              </div>
            </details>
          </li>
        ) : (
          <li key={e.id} className={e.void ? 'event voided' : e.flagged ? 'event flagged' : 'event'}>
            <EventIcon type={e.event_type} />
            <div className="event-main">
              {selecting && <label className="check small">
                <input type="checkbox" checked={selected.includes(e.id)}
                  onChange={(event) => setSelected((ids) => event.target.checked ? [...ids, e.id] : ids.filter((id) => id !== e.id))} />
                Select {e.item?.name} · {e.location?.name} · {formatDateTime(e.occurred_at)}
              </label>}
              <div className="row-title">
                <strong>{e.item?.name}</strong>
                <span className="event-qty">× {e.quantity}</span>
                <Badge>{TYPE_LABEL[e.event_type] || e.event_type}</Badge>
                {e.flagged && <Badge kind="warn">{e.flag_reason || 'Flagged'}</Badge>}
                {e.void && <Badge>Reversed</Badge>}
              </div>
              <div className="muted small">
                {e.event_type === 'transfer' ? <>{e.from_location?.name} → {e.location?.name}</> : e.location?.name}
                {' · '}{formatDateTime(e.occurred_at)}
                {' · '}{e.actor ? `${e.actor.display_name}${e.event_type === 'usage' ? ` (${e.actor.badge})` : ''}` : 'Unknown'}
              </div>
              {e.note && <div className="small">Note: {e.note}</div>}
              {e.device_label && <div className="muted tiny" title={e.device_label}>Device {e.device_label.split(' · ')[0]}</div>}
              {e.void && <div className="small">Reversed {formatDateTime(e.void.recorded_at)} by {e.void.actor?.display_name}: {e.void.note}</div>}
            </div>
            {!selecting && can('events.void') && !e.void && (
              <button type="button" className="btn" onClick={() => openReversal(e)}>Reverse</button>
            )}
          </li>
        ))}
      </ul>
      {shown.length < rows.length && <button type="button" className="btn" onClick={() => setLimit((count) => count + PAGE_SIZE)}>
        Show more ({shown.length} of {rows.length})
      </button>}

      <Modal open={Boolean(voiding)} onClose={() => { if (!busy) setVoiding(null); }} title="Reverse this entry?"
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={() => setVoiding(null)}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy || (reasonType === 'Other' && reason.trim().length < 3)} onClick={doVoid}>{busy ? 'Reversing…' : 'Reverse entry'}</button>
        </>}>
        {voiding && (
          <div className="stack">
            <p>
              <strong>{voiding.item?.name} × {voiding.quantity}</strong> at {voiding.location?.name}, {formatDateTime(voiding.occurred_at)}.
              Reversing this entry cancels its effect on inventory and keeps a record in Activity.
            </p>
            <label className="field">
              <span>Reason</span>
              <select value={reasonType} onChange={(e) => setReasonType(e.target.value)} disabled={busy}>
                {['Accidental entry', 'Duplicate entry', 'Wrong quantity', 'Wrong item or station', 'Other'].map((value) => <option key={value}>{value}</option>)}
              </select>
            </label>
            {reasonType === 'Other' && <label className="field">
              <span>Describe the mistake</span>
              <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} disabled={busy} />
            </label>}
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        )}
      </Modal>
    </div>
  );
}

function EventIcon({ type }) {
  const Icon = TYPE_ICON[type];
  return <span className={`event-type ${type}`} aria-hidden>{Icon && <Icon size={18} />}</span>;
}
