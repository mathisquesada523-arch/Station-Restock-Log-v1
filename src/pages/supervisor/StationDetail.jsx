import { Link, useParams } from 'react-router-dom';
import { ClipboardList, PackagePlus, Truck } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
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

  return (
    <div className="stack-lg">
      <p><Link to="/stations" className="back-link">← Stations</Link></p>
      <PageHeader eyebrow={loc?.type === 'hub' ? 'Hub' : loc?.region_name ? `${loc.region_name} region` : 'Station'} title={loc?.name || 'Station'} sub={loc ? `${loc.type === 'hub' ? 'Supply hub' : `${loc.type === 'main' ? 'Main station' : 'Sub station'} · ${loc.ambulance_count} ambulance${loc.ambulance_count === 1 ? '' : 's'}`}` : null}>
        {loc?.unconfirmed && <Badge kind="warn">UNCONFIRMED</Badge>}
      </PageHeader>

      {stock.data && (
        <div className="stats">
          <Stat label="Below PAR" value={short.length} hint={`${unitsShort} units to reach PAR`} tone={short.length ? 'warn' : 'ok'} />
          <Stat label="Check count" value={checks} hint="balance below zero" tone={checks ? 'danger' : 'ok'} />
          <Stat label="Open needs" value={loc?.open_needs ?? 0} hint="from walkthroughs" tone="primary" />
          <Stat label="No PAR set" value={noPar} hint={`of ${rows.length} items`} />
        </div>
      )}

      {loc && (
        <div className="meta-card">
          <LastCounted at={loc.last_count_at} by={loc.last_count_by_name} />
          <LastCounted at={loc.last_restock_at} by={loc.last_restock_by_name} label="Last restocked" />
          {loc.open_needs > 0 && <span><strong>{loc.open_needs}</strong> open need{loc.open_needs === 1 ? '' : 's'}</span>}
        </div>
      )}

      {can('walkthrough.write') && (
        <div className="action-grid">
          <Link to={`/stations/${id}/walkthrough`} className="btn btn-primary btn-xl">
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

      {stock.error && <Notice kind="error">{stock.error}</Notice>}
      {stock.loading && !stock.data ? <Loading /> : stock.data && <StockView rows={stock.data} />}
    </div>
  );
}
