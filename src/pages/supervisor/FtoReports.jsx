import { useState } from 'react';
import { Link } from 'react-router-dom';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { formatDateTime } from '../../lib/time.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader, RefreshButton } from '../../components/ui.jsx';

// Supervisors: counts, needs and notes FTOs sent from stations. Accept saves the lines as a
// station count (under your sign-in, naming the FTO); Dismiss / Mark read keeps it on file only.
export default function FtoReports() {
  const [view, setView] = useState('open');
  const list = useAsync(() => rpc('fto_reports_list', { p_status: view === 'open' ? 'open' : null }), `fto-reports-${view}`);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [msg, setMsg] = useState(null);

  const rows = (list.data || []).filter((r) => view === 'open' || r.status !== 'open');

  const review = async () => {
    setBusy(true);
    setError(null);
    try {
      await rpc('review_fto_report', { p_id: pending.report.id, p_action: pending.action, p_note: null });
      setMsg(pending.action === 'accept'
        ? `Saved as a count for ${pending.report.location_name}.`
        : `Report from ${pending.report.submitted_by_name} marked done. Stock unchanged.`);
      setPending(null);
      list.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader eyebrow="Supervisors" title="FTO reports" sub="Counts, needs and notes FTOs sent from stations. Stock changes only when you accept one.">
        <RefreshButton source={list} />
      </PageHeader>
      <div className="segmented" role="radiogroup" aria-label="Which reports">
        <button type="button" role="radio" aria-checked={view === 'open'} className={view === 'open' ? 'seg on' : 'seg'} onClick={() => setView('open')}>Waiting</button>
        <button type="button" role="radio" aria-checked={view === 'done'} className={view === 'done' ? 'seg on' : 'seg'} onClick={() => setView('done')}>Reviewed</button>
      </div>
      {msg && <Notice kind="ok">{msg}</Notice>}
      {list.error && <Notice kind="error">{list.error}</Notice>}
      {list.loading && !list.data ? <Loading /> : rows.length === 0 ? (
        <EmptyState title={view === 'open' ? 'No reports waiting' : 'No reviewed reports yet'}>
          {view === 'open' ? 'When an FTO sends a station report, it shows here.' : 'Accepted and dismissed reports show here.'}
        </EmptyState>
      ) : rows.map((r) => {
        const counts = r.lines.filter((l) => l.count != null).length;
        const needs = r.lines.filter((l) => l.need != null).length;
        return (
          <article key={r.id} className="card stack-sm">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <h2 className="section-title"><Link to={`/stations/${r.location_id}`}>{r.location_name}</Link></h2>
              {r.status !== 'open' && <Badge kind={r.status === 'accepted' ? 'ok' : 'neutral'}>{r.status === 'accepted' ? 'Accepted' : 'Dismissed'}</Badge>}
            </div>
            <p className="small">
              From <strong>{r.submitted_by_name}</strong>{r.submitted_by_badge ? ` (${r.submitted_by_badge})` : ''} · sent <strong>{formatDateTime(r.submitted_at)}</strong>
              {r.lines.length > 0 && ` · ${counts} count${counts === 1 ? '' : 's'}, ${needs} need${needs === 1 ? '' : 's'}`}
            </p>
            {r.note && <blockquote className="card small" style={{ margin: 0 }}>{r.note}</blockquote>}
            {r.lines.length > 0 && (
              <details open={r.lines.length <= 8}>
                <summary className="small">Items ({r.lines.length})</summary>
                <table className="table small">
                  <thead><tr><th>Item</th><th>Counted</th><th>Needs</th></tr></thead>
                  <tbody>{r.lines.map((l) => (
                    <tr key={l.item_id}><td>{l.item_name}</td><td>{l.count ?? '—'}</td><td>{l.need ?? '—'}</td></tr>
                  ))}</tbody>
                </table>
              </details>
            )}
            {r.status !== 'open' && (
              <p className="muted small">{r.status === 'accepted' ? 'Accepted' : 'Dismissed'} by {r.reviewed_by_name || 'a supervisor'} · {formatDateTime(r.reviewed_at)}</p>
            )}
            {r.status === 'open' && (
              <div className="row-wrap">
                {r.lines.length > 0 && <button type="button" className="btn btn-primary" onClick={() => { setMsg(null); setPending({ report: r, action: 'accept' }); }}>Accept and save</button>}
                <button type="button" className="btn" onClick={() => { setMsg(null); setPending({ report: r, action: 'dismiss' }); }}>{r.lines.length ? 'Dismiss' : 'Mark read'}</button>
              </div>
            )}
          </article>
        );
      })}

      <Modal open={Boolean(pending)} onClose={() => setPending(null)}
        title={pending?.action === 'accept' ? 'Save this report?' : pending?.report.lines.length ? 'Dismiss this report?' : 'Mark this note read?'}
        actions={<>
          <button type="button" className="btn" onClick={() => setPending(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={review}>{busy ? 'Saving…' : pending?.action === 'accept' ? 'Accept and save' : 'Yes'}</button>
        </>}>
        {error && <Notice kind="error">{error}</Notice>}
        {pending?.action === 'accept'
          ? <p>The counts replace {pending.report.location_name}’s on-hand numbers, and the needs go on the Needs list. It is saved under your name with a note that {pending.report.submitted_by_name} sent it. You can undo it in Activity &gt; Counts.</p>
          : <p>Nothing changes in stock. The report stays under Reviewed.</p>}
      </Modal>
    </div>
  );
}
