import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { PackagePlus, Search, X } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { newSubmissionId } from '../../lib/device.js';
import { matchesSearch } from '../../lib/usage.js';
import { deliveryTotal } from '../../lib/delivery.js';
import { EmptyState, Loading, Modal, Notice, PageHeader } from '../../components/ui.jsx';

// Receive a delivery at the hub: cases x boxes per case x each per box, added to the hub count.
const BLANK = { cases: '1', boxesPerCase: '1', eachPerBox: '1', expiry: '' };

export default function Receive() {
  const { id } = useParams();
  const stock = useAsync(() => rpc('stock_levels', { p_location: id }), `receive-${id}`);
  const rows = useMemo(() => stock.data || [], [stock.data]);
  const hubName = rows[0]?.location_name || 'Hub';

  const [search, setSearch] = useState('');
  const [item, setItem] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [lines, setLines] = useState([]); // { key, item, total, text, expiry }
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const calc = deliveryTotal(form);
  const pending = (itemId) => lines.filter((l) => l.item.item_id === itemId).reduce((s, l) => s + l.total, 0);
  const matches = search.trim()
    ? rows.filter((r) => matchesSearch({ name: r.item_name, category: r.category, pack_note: r.pack_note }, search)).slice(0, 12)
    : [];

  const addLine = () => {
    if (!calc.valid || !item) return;
    setLines((ls) => [...ls, { key: `${item.item_id}-${Date.now()}`, item, total: calc.total, text: calc.text, expiry: form.expiry }]);
    setItem(null);
    setForm(BLANK);
    setSearch('');
    setSubmissionId(null);
  };

  const save = async () => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('receive_delivery', {
        p_lines: lines.map((l) => ({ item_id: l.item.item_id, qty: l.total, note: l.text, expiry: l.expiry || null })),
        p_note: note.trim() || null,
        p_client_submission_id: sid,
        p_location_id: id,
      });
      setDone({ ...r, total: lines.reduce((s, l) => s + l.total, 0), count: lines.length });
      setLines([]);
      setNote('');
      setConfirming(false);
      setSubmissionId(null);
      stock.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (stock.loading && !stock.data) return <Loading />;
  if (stock.error && !stock.data) return <Notice kind="error">{stock.error}</Notice>;
  if (rows[0] && rows[0].location_type !== 'hub') {
    return <Notice kind="info" title="Deliveries go to the hub">Pick the hub on the Stations page.</Notice>;
  }

  return (
    <div className="stack-lg narrow">
      <p><Link to={`/stations/${id}`} className="back-link">← {hubName}</Link></p>
      <PageHeader title="Receive delivery" sub={`Adds to the ${hubName} count. Count by cases, boxes and each.`} />

      {done && (
        <Notice kind="ok" title="Delivery saved">
          {done.duplicate ? 'This delivery was already saved.' : `${done.count} line${done.count === 1 ? '' : 's'}, ${done.total} each in total, added to ${hubName}.`}
        </Notice>
      )}

      {!item ? (
        <section className="stack-sm">
          <div className="search-row">
            <Search size={20} aria-hidden className="search-icon" />
            <input type="search" className="search" placeholder="Find the item delivered" value={search} autoFocus
              onChange={(e) => { setSearch(e.target.value); setDone(null); }} aria-label="Find item" />
          </div>
          {search.trim() && matches.length === 0 && <EmptyState title="No match">Try another word.</EmptyState>}
          {matches.length > 0 && (
            <div className="card-list">
              {matches.map((r) => (
                <button key={r.item_id} type="button" className="row-link" onClick={() => { setItem(r); setForm(BLANK); }}>
                  <span>
                    <strong>{r.item_name}</strong>
                    <span className="muted small">{r.category}{r.pack_note ? ` · ${r.pack_note}` : ''} · hub has {r.on_hand}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="card stack">
          <div className="card-head">
            <div>
              <h2>{item.item_name}</h2>
              <span className="muted small">{item.pack_note ? `Pack: ${item.pack_note} · ` : ''}Hub has {item.on_hand + pending(item.item_id)}</span>
            </div>
            <button type="button" className="icon-btn" aria-label="Pick another item" onClick={() => setItem(null)}><X size={20} aria-hidden /></button>
          </div>
          <div className="math-grid">
            <label className="field small"><span>Cases</span>
              <input inputMode="numeric" value={form.cases} onFocus={(e) => e.target.select()} onChange={(e) => setForm({ ...form, cases: e.target.value.replace(/[^0-9]/g, '') })} />
            </label>
            <span className="math-op" aria-hidden>×</span>
            <label className="field small"><span>Boxes per case</span>
              <input inputMode="numeric" value={form.boxesPerCase} onFocus={(e) => e.target.select()} onChange={(e) => setForm({ ...form, boxesPerCase: e.target.value.replace(/[^0-9]/g, '') })} />
            </label>
            <span className="math-op" aria-hidden>×</span>
            <label className="field small"><span>Each per box</span>
              <input inputMode="numeric" value={form.eachPerBox} onFocus={(e) => e.target.select()} onChange={(e) => setForm({ ...form, eachPerBox: e.target.value.replace(/[^0-9]/g, '') })} />
            </label>
          </div>
          {item.tracks_expiry && (
            <label className="field small"><span>Expiry date <span className="muted small">(optional)</span></span>
              <input type="date" value={form.expiry} onChange={(e) => setForm({ ...form, expiry: e.target.value })} />
            </label>
          )}
          <div className={`math-result${calc.valid ? '' : ' bad'}`} aria-live="polite">
            {calc.valid ? <>{calc.text.replace(/ = \d+$/, '')} = <strong>{calc.total}</strong> each</> : calc.error}
          </div>
          <button type="button" className="btn btn-primary btn-xl" disabled={!calc.valid} onClick={addLine}>
            <PackagePlus size={20} aria-hidden /> Add {calc.valid ? calc.total : ''} to delivery
          </button>
        </section>
      )}

      {lines.length > 0 && (
        <section className="stack-sm">
          <h2 className="section-title">This delivery</h2>
          <ul className="card plain-list">
            {lines.map((l) => (
              <li key={l.key} className="need-row">
                <span><strong>{l.item.item_name}</strong><div className="muted small">{l.text}{l.expiry ? ` · exp ${l.expiry}` : ''}</div></span>
                <span className="row-wrap">
                  <strong>+{l.total}</strong>
                  <button type="button" className="icon-btn" aria-label={`Remove ${l.item.item_name}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}><X size={18} aria-hidden /></button>
                </span>
              </li>
            ))}
          </ul>
          <label className="field"><span>Note <span className="muted small">(vendor, PO number; optional)</span></span>
            <input value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary btn-xl" onClick={() => { setError(null); setConfirming(true); }}>Review and save</button>
        </section>
      )}

      <Modal open={confirming} onClose={() => setConfirming(false)} title="Save this delivery?"
        actions={<>
          <button type="button" className="btn" onClick={() => setConfirming(false)} disabled={busy}>Back</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save delivery'}</button>
        </>}>
        <div className="stack-sm">
          <ul className="plain-list">
            {lines.map((l, n) => {
              const before = l.item.on_hand + lines.slice(0, n).filter((x) => x.item.item_id === l.item.item_id).reduce((s, x) => s + x.total, 0);
              return (
                <li key={l.key} className="need-row">
                  <span>{l.item.item_name}<div className="muted small">{l.text}</div></span>
                  <span className="small">{before} → <strong>{before + l.total}</strong></span>
                </li>
              );
            })}
          </ul>
          <p className="muted small">Each line is added to the {hubName} count. A mistake can be voided later on the Review page.</p>
          {error && <Notice kind="error">{error}</Notice>}
        </div>
      </Modal>
    </div>
  );
}
