import { Link } from 'react-router-dom';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useItemPacks, useItemUnits } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { formatAge, formatDateTime } from '../../lib/time.js';
import StockView, { WhenBy } from '../../components/StockView.jsx';
import { InfoList, InfoRow, Loading, Notice, PageHeader } from '../../components/ui.jsx';

function PersonalCount() {
  const { data, loading, error } = useAsync(() => rpc('my_home_count'), 'my-home-count');
  if (loading) return 'Loading…';
  if (error) return <span className="muted">Count history unavailable</span>;
  if (!data) return 'No count submitted here yet';
  const age = formatAge(data.submitted_at);
  return (
    <>
      <span className="info-main">{formatDateTime(data.submitted_at)}</span>
      <span className="info-sub">{age === 'just now' ? age : `${age} ago`} · {data.counted} of {data.total} items</span>
    </>
  );
}

// FTO view: read-only stock for the home station (stock.read_home).
export default function MyStock() {
  const { profile, can } = useAuth();
  const staff = can('stock.read_all');
  const home = profile?.home_location_id || null;
  // Always the home station: staff can read every station, so null would list them all (finding 11).
  const stock = useAsync(() => (home ? rpc('stock_levels', { p_location: home }) : Promise.resolve([])), `mystock-${home}`);
  const summary = useAsync(() => rpc('location_summary'), 'mysummary');
  const loc = summary.data?.find((l) => l.location_id === home);
  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const rows = (stock.data || []).map((row) => ({
    ...row,
    ...(packs[row.item_id] || {}),
    unit: packs[row.item_id]?.unit || units[row.item_id] || row.unit,
  }));

  if (!profile?.home_location_id) {
    return <Notice kind="warn" title="No home station set">Ask an admin to set your home station on People. You can still send a <Link to="/report">Station report</Link> for any station.</Notice>;
  }
  return (
    <div className="stack-lg">
      <PageHeader eyebrow="My station" title={profile.home_location_name || 'My station'} sub="Read-only stock for your home station." />
      {loc && (
        <InfoList>
          {staff ? (
            <InfoRow label="Last counted"><WhenBy at={loc.last_count_at} by={loc.last_count_by_name} /></InfoRow>
          ) : (
            <InfoRow label="Your last count" action={<Link className="link-btn" to="/report">Start count</Link>}>
              <PersonalCount key={profile.home_location_id} />
            </InfoRow>
          )}
          {staff && <InfoRow label="Last restocked"><WhenBy at={loc.last_restock_at} by={loc.last_restock_by_name} /></InfoRow>}
        </InfoList>
      )}
      {stock.error && <Notice kind="error">{stock.error}</Notice>}
      {stock.loading && !stock.data ? <Loading /> : stock.data && <StockView rows={rows} showHistory={staff} showPackNotes={staff} showUnits />}
    </div>
  );
}
