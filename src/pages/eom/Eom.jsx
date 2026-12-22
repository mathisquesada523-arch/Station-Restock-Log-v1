import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronLeft, ChevronRight, ClipboardCheck, Printer, Settings2 } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { formatDateTime } from '../../lib/time.js';
import {
  KIT_DATES, KIT_PIECES, PIECE, SECTIONS, VEHICLE_DATES, VEHICLE_PIECES,
  cellStatus, expiringList, expiryTone, formatMonth, isPastDue,
} from '../../lib/eom.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader, RefreshButton, Stat } from '../../components/ui.jsx';
import { askConfirm } from '../../lib/ask.js';
import { spareTag, unitName } from '../../lib/unitNames.js';

function shiftMonth(month, delta) {
  const [y, m] = month.slice(0, 7).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 10);
}

export default function Eom() {
  const { can } = useAuth();
  const isSup = can('walkthrough.write');
  const isAdmin = can('admin.manage');
  // EMTs (no sign-in) and FTOs only see Vehicles / Unit kits and Start a check.
  const isStaff = can('logs.read_all');
  const [month, setMonth] = useState(null);
  const board = useAsync(() => rpc('eom_board', { p_month: month }), `eom-${month}`);
  const [view, setView] = useState('vehicles');
  const [open, setOpen] = useState(null); // { type: 'vehicle'|'kit', row }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const b = board.data;
  const labelOf = useMemo(() => {
    const v = new Map((b?.vehicles || []).map((x) => [x.id, x.label]));
    const k = new Map((b?.kits || []).map((x) => [x.id, unitName(x.label)]));
    const kitPiece = new Map((b?.checks || []).map((c) => [c.id, Boolean(PIECE[c.piece]?.kit)]));
    // A found item belongs to the kit for bag pieces, else to the vehicle.
    return (r) => {
      const useKit = r.check_id ? kitPiece.get(r.check_id) : !r.vehicle_id;
      return (useKit ? k.get(r.kit_id) : v.get(r.vehicle_id)) || v.get(r.vehicle_id) || k.get(r.kit_id) || '—';
    };
  }, [b]);

  if (!b && board.loading) return <Loading label="Loading the EOM checklist…" />;
  if (!b) return <Notice kind="error" title="Could not load the EOM checklist">{board.error}</Notice>;

  // EMTs (no sign-in) and FTOs: just a start button. The check shows what is done.
  if (!isStaff) {
    return (
      <div className="stack narrow card badge-cover">
        <div className="cover-head">
          <span className="cover-icon" aria-hidden><ClipboardCheck size={24} /></span>
          <h1>End of month check</h1>
          <p>Pick the vehicle and unitized items, see what is already done this month, then check your piece.</p>
        </div>
        <div className="cover-body">
          <Link className="btn btn-primary btn-xl" to="/eom/check">
            <ClipboardCheck size={20} aria-hidden /> Start a check
          </Link>
        </div>
      </div>
    );
  }

  const pastDue = isPastDue(b.month, new Date(), b.timezone);
  const vehicles = b.vehicles.filter((v) => v.active);
  const kits = b.kits.filter((k) => k.active);
  const reviewed = (field, id) => b.reviews.find((r) => r[field] === id);
  const piecesDone = (pieces, field, id) => pieces.filter((p) => cellStatus(b.checks, p.key, field, id, false).status === 'done').length;

  const vehiclesDone = vehicles.filter((v) => !v.in_service || piecesDone(VEHICLE_PIECES, 'vehicle_id', v.id) === 4).length;
  const kitsDone = kits.filter((k) => piecesDone(KIT_PIECES, 'kit_id', k.id) === KIT_PIECES.length).length;
  const overdue = pastDue
    ? vehicles.filter((v) => v.in_service).reduce((s, v) => s + 4 - piecesDone(VEHICLE_PIECES, 'vehicle_id', v.id), 0)
      + kits.reduce((s, k) => s + KIT_PIECES.length - piecesDone(KIT_PIECES, 'kit_id', k.id), 0)
    : 0;
  const expiring = expiringList(b, labelOf);
  const supItems = b.findings.filter((f) => f.needs_supervisor);
  const openSup = supItems.filter((f) => !f.resolved_at);
  const isCurrent = b.month === b.current_month;

  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      board.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack-lg eom-page">
      <PageHeader eyebrow="EOM" title="End of month checklist"
        sub={isStaff ? 'Every vehicle and all unitized items once a month. Usual window 25th–27th; overdue after 7am on the 28th.' : null}>
        {isStaff && <RefreshButton source={board} />}
        {isSup && <Link className="btn" to="/eom/roster"><Settings2 size={18} aria-hidden /> Roster</Link>}
        {isAdmin && <Link className="btn" to={`/eom/print?month=${b.month}`}><Printer size={18} aria-hidden /> Print</Link>}
        {isCurrent && <Link className="btn btn-primary" to="/eom/check"><ClipboardCheck size={18} aria-hidden /> Start a check</Link>}
      </PageHeader>

      {isStaff && <div className="eom-month">
        <button type="button" className="icon-btn" aria-label="Previous month" onClick={() => setMonth(shiftMonth(b.month, -1))}>
          <ChevronLeft size={20} aria-hidden />
        </button>
        <strong>{formatMonth(b.month)}</strong>
        <button type="button" className="icon-btn" aria-label="Next month" disabled={isCurrent}
          onClick={() => setMonth(shiftMonth(b.month, 1))}>
          <ChevronRight size={20} aria-hidden />
        </button>
        {!isCurrent && <button type="button" className="link-btn" onClick={() => setMonth(null)}>This month</button>}
      </div>}

      {error && <Notice kind="error">{error}</Notice>}

      {isStaff && <div className="stats">
        <Stat label="Vehicles done" value={`${vehiclesDone}/${vehicles.length}`} />
        <Stat label="Unitized items done" value={`${kitsDone}/${kits.length}`} />
        <Stat label="Overdue pieces" value={overdue} tone={overdue ? 'danger' : 'neutral'} hint={pastDue ? null : 'After 7am on the 28th'} />
        <Stat label="Expiring" value={expiring.length} tone={expiring.some((e) => e.tone === 'now') ? 'warn' : 'neutral'} hint="This month and next" />
      </div>}

      <div className="segmented" role="tablist">
        {[['vehicles', 'Vehicles'], ['kits', 'Unitized items'],
          ...(isStaff ? [['expiring', `Expiring (${expiring.length})`], ['supervisor', `Supervisor items (${openSup.length})`]] : [])].map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={view === k} className={view === k ? 'seg on' : 'seg'}
            onClick={() => setView(k)}>{label}</button>
        ))}
      </div>

      {view === 'vehicles' && (
        <div className="table-wrap">
          <table className="table eom-table">
            <thead>
              <tr>
                <th>Vehicle</th>
                {VEHICLE_PIECES.map((p) => <th key={p.key}>{p.label}<div className="tiny muted">{p.shift}</div></th>)}
                {isStaff && <th>Reviewed</th>}
              </tr>
            </thead>
            <tbody>
              {vehicles.map((v) => (
                <tr key={v.id} className={isStaff ? 'eom-row' : undefined} onClick={isStaff ? () => setOpen({ type: 'vehicle', row: v }) : undefined}>
                  <td>
                    <strong>{v.label}</strong>
                    {!v.in_service && <div><Badge kind="warn">Out of service</Badge></div>}
                    {v.note && <div className="tiny muted">{v.note}</div>}
                  </td>
                  {VEHICLE_PIECES.map((p) => (
                    <Cell key={p.key} {...cellStatus(b.checks, p.key, 'vehicle_id', v.id, pastDue && v.in_service)} />
                  ))}
                  {isStaff && <td>{reviewed('vehicle_id', v.id) ? <Badge kind="ok">Reviewed</Badge> : <span className="muted">—</span>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {view === 'kits' && (
        <div className="table-wrap">
          <table className="table eom-table">
            <thead>
              <tr>
                <th>Unitized items</th>
                {KIT_PIECES.map((p) => <th key={p.key}>{p.label}<div className="tiny muted">{p.shift}</div></th>)}
                {isStaff && <th>Key dates</th>}
                {isStaff && <th>Reviewed</th>}
              </tr>
            </thead>
            <tbody>
              {kits.map((k) => {
                const dates = b.dates.filter((d) => d.kit_id === k.id);
                const warn = dates.some((d) => expiryTone(d.value_month, b.month));
                return (
                  <tr key={k.id} className={isStaff ? 'eom-row' : undefined} onClick={isStaff ? () => setOpen({ type: 'kit', row: k }) : undefined}>
                    <td>
                      <strong>{unitName(k.label)}</strong> {spareTag(k) && <Badge>Spare</Badge>}
                      <div className="tiny muted">{k.home_name || 'No home station'}</div>
                    </td>
                    {KIT_PIECES.map((p) => <Cell key={p.key} {...cellStatus(b.checks, p.key, 'kit_id', k.id, pastDue)} />)}
                    {isStaff && (
                      <td>
                        {dates.filter((d) => d.this_month).length}/{KIT_DATES.length} this month
                        {warn && <div><Badge kind="warn">Expiring</Badge></div>}
                      </td>
                    )}
                    {isStaff && <td>{reviewed('kit_id', k.id) ? <Badge kind="ok">Reviewed</Badge> : <span className="muted">—</span>}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {isStaff && view === 'expiring' && (
        expiring.length === 0 ? (
          <EmptyState title="Nothing expiring this month or next">Dates come from checks sent this month.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Expires</th><th>Item</th><th>Vehicle / unitized items</th><th /></tr></thead>
              <tbody>
                {expiring.map((e) => (
                  <tr key={e.id}>
                    <td><Badge kind={e.tone === 'now' ? 'danger' : 'warn'}>{formatMonth(e.exp)}</Badge></td>
                    <td>{e.item}</td>
                    <td>{e.target}</td>
                    <td className="small muted">
                      {e.tone === 'now' ? 'Replace now' : 'Order ahead'}
                      {e.needsSupervisor && !e.resolved ? ' · needs a supervisor' : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {isStaff && view === 'supervisor' && (
        supItems.length === 0 ? (
          <EmptyState title="No supervisor items">Items a crew could not replace themselves (locked meds, gear) show here.</EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Item</th><th>Vehicle / unitized items</th><th>Expires</th><th /></tr></thead>
              <tbody>
                {supItems.map((f) => (
                  <tr key={f.id} className={f.resolved_at ? 'row-inactive' : ''}>
                    <td>{f.item}{f.qty > 1 ? ` x${f.qty}` : ''}</td>
                    <td>{labelOf(f)}</td>
                    <td>{f.exp_month ? formatMonth(f.exp_month) : '—'}</td>
                    <td>
                      {f.resolved_at ? (
                        <span className="small muted">Done{f.resolved_by_name ? ` by ${f.resolved_by_name}` : ''}
                          {isSup && <> · <button type="button" className="link-btn" disabled={busy}
                            onClick={() => act(() => rpc('eom_resolve_finding', { p_id: f.id, p_resolved: false }))}>Undo</button></>}
                        </span>
                      ) : isSup ? (
                        <button type="button" className="btn btn-sm" disabled={busy}
                          onClick={() => act(() => rpc('eom_resolve_finding', { p_id: f.id, p_resolved: true }))}>{f.item.startsWith('Missing: ') ? 'Resolve' : 'Replaced'}</button>
                      ) : <Badge kind="warn">Waiting</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      <Detail open={open} onClose={() => setOpen(null)} board={b} isSup={isSup} isAdmin={isAdmin} busy={busy}
        reviewed={open ? reviewed(open.type === 'vehicle' ? 'vehicle_id' : 'kit_id', open.row.id) : null}
        onReview={(on) => act(() => rpc('eom_set_review', {
          p_month: b.month, p_vehicle_id: open.type === 'vehicle' ? open.row.id : null,
          p_kit_id: open.type === 'kit' ? open.row.id : null, p_reviewed: on,
        }))}
        onDelete={async (id) => {
          if (!(await askConfirm('Delete this check for good? Anything it took from station stock stays; reverse that in Activity.', 'Delete check'))) return;
          act(() => rpc('eom_delete_check', { p_id: id }));
        }} />
    </div>
  );
}

function Cell({ status, check }) {
  if (status === 'done') {
    return (
      <td className="eom-cell done">
        <Badge kind={check.all_ok ? 'ok' : 'warn'}>{check.all_ok ? 'Done' : 'Done, found items'}</Badge>
        <div className="tiny muted">{formatDateTime(check.submitted_at)}</div>
      </td>
    );
  }
  return <td className="eom-cell">{status === 'overdue' ? <Badge kind="danger">Overdue</Badge> : <span className="muted small">Waiting</span>}</td>;
}

function Detail({ open, onClose, board, isSup, isAdmin, busy, reviewed, onReview, onDelete }) {
  if (!open) return null;
  const field = open.type === 'vehicle' ? 'vehicle_id' : 'kit_id';
  const checks = board.checks.filter((c) => c[field] === open.row.id && Boolean(PIECE[c.piece]?.kit) === (open.type === 'kit'));
  const findings = board.findings.filter((f) => checks.some((c) => c.id === f.check_id));
  const defs = open.type === 'vehicle' ? VEHICLE_DATES : KIT_DATES;
  const dates = board.dates.filter((d) => d[field] === open.row.id);
  const kitLabel = (id) => unitName(board.kits.find((k) => k.id === id)?.label);
  const vehicleLabel = (id) => board.vehicles.find((v) => v.id === id)?.label;
  return (
    <Modal open onClose={onClose} title={`${unitName(open.row.label)} · ${formatMonth(board.month)}`}
      actions={(
        <>
          <button type="button" className="btn" onClick={onClose}>Close</button>
          {isAdmin && (
            <Link className="btn" to={`/eom/print?month=${board.month}&${open.type}=${open.row.id}`}>
              <Printer size={18} aria-hidden /> Print
            </Link>
          )}
          {isSup && (
            <button type="button" className={reviewed ? 'btn' : 'btn btn-primary'} disabled={busy} onClick={() => onReview(!reviewed)}>
              {reviewed ? 'Undo reviewed' : 'Mark reviewed'}
            </button>
          )}
        </>
      )}>
      <div className="stack">
        {reviewed && <Notice kind="ok">Reviewed {formatDateTime(reviewed.reviewed_at)}{reviewed.name ? ` by ${reviewed.name}` : ''}.</Notice>}
        <section className="stack-sm">
          <h3 className="section-title">Key dates</h3>
          <ul className="plain-list eom-dates">
            {defs.map((d) => {
              const v = dates.find((x) => x.key === d.key);
              const tone = v && expiryTone(v.value_month, board.month);
              return (
                <li key={d.key}>
                  <span>{d.label}</span>
                  <span>
                    {!v && d.piece && checks.some(c => c.piece === d.piece)
                      ? <Badge kind="warn">Not recorded</Badge>
                      : !v ? <span className="muted">—</span>
                      : d.bool ? (v.value_bool ? 'Yes' : <Badge kind="danger">Missing</Badge>)
                        : v.value_bool === false ? <Badge kind="danger">Missing</Badge>
                        : tone ? <Badge kind={tone === 'now' ? 'danger' : 'warn'}>{formatMonth(v.value_month)}</Badge>
                          : formatMonth(v.value_month)}
                    {v && !v.this_month && <span className="tiny muted"> (earlier month)</span>}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
        <section className="stack-sm">
          <h3 className="section-title">Checks this month</h3>
          {checks.length === 0 && <p className="muted">None yet.</p>}
          {checks.map((c) => {
            const titles = Object.fromEntries((SECTIONS[c.piece] || []).map((s) => [s.key, s.title]));
            const other = open.type === 'vehicle' ? kitLabel(c.kit_id) : vehicleLabel(c.vehicle_id);
            return (
              <div key={c.id} className="card stack-xs">
                <div className="row-wrap">
                  <strong>{PIECE[c.piece]?.label}</strong>
                  <Badge kind={c.all_ok ? 'ok' : 'warn'}>{c.all_ok ? 'All good' : 'Found items'}</Badge>
                </div>
                <div className="small muted">
                  {formatDateTime(c.submitted_at)} · badge {c.badge}{c.name ? ` (${c.name})` : ''}{other ? ` · with ${other}` : ''}
                </div>
                {c.sections && c.sections.some((s) => !s.ok) && (
                  <div className="small">Found something in: {c.sections.filter((s) => !s.ok).map((s) => titles[s.key] || s.key).join(', ')}</div>
                )}
                {findings.filter((f) => f.check_id === c.id).map((f) => (
                  <div key={f.id} className="small">
                    • {f.item}{f.qty > 1 ? ` x${f.qty}` : ''}{f.exp_month ? `, exp ${formatMonth(f.exp_month)}` : ''} —{' '}
                    {f.replaced ? `replaced from ${f.from_name || 'a station'}` : f.needs_supervisor ? 'needs a supervisor' : 'not replaced'}
                  </div>
                ))}
                {c.note && <div className="small">Note: {c.note}</div>}
                {isAdmin && (
                  <div><button type="button" className="btn btn-sm btn-danger-ghost" disabled={busy} onClick={() => onDelete(c.id)}>Delete check</button></div>
                )}
              </div>
            );
          })}
        </section>
      </div>
    </Modal>
  );
}
