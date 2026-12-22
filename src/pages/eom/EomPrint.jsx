import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronLeft, Printer } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { formatDateTime } from '../../lib/time.js';
import { SECTIONS, formatMonth, summaryFor } from '../../lib/eom.js';
import { Loading, Notice, PageHeader } from '../../components/ui.jsx';
import { spareTag, unitName } from '../../lib/unitNames.js';

// Admin print: one page per vehicle / unit kit for one month.
// /eom/print?month=2026-12-01            -> every active vehicle and kit
// /eom/print?month=2026-12-01&vehicle=ID -> one vehicle (or &kit=ID)
export default function EomPrint() {
  const [params] = useSearchParams();
  const month = params.get('month') || null;
  const vehicleId = params.get('vehicle');
  const kitId = params.get('kit');
  const board = useAsync(() => rpc('eom_board', { p_month: month }), `eom-print-${month}`);
  const [which, setWhich] = useState('all');

  const b = board.data;
  const pages = useMemo(() => {
    if (!b) return [];
    if (vehicleId) return b.vehicles.filter((v) => v.id === vehicleId).map((v) => summaryFor(b, 'vehicle', v));
    if (kitId) return b.kits.filter((k) => k.id === kitId).map((k) => summaryFor(b, 'kit', k));
    const out = [];
    if (which !== 'kits') b.vehicles.filter((v) => v.active).forEach((v) => out.push(summaryFor(b, 'vehicle', v)));
    if (which !== 'vehicles') b.kits.filter((k) => k.active).forEach((k) => out.push(summaryFor(b, 'kit', k)));
    return out;
  }, [b, vehicleId, kitId, which]);

  if (!b && board.loading) return <Loading label="Loading the EOM checklist…" />;
  if (!b) return <Notice kind="error" title="Could not load the EOM checklist">{board.error}</Notice>;

  const single = Boolean(vehicleId || kitId);
  const kitLabel = (id) => unitName(b.kits.find((k) => k.id === id)?.label);
  const vehicleLabel = (id) => b.vehicles.find((v) => v.id === id)?.label;

  return (
    <div className="stack-lg eom-print">
      <div className="no-print stack">
        <PageHeader eyebrow="EOM" title={`Print · ${formatMonth(b.month)}`}
          sub="One page each. Print or save as PDF.">
          <Link className="btn" to="/eom"><ChevronLeft size={18} aria-hidden /> Back</Link>
          <button type="button" className="btn btn-primary" onClick={() => window.print()} disabled={!pages.length}>
            <Printer size={18} aria-hidden /> Print {pages.length} {pages.length === 1 ? 'page' : 'pages'}
          </button>
        </PageHeader>
        {!single && (
          <div className="segmented" role="tablist">
            {[['all', 'Everything'], ['vehicles', 'Vehicles'], ['kits', 'Unitized items']].map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={which === k} className={which === k ? 'seg on' : 'seg'}
                onClick={() => setWhich(k)}>{label}</button>
            ))}
          </div>
        )}
        {!pages.length && <Notice>Nothing to print.</Notice>}
      </div>

      {pages.map((s) => (
        <section key={`${s.type}-${s.row.id}`} className="eom-sheet">
          <header className="eom-sheet-head">
            <div>
              <div className="tiny muted">End of month checklist · {s.type === 'vehicle' ? 'Vehicle' : 'Unitized items'}</div>
              <h2>{unitName(s.row.label)}{s.type === 'kit' && spareTag(s.row) ? ' (spare)' : ''}</h2>
              {s.type === 'kit' && <div className="small">Home station: {s.row.home_name || '—'}</div>}
              {s.type === 'vehicle' && !s.row.in_service && <div className="small">Out of service{s.row.note ? `: ${s.row.note}` : ''}</div>}
            </div>
            <div className="eom-sheet-meta">
              <strong>{formatMonth(b.month)}</strong>
              <div className="small">{s.done}/{s.total} pieces done</div>
            </div>
          </header>

          <h3 className="section-title">Pieces</h3>
          <table className="eom-sheet-table">
            <thead><tr><th>Piece</th><th>Shift</th><th>Result</th><th>Done</th><th>By</th><th>With</th></tr></thead>
            <tbody>
              {s.pieces.map((p) => {
                const c = p.check;
                const titles = Object.fromEntries((SECTIONS[p.key] || []).map((x) => [x.key, x.title]));
                const bad = c?.sections?.filter((x) => !x.ok).map((x) => titles[x.key] || x.key) || [];
                const other = c ? (s.type === 'vehicle' ? kitLabel(c.kit_id) : vehicleLabel(c.vehicle_id)) : null;
                return (
                  <tr key={p.key}>
                    <td>{p.label}</td>
                    <td>{p.shift}</td>
                    <td>
                      {!c ? 'Not done' : c.all_ok ? 'All good' : `Found items${bad.length ? `: ${bad.join(', ')}` : ''}`}
                      {p.count > 1 && <span className="tiny"> ({p.count} checks, latest shown)</span>}
                    </td>
                    <td>{c ? formatDateTime(c.submitted_at) : ''}</td>
                    <td>{c ? `${c.badge}${c.name ? ` ${c.name}` : ''}` : ''}</td>
                    <td>{other || ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <h3 className="section-title">Key dates</h3>
          <table className="eom-sheet-table">
            <tbody>
              {s.dates.map((d) => (
                <tr key={d.key}>
                  <td>{d.label}</td>
                  <td>
                    {!d.value ? '—'
                      : d.bool ? (d.value.value_bool ? 'Yes' : 'MISSING')
                        : d.value.value_bool === false ? 'MISSING'
                        : formatMonth(d.value.value_month)}
                    {d.tone === 'now' && ' · replace now'}
                    {d.tone === 'soon' && ' · order ahead'}
                    {d.value && !d.value.this_month && ' (from an earlier month)'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3 className="section-title">Found items</h3>
          {s.findings.length === 0 ? <p className="small">None.</p> : (
            <table className="eom-sheet-table">
              <thead><tr><th>Item</th><th>Qty</th><th>Expires</th><th>What happened</th></tr></thead>
              <tbody>
                {s.findings.map((f) => (
                  <tr key={f.id}>
                    <td>{f.item}</td>
                    <td>{f.qty || 1}</td>
                    <td>{f.exp_month ? formatMonth(f.exp_month) : '—'}</td>
                    <td>
                      {f.replaced ? `Replaced from ${f.from_name || 'a station'}`
                        : f.needs_supervisor ? (f.resolved_at
                          ? `Supervisor replaced${f.resolved_by_name ? ` (${f.resolved_by_name})` : ''}`
                          : 'Needs a supervisor (open)')
                          : 'Not replaced'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {s.checks.some((c) => c.note) && (
            <>
              <h3 className="section-title">Notes</h3>
              {s.checks.filter((c) => c.note).map((c) => (
                <p key={c.id} className="small">{formatDateTime(c.submitted_at)}: {c.note}</p>
              ))}
            </>
          )}

          <footer className="eom-sheet-foot">
            <div>Receiving supervisor: {s.review
              ? `${s.review.name || 'reviewed'} · ${formatDateTime(s.review.reviewed_at)}`
              : '______________________   Date: __________'}</div>
          </footer>
        </section>
      ))}
    </div>
  );
}
