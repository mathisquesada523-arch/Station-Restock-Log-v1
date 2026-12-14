import { useState } from 'react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { formatDateTime } from '../../lib/time.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader } from '../../components/ui.jsx';

const DAYS = 14;
const FILTERS = [
  ['flagged', 'Flagged'],
  ['usage', 'All usage'],
  ['restock', 'Restocks & deliveries'],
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
    else q = q.in('event_type', ['transfer', 'delivery_received']);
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
  const { can } = useAuth();
  const [filter, setFilter] = useState('flagged');
  const events = useAsync(() => loadEvents(filter), filter);
  const [voiding, setVoiding] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  const doVoid = async () => {
    setBusy(true);
    setError(null);
    try {
      await rpc('void_event', { p_event_id: voiding.id, p_reason: reason });
      setMessage(`Voided: ${voiding.item?.name} × ${voiding.quantity}. Stock was corrected.`);
      setVoiding(null);
      setReason('');
      events.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const rows = events.data || [];
  return (
    <div className="stack-lg">
      <PageHeader title="Review" sub={`The last ${DAYS} days. A void writes a correction; nothing is deleted.`}>
        <button type="button" className="btn" onClick={events.reload}>Refresh</button>
      </PageHeader>
      <div className="segmented" role="radiogroup" aria-label="Show">
        {FILTERS.map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={filter === v} className={filter === v ? 'seg on' : 'seg'} onClick={() => setFilter(v)}>{l}</button>
        ))}
      </div>
      {message && <Notice kind="ok">{message}</Notice>}
      {events.error && <Notice kind="error">{events.error}</Notice>}
      {events.loading && !events.data && <Loading />}
      {events.data && rows.length === 0 && (
        <EmptyState title={filter === 'flagged' ? 'Nothing flagged' : 'Nothing yet'}>
          {filter === 'flagged' ? 'High quantities from EMT entries show up here.' : 'Entries from the last two weeks show up here.'}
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
                {e.void && <Badge kind="danger">Voided</Badge>}
              </div>
              <div className="muted small">
                {e.event_type === 'transfer' ? <>{e.from_location?.name} → {e.location?.name}</> : e.location?.name}
                {' · '}{formatDateTime(e.occurred_at)}
                {' · '}{e.actor ? `${e.actor.display_name}${e.event_type === 'usage' ? ` (${e.actor.badge})` : ''}` : 'Unknown'}
              </div>
              {e.note && <div className="small">Note: {e.note}</div>}
              {e.device_label && <div className="muted tiny" title={e.device_label}>Device {e.device_label.split(' · ')[0]}</div>}
              {e.void && <div className="small">Voided {formatDateTime(e.void.recorded_at)} by {e.void.actor?.display_name}: {e.void.note}</div>}
            </div>
            {can('events.void') && !e.void && (
              <button type="button" className="btn btn-danger-ghost" onClick={() => { setVoiding(e); setReason(''); setError(null); }}>Void</button>
            )}
          </li>
        ))}
      </ul>

      <Modal open={Boolean(voiding)} onClose={() => setVoiding(null)} title="Void this entry?"
        actions={<>
          <button type="button" className="btn" onClick={() => setVoiding(null)}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy || reason.trim().length < 3} onClick={doVoid}>{busy ? 'Voiding…' : 'Void entry'}</button>
        </>}>
        {voiding && (
          <div className="stack">
            <p>
              <strong>{voiding.item?.name} × {voiding.quantity}</strong> at {voiding.location?.name}, {formatDateTime(voiding.occurred_at)}.
              Stock goes back to what it would be without this entry. This can't be undone, but it stays in the history.
            </p>
            <label className="field">
              <span>Why? (required)</span>
              <input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Typo, meant 5" autoFocus />
            </label>
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        )}
      </Modal>
    </div>
  );
}
