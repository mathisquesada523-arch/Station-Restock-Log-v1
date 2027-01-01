import PrintReport from '../../components/PrintReport.jsx';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRightLeft, MinusCircle, MoreHorizontal, PackagePlus, Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useItemPacks, useSort } from '../../lib/hooks.js';
import { sortRows } from '../../lib/sort.js';
import {
  ACTIVITY_PAGE_SIZE, activityLabel, clearActivityHiddenState, countsCapHit,
  entryActions, entryWhat, groupActivity, markEventsReversed, printNote, recentEntries, reverseWholeLabel,
  visibleActivity, visibleNote, withoutBatch,
} from '../../lib/activity.js';
import { ROLE_LABELS, useAuth } from '../../auth/context.js';
import { formatDateTime, formatDateTimeShort } from '../../lib/time.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader, SortBar, RefreshButton } from '../../components/ui.jsx';
import { eventPackItem, packSize, stockLabel } from '../../lib/pack.js';
import { askText } from '../../lib/ask.js';

const EVENT_SORT = {
  time: (e) => e.occurred_at,
  item: (e) => e.item?.name,
  station: (e) => e.location?.name,
  badge: (e) => e.actor?.badge,
  qty: (e) => e.quantity,
};
const DAYS = 14;
const TABS = [
  ['activity', 'Activity'],
  ['counts', 'Counts'],
];
const TYPE_CHIPS = [
  ['all', 'All'],
  ['usage', 'Crew used'],
  ['restock', 'Restocks'],
  ['delivery', 'Deliveries & added'],
  ['oxygen', 'Oxygen'],
  ['flagged', 'Flagged'],
];
const TYPE_ICON = { usage: MinusCircle, transfer: ArrowRightLeft, delivery_received: PackagePlus };
const ACTION_HELP = 'Reverse keeps a record and fixes stock. Delete for good erases the entry and puts stock back.';
const COUNT_HELP = 'Undo count puts stock and needs back and keeps a record. Delete count for good erases the count.';

