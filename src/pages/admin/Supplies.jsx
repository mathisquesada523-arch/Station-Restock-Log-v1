import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, FolderInput, ListOrdered, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useSort } from '../../lib/hooks.js';
import { sortRows } from '../../lib/sort.js';
import { matchesSearch } from '../../lib/usage.js';
import { Badge, CategoryList, CategorySection, EmptyState, Loading, Modal, Notice, PageHeader, SortTh, UnitNote } from '../../components/ui.jsx';
import { UNIT_CHOICES, unitPlural } from '../../lib/units.js';

// Admin: the supplies list. Every page (EMT log, counts, needs, stock) reads it from
// the database, so a change here shows everywhere on the next load.
const ITEM_COLUMNS = 'id, name, category, pack_note, unit, tracks_expiry, active, sort_order, par_per_ambulance, main_station_buffer';

async function loadCatalog() {
  const loadItems = (extra = '') => query((sb) => sb.from('items').select(ITEM_COLUMNS + extra).order('sort_order').order('name'));
  const [categories, items, templates, supply, locations] = await Promise.all([
    query((sb) => sb.from('categories').select('id, name, sort_order').order('sort_order').order('name')),
    // "Freehold only" needs the Dec 15 database update; until then the page works without it.
    loadItems(', hub_only, aliases').then((rows) => ({ rows, hubOnly: true, aliases: true }), async (err) => {
      if (!/(hub_only|aliases).*(does not exist|schema cache)/i.test(err.message)) throw err;
      return loadItems(', hub_only').then((rows) => ({ rows, hubOnly: true, aliases: false }), async (err2) => {
        if (!/hub_only.*(does not exist|schema cache)/i.test(err2.message)) throw err2;
        return { rows: await loadItems(), hubOnly: false, aliases: false };
      });
    }),
    query((sb) => sb.from('par_templates').select('name, lines')).catch(() => []),
    // "Restocked from" needs the Dec 16 database update; null until then.
    query((sb) => sb.from('items').select('id, supply_location_id, empty_of')).catch(() => null),
    query((sb) => sb.from('locations').select('id, name, type, station_number').eq('active', true).order('station_number')).catch(() => []),
  ]);
  const supplyBy = supply && Object.fromEntries(supply.map((r) => [r.id, r]));
  return { categories, locations, supplyReady: Boolean(supply),
    items: items.rows.map((i) => ({ ...i, supply_location_id: supplyBy?.[i.id]?.supply_location_id ?? null, empty_of: supplyBy?.[i.id]?.empty_of ?? null })), hubOnlyReady: items.hubOnly, aliasesReady: items.aliases, suggested: freeholdOnlySuggestions(templates) };
}

// Items with a target in a Freehold template but in no other template: likely Freehold only.
function freeholdOnlySuggestions(templates) {
  const freehold = templates.filter((t) => /freehold|hub/i.test(t.name));
  if (!freehold.length) return [];
  const elsewhere = new Set(templates.filter((t) => !freehold.includes(t))
    .flatMap((t) => t.lines.filter((l) => l.par > 0).map((l) => l.item_id)));
  return [...new Set(freehold.flatMap((t) => t.lines.filter((l) => l.par > 0).map((l) => l.item_id)))]
    .filter((id) => !elsewhere.has(id));
}

const ITEM_SORT = {
  item: (i) => i.name,
  status: (i) => (i.active ? 0 : 1),
};

const BLANK_ITEM = { id: null, name: '', category_id: '', pack_note: '', unit: 'each', supply_location_id: '', tracks_expiry: false, active: true, hub_only: false, aliases: '' };

