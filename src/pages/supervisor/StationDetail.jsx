import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ClipboardList, PackagePlus, Truck } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { removeNeedPrompt } from '../../lib/needs.js';
import { formatDateTime } from '../../lib/time.js';
import StockView, { LastCounted } from '../../components/StockView.jsx';
import { Badge, Loading, Notice, PageHeader, Stat } from '../../components/ui.jsx';

export default function StationDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const summary = useAsync(() => rpc('location_summary'), 'summary');
  const stock = useAsync(() => rpc('stock_levels', { p_location: id }), id);
  const loc = summary.data?.find((l) => l.location_id === id);
  const rows = stock.data || [];
  const short = rows.filter((r) => r.par_set && r.shortfall > 0);
  const unitsShort = short.reduce((sum, r) => sum + r.shortfall, 0);
  const checks = rows.filter((r) => r.check_flag).length;
  const noPar = rows.filter((r) => !r.par_set).length;
  const openNeeds = useAsync(() => (can('walkthrough.write') || can('logs.read_all') ? rpc('open_needs', { p_location: id }) : []), `needs-${id}`);
  const [needMsg, setNeedMsg] = useState(null);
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
          <LastCounted at={loc.last_count_at} by={loc.last_count_by_name} />
          <LastCounted at={loc.last_restock_at} by={loc.last_restock_by_name} label="Last restocked" />
          {loc.open_needs > 0 && <span><strong>{loc.open_needs}</strong> open need{loc.open_needs === 1 ? '' : 's'}</span>}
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

      {can('walkthrough.write') && (
        <div className="action-grid">
          <Link to={`/stations/${id}/count`} className="btn btn-primary btn-xl">
            <ClipboardList size={22} aria-hidden /> {loc?.type === 'hub' ? 'Hub count' : 'Count'}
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
        </div>
      )}

      {can('walkthrough.write') && loc?.type === 'hub' && (
        <p className="small"><Link to={`/stations/${id}/spots`} className="link-btn">Storage spots: count Freehold by where things sit</Link></p>
      )}
      {stock.error && <Notice kind="error">{stock.error}</Notice>}
      {stock.loading && !stock.data ? <Loading /> : stock.data && <StockView rows={stock.data} />}
    </div>
  );
}
