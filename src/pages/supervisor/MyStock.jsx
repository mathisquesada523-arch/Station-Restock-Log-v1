import { Link } from 'react-router-dom';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import StockView, { WhenBy } from '../../components/StockView.jsx';
import { InfoList, InfoRow, Loading, Notice, PageHeader } from '../../components/ui.jsx';

// FTO view: read-only stock for the home station (stock.read_home).
export default function MyStock() {
  const { profile } = useAuth();
  const stock = useAsync(() => rpc('stock_levels', { p_location: null }), 'mystock');
  const summary = useAsync(() => rpc('location_summary'), 'mysummary');
  const loc = summary.data?.[0];

  if (!profile?.home_location_id) {
    return <Notice kind="warn" title="No home station set">Ask an admin to set your home station on People. You can still send a <Link to="/report">Station report</Link> for any station.</Notice>;
  }
  return (
    <div className="stack-lg">
      <PageHeader eyebrow="My station" title={profile.home_location_name || 'My station'} sub="Read-only stock for your home station." />
      {loc && (
        <InfoList>
          <InfoRow label="Last counted"><WhenBy at={loc.last_count_at} by={loc.last_count_by_name} /></InfoRow>
          <InfoRow label="Last restocked"><WhenBy at={loc.last_restock_at} by={loc.last_restock_by_name} /></InfoRow>
        </InfoList>
      )}
      {stock.error && <Notice kind="error">{stock.error}</Notice>}
      {stock.loading && !stock.data ? <Loading /> : stock.data && <StockView rows={stock.data} />}
    </div>
  );
}