async function loadEvents() {
  const since = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const events = await recentEntries((batch, offset, size) => query((sb) => {
    let q = sb
      .from('stock_events')
      .select(`id, batch_id, item_id, event_type, quantity, occurred_at, recorded_at, flagged, flag_reason, device_label, note, pack_size_at_event,
        item:items(name, unit),
        location:locations!stock_events_location_id_fkey(name),
        from_location:locations!stock_events_from_location_id_fkey(name),
        actor:app_users!stock_events_actor_user_id_fkey(display_name, badge)`)
      .eq('is_void', false)
      .gte('occurred_at', since)
      .in('event_type', ['usage', 'transfer', 'delivery_received'])
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + size - 1);
    if (batch) q = q.eq('batch_id', batch);
    return q;
  }).catch(() => recentEntries((batch, offset, size) => query((sb) => {
    let q = sb
      .from('stock_events')
      .select(`id, batch_id, item_id, event_type, quantity, occurred_at, recorded_at, flagged, flag_reason, device_label, note,
        item:items(name, unit),
        location:locations!stock_events_location_id_fkey(name),
        from_location:locations!stock_events_from_location_id_fkey(name),
        actor:app_users!stock_events_actor_user_id_fkey(display_name, badge)`)
      .eq('is_void', false)
      .gte('occurred_at', since)
      .in('event_type', ['usage', 'transfer', 'delivery_received'])
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + size - 1);
    if (batch) q = q.eq('batch_id', batch);
    return q;
  }))));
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
function DeleteForGood({ batchId, what, onDone, onError, className = 'btn btn-sm btn-ghost danger-text', label = 'Delete for good' }) {
  const [busy, setBusy] = useState(false);
  if (!batchId) return null;
  const run = async () => {
    const reason = await askText(`Delete this ${what} for good?\n\nEvery line saved with it, its reversals and any requests it made are removed from the app, and stock goes back to how it was before it. This cannot be undone here (a copy is kept in the admin log).`, 'Test entry', { label: 'Why', ok: label });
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
  return <button type="button" className={className} disabled={busy} onClick={run}>{busy ? 'Deleting…' : label}</button>;
}

function When({ value }) {
  return (
    <>
      <span className="when-full">{formatDateTime(value)}</span>
      <span className="when-short">{formatDateTimeShort(value)}</span>
    </>
  );
}

function MoreMenu({ children }) {
  if (!children) return null;
  return (
    <details className="event-more">
      <summary className="btn btn-sm btn-ghost" aria-label="More actions"><MoreHorizontal size={18} aria-hidden /></summary>
      <div className="event-more-panel">{children}</div>
    </details>
  );
}

// Every line saved together with this entry (one restock, delivery or crew entry) that is not reversed yet.
async function loadOpenBatchLines(entry) {
  if (!entry.batch_id) return [entry];
  const lines = await query((sb) => sb
    .from('stock_events')
    .select('id, quantity, item:items(name, unit)')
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
  const { can, profile } = useAuth();
  useEffect(() => {
    try { clearActivityHiddenState(window.localStorage); } catch { /* private mode */ }
  }, []);
  return <Activity can={can} role={profile?.role} />;
}

function placeText(e) {
  return e.event_type === 'transfer' ? `${e.from_location?.name || '?'} → ${e.location?.name || '?'}` : (e.location?.name || '');
}

function actorText(e) {
  if (!e.actor) return 'Unknown';
  const showBadge = (e.event_type === 'usage' || /^Added/.test(e.note || '')) && e.actor.badge;
  return `${e.actor.display_name}${showBadge ? ` (${e.actor.badge})` : ''}`;
}

function Activity({ can, role }) {
  const packs = useItemPacks(query);
  const [tab, setTab] = useState('activity');
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [showReversed, setShowReversed] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const events = useAsync(async () => (tab === 'counts' ? [] : await loadEvents()), tab === 'counts' ? 'counts' : 'activity');
  const [voiding, setVoiding] = useState(null);
  const [batchLines, setBatchLines] = useState(null);
  const [wholeBatch, setWholeBatch] = useState(false);
  const [progress, setProgress] = useState(null);
  const [reasonType, setReasonType] = useState('Accidental entry');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [limit, setLimit] = useState(ACTIVITY_PAGE_SIZE);
  const { sort, onSort } = useSort();
  const isAdmin = can('admin.manage');
  const canVoid = can('events.void');

  useEffect(() => {
    if (!message) return;
    const timeout = setTimeout(() => setMessage(null), 6000);
    return () => clearTimeout(timeout);
  }, [message]);

  const afterDelete = (text, batchId) => {
    setError(null);
    setMessage(text);
    if (batchId) events.setData((rows) => withoutBatch(rows, batchId));
    events.reload();
  };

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
        : `Entry reversed: ${voiding.item?.name} ${voiding.event_type === 'usage' && packSize(eventPackItem(voiding, packs[voiding.item_id] || voiding.item)) ? `× ${voiding.quantity} pieces` : `× ${stockLabel(voiding.quantity, eventPackItem(voiding, packs[voiding.item_id] || voiding.item || { unit: voiding.item?.unit }))}`}. The stock adjustment was reversed.`)
        + (restored ? ' Bottle locations restored: ' + restored + '.' : '')
        + (kept ? ' Later bottle moves kept: ' + kept + '.' : ''));
      setVoiding(null);
      setReason('');
      events.setData((rows) => markEventsReversed(rows, targets.map((line) => line.id), {
        recorded_at: new Date().toISOString(),
        note: why,
        actor: { display_name: 'You' },
      }));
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

  const loaded = tab !== 'counts' && Array.isArray(events.data);
  const recent = loaded ? events.data : [];
  const term = search.trim();
  const rows = visibleActivity(recent, { showReversed, filter, search: term });
  const groups = groupActivity(rows, sort, EVENT_SORT);
  const shownGroups = groups.slice(0, limit);
  const resetList = () => { setLimit(ACTIVITY_PAGE_SIZE); };
  const chipLabel = TYPE_CHIPS.find(([key]) => key === filter)?.[1] || 'All';

  const lineActions = (e, { grouped = false } = {}) => {
    const actions = entryActions({ canVoid, isAdmin, reversed: Boolean(e.void), batchId: e.batch_id });
    if (!actions.reverse && !(actions.deleteForGood && !grouped)) return null;
    return (
      <div className="event-actions">
        {actions.reverse && <button type="button" className="btn btn-sm" onClick={() => openReversal(e)}>Reverse</button>}
        {actions.deleteForGood && !grouped && (
          <MoreMenu>
            <DeleteForGood batchId={e.batch_id} what={entryWhat(e)} onDone={(text) => afterDelete(text, e.batch_id)} onError={setError} />
          </MoreMenu>
        )}
      </div>
    );
  };

  const renderEvent = (e, { grouped = false } = {}) => {
    const note = visibleNote(e);
    return (
      <li key={e.id} className={e.void ? 'event voided' : e.flagged ? 'event flagged' : 'event'}>
        <EventIcon type={e.event_type} />
        <div className="event-main">
          <div className="row-title">
            <strong>{e.item?.name}</strong>
            <span className="event-qty">{e.event_type === 'usage' && packSize(eventPackItem(e, packs[e.item_id] || e.item))
              ? `× ${e.quantity} pieces`
              : `× ${stockLabel(e.quantity, eventPackItem(e, packs[e.item_id] || e.item || { unit: e.item?.unit }))}`}</span>
            <Badge>{activityLabel(e)}</Badge>
            {e.flagged && <Badge kind="warn">{e.flag_reason || 'Flagged'}</Badge>}
            {e.void && <Badge>Reversed</Badge>}
          </div>
          <div className="muted small event-meta">
            {placeText(e)}
            {' · '}<When value={e.occurred_at} />
            {' · '}{actorText(e)}
          </div>
          {note && <div className="small event-note">{note}</div>}
          {e.void && <div className="small">Reversed <When value={e.void.recorded_at} /> by {e.void.actor?.display_name}: {e.void.note}</div>}
        </div>
        {lineActions(e, { grouped })}
      </li>
    );
  };

  const renderGroup = (g) => {
    const first = g.lines[0];
    const units = g.lines.reduce((t, l) => t + Number(l.quantity || 0), 0);
    const flagged = g.lines.filter((l) => l.flagged).length;
    const reversed = g.lines.every((l) => l.void);
    const openLine = g.lines.find((l) => !l.void) || first;
    const actions = entryActions({ canVoid, isAdmin, reversed, batchId: first.batch_id });
    const label = activityLabel(first);
    return (
      <ActivityGroup
        key={g.key}
        group={g}
        first={first}
        units={units}
        flagged={flagged}
        reversed={reversed}
        openLine={openLine}
        actions={actions}
        label={label}
        renderEvent={renderEvent}
        openReversal={openReversal}
        afterDelete={afterDelete}
        setError={setError}
      />
    );
  };

  return (
    <div className="stack activity-page">
      <PageHeader eyebrow={ROLE_LABELS[role] || 'Supervisor'} title="Activity" sub="Last 14 days">
        {tab !== 'counts' && <PrintReport title="Activity" disabled={!rows.length} reports={() => [{
          name: chipLabel,
          note: ['Past ' + DAYS + ' days', showReversed ? 'Including reversed' : '', search.trim()].filter(Boolean).join(' · '),
          columns: ['When', 'Activity', 'Station', 'Supply', 'Qty', 'By', 'Notes'],
          rows: rows.map((e) => [formatDateTime(e.occurred_at), activityLabel(e),
            [e.from_location?.name, e.location?.name].filter(Boolean).join(' → '), e.item?.name,
            e.event_type === 'usage' && packSize(eventPackItem(e, packs[e.item_id] || e.item)) ? `${e.quantity} pieces` : stockLabel(e.quantity, eventPackItem(e, packs[e.item_id] || e.item || { unit: e.item?.unit })),
            [e.actor?.display_name, e.actor?.badge].filter(Boolean).join(' · '),
            [e.flagged && (e.flag_reason || 'Flagged'), printNote(e), e.void && ('Reversed ' + formatDateTime(e.void.recorded_at) + ' · ' + (e.void.actor?.display_name || '') + ' · ' + (e.void.note || ''))].filter(Boolean).join('\n')]),
        }]} />}
        {tab !== 'counts' && <RefreshButton source={events} />}
      </PageHeader>
      <div className="segmented activity-tabs" role="radiogroup" aria-label="Show">
        {TABS.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={tab === v} className={tab === v ? 'seg on' : 'seg'}
            onClick={() => {
              if (tab !== v) {
                setMessage(null);
                resetList();
              }
              setTab(v);
            }}>{l}</button>
        ))}
      </div>
      {tab === 'counts' ? <CountsList can={can} /> : <>
      <div className="activity-chips" role="group" aria-label="Activity type">
        {TYPE_CHIPS.map(([v, l]) => (
          <button key={v} type="button" className={filter === v ? 'chip on' : 'chip'} aria-pressed={filter === v}
            onClick={() => { setFilter(v); resetList(); }}>{l}</button>
        ))}
      </div>
      <div className="activity-toolbar">
        <label className="check small">
          <input type="checkbox" checked={showReversed} onChange={(e) => { setShowReversed(e.target.checked); resetList(); }} />
          Show reversed
        </label>
        <button type="button" className="btn btn-sm" aria-expanded={toolsOpen} onClick={() => setToolsOpen(!toolsOpen)}>
          {toolsOpen ? 'Hide search' : 'Search & sort'}
        </button>
        <details className="activity-help">
          <summary>Reverse or delete?</summary>
          <p className="muted small">{ACTION_HELP}</p>
        </details>
      </div>
      {filter === 'oxygen' && (
        <p className="small"><Link to="/oxygen/mog?tab=history">See MOG fills (with PSI)</Link></p>
      )}
      {toolsOpen && <>
        <div className="search-row">
          <Search size={20} aria-hidden className="search-icon" />
          <input type="search" className="search" aria-label="Filter loaded activity" value={search}
            onChange={(e) => { setSearch(e.target.value); resetList(); }} placeholder="Item, station, badge, note, or bottle" />
        </div>
        {loaded && rows.length > 1 && <SortBar sort={sort} onSort={onSort}
          options={[['time', 'Date'], ['item', 'Item'], ['station', 'Station'], ['badge', 'Badge'], ['qty', 'Quantity']]} />}
      </>}
      {message && <Notice kind="ok">{message}</Notice>}
      {error && !voiding && <Notice kind="error">{error}</Notice>}
      {events.error && <Notice kind="error">{events.error}</Notice>}
      {!loaded && !events.error && <Loading />}
      {loaded && rows.length === 0 && (
        <EmptyState title={term ? 'No matching activity' : filter === 'flagged' ? 'Nothing flagged' : 'No recent activity'}>
          {term ? 'Try another item, station, badge, note, or bottle.' : filter === 'flagged' ? 'Unusually high usage entries appear here.' : 'Crew use, restocks, deliveries, and oxygen moves appear after they are recorded.'}
        </EmptyState>
      )}
      <ul className="plain-list event-list">
        {shownGroups.map((g) => g.lines.length > 1 ? renderGroup(g) : renderEvent(g.lines[0]))}
      </ul>
      {shownGroups.length < groups.length && <button type="button" className="btn" onClick={() => setLimit((count) => count + ACTIVITY_PAGE_SIZE)}>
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
              <strong>{voiding.item?.name} {voiding.event_type === 'usage' && packSize(eventPackItem(voiding, packs[voiding.item_id] || voiding.item)) ? `× ${voiding.quantity} pieces` : `× ${stockLabel(voiding.quantity, eventPackItem(voiding, packs[voiding.item_id] || voiding.item || { unit: voiding.item?.unit }))}`}</strong> at {voiding.location?.name}, {formatDateTime(voiding.occurred_at)}.
              Reversing puts stock back and keeps a reversed record in Activity. Turn on Show reversed to see it.
            </p>
            {batchLines?.length > 1 && (
              <label className="check">
                <input type="checkbox" checked={wholeBatch} disabled={busy} onChange={(e) => setWholeBatch(e.target.checked)} />
                <span>{reverseWholeLabel(voiding, batchLines.length)}</span>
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

function ActivityGroup({ group, first, units, flagged, reversed, openLine, actions, label, renderEvent, openReversal, afterDelete, setError }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={reversed ? 'event event-group voided' : flagged ? 'event event-group flagged' : 'event event-group'}>
      <EventIcon type={first.event_type} />
      <div className="event-main">
        <button type="button" className="event-group-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="row-title">
            <strong>{label}: {group.lines.length} lines</strong>
            <span className="event-qty">{units.toLocaleString()} units</span>
            {flagged > 0 && <Badge kind="warn">{flagged} flagged</Badge>}
            {reversed && <Badge>Reversed</Badge>}
          </span>
          <span className="muted small event-meta">
            {placeText(first)}
            {' · '}<When value={first.occurred_at} />
            {' · '}{first.actor ? first.actor.display_name : 'Unknown'}
          </span>
        </button>
      </div>
      {(actions.reverse || actions.deleteForGood) && (
        <div className="event-actions">
          {actions.reverse && <button type="button" className="btn btn-sm" onClick={() => openReversal(openLine)}>Reverse</button>}
          {actions.deleteForGood && (
            <MoreMenu>
              <DeleteForGood batchId={first.batch_id} what={entryWhat(first)} onDone={(text) => afterDelete(text, first.batch_id)} onError={setError} />
            </MoreMenu>
          )}
        </div>
      )}
      {open && (
        <ul className="plain-list event-list event-group-lines">{group.lines.map((line) => renderEvent(line, { grouped: true }))}</ul>
      )}
    </li>
  );
}

function EventIcon({ type }) {
  const Icon = TYPE_ICON[type];
  return <span className={`event-type ${type}`} aria-hidden>{Icon && <Icon size={18} />}</span>;
}

// Recent counts at every station. "Undo count" takes a whole count back: its numbers stop
// counting, Last counted goes back to the count before it, and the needs it created close.
function CountsList({ can }) {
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
  const [toolsOpen, setToolsOpen] = useState(false);
  const [limit, setLimit] = useState(ACTIVITY_PAGE_SIZE);
  const { sort, onSort } = useSort();
  const rows = sortRows(counts.data || [], {
    time: (c) => c.counted_at, station: (c) => c.location_name, by: (c) => c.counted_by_name,
  }, sort);
  const shown = rows.slice(0, limit);
  const isAdmin = can('admin.manage');

  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('undo_count', { p_batch_id: undoing.batch_id, p_reason: reason.trim() });
      setMessage(`Count at ${undoing.location_name} undone: ${r.counts} count${r.counts === 1 ? '' : 's'} taken back, ${r.needs} need${r.needs === 1 ? '' : 's'} closed.`);
      setUndoing(null);
      counts.setData((rows) => (rows || []).map((row) => (row.batch_id === undoing.batch_id ? { ...row, undone: true } : row)));
      counts.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack-sm">
      <div className="activity-toolbar">
        <RefreshButton source={counts} />
        {rows.length > 0 && <PrintReport title="Activity" label="Print counts" reports={() => [{
          name: 'Counts · Past ' + DAYS + ' days', columns: ['Station','When','Counted by','Items','Needs','Open','Notes'],
          rows: rows.map(c => [c.location_name, formatDateTime(c.counted_at), c.counted_by_name, c.count_lines,
            c.need_lines, c.open_needs, [c.undone && 'Undone', c.note].filter(Boolean).join(' · ')]),
        }]} />}
        <button type="button" className="btn btn-sm" aria-expanded={toolsOpen} onClick={() => setToolsOpen(!toolsOpen)}>
          {toolsOpen ? 'Hide sort' : 'Sort'}
        </button>
        <details className="activity-help">
          <summary>Undo or delete?</summary>
          <p className="muted small">{COUNT_HELP}</p>
        </details>
      </div>
      {toolsOpen && rows.length > 1 && <SortBar sort={sort} onSort={onSort} options={[['time', 'Date'], ['station', 'Station'], ['by', 'Counted by']]} />}
      {countsCapHit(counts.data) && <Notice>Showing the latest 200 counts.</Notice>}
      {message && <Notice kind="ok">{message}</Notice>}
      {error && !undoing && <Notice kind="error">{error}</Notice>}
      {counts.error && <Notice kind="error">{counts.error}</Notice>}
      {counts.loading && !counts.data && <Loading />}
      {counts.data?.length === 0 && <EmptyState title="No counts yet">Counts appear here after a station or Freehold is counted.</EmptyState>}
      <ul className="plain-list event-list">
        {shown.map((c) => (
          <li key={c.batch_id} className={c.undone ? 'event voided' : 'event'}>
            <div className="event-main">
              <div className="row-title">
                <strong>{c.location_name}</strong>
                {c.undone && <Badge>Undone</Badge>}
              </div>
              <div className="muted small event-meta">
                <When value={c.counted_at} /> · {c.counted_by_name || 'Unknown'}
                {' · '}{c.count_lines} item{c.count_lines === 1 ? '' : 's'}
                {c.need_lines > 0 && <> · {c.open_needs} open</>}
              </div>
              {c.note && <div className="small event-note">{c.note}</div>}
            </div>
            <div className="event-actions">
              {can('events.void') && !c.undone && (c.count_lines > 0 || c.open_needs > 0) && (
                <button type="button" className="btn btn-sm" onClick={() => { setError(null); setReason('Example or training'); setUndoing(c); }}>Undo count</button>
              )}
              {isAdmin && (
                <MoreMenu>
                  <DeleteForGood batchId={c.batch_id} what="count" label="Delete count for good"
                    onError={(t) => { setMessage(null); setError(t); }}
                    onDone={(t) => {
                      setError(null);
                      setMessage(t);
                      counts.setData((rows) => (rows || []).filter((row) => row.batch_id !== c.batch_id));
                      counts.reload();
                    }} />
                </MoreMenu>
              )}
            </div>
          </li>
        ))}
      </ul>
      {shown.length < rows.length && <button type="button" className="btn" onClick={() => setLimit((count) => count + ACTIVITY_PAGE_SIZE)}>
        Show more ({shown.length} of {rows.length})
      </button>}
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
