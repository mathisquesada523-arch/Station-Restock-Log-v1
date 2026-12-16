import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowDown, ArrowUp, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { matchesSearch } from '../../lib/usage.js';
import { Badge, EmptyState, Loading, Modal, Notice, PageHeader } from '../../components/ui.jsx';

// Storage spots for one location (any station or the hub): named places like "Front Closet",
// in walking order, each holding a list of items in shelf order. The count page can then
// go spot by spot. Items in no spot are listed as "Not in a spot yet"; nothing is hidden.
export default function Spots() {
  const { id } = useParams();
  const stock = useAsync(() => rpc('stock_levels', { p_location: id }), `spots-stock-${id}`);
  const layout = useAsync(() => rpc('storage_layout', { p_location_id: id }), `spots-${id}`);
  const [edit, setEdit] = useState(null); // { id, name }
  const [picking, setPicking] = useState(null); // { spot, ids: [] }
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  const items = useMemo(() => stock.data || [], [stock.data]);
  const byId = useMemo(() => new Map(items.map((r) => [r.item_id, r])), [items]);
  const spots = useMemo(() => layout.data || [], [layout.data]);
  const spotOf = useMemo(() => {
    const m = new Map();
    for (const s of spots) for (const itemId of s.item_ids) m.set(itemId, s);
    return m;
  }, [spots]);
  const unplaced = items.filter((r) => !spotOf.has(r.item_id));
  const name = items[0]?.location_name || 'Location';

  const run = async (fn, ok) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
      setMessage(ok);
      layout.reload();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveSpot = async () => {
    const n = edit.name.trim();
    if (await run(() => rpc('save_storage_spot', { p_id: edit.id, p_location_id: id, p_name: n, p_sort_order: null }),
      edit.id ? `Renamed to ${n}.` : `Added ${n}.`)) setEdit(null);
  };
  const move = (index, dir) => {
    const other = spots[index + dir];
    if (!other) return;
    const me = spots[index];
    // Swap places: give each spot the other's position (positions spaced by 10 when equal).
    const a = me.sort_order === other.sort_order ? (index + dir) * 10 : other.sort_order;
    const b = me.sort_order === other.sort_order ? index * 10 : me.sort_order;
    run(async () => {
      await rpc('save_storage_spot', { p_id: me.id, p_location_id: id, p_name: me.name, p_sort_order: a });
      await rpc('save_storage_spot', { p_id: other.id, p_location_id: id, p_name: other.name, p_sort_order: b });
    }, `Moved ${me.name} ${dir < 0 ? 'up' : 'down'}.`);
  };
  const remove = (spot) => {
    if (!window.confirm(`Delete ${spot.name}? Its ${spot.item_ids.length} item${spot.item_ids.length === 1 ? '' : 's'} stay on the list under "Not in a spot yet".`)) return;
    run(() => rpc('delete_storage_spot', { p_id: spot.id }), `Deleted ${spot.name}. Its items are now "Not in a spot yet".`);
  };
  const setItems = (spot, ids, ok) => run(() => rpc('set_storage_spot_items', { p_spot_id: spot.id, p_item_ids: ids }), ok);
  const moveItem = (spot, index, dir) => {
    const ids = [...spot.item_ids];
    const j = index + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[index], ids[j]] = [ids[j], ids[index]];
    setItems(spot, ids, 'Shelf order saved.');
  };
  const savePicked = async () => {
    if (await setItems(picking.spot, picking.ids, `${picking.spot.name}: ${picking.ids.length} item${picking.ids.length === 1 ? '' : 's'}.`)) setPicking(null);
  };

  if ((stock.loading && !stock.data) || (layout.loading && !layout.data)) return <Loading />;

  return (
    <div className="stack-lg">
      <p><Link to={`/stations/${id}`} className="back-link">← {name}</Link></p>
      <PageHeader eyebrow="Count setup" title="Storage spots" sub={`Name the places at ${name} where supplies sit, in the order you walk them, then pick the items in each. The count page can then go spot by spot. Every item stays on the count, even ones not in a spot.`}>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { setError(null); setEdit({ id: null, name: '' }); }}><Plus size={18} aria-hidden /> Spot</button>
      </PageHeader>
      {stock.error && <Notice kind="error">{stock.error}</Notice>}
      {layout.error && <Notice kind="error">{/function|schema cache/i.test(layout.error) ? 'Storage spots need the Dec 15 database update first.' : layout.error}</Notice>}
      {message && <Notice kind="ok">{message}</Notice>}
      {error && !edit && !picking && <Notice kind="error">{error}</Notice>}

      {spots.length === 0 && !layout.error && <EmptyState title="No storage spots yet">Press + Spot to add one, for example Front Closet.</EmptyState>}
      {spots.map((s, index) => (
        <section key={s.id} className="card stack-sm">
          <div className="card-head">
            <h2>{s.name} <span className="muted small">· {s.item_ids.length} item{s.item_ids.length === 1 ? '' : 's'}</span></h2>
            <span className="row-wrap">
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy || index === 0} onClick={() => move(index, -1)} aria-label={`Move ${s.name} up`}><ArrowUp size={16} aria-hidden /></button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy || index === spots.length - 1} onClick={() => move(index, 1)} aria-label={`Move ${s.name} down`}><ArrowDown size={16} aria-hidden /></button>
              <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setError(null); setSearch(''); setPicking({ spot: s, ids: [...s.item_ids] }); }}>Choose items</button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => { setError(null); setEdit({ id: s.id, name: s.name }); }}><Pencil size={16} aria-hidden /> Rename</button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => remove(s)}><Trash2 size={16} aria-hidden /> Delete</button>
            </span>
          </div>
          {s.item_ids.length === 0 ? <p className="muted small">No items yet. Press Choose items.</p> : (
            <ol className="plain-list spot-items">
              {s.item_ids.map((itemId, i) => (
                <li key={itemId} className="need-row">
                  <span>{byId.get(itemId)?.item_name || <span className="muted">Item not kept here</span>}</span>
                  <span className="row-wrap">
                    <button type="button" className="btn btn-sm btn-ghost" disabled={busy || i === 0} onClick={() => moveItem(s, i, -1)} aria-label="Move up"><ArrowUp size={14} aria-hidden /></button>
                    <button type="button" className="btn btn-sm btn-ghost" disabled={busy || i === s.item_ids.length - 1} onClick={() => moveItem(s, i, 1)} aria-label="Move down"><ArrowDown size={14} aria-hidden /></button>
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      ))}
      {spots.length > 0 && (
        <details className="card">
          <summary>Not in a spot yet ({unplaced.length})</summary>
          <p className="muted small">These still show on the count, at the end, grouped by category.</p>
          <ul className="plain-list small">{unplaced.map((r) => <li key={r.item_id}>{r.item_name} <span className="muted">· {r.category}</span></li>)}</ul>
        </details>
      )}

      <Modal open={Boolean(edit)} onClose={() => setEdit(null)} title={edit?.id ? 'Rename spot' : 'Add a storage spot'}
        actions={<>
          <button type="button" className="btn" onClick={() => setEdit(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !edit?.name.trim()} onClick={saveSpot}>Save</button>
        </>}>
        {edit && <div className="stack">
          <label className="field"><span>Name</span>
            <input value={edit.name} maxLength={60} autoFocus onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
          {error && <Notice kind="error">{error}</Notice>}
        </div>}
      </Modal>

      <Modal open={Boolean(picking)} onClose={() => { if (!busy) setPicking(null); }} title={picking ? `Items in ${picking.spot.name}` : ''}
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={() => setPicking(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={savePicked}>Save ({picking?.ids.length ?? 0})</button>
        </>}>
        {picking && <div className="stack-sm">
          <p className="muted small">Tick what sits here. An item ticked here moves out of any other spot.</p>
          <div className="search-row">
            <Search size={20} aria-hidden className="search-icon" />
            <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
          </div>
          <ul className="plain-list pick-list">
            {items.filter((r) => matchesSearch({ name: r.item_name, category: r.category, pack_note: r.pack_note }, search)).map((r) => {
              const on = picking.ids.includes(r.item_id);
              const elsewhere = spotOf.get(r.item_id);
              return (
                <li key={r.item_id}>
                  <label className="check">
                    <input type="checkbox" checked={on} onChange={() => setPicking({ ...picking, ids: on ? picking.ids.filter((x) => x !== r.item_id) : [...picking.ids, r.item_id] })} />
                    <span>{r.item_name} <span className="muted small">· {r.category}</span>
                      {elsewhere && elsewhere.id !== picking.spot.id && <> <Badge>now in {elsewhere.name}</Badge></>}</span>
                  </label>
                </li>
              );
            })}
          </ul>
          {error && <Notice kind="error">{error}</Notice>}
        </div>}
      </Modal>
    </div>
  );
}