export default function Supplies() {
  const catalog = useAsync(loadCatalog, 'catalog');
  const [search, setSearch] = useState('');
  // No header clicked = the admin's own order (Edit order). Item / Status headers sort on top of it.
  const { sort, onSort } = useSort();
  const [orderEdit, setOrderEdit] = useState(null); // { category, ids }
  const [showInactive, setShowInactive] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [moveTo, setMoveTo] = useState('');
  const [catEdit, setCatEdit] = useState(null); // { id, name }
  const [catDelete, setCatDelete] = useState(null); // { id, name, count, moveTo }
  const [itemEdit, setItemEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  const categories = useMemo(() => catalog.data?.categories || [], [catalog.data]);
  const items = useMemo(() => catalog.data?.items || [], [catalog.data]);
  const catByName = useMemo(() => new Map(categories.map((c) => [c.name, c])), [categories]);

  const shown = items.filter((i) => (showInactive || i.active) && matchesSearch(i, search));
  const searching = search.trim() !== '';
  const flatList = searching || Boolean(orderEdit);

  const run = async (fn, ok) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
      setMessage(ok);
      catalog.reload();
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveCategory = async () => {
    const name = catEdit.name.trim();
    const done = await run(() => rpc('admin_save_category', { p_id: catEdit.id, p_name: name, p_sort_order: null }),
      catEdit.id ? `Category renamed to ${name}.` : `Category ${name} added.`);
    if (done) setCatEdit(null);
  };

  const deleteCategory = async () => {
    const done = await run(() => rpc('admin_delete_category', { p_id: catDelete.id, p_move_to: catDelete.moveTo || null }),
      `Category ${catDelete.name} deleted${catDelete.count ? ` and its ${catDelete.count} item${catDelete.count === 1 ? '' : 's'} moved` : ''}.`);
    if (done) setCatDelete(null);
  };

  const saveItem = async () => {
    const it = itemEdit;
    const aliasList = it.aliases.split(/[,\n]/).map((a) => a.trim()).filter(Boolean);
    const done = await run(async () => {
      const saved = await rpc('admin_save_item', {
      p_item: {
        id: it.id, name: it.name.trim(), category_id: it.category_id, pack_note: it.pack_note.trim(), unit: (it.unit || 'each').trim().toLowerCase() || 'each',
        tracks_expiry: it.tracks_expiry, active: it.active,
        ...(catalog.data?.hubOnlyReady ? { hub_only: it.hub_only } : {}),
      },
      });
      const original = items.find((i) => i.id === it.id);
      if (catalog.data?.supplyReady && (it.supply_location_id || null) !== (original?.supply_location_id || null)) {
        await rpc('admin_set_item_supply', { p_item_id: saved.id, p_location_id: it.supply_location_id || null });
      }
      if (catalog.data?.aliasesReady && aliasList.join('|') !== (original?.aliases || []).join('|')) {
        await rpc('admin_set_item_aliases', { p_item_id: saved.id, p_aliases: aliasList });
      }
    }, it.id ? `${it.name.trim()} saved.` : `${it.name.trim()} added.`);
    if (done) setItemEdit(null);
  };

  const removeItem = async () => {
    const it = itemEdit;
    if (!window.confirm(`Remove ${it.name} for good? This only works if it was never logged.`)) return;
    const done = await run(() => rpc('admin_delete_item', { p_id: it.id }), `${it.name} removed.`);
    if (done) setItemEdit(null);
  };

  const setActive = (it, active) => run(() => rpc('admin_save_item', { p_item: { id: it.id, active } }),
    `${it.name} ${active ? 'is active again' : 'is hidden from every list'}.`);

  const moveSelected = async () => {
    const target = categories.find((c) => c.id === moveTo);
    const ids = [...selected];
    const done = await run(() => rpc('admin_move_items', { p_item_ids: ids, p_category_id: moveTo }),
      `Moved ${ids.length} item${ids.length === 1 ? '' : 's'} to ${target?.name}.`);
    if (done) {
      setSelected(new Set());
      setMoveTo('');
    }
  };

  const setHubOnly = async (hubOnly) => {
    const ids = [...selected];
    const done = await run(() => rpc('admin_set_items_hub_only', { p_item_ids: ids, p_hub_only: hubOnly }),
      hubOnly
        ? `${ids.length} item${ids.length === 1 ? ' is' : 's are'} now Freehold only: counted at Freehold, hidden from the crew log and stations.`
        : `${ids.length} item${ids.length === 1 ? ' is' : 's are'} back on the crew log and stations.`);
    if (done) setSelected(new Set());
  };
  const suggestedLeft = (catalog.data?.suggested || []).filter((id) => items.some((i) => i.id === id && !i.hub_only));

  const toggle = (id) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  const saveOrder = async () => {
    const done = await run(() => rpc('admin_reorder_items', { p_item_ids: orderEdit.ids }).catch((err) => {
      throw /function|schema cache/i.test(err.message) ? new Error('Saving an order needs the Dec 16 database update first.') : err;
    }), `Order saved for ${orderEdit.category}.`);
    if (done) setOrderEdit(null);
  };
  const openItem = (it, catName) => { setError(null); setItemEdit(it
    ? { id: it.id, name: it.name, category_id: catByName.get(it.category)?.id || '', pack_note: it.pack_note || '', unit: it.unit || 'each', supply_location_id: it.supply_location_id || '', tracks_expiry: it.tracks_expiry, active: it.active, hub_only: Boolean(it.hub_only), aliases: (it.aliases || []).join(', ') }
    : { ...BLANK_ITEM, category_id: catByName.get(catName)?.id || categories[0]?.id || '' }); };

  if (catalog.loading && !catalog.data) return <Loading />;

  return (
    <div className="stack-lg">
      <PageHeader eyebrow="Admin" title="Supplies" sub="Items and categories. Changes show on every screen (EMT log, counts, needs, stock).">
        <button type="button" className="btn" onClick={() => { setError(null); setCatEdit({ id: null, name: '' }); }}><Plus size={18} aria-hidden /> Category</button>
        <button type="button" className="btn btn-primary" onClick={() => openItem(null)}><Plus size={18} aria-hidden /> Item</button>
      </PageHeader>

      {catalog.error && <Notice kind="error">{catalog.error}</Notice>}
      {message && <Notice kind="ok">{message}</Notice>}
      {error && !itemEdit && !catEdit && !catDelete && !orderEdit && <Notice kind="error">{error}</Notice>}

      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
      </div>
      <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> <span>Show inactive items</span></label>

      {selected.size > 0 && (
        <div className="card row-wrap" role="region" aria-label="Move selected items">
          <strong>{selected.size} selected</strong>
          <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Move to category" className="select-sm">
            <option value="">Move to…</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button type="button" className="btn btn-primary btn-sm" disabled={!moveTo || busy} onClick={moveSelected}><FolderInput size={16} aria-hidden /> Move</button>
          {catalog.data?.hubOnlyReady && <>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setHubOnly(true)}>Freehold only</button>
            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setHubOnly(false)}>Not Freehold only</button>
          </>}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSelected(new Set())}>Clear</button>
        </div>
      )}

      {catalog.data?.hubOnlyReady && suggestedLeft.length > 0 && selected.size === 0 && (
        <Notice kind="info" title={`${suggestedLeft.length} items look Freehold only`}>
          They have a target in your Freehold template but in no station template. Select them, check the list, untick any that crews do use, then press Freehold only.
          {' '}<button type="button" className="link-btn" onClick={() => setSelected(new Set(suggestedLeft))}>Select these {suggestedLeft.length}</button>
        </Notice>
      )}

      <CategoryList open={flatList}>
      {categories.map((c) => {
        const all = items.filter((i) => i.category === c.name);
        const list = shown.filter((i) => i.category === c.name);
        if (searching && list.length === 0) return null;
        const activeCount = all.filter((i) => i.active).length;
        const title = flatList ? <>{c.name} <span className="muted">· {activeCount} active{all.length > activeCount ? `, ${all.length - activeCount} inactive` : ''}</span></> : c.name;
        return (
          <CategorySection key={c.id} title={title} group="supplies-category" open={flatList} count={all.length}
            done={all.filter((i) => selected.has(i.id)).length} doneLabel="selected" actions={
              <span className="row-wrap">
                {all.length > 1 && <button type="button" className="btn btn-sm btn-ghost" disabled={Boolean(orderEdit)} onClick={() => { setError(null); setOrderEdit({ category: c.name, ids: all.map((i) => i.id) }); }}><ListOrdered size={16} aria-hidden /> Edit order</button>}
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => openItem(null, c.name)}><Plus size={16} aria-hidden /> Item</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setError(null); setCatEdit({ id: c.id, name: c.name }); }}><Pencil size={16} aria-hidden /> Rename</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setError(null); setCatDelete({ id: c.id, name: c.name, count: all.length, moveTo: '' }); }}><Trash2 size={16} aria-hidden /> Delete</button>
              </span>}>
            {orderEdit?.category === c.name ? (
              <div className="card stack-sm">
                <p className="muted small">Move items with the arrows. This becomes the order everyone sees first on Supplies; the Item and Status headers still sort on top of it.</p>
                <ol className="plain-list order-list">
                  {orderEdit.ids.map((itemId, n) => {
                    const it = items.find((i) => i.id === itemId);
                    const move = (to) => {
                      const ids = [...orderEdit.ids];
                      [ids[n], ids[to]] = [ids[to], ids[n]];
                      setOrderEdit({ ...orderEdit, ids });
                    };
                    return <li key={itemId} className="order-row">
                      <span className="muted small order-num">{n + 1}</span>
                      <span className="order-name">{it?.name}{!it?.active && <> <Badge>inactive</Badge></>}</span>
                      <button type="button" className="btn btn-sm btn-ghost" disabled={n === 0} onClick={() => move(n - 1)} aria-label={`Move ${it?.name} up`}><ArrowUp size={16} aria-hidden /></button>
                      <button type="button" className="btn btn-sm btn-ghost" disabled={n === orderEdit.ids.length - 1} onClick={() => move(n + 1)} aria-label={`Move ${it?.name} down`}><ArrowDown size={16} aria-hidden /></button>
                    </li>;
                  })}
                </ol>
                {error && <Notice kind="error">{error}</Notice>}
                <div className="row-wrap">
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={saveOrder}>Save order</button>
                  <button type="button" className="btn" disabled={busy} onClick={() => setOrderEdit(null)}>Cancel</button>
                </div>
              </div>
            ) : list.length === 0 ? (
              <EmptyState title="No items here">{all.length ? 'Only inactive items. Tick "Show inactive items".' : 'Add one, or delete this category.'}</EmptyState>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th aria-label="Select"></th><SortTh label="Item" sortKey="item" sort={sort} onSort={onSort} /><SortTh label="Status" sortKey="status" sort={sort} onSort={onSort} className="num" /></tr></thead>
                  <tbody>
                    {sortRows(list, ITEM_SORT, sort).map((i) => (
                      <tr key={i.id} className={i.active ? '' : 'row-inactive'}>
                        <td><input type="checkbox" checked={selected.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Select ${i.name}`} /></td>
                        <td>
                          {i.name}{!i.active && <> <Badge>inactive</Badge></>}{i.tracks_expiry && <> <Badge kind="accent">expiry</Badge></>}{i.hub_only && <> <Badge title="Counted at Freehold only. Hidden from the crew log and station screens.">Freehold only</Badge></>}
                          <UnitNote unit={i.unit} />
                          {i.supply_location_id && <div className="muted small">Restocked from {catalog.data?.locations?.find((l) => l.id === i.supply_location_id)?.name || 'another station'}{i.empty_of ? ' · empty tanks: pickup list only (added by crew use, cleared by an Oxygen swap)' : ''}</div>}
                          {i.pack_note && <div className="muted small">{i.pack_note}</div>}
                          {i.aliases?.length > 0 && <div className="muted small">Also: {i.aliases.join(', ')}</div>}
                        </td>
                        <td className="actions">
                          <button type="button" className="btn btn-sm" onClick={() => openItem(i)}>Edit</button>
                          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setActive(i, !i.active)}>{i.active ? 'Deactivate' : 'Activate'}</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CategorySection>
        );
      })}
      </CategoryList>

      <Modal open={Boolean(catEdit)} onClose={() => setCatEdit(null)} title={catEdit?.id ? 'Rename category' : 'Add category'}
        actions={<>
          <button type="button" className="btn" onClick={() => setCatEdit(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !catEdit?.name.trim()} onClick={saveCategory}>Save</button>
        </>}>
        {catEdit && (
          <div className="stack">
            <label className="field"><span>Name</span>
              <input value={catEdit.name} maxLength={60} autoFocus onChange={(e) => setCatEdit({ ...catEdit, name: e.target.value })} />
            </label>
            {catEdit.id && <p className="muted small">Every item in this category moves with it.</p>}
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        )}
      </Modal>

      <Modal open={Boolean(catDelete)} onClose={() => setCatDelete(null)} title={`Delete ${catDelete?.name || 'category'}?`}
        actions={<>
          <button type="button" className="btn" onClick={() => setCatDelete(null)}>Cancel</button>
          <button type="button" className="btn btn-danger" disabled={busy || (catDelete?.count > 0 && !catDelete?.moveTo)} onClick={deleteCategory}>Delete</button>
        </>}>
        {catDelete && (
          <div className="stack">
            {catDelete.count > 0 ? (
              <label className="field"><span>Its {catDelete.count} item{catDelete.count === 1 ? '' : 's'} move to</span>
                <select value={catDelete.moveTo} onChange={(e) => setCatDelete({ ...catDelete, moveTo: e.target.value })}>
                  <option value="">Pick a category…</option>
                  {categories.filter((c) => c.id !== catDelete.id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
            ) : <p>This category is empty.</p>}
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        )}
      </Modal>

      <Modal open={Boolean(itemEdit)} onClose={() => setItemEdit(null)} title={itemEdit?.id ? 'Edit item' : 'Add item'}
        actions={<>
          {itemEdit?.id && <button type="button" className="btn btn-danger-ghost" disabled={busy} onClick={removeItem}>Remove</button>}
          <button type="button" className="btn" onClick={() => setItemEdit(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !itemEdit?.name.trim() || !itemEdit?.category_id} onClick={saveItem}>Save</button>
        </>}>
        {itemEdit && (
          <div className="stack">
            <label className="field"><span>Name</span>
              <input value={itemEdit.name} maxLength={120} autoFocus onChange={(e) => setItemEdit({ ...itemEdit, name: e.target.value })} />
            </label>
            <label className="field"><span>Category</span>
              <select value={itemEdit.category_id} onChange={(e) => setItemEdit({ ...itemEdit, category_id: e.target.value })}>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Counted in</span>
              <input list="unit-choices" value={itemEdit.unit} maxLength={20} onChange={(e) => setItemEdit({ ...itemEdit, unit: e.target.value })} />
              <datalist id="unit-choices">{UNIT_CHOICES.map((u) => <option key={u} value={u} />)}</datalist>
              <span className="muted small">"each" = count one by one. Pick "roll", "box"... when nobody counts what is inside: PAR, counts, restocks and crew entries for this item are then in {unitPlural(itemEdit.unit || 'each')}.</span>
            </label>
            {catalog.data?.supplyReady && <label className="field"><span>Restocked from</span>
              <select value={itemEdit.supply_location_id} onChange={(e) => setItemEdit({ ...itemEdit, supply_location_id: e.target.value })}>
                <option value="">Freehold (normal)</option>
                {(catalog.data.locations || []).filter((l) => l.type !== 'hub').map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              <span className="muted small">For oxygen tanks: Station 32. That station then receives deliveries of this item and Needs lists it in its own load list.</span>
            </label>}
            <label className="field"><span>Pack note <span className="muted small">(optional, e.g. "case of 50, box of 10")</span></span>
              <input value={itemEdit.pack_note} maxLength={120} onChange={(e) => setItemEdit({ ...itemEdit, pack_note: e.target.value })} />
            </label>
            {catalog.data?.aliasesReady && <label className="field"><span>Other names or codes <span className="muted small">(optional, comma between each: how invoices and receipts write it, e.g. a short name or a supplier code)</span></span>
              <input value={itemEdit.aliases} maxLength={600} onChange={(e) => setItemEdit({ ...itemEdit, aliases: e.target.value })} />
            </label>}
            <label className="check"><input type="checkbox" checked={itemEdit.tracks_expiry} onChange={(e) => setItemEdit({ ...itemEdit, tracks_expiry: e.target.checked })} /> <span>Track expiry dates</span></label>
            <label className="check"><input type="checkbox" checked={itemEdit.active} onChange={(e) => setItemEdit({ ...itemEdit, active: e.target.checked })} /> <span>Active (shown in the EMT log and counts)</span></label>
            {catalog.data?.hubOnlyReady && <label className="check"><input type="checkbox" checked={itemEdit.hub_only} onChange={(e) => setItemEdit({ ...itemEdit, hub_only: e.target.checked })} /> <span>Freehold only (counted at Freehold; crews and stations don't see it)</span></label>}
            <p className="muted small">PAR per station is set on the PAR page. Remove only works for items that were never logged; otherwise deactivate.</p>
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        )}
      </Modal>
    </div>
  );
}
