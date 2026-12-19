import { useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { ClipboardList, PackagePlus, RotateCcw, Truck } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { loadAddresses } from '../../lib/maps.js';
import { useAsync, useSupply } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { removeNeedPrompt } from '../../lib/needs.js';
import { tankSize } from '../../lib/oxygen.js';
import { formatDateTime } from '../../lib/time.js';
import { newSubmissionId, readLocal, writeLocal } from '../../lib/device.js';
import { backToParLines, countDraftKey, draftItemCount } from '../../lib/walkthrough.js';
import StockView, { LastCounted } from '../../components/StockView.jsx';
import { Badge, Loading, MapButtons, Modal, Notice, PageHeader, Stat } from '../../components/ui.jsx';

export default function StationDetail() {
  const { id } = useParams();
  const { can, profile, session } = useAuth();
  const { state: navState } = useLocation();
  const navigate = useNavigate();
  const [askContinue, setAskContinue] = useState(false);
  // An unfinished count on this device (see Walkthrough): offer Continue count / Start over.
  const draftKey = countDraftKey(session?.user?.id, id);
  const [draftItems, setDraftItems] = useState(() => draftItemCount(draftKey ? readLocal(draftKey, null) : null));
  const summary = useAsync(() => rpc('location_summary'), 'summary');
  const stock = useAsync(() => rpc('stock_levels', { p_location: id }), id);
  const loc = summary.data?.find((l) => l.location_id === id);
  const rows = stock.data || [];
  const short = rows.filter((r) => r.par_set && r.shortfall > 0);
  const unitsShort = short.reduce((sum, r) => sum + r.shortfall, 0);
  const checks = rows.filter((r) => r.check_flag).length;
  const noPar = rows.filter((r) => !r.par_set).length;
  const openNeeds = useAsync(() => (can('walkthrough.write') || can('logs.read_all') ? rpc('open_needs', { p_location: id }) : []), `needs-${id}`);
  const addresses = useAsync(() => loadAddresses(query), `addr-${id}`);
  // The note typed at the bottom of the latest count that had one.
  const countNote = useAsync(() => (can('logs.read_all') ? query((sb) => sb.from('batches')
    .select('note, started_at, actor:app_users(display_name)')
    .eq('location_id', id).in('type', ['walkthrough', 'hub_count']).not('note', 'is', null)
    .order('started_at', { ascending: false }).limit(1)).catch(() => []) : []), `count-note-${id}`);
  const lastNote = countNote.data?.[0];
  const address = addresses.data?.[id] || '';
  const supplier = useSupply(query).suppliers.has(id);
  // Oxygen tanks from Station 32: fulls here and empties waiting for pickup (none until the update is live).
  const oxygen = useAsync(() => rpc('oxygen_status', { p_location: id }).catch(() => []), `oxygen-${id}`);
  const oxyRows = loc?.type === 'hub' ? [] : (oxygen.data || []);
  const fixEmpties = async (r) => {
    const raw = window.prompt(`How many empty ${tankSize(r.item_name)} tanks are at ${loc?.name || 'this station'} right now?`, String(r.empties));
    if (raw === null) return;
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n) || n < 0) { setNeedMsg({ kind: 'error', text: 'Enter 0 or more.' }); return; }
    setBusy(true);
    setNeedMsg(null);
    try {
      await rpc('set_empty_tanks', { p_location_id: id, p_full_item_id: r.item_id, p_qty: n });
      setNeedMsg({ kind: 'ok', text: `Empty ${tankSize(r.item_name)} tanks set to ${n}.` });
      oxygen.reload();
    } catch (err) {
      setNeedMsg({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  };
  // "Back up to PAR": crews forgot to log, a supervisor topped the station up by eye.
  // Saved as a count at PAR under the supervisor's own sign-in (Activity > Counts can undo it).
  const [backOpen, setBackOpen] = useState(false);
  const [backReason, setBackReason] = useState('');
  const [backMsg, setBackMsg] = useState(null);
  const [backSid, setBackSid] = useState(null);
  const back = backToParLines(rows, (oxygen.data || []).map((r) => r.item_id));
  const openBack = () => { setBackReason(''); setBackMsg(null); setBackSid(newSubmissionId()); setBackOpen(true); };
  const saveBack = async () => {
    setBusy(true);
    setBackMsg(null);
    try {
      const why = backReason.trim();
      await rpc('record_walkthrough', {
        p_location_id: id,
        p_lines: back.lines,
        p_confirm_recount: true,
        p_client_submission_id: backSid,
        p_note: `Back up to PAR: numbers were off, restocked to PAR${why ? `. ${why}` : ''}`,
      });
      setBackOpen(false);
      setBackMsg({ kind: 'ok', text: `${loc?.name || 'Station'} is back up to PAR (${back.lines.length} items). Undo it in Activity > Counts if needed.` });
      stock.reload();
      summary.reload();
      openNeeds.reload();
    } catch (err) {
      setBackMsg({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  };
  const [addrDraft, setAddrDraft] = useState(null);
  const saveAddress = async () => {
    setBusy(true);
    setNeedMsg(null);
    try {
      await rpc('admin_set_location_address', { p_location_id: id, p_address: addrDraft });
      setAddrDraft(null);
      addresses.reload();
    } catch (err) {
      setNeedMsg({ kind: 'error', text: /function|schema cache/i.test(err.message) ? 'Addresses need the Dec 15 database update first.' : err.message });
    } finally {
      setBusy(false);
    }
  };
  const [needMsg, setNeedMsg] = useState(null);
  const makeMain = async () => {
    if (!window.confirm(`Make ${loc.name} the main station of the ${loc.region_name || ''} region?\n\nThe current main becomes a sub, and every sub in the region restocks from ${loc.name}. You can switch back any time.`)) return;
    setBusy(true);
    setNeedMsg(null);
    try {
      await rpc('admin_set_region_main', { p_location_id: id });
      setNeedMsg({ kind: 'ok', text: `${loc.name} is now the main station of its region.` });
      summary.reload();
    } catch (err) {
      setNeedMsg({ kind: 'error', text: /function|schema cache/i.test(err.message) ? 'Switching the main station needs the Dec 16 database update first.' : err.message });
    } finally {
      setBusy(false);
    }
  };
  const [busy, setBusy] = useState(false);
  const removeNeed = async (n) => {
    const reason = removeNeedPrompt(loc?.name || 'this station', n.item_name, n.remaining);
    if (reason === null) return;
    setBusy(true);
    setNeedMsg(null);
    try {
      await rpc('cancel_station_needs', { p_location_id: id, p_item_id: n.item_id, p_reason: reason });
      setNeedMsg({ kind: 'ok', text: `Removed the request for ${n.item_name}.` });
      openNeeds.reload();
      summary.reload();
    } catch (err) {
      setNeedMsg({ kind: 'error', text: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack-lg">
      <p><Link to="/stations" className="back-link">← Stations</Link></p>
      <PageHeader eyebrow={loc?.type === 'hub' ? 'Hub' : loc?.region_name ? `${loc.region_name} region` : 'Station'} title={loc?.name || 'Station'} sub={loc ? `${loc.type === 'hub' ? 'Supply hub' : `${loc.type === 'main' ? 'Main station' : 'Sub station'} · ${loc.ambulance_count} ambulance${loc.ambulance_count === 1 ? '' : 's'}`}` : null}>
        {loc?.unconfirmed && <Badge kind="warn">UNCONFIRMED</Badge>}
      </PageHeader>

      {stock.data && (
        <div className="stats">
          <Stat label="Below PAR" value={short.length} hint={`${unitsShort} units to reach PAR`} />
          <Stat label="Check count" value={checks} hint="balance below zero" tone={checks ? 'danger' : 'ok'} />
          <Stat label="Open needs" value={loc?.open_needs ?? 0} hint="from counts" tone="primary" />
          <Stat label="No PAR set" value={noPar} hint={noPar ? `${rows.length - noPar} of ${rows.length} items have a PAR · filter "No PAR" below` : `all ${rows.length} items have a PAR`} />
        </div>
      )}

      {loc && (
        <div className="meta-card">
          <span className="row-wrap">
            <LastCounted at={loc.last_count_at} by={loc.last_count_by_name} />
            {can('walkthrough.write') && loc.last_count_at && (
              <button type="button" className="btn btn-sm" onClick={() => setAskContinue(true)}>Edit</button>
            )}
          </span>
          {lastNote && <span><strong>Count note:</strong> {lastNote.note} <span className="muted small">({formatDateTime(lastNote.started_at)}{lastNote.actor?.display_name ? `, ${lastNote.actor.display_name}` : ''})</span></span>}
          <LastCounted at={loc.last_restock_at} by={loc.last_restock_by_name} label="Last restocked" />
          {loc.open_needs > 0 && <span><strong>{loc.open_needs}</strong> open need{loc.open_needs === 1 ? '' : 's'}</span>}
          {can('admin.manage') && loc.type === 'sub' && <button type="button" className="link-btn small" disabled={busy} onClick={makeMain}>Make this the main station</button>}
          {addrDraft === null ? (
            <span className="row-wrap">
              {address ? <span>{address}</span> : can('admin.manage') ? <span className="muted">No address yet</span> : null}
              <MapButtons address={address} />
              {can('admin.manage') && <button type="button" className="link-btn small" onClick={() => setAddrDraft(address)}>{address ? 'Edit address' : 'Add address for directions'}</button>}
            </span>
          ) : (
            <form className="row-wrap" onSubmit={(e) => { e.preventDefault(); saveAddress(); }}>
              <label className="field"><span>Street address (used for Apple and Google Maps)</span>
                <input value={addrDraft} maxLength={200} autoFocus onChange={(e) => setAddrDraft(e.target.value)} /></label>
              <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>Save</button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setAddrDraft(null)}>Cancel</button>
            </form>
          )}
        </div>
      )}

      {needMsg && <Notice kind={needMsg.kind}>{needMsg.text}</Notice>}
      {openNeeds.data?.length > 0 && (
        <section className="card stack-sm" aria-label="Open needs">
          <h2>Open needs</h2>
          <ul className="plain-list">
            {openNeeds.data.map((n) => (
              <li key={n.need_id} className="need-row">
                <span>
                  <strong>{n.item_name}</strong>
                  <div className="muted small">Entered {formatDateTime(n.created_at)}{n.created_by_name ? ` by ${n.created_by_name}` : ''}{n.filled ? ` · ${n.filled} delivered so far` : ''}</div>
                </span>
                <span className="qty-pill">{n.remaining}</span>
                {can('walkthrough.write') && <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => removeNeed(n)}>Remove</button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      {navState?.draftKept > 0 && draftItems > 0 && (
        <Notice kind="ok">Count kept on this device ({draftItems} item{draftItems === 1 ? '' : 's'}). Press Continue count when you are back. Stock has not changed yet.</Notice>
      )}
      {can('walkthrough.write') && (
        <div className="action-grid">
          <Link to={`/stations/${id}/count`} className="btn btn-primary btn-xl">
            <ClipboardList size={22} aria-hidden /> {draftItems > 0
              ? `Continue count (${draftItems} item${draftItems === 1 ? '' : 's'} entered)`
              : loc?.type === 'hub' ? 'Hub count' : 'Count'}
          </Link>
          {loc?.type === 'hub' ? (
            <Link to={`/stations/${id}/receive`} className="btn btn-xl">
              <PackagePlus size={22} aria-hidden /> Receive delivery
            </Link>
          ) : (
            <Link to={`/stations/${id}/restock`} className="btn btn-xl">
              <Truck size={22} aria-hidden /> Restock
            </Link>
          )}
          {oxyRows.length > 0 && (
            <Link to={`/stations/${id}/oxygen`} className="btn btn-xl">
              <Truck size={22} aria-hidden /> Oxygen swap
            </Link>
          )}
          {loc?.type !== 'hub' && supplier && (
            <Link to={`/stations/${id}/receive`} className="btn btn-xl">
              <PackagePlus size={22} aria-hidden /> Receive oxygen delivery
            </Link>
          )}
        </div>
      )}
      {can('walkthrough.write') && draftItems > 0 && (
        <p className="small">
          <button type="button" className="link-btn" onClick={() => {
            if (!window.confirm(`Throw away the unfinished count (${draftItems} item${draftItems === 1 ? '' : 's'}) and start a new one? Nothing saved to stock is affected.`)) return;
            writeLocal(draftKey, null);
            setDraftItems(0);
          }}>Start a new count instead</button>
        </p>
      )}
      {can('walkthrough.write') && loc && loc.type !== 'hub' && (
        <p className="small"><Link to={`/stations/${id}/count?mode=need`} className="link-btn">Jot down needs (temporary, no count needed)</Link></p>
      )}
      {can('walkthrough.write') && loc && loc.type !== 'hub' && (
        <section className="card stack-sm" aria-label="Back up to PAR">
          <div className="card-head">
            <div>
              <h2 className="section-title">Numbers off? Back up to PAR</h2>
              <p className="muted small">Crews forgot to log, and you topped the station up to PAR. This sets every item with a PAR to its PAR.</p>
            </div>
            <button type="button" className="btn" disabled={busy || stock.loading || back.lines.length === 0} onClick={openBack}>
              <RotateCcw size={18} aria-hidden /> Back up to PAR
            </button>
          </div>
          {back.lines.length === 0 && !stock.loading && <p className="muted small">No PAR set here yet, so there is nothing to reset to.</p>}
          {backMsg && !backOpen && <Notice kind={backMsg.kind}>{backMsg.text}</Notice>}
        </section>
      )}
      <Modal
        open={backOpen}
        onClose={() => !busy && setBackOpen(false)}
        title={`Back up to PAR at ${loc?.name || 'this station'}?`}
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={() => setBackOpen(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={saveBack}>{busy ? 'Saving…' : 'Yes, it is back up to PAR'}</button>
        </>}
      >
        <div className="stack-sm">
          <p>Use this when the numbers were off (crews forgot to log) and you restocked the station to PAR.</p>
          <ul className="small">
            <li>All {back.lines.length} items with a PAR are set to their PAR ({back.changed} change).</li>
            <li>Open requests for those items are cleared.</li>
            <li>Oxygen tanks and items without a PAR are not touched. Freehold stock is not changed.</li>
            <li>Saved under your name{profile?.badge ? ` (badge ${profile.badge})` : ''}. Undo it any time in Activity &gt; Counts.</li>
          </ul>
          <label className="field">
            <span>What happened? (optional)</span>
            <input type="text" maxLength={300} value={backReason} onChange={(e) => setBackReason(e.target.value)} />
          </label>
          {backMsg && <Notice kind={backMsg.kind}>{backMsg.text}</Notice>}
        </div>
      </Modal>

      {oxyRows.length > 0 && (
        <section className="card stack-sm" aria-label="Oxygen tanks">
          <h2>Oxygen tanks</h2>
          <ul className="plain-list">
            {oxyRows.map((r) => <li key={r.item_id} className="need-row">
              <span><strong>{tankSize(r.item_name)} tanks</strong>
                <div className="muted small">{r.fulls} full{r.par > 0 ? ` (PAR ${r.par})` : ''} · {r.empties} empty waiting for pickup</div></span>
              {can('walkthrough.write') && <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => fixEmpties(r)}>Fix empties</button>}
            </li>)}
          </ul>
          <p className="muted small">Empties are added when a crew logs a full tank used, and cleared by an Oxygen swap.</p>
        </section>
      )}

      {can('walkthrough.write') && loc && (
        <p className="small"><Link to={`/stations/${id}/spots`} className="link-btn">Storage spots: count {loc.type === 'hub' ? 'Freehold' : loc.name} by where things sit</Link></p>
      )}
      {stock.error && <Notice kind="error">{stock.error}</Notice>}
      {stock.loading && !stock.data ? <Loading /> : stock.data && <StockView rows={stock.data} />}
      <Modal open={askContinue} onClose={() => setAskContinue(false)} title="Continue count?"
        actions={<>
          <button type="button" className="btn" onClick={() => setAskContinue(false)}>No</button>
          <button type="button" className="btn btn-primary" onClick={() => navigate(`/stations/${id}/count?continue=1`)}>Yes, continue</button>
        </>}>
        <p>Open the count from <strong>{loc?.last_count_at ? formatDateTime(loc.last_count_at) : ''}</strong>{loc?.last_count_by_name ? <> by <strong>{loc.last_count_by_name}</strong></> : null} with its numbers filled in. Count the items that were missed, fix any number, then press Save. Only new or changed numbers are saved.</p>
      </Modal>
    </div>
  );
}
