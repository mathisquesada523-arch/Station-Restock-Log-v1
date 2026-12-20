import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { BOTTLE_STATUS, bottleNumber, bottleSummary } from '../../lib/bottles.js';
import { formatDateTime } from '../../lib/time.js';
import { ChipBar, EmptyState, Loading, Notice, PageHeader, RefreshButton, Stat } from '../../components/ui.jsx';

const KIND = { seen: 'Marked seen', move: 'Moved', crew: 'Crew log', vendor_out: 'Out for fill', vendor_back: 'Back from vendor' };
const where = (b) => (b.status === 'full' || b.status === 'empty' ? b.location_name : BOTTLE_STATUS[b.status]);

// Every oxygen bottle by number: where it is, full or empty, and its history.
export default function OxygenBottles() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const station = params.get('station') || '';
  const bottles = useAsync(() => rpc('oxygen_bottles'), 'oxygen-bottles');
  const [size, setSize] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const all = useMemo(() => bottles.data || [], [bottles.data]);
  const summary = useMemo(() => bottleSummary(all), [all]);
  const wanted = search.trim() ? (bottleNumber(search, size || 'D') || bottleNumber(search) || search.trim().toUpperCase()) : '';
  const shown = all.filter((b) => (!size || b.size === size) && (!status || b.status === status)
    && (!station || b.location_id === station) && (!wanted || b.number.includes(wanted)));
  const stationName = station && (summary.rows.find((r) => r.location_id === station)?.name || 'this station');
  const write = can('walkthrough.write');
  const q = station ? `&station=${station}` : '';

  if (bottles.loading && !bottles.data) return <Loading />;
  if (bottles.error && !bottles.data) return <Notice kind="error">{bottles.error}</Notice>;

  return (
    <div className="stack">
      <PageHeader eyebrow="Oxygen" title="Oxygen bottles"
        sub="Every bottle by number: mark, move, vendor swap.">
        <RefreshButton source={bottles} />
      </PageHeader>

      {write && (
        <div className="row-wrap">
          <Link to={`/oxygen/move?mode=move${q}`} className="btn btn-primary">Move bottles</Link>
          <Link to={`/oxygen/move?mode=mark${q}`} className="btn">Mark bottles at a station</Link>
          <Link to="/oxygen/move?mode=vendor" className="btn">Vendor swap</Link>
        </div>
      )}

      <div className="stats">
        <Stat label="At stations" value={all.length - summary.other.truck - summary.other.vendor - summary.other.unknown} />
        <Stat label="On trucks" value={summary.other.truck} />
        <Stat label="Out for fill" value={summary.other.vendor} />
        <Stat label="Not seen yet" value={summary.other.unknown} tone={summary.other.unknown ? 'warn' : 'neutral'} />
      </div>
      {summary.other.unknown === all.length && all.length > 0 && (
        <Notice title="No bottle placed yet">
          Start by marking the bottles you see at a station (type their numbers). Crews also place bottles when they log a tank used.
        </Notice>
      )}

      {summary.rows.length > 0 && (
        <section className="card stack-sm" aria-label="Bottles by station">
          <h2>By station</h2>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Station</th><th>D full</th><th>D empty</th><th>M full</th><th>M empty</th></tr></thead>
              <tbody>
                {summary.rows.map((r) => (
                  <tr key={r.location_id}>
                    <td><button type="button" className="link-btn" onClick={() => setParams(station === r.location_id ? {} : { station: r.location_id })}>{r.name}</button></td>
                    <td>{r.D.full}</td><td>{r.D.empty || ''}</td><td>{r.M.full || ''}</td><td>{r.M.empty || ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="stack-sm" aria-label="Bottle list">
        <div className="row-wrap">
          <label className="search">
            <Search size={18} aria-hidden />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Bottle number" aria-label="Find a bottle number" inputMode="text" />
          </label>
        </div>
        <ChipBar label="Size">
          {[['', 'All sizes'], ['D', 'D (portable)'], ['M', 'M (main)']].map(([v, l]) => (
            <button key={v} type="button" className={size === v ? 'chip on' : 'chip'} onClick={() => setSize(v)}>{l}</button>
          ))}
        </ChipBar>
        <ChipBar label="Status">
          <button type="button" className={!status ? 'chip on' : 'chip'} onClick={() => setStatus('')}>Any status</button>
          {Object.entries(BOTTLE_STATUS).map(([v, l]) => (
            <button key={v} type="button" className={status === v ? 'chip on' : 'chip'} onClick={() => setStatus(status === v ? '' : v)}>{l}</button>
          ))}
        </ChipBar>
        {station && (
          <p className="small">Showing bottles at <strong>{stationName}</strong>. <button type="button" className="link-btn" onClick={() => setParams({})}>Show all</button></p>
        )}
        {shown.length === 0 ? <EmptyState title="No bottles match">Change the filters or the number.</EmptyState> : (
          <BottleList key={JSON.stringify([station, size, status, search])} shown={shown} />
        )}
      </section>
    </div>
  );
}

const PAGE_SIZE = 8;

function BottleList({ shown }) {
  const [open, setOpen] = useState(null);
  const history = useAsync(() => (open ? rpc('oxygen_bottle_history', { p_number: open }) : []), `bottle-${open}`);

  const [page, setPage] = useState(0);
  const current = Math.min(page, Math.ceil(shown.length / PAGE_SIZE) - 1);
  const start = current * PAGE_SIZE;
  const change = (next) => {
    setOpen(null);
    setPage(next);
  };

  return (
    <>
      {shown.length > PAGE_SIZE && (
        <nav aria-label="Bottle pages" className="row-wrap" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn btn-sm" disabled={!current} onClick={() => change(current - 1)}>Previous</button>
          <span className="small" aria-live="polite">{start + 1}–{Math.min(start + PAGE_SIZE, shown.length)} of {shown.length}</span>
          <button type="button" className="btn btn-sm" disabled={start + PAGE_SIZE >= shown.length} onClick={() => change(current + 1)}>Next</button>
        </nav>
      )}
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Bottle</th><th>Status</th><th>Where</th><th>Last change</th></tr></thead>
          <tbody>
            {shown.slice(start, start + PAGE_SIZE).map((b) => (
              <BottleRow key={b.id} b={b} open={open === b.number} onToggle={() => setOpen(open === b.number ? null : b.number)} history={history} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function BottleRow({ b, open, onToggle, history }) {
  return (
    <>
      <tr>
        <td><button type="button" className="link-btn" aria-expanded={open} onClick={onToggle}><strong>{b.number}</strong></button></td>
        <td>{BOTTLE_STATUS[b.status]}</td>
        <td>{where(b)}</td>
        <td className="muted small">{b.updated_at ? <>{KIND[b.last_kind] || ''} · {formatDateTime(b.updated_at)}{b.updated_by_name ? ` · ${b.updated_by_name}` : ''}</> : '—'}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={4}>
            {history.loading && !history.data ? <Loading /> : history.error ? <Notice kind="error">{history.error}</Notice>
              : (history.data || []).length === 0 ? <p className="muted small">No history yet.</p> : (
                <ul className="plain-list small">
                  {history.data.map((h, i) => (
                    <li key={i}>
                      <strong>{KIND[h.kind]}</strong> · {formatDateTime(h.at)}{h.actor_name ? ` · ${h.actor_name}` : ''}:{' '}
                      {BOTTLE_STATUS[h.from_status] || h.from_status}{h.from_name ? ` at ${h.from_name}` : ''} → {BOTTLE_STATUS[h.to_status] || h.to_status}{h.to_name ? ` at ${h.to_name}` : ''}
                      {h.note ? <span className="muted"> · {h.note}</span> : null}
                    </li>
                  ))}
                </ul>
              )}
          </td>
        </tr>
      )}
    </>
  );
}
