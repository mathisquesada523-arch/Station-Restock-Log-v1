import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ClipboardPaste, PackagePlus, Search, X } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useItemPacks, useItemUnits, useSupply } from '../../lib/hooks.js';
import { packCaption, packSize, stockLabel, structuredPack, visiblePackNote } from '../../lib/pack.js';
import { newSubmissionId } from '../../lib/device.js';
import { matchesSearch, supplyGroups } from '../../lib/usage.js';
import { deliveryTotal } from '../../lib/delivery.js';
import { applyInvoiceItem, invoiceRowTotal, parseInvoice } from '../../lib/invoice.js';
import { countedAsEach, qtyLabel, unitPlural } from '../../lib/units.js';
import { EmptyState, Loading, Modal, Notice, PageHeader } from '../../components/ui.jsx';

// Receive a delivery at the hub. Items counted one by one use boxes x units x pieces.
// Items counted in a box, roll, or other pack unit stay in that unit.
const UNIT_LABEL = { box: 'boxes', case: 'cases', pack: 'packs', bag: 'bags', each: 'each' };
const BLANK = { cases: '', boxesPerCase: '1', eachPerBox: '1', loose: '', extra: '0', expiry: '', piecesPerBox: '' };

function formHasInvalid(form, mode) {
  const bad = (value, min = 1) => value !== '' && value != null && !(/^\d+$/.test(String(value)) && Number(value) >= min);
  if (mode === 'loose') return bad(form.loose);
  return bad(form.cases) || bad(form.boxesPerCase) || bad(form.extra, 0) || bad(form.piecesPerBox);
}

