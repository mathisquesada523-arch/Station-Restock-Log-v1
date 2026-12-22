import PrintReport from '../../components/PrintReport.jsx';
import { useEffect, useState } from 'react';
import { ArrowRightLeft, MinusCircle, PackagePlus, Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useSort } from '../../lib/hooks.js';
import { sortRows } from '../../lib/sort.js';
import { groupEntries, recentEntries } from '../../lib/activity.js';
import { useAuth } from '../../auth/context.js';
import { formatDateTime } from '../../lib/time.js';
import { readLocal, writeLocal } from '../../lib/device.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader, SortBar, RefreshButton } from '../../components/ui.jsx';
import { askText } from '../../lib/ask.js';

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
  ['counts', 'Counts'],
  ['history', 'History'],
];
const TYPE_LABEL = { usage: 'Used', transfer: 'Restock', delivery_received: 'Delivery' };
// An Add (set aside / other) is saved as a delivery line at a station whose note starts "Added".
const typeLabel = (e) => (e.event_type === 'delivery_received' && e.note?.startsWith('Added') ? 'Added' : TYPE_LABEL[e.event_type] || e.event_type);
const TYPE_ICON = { usage: MinusCircle, transfer: ArrowRightLeft, delivery_received: PackagePlus };

function readRecentPreferences(key) {
  const saved = key ? readLocal(key, []) : [];
  const cutoff = Date.now() - DAYS * 86_400_000;
  return Array.isArray(saved) ? saved.filter((entry) => entry?.at >= cutoff) : [];
}

async function loadEvents(filter) {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const events = await recentEntries((batch, offset, size) => query((sb) => {
    let q = sb
      .from('stock_events')
      .select(`id, batch_id, event_type, quantity, occurred_at, recorded_at, flagged, flag_reason, device_label, note,
        item:items(name),
        location:locations!stock_events_location_id_fkey(name),
        from_location:locations!stock_events_from_location_id_fkey(name),
        actor:app_users!stock_events_actor_user_id_fkey(display_name, badge)`)
      .eq('is_void', false)
      .gte('occurred_at', since)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + size - 1);
    if (batch) q = q.eq('batch_id', batch);
    if (filter === 'flagged') q = q.eq('event_type', 'usage').eq('flagged', true);
    else if (filter === 'usage') q = q.eq('event_type', 'usage');
    else if (filter === 'restock') q = q.in('event_type', ['transfer', 'delivery_received']);
    else q = q.in('event_type', ['usage', 'transfer', 'delivery_received']);
    return q;
  }));
  const voids = [];
  for (let start = 0; start < events.length; start += 250) {
    const ids = events.slice(start, start + 250).map((e) => e.id);
    voids.push(...await query((sb) => sb
      .from('stock_events')
      .select('corrects_event_id, recorded_at, note, actor:app_users!stock_events_actor_user_id_fkey(display_name)')
      .eq('is_void', true)
      .in('corrects_event_id', ids)));
  }
  const voidBy = new Map(voids.map((v) => [v.corrects_event_id, v]));
  return events.map((e) => ({ ...e, void: voidBy.get(e.id) || null }));
}

// Admin only: delete a whole saved entry for good (all its lines, reversals and requests).
// A copy is kept in the admin change log. Stock goes back to how it was before the entry.
function DeleteForGood({ batchId, what, onDone, onError, className = 'btn btn-sm btn-ghost danger-text' }) {
  const [busy, setBusy] = useState(false);
  if (!batchId) return null;
  const run = async () => {
    const reason = await askText(`Delete this ${what} for good?\n\nEvery line saved with it, its reversals and any requests it made are removed from the app, and stock goes back to how it was before it. This cannot be undone here (a copy is kept in the admin log).`, 'Test entry', { label: 'Why', ok: 'Delete for good' });
    if (reason === null) return;
    setBusy(true);
    try {
      const r = await rpc('admin_delete_entry', { p_batch_id: batchId, p_reason: reason });
      const back = r.bottles_back ? ` ${r.bottles_back} oxygen bottle${r.bottles_back === 1 ? '' : 's'} put back where ${r.bottles_back === 1 ? 'it was' : 'they were'}.` : '';
      const kept = r.bottles_kept ? ` ${r.bottles_kept} bottle${r.bottles_kept === 1 ? '' : 's'} moved again since, so left where ${r.bottles_kept === 1 ? 'it is' : 'they are'}.` : '';
      const eom = r.eom_findings ? ' The EOM check stays.' : '';
      onDone(`Deleted for good: ${r.lines} line${r.lines === 1 ? '' : 's'}${r.reversals ? ` and ${r.reversals} reversal${r.reversals === 1 ? '' : 's'}` : ''}.${back}${kept}${eom}`);
    } catch (err) {
      onError(/function|schema cache/i.test(err.message) ? 'Delete for good needs the Dec 16 database update first.' : err.message);
    } finally {
      setBusy(false);
    }
  };
  return <button type="button" className={className} disabled={busy} onClick={run}>{busy ? 'Deleting…' : 'Delete for good'}</button>;
}

