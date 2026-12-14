import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { newSubmissionId } from '../../lib/device.js';
import { groupBy, matchesSearch } from '../../lib/usage.js';
import { formatDateTime } from '../../lib/time.js';
import { walkthroughLines } from '../../lib/walkthrough.js';
import { LastCounted } from '../../components/StockView.jsx';
import BoxCount from '../../components/BoxCount.jsx';
import { Loading, Modal, Notice, PageHeader, Stepper } from '../../components/ui.jsx';

// A station walkthrough: enter on-hand counts and/or what the station needs.
// Counts SET stock (they never add). Needs don't change stock; they feed the Needs list.
export default function Walkthrough() {
  const { id } = useParams();
  const stock = useAsync(() => rpc('stock_levels', { p_location: id }), id);
  const rows = useMemo(() => stock.data || [], [stock.data]);
  const isHub = rows[0]?.location_type === 'hub';

  const [mode, setMode] = useState('count');
  const [entries, setEntries] = useState({}); // itemId -> { count, need, expiry, source }
  const [search, setSearch] = useState('');
  const [onlyEntered, setOnlyEntered] = useState(false);
  const [note, setNote] = useState('');
  const [submissionId, setSubmissionId] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [boxItem, setBoxItem] = useState(null);

  const lines = walkthroughLines(entries);
  const lastCount = rows.reduce((best, r) => (r.last_count_at && (!best || r.last_count_at > best.last_count_at) ? r : best), null);

  const edit = (itemId, patch) => {
    setSubmissionId(null);
    setError(null);
    setEntries((e) => ({ ...e, [itemId]: { ...e[itemId], ...patch } }));
  };

  const fillFromPar = () => {
    setSubmissionId(null);
    setEntries((e) => {
      const next = { ...e };
      for (const r of rows) {
        if (!r.par_set) continue;
        const cur = next[r.item_id] || {};
        if (cur.need !== undefined && cur.need !== null) continue;
        const onHand = cur.count ?? r.on_hand;
        const need = Math.max(r.par - onHand, 0);
        if (need > 0) next[r.item_id] = { ...cur, need, source: 'computed_from_par' };
      }
      return next;
    });
    setMode('need');
  };

  const send = async (confirmRecount = false) => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('record_walkthrough', {
        p_location_id: id,
        p_lines: lines,
        p_confirm_recount: confirmRecount,
        p_client_submission_id: sid,
        p_note: note.trim() || null,
      });
      if (r.status === 'confirm_needed') {
        setConfirm(r);
      } else {
        setConfirm(null);
        setDone(r);
        setEntries({});
        setSubmissionId(null);
        stock.reload();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (stock.loading && !stock.data) return <Loading />;
  if (stock.error && !stock.data) return <Notice kind="error">{stock.error}</Notice>;

  const name = rows[0]?.location_name || 'Station';

  if (done) {
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Walkthrough saved">
          {done.duplicate ? 'This walkthrough was already saved.' : `${done.counts} count${done.counts === 1 ? '' : 's'} and ${done.needs} need${done.needs === 1 ? '' : 's'} recorded for ${name}.`}
          {done.replaced > 0 && ` ${done.replaced} older need${done.replaced === 1 ? ' was' : 's were'} replaced.`}
        </Notice>
        {!isHub && <Link to={`/stations/${id}/restock`} className="btn btn-primary btn-xl">Restock {name} now</Link>}
        <Link to={`/stations/${id}`} className="btn btn-xl">Back to {name}</Link>
        <button type="button" className="btn" onClick={() => setDone(null)}>Enter more</button>
      </div>
    );
  }

  const shown = rows.filter((r) =>
    matchesSearch({ name: r.item_name, category: r.category, pack_note: r.pack_note }, search)
    && (!onlyEntered || entries[r.item_id]?.count != null || entries[r.item_id]?.need != null));
  const grouped = groupBy(shown, (r) => r.category);

  return (
    <div className="stack walkthrough">
      <p><Link to={`/stations/${id}`} className="back-link">← {name}</Link></p>
      <PageHeader title={isHub ? `Hub count` : `Walkthrough: ${name}`} sub={<LastCounted at={lastCount?.last_count_at} by={lastCount?.last_count_by_name} />} />

      <div className="segmented" role="radiogroup" aria-label="What are you entering?">
        <button type="button" role="radio" aria-checked={mode === 'count'} className={mode === 'count' ? 'seg on' : 'seg'} onClick={() => setMode('count')}>On-hand counts</button>
        {!isHub && <button type="button" role="radio" aria-checked={mode === 'need'} className={mode === 'need' ? 'seg on' : 'seg'} onClick={() => setMode('need')}>Needs</button>}
      </div>
      <p className="muted small">
        {mode === 'count'
          ? 'Type what is on the shelf now. A count replaces the old number. Leave an item blank to skip it.'
          : 'Type how many the station needs. 0 clears an open need. Leave blank to skip.'}
      </p>
      <div className="row-wrap">
        {!isHub && <button type="button" className="btn" onClick={fillFromPar}>Fill needs from PAR</button>}
        <label className="check"><input type="checkbox" checked={onlyEntered} onChange={(e) => setOnlyEntered(e.target.checked)} /> <span>Only items I entered</span></label>
      </div>
      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
      </div>

      {[...grouped.entries()].map(([cat, list]) => (
        <section key={cat} className="stack-sm">
          <h2 className="section-title">{cat}</h2>
          <ul className="item-list">
            {list.map((r) => {
              const e = entries[r.item_id] || {};
              const val = mode === 'count' ? e.count ?? null : e.need ?? null;
              return (
                <li key={r.item_id} className={e.count != null || e.need != null ? 'item-row on' : 'item-row'}>
                  <div className="item-name static">
                    <span>{r.item_name}</span>
                    <span className="muted small">
                      On hand {r.on_hand}{r.par_set ? ` · PAR ${r.par}` : ' · PAR not set'}
                      {mode === 'count' && e.need != null && ` · need ${e.need}`}
                      {mode === 'need' && e.count != null && ` · counted ${e.count}`}
                    </span>
                    {mode === 'count' && r.tracks_expiry && e.count != null && (
                      <label className="inline-field small">
                        Earliest expiry <input type="date" value={e.expiry || ''} onChange={(ev) => edit(r.item_id, { expiry: ev.target.value })} />
                      </label>
                    )}
                    {isHub && mode === 'count' && (
                      <button type="button" className="link-btn small" onClick={() => setBoxItem(r)}
                        aria-label={`Count ${r.item_name} by box`}>Count by box</button>
                    )}
                  </div>
                  <Stepper allowBlank value={val} label={`${mode} for ${r.item_name}`}
                    onChange={(v) => edit(r.item_id, mode === 'count' ? { count: v } : { need: v, source: 'entered' })} />
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <div className="submit-bar">
        {error && <Notice kind="error">{error}</Notice>}
        <label className="field small">
          <span>Note (optional)</span>
          <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="button" className="btn btn-primary btn-xl" disabled={busy || lines.length === 0} onClick={() => send(false)}>
          {busy ? 'Saving…' : lines.length === 0 ? 'Enter a count or need' : `Save ${lines.length} item${lines.length === 1 ? '' : 's'}`}
        </button>
      </div>

      {boxItem && (
        <BoxCount name={boxItem.item_name} packNote={boxItem.pack_note}
          onClose={() => setBoxItem(null)}
          onApply={(count) => {
            edit(boxItem.item_id, { count });
            setBoxItem(null);
          }} />
      )}

      <Modal open={Boolean(confirm)} onClose={() => setConfirm(null)} title="Count again?"
        actions={<>
          <button type="button" className="btn" onClick={() => setConfirm(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => send(true)}>Yes, count again</button>
        </>}>
        {confirm && (
          <p>
            {confirm.location_name} was counted <strong>{formatDateTime(confirm.last_count_at)}</strong>
            {confirm.last_count_by ? <> by <strong>{confirm.last_count_by}</strong></> : null}. Your new counts will replace those numbers.
          </p>
        )}
      </Modal>
    </div>
  );
}
