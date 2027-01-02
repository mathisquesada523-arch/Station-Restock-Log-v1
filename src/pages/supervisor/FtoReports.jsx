import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useItemPacks, useItemUnits } from '../../lib/hooks.js';
import { packSize, stockLabel } from '../../lib/pack.js';
import { formatDateTime } from '../../lib/time.js';
import { coverage, reportRows, stockLookup } from '../../lib/ftoReport.js';
import { qtyLabel } from '../../lib/units.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader, RefreshButton } from '../../components/ui.jsx';

// Supervisors: on-hand counts and notes FTOs sent from stations. Accept saves the lines as a
// station count (under your sign-in, naming the FTO); Dismiss / Mark read keeps it on file only.
export default function FtoReports() {
  const { search } = useLocation();
  const [view, setView] = useState('open');
  const list = useAsync(() => rpc('fto_reports_list', { p_status: view === 'open' ? 'open' : null }), `fto-reports-${view}`);
  // Today's on-hand and PAR beside each sent number (waiting reports only: reviewed ones changed stock since).
  // One call per station (all stations at once is cut off at 1000 rows).
  const openIds = view === 'open' ? [...new Set((list.data || []).filter((r) => r.lines.length).map((r) => r.location_id))].sort() : [];
  const stock = useAsync(
    () => Promise.all(openIds.map((id) => rpc('stock_levels', { p_location: id }))).then((parts) => parts.flat()),
    `fto-reports-stock-${openIds.join(',')}-${list.updatedAt}`,
  );
  const lookup = view === 'open' ? stockLookup(stock.data) : null;
  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const itemOf = (itemId) => packs[itemId] || { unit: units[itemId] };
  const stale = useAsync(() => view === 'open' ? rpc('stale_report_ids') : [], `stale-${view}-${list.updatedAt}`);
  const [rejected, setRejected] = useState([]);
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
        ? `Saved as a count for ${pending.report.location_name}.${pending.report.lines.some((l) => l.empty != null) ? ' Empty tanks updated.' : ''}`
        : pending.report.lines.length
          ? `Report from ${pending.report.submitted_by_name} dismissed. Stock unchanged.`
          : `Note from ${pending.report.submitted_by_name} marked read.`);
      setPending(null);
      list.reload();
    } catch (err) {
      if (err.message.includes('Stock changed after this report')) {
        setRejected(ids => [...ids, pending.report.id]);
        setPending(null);
        list.reload();
      } else setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <PageHeader eyebrow="Needs" title="FTO reports" sub="Counts and notes from FTOs. Stock changes only when you accept.">
        <Link className="btn" to={{ pathname: '/needs', search }}>Back to Needs</Link>
        <RefreshButton source={list} />
      </PageHeader>
      <div className="segmented" role="radiogroup" aria-label="Which reports">
        <button type="button" role="radio" aria-checked={view === 'open'} className={view === 'open' ? 'seg on' : 'seg'} onClick={() => setView('open')}>Waiting</button>
        <button type="button" role="radio" aria-checked={view === 'done'} className={view === 'done' ? 'seg on' : 'seg'} onClick={() => setView('done')}>Reviewed</button>
      </div>
      {msg && <Notice kind="ok">{msg}</Notice>}
      {stale.error && <Notice kind="warn">Unable to check for stock changes. Refresh before accepting counts.</Notice>}
      {stock.error && <Notice kind="warn">Current stock unavailable. Refresh before accepting counts.</Notice>}
      {list.error && <Notice kind="error">{list.error}</Notice>}
      {list.loading && !list.data ? <Loading /> : rows.length === 0 ? (
        <EmptyState title={view === 'open' ? 'No reports waiting' : 'No reviewed reports yet'}>
          {view === 'open' ? 'When an FTO sends a station report, it shows here.' : 'Accepted, dismissed and read reports show here.'}
        </EmptyState>
      ) : rows.map((r) => {
        const counts = r.lines.length;
        const noteOnly = counts === 0;
        const lines = reportRows(r, lookup, packs);
        const offCount = lines.filter((l) => l.off).length;
        const doneLabel = r.status === 'accepted' ? 'Accepted' : noteOnly ? 'Read' : 'Dismissed';
        const covered = coverage(r);
        const full = covered != null && covered === r.items_total;
        return (
          <article key={r.id} className="card stack-sm">
            <div className="row-wrap" style={{ justifyContent: 'space-between' }}>
              <h2 className="section-title"><Link to={`/stations/${r.location_id}`}>{r.location_name}</Link></h2>
              {r.status !== 'open' && <Badge kind={r.status === 'accepted' ? 'ok' : 'neutral'}>{doneLabel}</Badge>}
            </div>
            <p className="small">
              From <strong>{r.submitted_by_name}</strong>{r.submitted_by_badge ? ` (${r.submitted_by_badge})` : ''} · sent <strong>{formatDateTime(r.submitted_at)}</strong>
            </p>
            {counts > 0 && <p className="small">
              <Badge kind={full ? 'ok' : 'warn'}>{covered == null ? 'Coverage unknown' : full ? 'Full count' : 'Partial count'}</Badge>{' '}
              {covered == null ? `${counts} ${counts === 1 ? 'item' : 'items'} reported` : `${covered} of ${r.items_total} required items complete`}
            </p>}
            {counts === 0 && <p className="muted small">Note only, no counts.</p>}
            {r.note && <blockquote className="card small" style={{ margin: 0 }}>{r.note}</blockquote>}
            {offCount > 0 && (
              <Notice kind="warn">{offCount === 1 ? '1 number looks' : `${offCount} numbers look`} far above PAR and today’s on-hand (marked “check”). Ask the FTO before accepting.</Notice>
            )}
            {lines.length > 0 && (
              <details open={lines.length <= 8 || offCount > 0}>
                <summary className="small">Items ({lines.length})</summary>
                <table className="table small">
                  <thead><tr>
                    <th>Item</th><th className="num">{lookup ? 'Sent' : 'On hand'}</th>
                    {lookup && <><th className="num">Now</th><th className="num">PAR</th></>}
                  </tr></thead>
                  <tbody>{(offCount > 0 ? [...lines].sort((a, b) => b.off - a.off) : lines).map((l) => {
                    const item = itemOf(l.item_id);
                    const pack = packSize(item);
                    const sentPieces = pack && l.count != null ? l.count * pack + (l.loose || 0) : l.count;
                    return (
                    <tr key={l.item_id} className={l.off ? 'row-warn' : undefined}>
                      <td>{l.item_name}{l.off && <> <Badge kind="warn">check</Badge></>}</td>
                      <td className="num">{l.count != null ? (pack ? stockLabel(sentPieces, item) : qtyLabel(l.count, units[l.item_id])) : '–'}{l.empty != null && <span className="muted">{l.count != null ? ' full · ' : ' '}{l.empty} empty</span>}</td>
                      {lookup && <><td className="num muted">{l.now != null ? stockLabel(l.now, item) : '–'}</td><td className="num muted">{l.par != null ? stockLabel(l.par, item) : '–'}</td></>}
                    </tr>
                    );
                  })}</tbody>
                </table>
              </details>
            )}
            {r.status !== 'open' && (
              <p className="muted small">{doneLabel} by {r.reviewed_by_name || 'a supervisor'} · {formatDateTime(r.reviewed_at)}</p>
            )}
            {r.status === 'open' && (
              <div className="row-wrap">
                {r.lines.length > 0 && (stale.data?.includes(r.id) || rejected.includes(r.id)
                  ? <Notice kind="warn" title="New count required">Stock changed after submission. Ask the FTO to recount and dismiss this report.</Notice>
                  : <button type="button" className="btn btn-primary" disabled={stock.loading || stale.loading || stale.refreshing || Boolean(stale.error || stock.error)} onClick={() => { setMsg(null); setError(null); setPending({ report: r, action: 'accept', offCount }); }}>Accept and save</button>)}
                <button type="button" className="btn" onClick={() => { setMsg(null); setError(null); setPending({ report: r, action: 'dismiss' }); }}>{r.lines.length ? 'Dismiss' : 'Mark read'}</button>
              </div>
            )}
          </article>
        );
      })}

      <Modal open={Boolean(pending)} onClose={() => setPending(null)}
        title={pending?.offCount ? 'Confirm unusual quantities' : pending?.action === 'accept' ? 'Save this report?' : pending?.report.lines.length ? 'Dismiss this report?' : 'Mark this note read?'}
        actions={<>
          <button type="button" className="btn" onClick={() => setPending(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={review}>{busy ? 'Saving…' : pending?.action === 'accept' ? 'Accept and save' : 'Yes'}</button>
        </>}>
        {error && <Notice kind="error">{error}</Notice>}
        {pending?.offCount > 0 && <Notice kind="warn">Confirm the flagged quantities, including empty tanks, with the FTO before saving.</Notice>}
        {pending?.action === 'accept'
          ? <p>The counts replace {pending.report.location_name}’s on-hand numbers, and Needs works out what is short from PAR. It is saved under your name with a note that {pending.report.submitted_by_name} sent it. You can undo it in Activity &gt; Counts.</p>
          : <p>Nothing changes in stock. The report stays under Reviewed.</p>}
      </Modal>
    </div>
  );
}
