import { useMemo, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import { matchesSearch, supplyGroups } from '../lib/usage.js';
import { formatAgo, formatDateTime } from '../lib/time.js';
import { Badge, EmptyState, SortTh, UnitNote } from './ui.jsx';
import { query } from '../lib/supabase.js';
import { useItemPacks, useItemUnits, useSort } from '../lib/hooks.js';
import { eventPackItem, packCaption, stockLabel } from '../lib/pack.js';
import { naturalByGroup, sortRows } from '../lib/sort.js';

const STOCK_SORT = {
  item: (r) => r.item_name,
  on_hand: (r) => r.on_hand,
  par: (r) => (r.par_set ? r.par : null),
  short: (r) => (r.par_set ? r.shortfall : null),
  counted: (r) => r.last_count_at,
  restocked: (r) => r.last_restock_at,
};

// Read-only stock table for one location (rows from stock_levels()).
// EMTs/FTOs (showPackNotes false) see only "Counted in …" under names, not box notes.
export default function StockView({ rows, showHistory = true, showPackNotes = true, showUnits = showPackNotes }) {
  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const itemOf = (id) => {
    const pack = packs[id];
    if (pack) return pack;
    const row = rows.find((r) => r.item_id === id);
    if (row?.unit || row?.units_per_box != null || row?.pieces_per_unit != null) {
      return { unit: row.unit || units[id], units_per_box: row.units_per_box, pieces_per_unit: row.pieces_per_unit };
    }
    return { unit: units[id] };
  };
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const { sort, onSort } = useSort();
  const th = (label, key, className) => <SortTh label={label} sortKey={key} sort={sort} onSort={onSort} className={className} />;

  const counts = useMemo(() => ({
    short: rows.filter((r) => r.shortfall > 0).length,
    check: rows.filter((r) => r.check_flag).length,
    nopar: rows.filter((r) => !r.par_set).length,
  }), [rows]);

  const shown = naturalByGroup(rows.filter((r) =>
    matchesSearch({ name: r.item_name, category: r.category, pack_note: r.pack_note }, search)
    && (filter === 'all' || (filter === 'short' && r.shortfall > 0) || (filter === 'check' && r.check_flag) || (filter === 'nopar' && !r.par_set))),
  (r) => r.category, (r) => r.item_name);
  const grouped = supplyGroups(shown, 'Other');
  const searching = Boolean(search.trim());

  return (
    <div className="stack">
      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
      </div>
      <div className="segmented" role="radiogroup" aria-label="Show">
        {[['all', `All (${rows.length})`], ['short', `Below PAR (${counts.short})`], ['check', `Check (${counts.check})`], ...(counts.nopar ? [['nopar', `No PAR (${counts.nopar})`]] : [])].map(([v, l]) => (
          <button key={v} type="button" role="radio" aria-checked={filter === v} className={filter === v ? 'seg on' : 'seg'} onClick={() => setFilter(v)}>{l}</button>
        ))}
      </div>
      {shown.length === 0 && <EmptyState title="Nothing to show">Try another filter.</EmptyState>}
      {grouped.length > 0 && (
        <div className={searching ? 'stack' : 'supply-categories'}>
          {grouped.map(([cat, list]) => {
            const table = (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      {th('Item', 'item')}{th('On hand', 'on_hand', 'num')}{th('PAR', 'par', 'num')}{th('Short', 'short', 'num')}
                      {showHistory && th('Last counted', 'counted', 'hide-sm')}
                      {showHistory && th('Last restocked', 'restocked', 'hide-sm')}
                    </tr>
                  </thead>
                  <tbody>
                    {sortRows(list, STOCK_SORT, sort).map((r) => (
                      <tr key={r.item_id} className={r.check_flag ? 'row-check' : r.shortfall > 0 ? 'row-short' : ''}>
                        <td>
                          <div>{r.item_name}</div>
                          <UnitNote unit={units[r.item_id]} />
                          {showPackNotes && packCaption({ ...r, ...itemOf(r.item_id), pack_note: r.pack_note }) && <div className="muted small">{packCaption({ ...r, ...itemOf(r.item_id), pack_note: r.pack_note })}</div>}
                          {r.check_flag && <Badge kind="danger" title="On-hand is below zero. Count this item.">Check this count</Badge>}
                        </td>
                        <td className="num strong">{import.meta.env.MODE === 'demo' && !r.last_count_at ? 'Not counted' : (showUnits ? stockLabel(r.on_hand, itemOf(r.item_id)) : r.on_hand)}</td>
                        <td className="num">{r.par_set ? (showUnits ? stockLabel(r.par, itemOf(r.item_id)) : r.par) : <span className="muted" title="PAR not set">—</span>}</td>
                        <td className="num">{import.meta.env.MODE === 'demo' && !r.last_count_at ? '—' : r.par_set && r.shortfall > 0 ? <span className="short-num">{showUnits ? stockLabel(r.shortfall, itemOf(r.item_id)) : r.shortfall}</span> : <span className="muted">0</span>}</td>
                        {showHistory && <td className="hide-sm small">{r.last_count_at ? <>{formatDateTime(r.last_count_at)}<div className="muted">{r.last_count_by_name}</div></> : <span className="muted">Never</span>}</td>}
                        {showHistory && <td className="hide-sm small">{r.last_restock_at ? <>{formatDateTime(r.last_restock_at)} (+{showUnits ? stockLabel(r.last_restock_qty, Object.prototype.hasOwnProperty.call(r, 'last_restock_pack_size') ? eventPackItem({ pack_size_at_event: r.last_restock_pack_size }, itemOf(r.item_id)) : itemOf(r.item_id)) : r.last_restock_qty})<div className="muted">{r.last_restock_by_name}</div></> : <span className="muted">—</span>}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
            if (searching) {
              return (
                <section key={cat} className="stack-sm">
                  <h2 className="section-title">{cat}</h2>
                  {table}
                </section>
              );
            }
            return (
              <details key={cat} name="stock-category">
                <summary>
                  <span>{cat}</span>
                  <span className="small muted">{list.length} {list.length === 1 ? 'item' : 'items'}</span>
                  <ChevronRight size={18} aria-hidden />
                </summary>
                {table}
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}

// "Last counted: Mon Dec 14, 11:40 PM by J. Smith (3 h ago)"
// Value for an InfoRow: "Fri, Dec 18, 5:33 AM" and "by Name · 23 h ago" underneath.
export function WhenBy({ at, by }) {
  if (!at) return <span className="muted">Never</span>;
  return (
    <>
      <span className="info-main">{formatDateTime(at)}</span>
      <span className="info-sub">{by ? `${by} · ` : ''}{formatAgo(at)}</span>
    </>
  );
}

export function LastCounted({ at, by, label = 'Last counted' }) {
  if (!at) return <span className="muted">{label}: never</span>;
  return (
    <span>
      {label}: <strong>{formatDateTime(at)}</strong>{by ? <> by {by}</> : null} <span className="muted">({formatAgo(at)})</span>
    </span>
  );
}
