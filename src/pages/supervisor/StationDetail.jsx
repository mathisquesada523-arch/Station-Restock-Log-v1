import { Link, useParams } from 'react-router-dom';
import { ClipboardList, PackagePlus, Truck } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import StockView, { LastCounted } from '../../components/StockView.jsx';
import { Badge, Loading, Notice, PageHeader } from '../../components/ui.jsx';

export default function StationDetail() {
  const { id } = useParams();
  const { can } = useAuth();
  const summary = useAsync(() => rpc('location_summary'), 'summary');
  const stock = useAsync(() => rpc('stock_levels', { p_location: id }), id);
  const loc = summary.data?.find((l) => l.location_id === id);

  return (
    <div className="stack-lg">
      <p><Link to="/stations" className="back-link">← Stations</Link></p>
      <PageHeader title={loc?.name || 'Station'} sub={loc ? `${loc.type === 'hub' ? 'Hub' : `${loc.region_name} · ${loc.type === 'main' ? 'Main' : 'Sub'}`} · ${loc.ambulance_count} ambulance${loc.ambulance_count === 1 ? '' : 's'}` : null}>
        {loc?.unconfirmed && <Badge kind="warn">UNCONFIRMED</Badge>}
      </PageHeader>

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
            <ClipboardList size={22} aria-hidden /> {loc?.type === 'hub' ? 'Hub count' : 'Walkthrough'}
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