export default function Receive() {
  const { id } = useParams();
  const stock = useAsync(() => rpc('stock_levels', { p_location: id }), `receive-${id}`);
  // Other names/codes (Dec 15 database update); without them invoice lines match by name only.
  const aliasRows = useAsync(() => query((sb) => sb.from('items').select('id, aliases, unit, pack_note')).catch(() => []), 'receive-aliases');
  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const supply = useSupply(query);
  const isHub = stock.data?.[0]?.location_type === 'hub';
  const rows = useMemo(() => {
    const extra = new Map((aliasRows.data || []).map((a) => [a.id, a]));
    // A station that supplies items (Station 32 for oxygen) receives only those items.
    return (stock.data || [])
      .filter((r) => isHub || (supply.byItem[r.item_id]?.supply === id && !supply.byItem[r.item_id]?.emptyOf))
      .map((r) => ({
        ...r,
        aliases: extra.get(r.item_id)?.aliases || [],
        unit: extra.get(r.item_id)?.unit || units[r.item_id] || 'each',
        pack_note: r.pack_note || extra.get(r.item_id)?.pack_note || '',
        units_per_box: packs[r.item_id]?.units_per_box,
        pieces_per_unit: packs[r.item_id]?.pieces_per_unit,
        case_size: packs[r.item_id]?.case_size,
      }));
  }, [stock.data, aliasRows.data, isHub, supply, id, units, packs]);
  const hubName = stock.data?.[0]?.location_name || 'Hub';

  const [search, setSearch] = useState('');
  const [item, setItem] = useState(null);
  const [mode, setMode] = useState('loose');
  const [category, setCategory] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [lines, setLines] = useState([]); // { key, item, total, text, expiry }
  const [note, setNote] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [triedAdd, setTriedAdd] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [parsed, setParsed] = useState(null); // rows from parseInvoice, edited in place

  const itemUnit = item?.unit || 'each';
  const packItem = item && !countedAsEach(itemUnit);
  const calc = deliveryTotal(mode === 'boxes'
    ? { ...form, loose: form.extra, unit: itemUnit, byCase: true }
    : { cases: form.loose, boxesPerCase: '1', eachPerBox: '1', loose: 0, unit: packItem ? itemUnit : 'each' });
  const quantityText = mode === 'loose'
    ? `${qtyLabel(calc.total, packItem ? itemUnit : 'each')} loose`
    : calc.text;
  const pendingPieces = (itemId) => lines.filter((l) => l.item.item_id === itemId).reduce((s, l) => s + (l.pieces ?? l.total * (packSize(l.item) || 1)), 0);
  const matches = rows.filter((r) => matchesSearch({ name: r.item_name, category: r.category, pack_note: r.pack_note }, search));
  const grouped = supplyGroups(matches, 'Other supplies');

  const selectItem = (row, entryMode) => {
    setItem(row);
    setMode(entryMode);
    setForm({ ...BLANK, boxesPerCase: row.case_size ? String(row.case_size) : '1', piecesPerBox: packSize(row) ? String(packSize(row)) : '' });
    setTriedAdd(false);
    setDone(null);
  };

  const addLine = () => {
    if (!item) return;
    if (!calc.valid) {
      setTriedAdd(true);
      return;
    }
    const saved = packSize(item);
    const typed = form.piecesPerBox === '' || form.piecesPerBox == null ? saved : Number(form.piecesPerBox);
    if (saved && (!Number.isInteger(typed) || typed < 1 || typed > 100000)) {
      setError('Pieces per box must be a whole number from 1 to 100000.');
      return;
    }
    const override = Boolean(saved && typed !== saved);
    const pieces = saved ? calc.total * typed : null;
    if (pieces != null && pieces > 1000000) {
      setError('That delivery is more than 1,000,000 pieces.');
      return;
    }
    const station = override && pieces % saved === 0 ? pieces / saved : calc.total;
    setLines((ls) => [...ls, {
      key: newSubmissionId(), item, total: station, pieces: override ? pieces : null,
      text: override ? `${calc.total} × ${typed} pieces = ${pieces} pieces` : quantityText,
      expiry: form.expiry,
    }]);
    setError(null);
    setItem(null);
    setForm(BLANK);
    setSearch('');
    setSubmissionId(null);
  };

  const byId = useMemo(() => new Map(rows.map((r) => [r.item_id, r])), [rows]);
  const parsedCalc = (parsed || []).map(invoiceRowTotal);
  const parsedReady = parsedCalc.filter((c) => c.total).length;
  const parsedBad = parsedCalc.some((c) => c.error);
  const editParsed = (key, patch) => setParsed((ps) => ps.map((p) => {
    if (p.key !== key) return p;
    const next = { ...p, ...patch };
    if (Object.prototype.hasOwnProperty.call(patch, 'itemId')) {
      return applyInvoiceItem(next, patch.itemId ? byId.get(patch.itemId) : null);
    }
    if (patch.perBox !== undefined || patch.qty !== undefined) return { ...next, needsManual: false };
    return next;
  }));
  const addParsed = () => {
    const add = parsed.map((p, n) => ({ p, c: parsedCalc[n] })).filter(({ c }) => c.total)
      .map(({ p, c }) => ({ key: newSubmissionId(), item: byId.get(p.itemId), total: c.total, text: c.text, expiry: '' }));
    setLines((ls) => [...ls, ...add]);
    setParsed(null);
    setPasteText('');
    setPasteOpen(false);
    setSubmissionId(null);
    setDone(null);
  };

  const save = async () => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('receive_delivery', {
        p_lines: lines.map((l) => {
          const pack = packSize(l.item);
          const needsPieces = Boolean(l.pieces && pack && l.pieces % pack !== 0);
          return needsPieces
            ? { item_id: l.item.item_id, pieces: l.pieces, note: l.text, expiry: l.expiry || null }
            : { item_id: l.item.item_id, qty: l.total, note: l.text, expiry: l.expiry || null };
        }),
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
  if (stock.data?.[0] && !isHub && !supply.suppliers.has(id)) {
    return <Notice kind="info" title="Deliveries go to the hub">Pick the hub on the Stations page.</Notice>;
  }

  return (
    <div className="stack-lg narrow">
      <p><Link to={`/stations/${id}`} className="back-link">← {hubName}</Link></p>
      <PageHeader eyebrow={hubName} title="Receive delivery" sub={`Add supplies to ${hubName} stock. Browse by category or search for an item.`} />

      {done && (
        <Notice kind="ok" title="Delivery saved">
          {done.duplicate ? 'This delivery was already saved.' : `${done.count} line${done.count === 1 ? '' : 's'} added to ${hubName}.`}
        </Notice>
      )}

      {!item && !pasteOpen && (
        <button type="button" className="btn" onClick={() => { setPasteOpen(true); setDone(null); }}>
          <ClipboardPaste size={18} aria-hidden /> Paste invoice lines
        </button>
      )}

      {pasteOpen && !parsed && (
        <section className="card stack">
          <div className="card-head card-head-close">
            <div><h2>Paste invoice lines</h2>
              <span id="invoice-paste-hint" className="muted small">Copy the item lines from the invoice or order email, one item per line. Items are found by name or by their other names or codes (Admin → Supplies).</span></div>
            <button type="button" className="icon-btn" aria-label="Close paste" onClick={() => { setPasteOpen(false); setPasteText(''); }}><X size={20} aria-hidden /></button>
          </div>
          <label className="field" htmlFor="invoice-paste"><span>Invoice lines</span>
            <textarea id="invoice-paste" className="invoice-paste" rows={8} aria-describedby="invoice-paste-hint" value={pasteText} maxLength={30000}
              onChange={(e) => setPasteText(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary" disabled={!pasteText.trim()} onClick={() => setParsed(parseInvoice(pasteText, rows))}>Match lines</button>
        </section>
      )}

      {pasteOpen && parsed && (
        <section className="card stack">
          <div className="card-head card-head-close">
            <div><h2>Check the matches</h2>
              <span className="muted small">Fix any wrong item or number. Lines set to Skip are left out. Totals land in each supply's counted unit. A flagged line needs a hand-entered count.</span></div>
            <button type="button" className="icon-btn" aria-label="Close paste" onClick={() => { setPasteOpen(false); setParsed(null); }}><X size={20} aria-hidden /></button>
          </div>
          <ul className="plain-list invoice-rows">
            {parsed.map((p, n) => {
              const c = parsedCalc[n];
              return <li key={p.key} className="stack-xs invoice-row">
                <div className="muted small invoice-raw">{p.raw}</div>
                <div className="row-wrap">
                  <select className="select-sm invoice-select" value={p.itemId || ''} aria-label={`Item for line ${n + 1}`} onChange={(e) => editParsed(p.key, { itemId: e.target.value || null })}>
                    <option value="">Skip this line</option>
                    {rows.map((r) => <option key={r.item_id} value={r.item_id}>{r.item_name}</option>)}
                  </select>
                  {p.itemId && !p.exact && <span className="badge">check</span>}
                </div>
                {p.itemId && <div className="invoice-math">
                  <label className="field small"><span>Quantity{UNIT_LABEL[p.unit] ? ` (${UNIT_LABEL[p.unit]})` : ''}</span>
                    <input inputMode="numeric" value={p.qty} onFocus={(e) => e.target.select()} onChange={(e) => editParsed(p.key, { qty: e.target.value })} />
                  </label>
                  <span className="math-op" aria-hidden>×</span>
                  <label className="field small"><span>{countedAsEach(p.countedUnit) ? 'Items per box' : `${unitPlural(p.countedUnit).replace(/^./, (ch) => ch.toUpperCase())} per invoice unit`}</span>
                    <input inputMode="numeric" value={p.perBox} onFocus={(e) => e.target.select()} onChange={(e) => editParsed(p.key, { perBox: e.target.value })} />
                  </label>
                  <span className={`invoice-total${c.error ? ' bad' : ''}`}>{c.error || <>= <strong>{qtyLabel(c.total, p.countedUnit)}</strong></>}</span>
                </div>}
                {p.itemId && p.needsManual && !p.perBox && <p className="muted small">{p.manualReason}</p>}
              </li>;
            })}
          </ul>
          <div className="row-wrap">
            <button type="button" className="btn" onClick={() => setParsed(null)}>Back to text</button>
            <button type="button" className="btn btn-primary" disabled={parsedBad || parsedReady === 0} onClick={addParsed}>
              <PackagePlus size={18} aria-hidden /> Add {parsedReady} line{parsedReady === 1 ? '' : 's'} to delivery
            </button>
          </div>
        </section>
      )}

      {pasteOpen ? null : !item ? (
        <section className="stack-sm">
          <div className="search-row">
            <Search size={20} aria-hidden className="search-icon" />
            <input type="search" className="search" placeholder="Search supplies" value={search}
              onChange={(e) => { setSearch(e.target.value); setDone(null); }} aria-label="Find item" />
          </div>
          {search.trim() && matches.length === 0 && <EmptyState title="No match">Try another word.</EmptyState>}
          {grouped.map(([name, list]) => {
            const expanded = Boolean(search.trim()) || category === name;
            return <section className="card-list" key={name}>
              <button type="button" className="row-link" aria-expanded={expanded}
                onClick={() => { setSearch(''); setCategory(expanded && !search.trim() ? null : name); }}>
                <strong>{name}</strong><span className="muted small">{list.length} items</span>
              </button>
              {expanded && <ul className="plain-list receive-catalog">
                {list.map((r) => <li key={r.item_id} className="need-row">
                  <div><strong>{r.item_name}</strong>
                    {packCaption(r) && <div className="muted small">{packCaption(r)}</div>}
                    {pendingPieces(r.item_id) > 0 && <div className="muted small">{stockLabel(pendingPieces(r.item_id), r)} on this delivery</div>}
                  </div>
                  <div className="row-wrap">
                    <button type="button" className="btn btn-sm" onClick={() => selectItem(r, 'loose')} aria-label={`Add loose ${r.item_name}`}>Loose</button>
                    <button type="button" className="btn btn-sm" onClick={() => selectItem(r, 'boxes')} aria-label={`Add cases of ${r.item_name}`}>Cases</button>
                  </div>
                </li>)}
              </ul>}
            </section>;
          })}
        </section>
      ) : (
        <section className="card stack">
          <div className="card-head">
            <div>
              <h2>{item.item_name}</h2>
              <span className="muted small">{structuredPack(item) ? `${structuredPack(item)} · ` : visiblePackNote(item) ? `Pack: ${visiblePackNote(item)} · ` : ''}Hub has {stockLabel(item.on_hand + pendingPieces(item.item_id), item)}</span>
            </div>
            <button type="button" className="icon-btn" aria-label="Pick another item" onClick={() => setItem(null)}><X size={20} aria-hidden /></button>
          </div>
          {mode === 'loose' ? <label className="field"><span>{packItem ? `Loose ${unitPlural(itemUnit)}` : 'Loose individual items'}</span>
            <input inputMode="numeric" value={form.loose} onChange={(e) => setForm({ ...form, loose: e.target.value })} />
          </label> : <div className="math-grid">
            <label className="field small"><span>Cases</span>
              <input inputMode="numeric" value={form.cases} onFocus={(e) => e.target.select()} onChange={(e) => setForm({ ...form, cases: e.target.value })} />
            </label>
            <span className="math-op" aria-hidden>×</span>
            <label className="field small"><span>{unitPlural(itemUnit).replace(/^./, (ch) => ch.toUpperCase())} per case</span>
              <input inputMode="numeric" value={form.boxesPerCase} onFocus={(e) => e.target.select()} onChange={(e) => setForm({ ...form, boxesPerCase: e.target.value })} />
            </label>
            <label className="field small"><span>Loose {unitPlural(itemUnit)}</span>
              <input inputMode="numeric" value={form.extra} onFocus={(e) => e.target.select()} onChange={(e) => setForm({ ...form, extra: e.target.value })} />
            </label>
            {packSize(item) && (
              <label className="field small pieces-field"><span>Pieces per box <span className="muted small">(this delivery)</span></span>
                <input inputMode="numeric" value={form.piecesPerBox} placeholder={String(packSize(item))} onFocus={(e) => e.target.select()} onChange={(e) => setForm({ ...form, piecesPerBox: e.target.value })} />
              </label>
            )}
          </div>}
          {item.tracks_expiry && (
            <label className="field small"><span>Expiry date <span className="muted small">(optional)</span></span>
              <input type="date" value={form.expiry} onChange={(e) => setForm({ ...form, expiry: e.target.value })} />
            </label>
          )}
          <div className={`math-result${!calc.valid && (triedAdd || formHasInvalid(form, mode)) ? ' bad' : ''}`} aria-live="polite">
            {calc.valid ? <>Result: <strong>{qtyLabel(calc.total, packItem ? itemUnit : 'each')}</strong></> : (triedAdd || formHasInvalid(form, mode) ? calc.error : 'Enter the delivery amounts.')}
          </div>
          <button type="button" className="btn btn-primary btn-xl" onClick={addLine}>
            <PackagePlus size={20} aria-hidden /> Add {calc.valid ? qtyLabel(calc.total, packItem ? itemUnit : 'each') : ''} to delivery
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
                  <strong>+{l.pieces ? `${l.pieces} pieces` : qtyLabel(l.total, l.item.unit)}</strong>
                  <button type="button" className="icon-btn" aria-label={`Remove ${l.item.item_name}`} onClick={() => { setLines((ls) => ls.filter((x) => x.key !== l.key)); setSubmissionId(null); }}><X size={18} aria-hidden /></button>
                </span>
              </li>
            ))}
          </ul>
          <label className="field"><span>Note <span className="muted small">(vendor, PO number; optional)</span></span>
            <input value={note} maxLength={500} onChange={(e) => { setNote(e.target.value); setSubmissionId(null); }} />
          </label>
          <button type="button" className="btn btn-primary btn-xl" disabled={Boolean(item)} onClick={() => { setError(null); setConfirming(true); }}>Review and save</button>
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
              const pack = packSize(l.item) || 1;
              const added = (x) => x.pieces || x.total * pack;
              const before = l.item.on_hand + lines.slice(0, n).filter((x) => x.item.item_id === l.item.item_id).reduce((s, x) => s + added(x), 0);
              return (
                <li key={l.key} className="need-row">
                  <span>{l.item.item_name}<div className="muted small">{l.text}</div></span>
                  <span className="small">{stockLabel(before, l.item)} → <strong>{stockLabel(before + added(l), l.item)}</strong></span>
                </li>
              );
            })}
          </ul>
          <p className="muted small">Each line is added to the {hubName} count. A mistake can be reversed later in Activity.</p>
          {error && <Notice kind="error">{error}</Notice>}
        </div>
      </Modal>
    </div>
  );
}
