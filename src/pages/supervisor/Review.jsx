import { useEffect, useState } from 'react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { formatDateTime } from '../../lib/time.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader } from '../../components/ui.jsx';

const DAYS = 14;
const FILTERS = [
  ['all', 'All activity'],
  ['usage', 'Crew usage'],
  ['restock', 'Restocks & deliveries'],
  ['flagged', 'Flagged'],
];
const TYPE_LABEL = { usage: 'Used', transfer: 'Restock', delivery_received: 'Delivery' };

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
export default function Review({ sampleEvents }) {
  const { can } = useAuth();
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const events = useAsync(async () => ({
    filter,
    rows: sampleEvents
      ? sampleEvents.filter((event) => (
        filter === 'all' ||
        (filter === 'usage' && event.event_type === 'usage') ||
        (filter === 'flagged' && event.flagged) ||
        (filter === 'restock' && event.event_type !== 'usage')
      ))
      : await loadEvents(filter),
  }), filter);
  const [voiding, setVoiding] = useState(null);
  const [reasonType, setReasonType] = useState('Accidental entry');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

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

  const loaded = events.data?.filter === filter;
  const recent = loaded ? events.data.rows : [];
  const term = search.trim().toLowerCase();
  const rows = recent.filter((e) => [e.item?.name, e.location?.name, e.from_location?.name, e.actor?.badge]
    .some((value) => String(value ?? '').toLowerCase().includes(term)));
  return (
    <div className="stack-lg activity-page">
      <PageHeader title="Supply activity" sub={`Up to 200 recent entries from the last ${DAYS} days.`}>
        <button type="button" className="btn" onClick={events.reload}>Refresh</button>
      </PageHeader>
      <div className="segmented" role="radiogroup" aria-label="Show">
        {FILTERS.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={filter === v} className={filter === v ? 'seg on' : 'seg'}
            onClick={() => {
              if (filter !== v) setMessage(null);
              setFilter(v);
            }}>{l}</button>
        ))}
      </div>
      <label className="field"><span>Filter loaded activity</span>
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Item, station, or badge" />
      </label>
      {message && <Notice kind="ok">{message}</Notice>}
      {events.error && <Notice kind="error">{events.error}</Notice>}
      {!loaded && !events.error && <Loading />}
      {loaded && rows.length === 0 && (
        <EmptyState title={term ? 'No matching activity' : filter === 'flagged' ? 'Nothing flagged' : 'No recent activity'}>
          {term ? 'Try another item, station, or badge.' : filter === 'flagged' ? 'Unusually high usage entries appear here.' : 'Crew usage, restocks, and deliveries appear after they are recorded.'}
        </EmptyState>
      )}
      <ul className="plain-list event-list">
        {rows.map((e) => (
          <li key={e.id} className={e.void ? 'event voided' : e.flagged ? 'event flagged' : 'event'}>
            <div className="event-main">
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
            {can('events.void') && !e.void && (
              <button type="button" className="btn" onClick={() => { setVoiding(e); setReasonType('Accidental entry'); setReason(''); setError(null); }}>Reverse</button>
            )}
          </li>
        ))}
      </ul>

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