// Every line saved together with this entry (one restock, delivery or crew entry) that is not reversed yet.
async function loadOpenBatchLines(entry) {
  if (!entry.batch_id) return [entry];
  const lines = await query((sb) => sb
    .from('stock_events')
    .select('id, quantity, item:items(name)')
    .eq('batch_id', entry.batch_id)
    .eq('is_void', false)
    .eq('event_type', entry.event_type));
  const ids = lines.map((l) => l.id);
  const voids = ids.length
    ? await query((sb) => sb.from('stock_events').select('corrects_event_id').eq('is_void', true).in('corrects_event_id', ids))
    : [];
  const done = new Set(voids.map((v) => v.corrects_event_id));
  return lines.filter((l) => !done.has(l.id));
}

// Flagged EMT entries and recent activity, with one-tap voids for supervisors.
export default function Review() {
  const { can, session } = useAuth();
  const key = session?.user?.id ? `restock.activity-hidden.${session.user.id}` : null;
  return <Activity key={key ?? 'preview'} can={can} hiddenKey={key} />;
}

const WHAT = (e) => (e.note?.startsWith('Added') ? 'add' : e.event_type === 'delivery_received' ? 'delivery' : e.event_type === 'usage' ? 'crew entry' : 'restock');

function Activity({ can, hiddenKey }) {
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const events = useAsync(async () => ({
    filter,
    rows: filter === 'counts' ? [] : await loadEvents(filter),
  }), filter);
  const [voiding, setVoiding] = useState(null);
  const [batchLines, setBatchLines] = useState(null); // open lines saved together with `voiding`
  const [wholeBatch, setWholeBatch] = useState(false);
  const [progress, setProgress] = useState(null);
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

  const afterDelete = (text) => { setError(null); setMessage(text); events.reload(); };

  const doVoid = async () => {
    setBusy(true);
    setError(null);
    const why = reasonType === 'Other' ? reason.trim() : reasonType;
    const targets = wholeBatch && batchLines?.length > 1 ? batchLines : [voiding];
    let done = 0, restored = 0, kept = 0;
    try {
      for (const line of targets) {
        setProgress(targets.length > 1 ? `${done + 1} of ${targets.length}` : null);
        const result = await rpc('void_event', { p_event_id: line.id, p_reason: why });
        restored += result?.bottles_back || 0;
        kept += result?.bottles_kept || 0;
        done += 1;
      }
      setMessage((targets.length > 1
        ? `All ${done} lines reversed. Their stock changes were taken back.`
        : `Entry reversed: ${voiding.item?.name} × ${voiding.quantity}. The stock adjustment was reversed.`)
        + (restored ? ' Bottle locations restored: ' + restored + '.' : '')
        + (kept ? ' Later bottle moves kept: ' + kept + '.' : ''));
      setVoiding(null);
      setReason('');
      events.reload();
    } catch (err) {
      setError(done ? `${done} of ${targets.length} lines were reversed, then this stopped: ${err.message} Press Reverse again to finish the rest.` : err.message);
      if (done) {
        events.reload();
        loadOpenBatchLines(voiding).then(setBatchLines).catch(() => {});
      }
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const openReversal = (entry) => {
    setVoiding(entry);
    setReasonType('Accidental entry');
    setReason('');
    setError(null);
    setBatchLines(null);
    setWholeBatch(false);
    loadOpenBatchLines(entry).then(setBatchLines).catch(() => setBatchLines(null));
  };
  const many = wholeBatch && batchLines?.length > 1;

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
  // Default order: an entry of 4+ lines (a big restock) is one row that opens to its lines.
  // In selection mode every selectable line must be visible, even for a collapsed batch.
  const groups = history || sort || selecting ? rows.map((e) => ({ key: `event-${e.id}`, lines: [e] })) : groupEntries(rows);
  const shownGroups = groups.slice(0, limit);
  const shown = shownGroups.flatMap((g) => g.lines);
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
  const renderEvent = (e) => (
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
                  <Badge>{typeLabel(e)}</Badge>
                  {e.flagged && <Badge kind="warn">{e.flag_reason || 'Flagged'}</Badge>}
                  {e.void && <Badge>Reversed</Badge>}
                </div>
                <div className="muted small">
                  {e.event_type === 'transfer' ? <>{e.from_location?.name} → {e.location?.name}</> : e.location?.name}
                  {' · '}{formatDateTime(e.occurred_at)}
                  {' · '}{e.actor ? `${e.actor.display_name}${(e.event_type === 'usage' || /^Added/.test(e.note || '')) && e.actor.badge ? ` (${e.actor.badge})` : ''}` : 'Unknown'}
                </div>
                {e.note && <div className="small">Note: {e.note}</div>}
                {e.device_label && <div className="muted tiny" title={e.device_label}>Device {e.device_label.split(' · ')[0]}</div>}
                {e.void && <div className="small">Reversed {formatDateTime(e.void.recorded_at)} by {e.void.actor?.display_name}: {e.void.note}</div>}
              </div>
              {!selecting && (can('events.void') || can('admin.manage')) && <div className="stack-xs event-actions">
                {can('events.void') && !e.void && <button type="button" className="btn" onClick={() => openReversal(e)}>Reverse</button>}
                {can('admin.manage') && <DeleteForGood batchId={e.batch_id} what={WHAT(e)} onDone={afterDelete} onError={setError} />}
              </div>}
            </li>
  );
  const renderGroup = (g) => {
    const first = g.lines[0];
    const units = g.lines.reduce((t, l) => t + Number(l.quantity || 0), 0);
    const flagged = g.lines.filter((l) => l.flagged).length;
    const label = { add: 'Added', delivery: 'Delivery', 'crew entry': 'Crew entry', restock: 'Restock' }[WHAT(first)];
    return (
      <li key={g.key} className={flagged ? 'event event-group flagged' : 'event event-group'}>
        <EventIcon type={first.event_type} />
        <details className="event-main">
          <summary>
            <span className="row-title">
              <strong>{label}: {g.lines.length} lines</strong>
              <span className="event-qty">{units.toLocaleString()} units</span>
              {flagged > 0 && <Badge kind="warn">{flagged} flagged</Badge>}
            </span>
            <span className="muted small">
              {first.event_type === 'transfer' ? <>{first.from_location?.name} → {first.location?.name}</> : first.location?.name}
              {' · '}{formatDateTime(first.occurred_at)}
              {' · '}{first.actor ? first.actor.display_name : 'Unknown'}
            </span>
            <span className="muted tiny">Show the {g.lines.length} lines</span>
          </summary>
          <ul className="plain-list event-list event-group-lines">{g.lines.map(renderEvent)}</ul>
        </details>
        {!selecting && can('admin.manage') && <div className="stack-xs event-actions">
          <DeleteForGood batchId={first.batch_id} what={WHAT(first)} onDone={afterDelete} onError={setError} />
        </div>}
      </li>
    );
  };
  return (
    <div className="stack-lg activity-page">
      <PageHeader eyebrow="Supervisor" title="Supply activity" sub={`Latest 500 lines, including the rest of the last entry, from the last ${DAYS} days.`}>
        {filter !== 'counts' && <PrintReport title="Supply activity" disabled={!rows.length} reports={() => [{
          name: history && showRemoved ? 'Removed from history' : FILTERS.find(([key]) => key === filter)[1],
          note: ['Latest 500 lines plus the last complete entry · Past ' + DAYS + ' days', search.trim()].filter(Boolean).join(' · '),
          columns: ['When', 'Activity', 'Station', 'Supply', 'Qty', 'By', 'Notes'],
          rows: rows.map(e => [formatDateTime(e.occurred_at), typeLabel(e),
            [e.from_location?.name, e.location?.name].filter(Boolean).join(' → '), e.item?.name, e.quantity,
            [e.actor?.display_name, e.actor?.badge].filter(Boolean).join(' · '),
            [e.flagged && (e.flag_reason || 'Flagged'), e.note, e.void && ('Reversed ' + formatDateTime(e.void.recorded_at) + ' · ' + (e.void.actor?.display_name || '') + ' · ' + (e.void.note || ''))].filter(Boolean).join('\n')]),
        }]} />}
        <RefreshButton source={events} />
      </PageHeader>
      <div className="segmented" role="radiogroup" aria-label="Show">
        {FILTERS.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={filter === v} className={filter === v ? 'seg on' : 'seg'}
            onClick={() => {
              if (filter !== v) {
                setMessage(null);
                resetList();
                setShowRemoved(false);
              }
              setFilter(v);
            }}>{l}</button>
        ))}
      </div>
      {filter === 'counts' ? <CountsList can={can} /> : <>
      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" aria-label="Filter loaded activity" value={search}
          onChange={(e) => { setSearch(e.target.value); resetList(); }} placeholder="Filter by item, station, or badge" />
      </div>
      {history && <>
        <p className="muted small">Reversed and hidden entries appear here. <strong>Remove from History only tidies this list on this device.</strong> It does not change stock, Needs, or the station page. To take back an entry everywhere, use Reverse entry; to take back a whole count, use the Counts tab; to drop a request, press Remove request in Needs.</p>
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
      {error && !voiding && <Notice kind="error">{error}</Notice>}
      {events.error && <Notice kind="error">{events.error}</Notice>}
      {!loaded && !events.error && <Loading />}
      {loaded && rows.length === 0 && (
        <EmptyState title={term ? 'No matching activity' : history ? (showRemoved ? 'No removed entries' : 'History is clear') : filter === 'flagged' ? 'Nothing flagged' : 'No recent activity'}>
          {term ? 'Try another item, station, or badge.' : history ? (showRemoved ? 'Entries removed from History appear here.' : 'New reversals and hidden entries will appear here.') : filter === 'flagged' ? 'Unusually high usage entries appear here.' : 'Crew usage, restocks, and deliveries appear after they are recorded.'}
        </EmptyState>
      )}
      <ul className="plain-list event-list">
        {shownGroups.map((g) => [g, g.lines[0]]).map(([g, e]) => history ? (
          <li key={e.id} className="history-row">
            <details>
              <summary>
                <strong>{e.item?.name} × {e.quantity}</strong>
                <span className="history-meta">{e.location?.name} · {formatDateTime(e.occurred_at)}</span>
                <Badge>{e.void ? 'Reversed' : 'Hidden'}</Badge>
              </summary>
              <div className="history-detail stack-sm small">
                <span>{typeLabel(e)}{e.from_location?.name ? ` from ${e.from_location.name}` : ''}{e.actor?.display_name ? ` · ${e.actor.display_name}` : ''}</span>
                {e.note && <span>Note: {e.note}</span>}
                {e.void && <span>Reversed {formatDateTime(e.void.recorded_at)} by {e.void.actor?.display_name || 'Unknown'}: {e.void.note}</span>}
                <div className="row-wrap">
                  {can('events.void') && !e.void && (
                    <button type="button" className="btn btn-sm" onClick={() => openReversal(e)}>Reverse entry</button>
                  )}
                  {can('admin.manage') && <DeleteForGood batchId={e.batch_id} what={WHAT(e)} onDone={afterDelete} onError={setError} />}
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
        ) : g.lines.length > 1 ? renderGroup(g) : renderEvent(e))}
      </ul>
      {shownGroups.length < groups.length && <button type="button" className="btn" onClick={() => setLimit((count) => count + PAGE_SIZE)}>
        Show more ({shownGroups.length} of {groups.length})
      </button>}
      </>}

      <Modal open={Boolean(voiding)} onClose={() => { if (!busy) setVoiding(null); }} title="Reverse this entry?"
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={() => setVoiding(null)}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy || (reasonType === 'Other' && reason.trim().length < 3)} onClick={doVoid}>{busy ? `Reversing${progress ? ` ${progress}` : ''}…` : many ? `Reverse all ${batchLines.length}` : 'Reverse entry'}</button>
        </>}>
        {voiding && (
          <div className="stack">
            <p>
              <strong>{voiding.item?.name} × {voiding.quantity}</strong> at {voiding.location?.name}, {formatDateTime(voiding.occurred_at)}.
              Reversing this entry cancels its effect on inventory and keeps a record in Activity.
            </p>
            {batchLines?.length > 1 && (
              <label className="check">
                <input type="checkbox" checked={wholeBatch} disabled={busy} onChange={(e) => setWholeBatch(e.target.checked)} />
                <span>Reverse all {batchLines.length} lines saved together with this one (the whole {voiding.event_type === 'delivery_received' ? 'delivery' : voiding.event_type === 'usage' ? 'crew entry' : 'restock'})</span>
              </label>
            )}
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

// Recent counts at every station. "Undo count" takes a whole count back: its numbers stop
// counting, Last counted goes back to the count before it, and the needs it created close.
function CountsList({ can }) {
  // The note typed at the bottom of a count is kept on the count itself (batches.note).
  const counts = useAsync(async () => {
    const list = await rpc('recent_counts', { p_days: DAYS });
    const ids = list.map((c) => c.batch_id);
    const notes = ids.length
      ? await query((sb) => sb.from('batches').select('id, note').in('id', ids).not('note', 'is', null)).catch(() => [])
      : [];
    const noteBy = new Map(notes.map((n) => [n.id, n.note]));
    return list.map((c) => ({ ...c, note: noteBy.get(c.batch_id) || null }));
  }, 'recent-counts');
  const [undoing, setUndoing] = useState(null);
  const [reason, setReason] = useState('Example or training');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const { sort, onSort } = useSort();
  const rows = sortRows(counts.data || [], {
    time: (c) => c.counted_at, station: (c) => c.location_name, by: (c) => c.counted_by_name,
  }, sort);

  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('undo_count', { p_batch_id: undoing.batch_id, p_reason: reason.trim() });
      setMessage(`Count at ${undoing.location_name} undone: ${r.counts} count${r.counts === 1 ? '' : 's'} taken back, ${r.needs} need${r.needs === 1 ? '' : 's'} closed.`);
      setUndoing(null);
      counts.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p className="muted small">Counts from the last {DAYS} days. Undo a count entered by mistake or as an example: on-hand, Last counted and the needs it created all go back to how they were. The undo is kept on record.</p>
      {message && <Notice kind="ok">{message}</Notice>}
      {error && !undoing && <Notice kind="error">{error}</Notice>}
      {counts.error && <Notice kind="error">{counts.error}</Notice>}
      {rows.length > 0 && <div><PrintReport title="Supply activity" label="Print counts" reports={() => [{
        name: 'Counts · Past ' + DAYS + ' days', columns: ['Station','When','Counted by','Items','Needs','Open','Notes'],
        rows: rows.map(c => [c.location_name, formatDateTime(c.counted_at), c.counted_by_name, c.count_lines,
          c.need_lines, c.open_needs, [c.undone && 'Undone', c.note].filter(Boolean).join(' · ')]),
      }]} /></div>}
      {counts.loading && !counts.data && <Loading />}
      {counts.data?.length === 0 && <EmptyState title="No counts yet">Counts appear here after a station or Freehold is counted.</EmptyState>}
      {rows.length > 1 && <SortBar sort={sort} onSort={onSort} options={[['time', 'Date'], ['station', 'Station'], ['by', 'Counted by']]} />}
      <ul className="plain-list event-list">
        {rows.map((c) => (
          <li key={c.batch_id} className={c.undone ? 'event voided' : 'event'}>
            <div className="event-main">
              <div className="row-title">
                <strong>{c.location_name}</strong>
                {c.undone && <Badge>Undone</Badge>}
              </div>
              <div className="muted small">
                {formatDateTime(c.counted_at)} · {c.counted_by_name || 'Unknown'}
                {' · '}{c.count_lines} item{c.count_lines === 1 ? '' : 's'} counted
                {c.need_lines > 0 && <>, {c.need_lines} need{c.need_lines === 1 ? '' : 's'} entered ({c.open_needs} still open)</>}
              </div>
              {c.note && <div className="small">Note: {c.note}</div>}
            </div>
            <div className="stack-xs event-actions">
              {can('events.void') && !c.undone && (c.count_lines > 0 || c.open_needs > 0) && (
                <button type="button" className="btn" onClick={() => { setError(null); setReason('Example or training'); setUndoing(c); }}>Undo count</button>
              )}
              {can('admin.manage') && <DeleteForGood batchId={c.batch_id} what="count" onError={(t) => { setMessage(null); setError(t); }}
                onDone={(t) => { setError(null); setMessage(t); counts.reload(); }} />}
            </div>
          </li>
        ))}
      </ul>
      <Modal open={Boolean(undoing)} onClose={() => { if (!busy) setUndoing(null); }} title="Undo this count?"
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={() => setUndoing(null)}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy || reason.trim().length < 3} onClick={undo}>{busy ? 'Undoing…' : 'Undo count'}</button>
        </>}>
        {undoing && (
          <div className="stack">
            <p>
              <strong>{undoing.location_name}</strong>, {formatDateTime(undoing.counted_at)}.
              {' '}{undoing.count_lines} count{undoing.count_lines === 1 ? '' : 's'} will stop counting and {undoing.open_needs} open need{undoing.open_needs === 1 ? '' : 's'} will close.
              Restocks recorded since then stay; reverse those separately in Activity if they were examples too.
            </p>
            <label className="field">
              <span>Reason</span>
              <select value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy}>
                {['Example or training', 'Counted the wrong station', 'Wrong numbers', 'Duplicate count'].map((v) => <option key={v}>{v}</option>)}
              </select>
            </label>
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        )}
      </Modal>
    </div>
  );
}
