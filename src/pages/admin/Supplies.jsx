import PrintReport, { CategoryPicker, ReportPicker } from '../../components/PrintReport.jsx';
import SupplyPages from '../../components/SupplyPages.jsx';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowRight, ArrowUp, FolderInput, Gauge, ListOrdered, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useSort } from '../../lib/hooks.js';
import { sortRows } from '../../lib/sort.js';
import { matchesSearch } from '../../lib/usage.js';
import { Badge, CategoryList, CategorySection, EmptyState, Loading, Modal, Notice, PageHeader, SortTh, UnitNote } from '../../components/ui.jsx';
import { UNIT_CHOICES, bulkCountedAsEach, unitWord } from '../../lib/units.js';
import { askConfirm } from '../../lib/ask.js';

// Admin: the supplies list. Every page (EMT log, counts, needs, stock) reads it from
// the database, so a change here shows everywhere on the next load.
const ITEM_COLUMNS = 'id, name, category, pack_note, unit, tracks_expiry, active, sort_order, par_per_ambulance, main_station_buffer';

async function loadCatalog() {
  const loadItems = (extra = '') => query((sb) => sb.from('items').select(ITEM_COLUMNS + extra).order('sort_order').order('name'));
  const [categories, items, templates, locations] = await Promise.all([
    query((sb) => sb.from('categories').select('id, name, sort_order').order('sort_order').order('name')),
    loadItems(', hub_only, aliases, supply_location_id, empty_of, tank_size, units_per_box, pieces_per_unit, case_size')
      .catch(() => loadItems(', hub_only, aliases, supply_location_id, empty_of, tank_size, units_per_box, pieces_per_unit'))
      .catch(() => loadItems(', hub_only, aliases, supply_location_id, empty_of, tank_size')),
    query((sb) => sb.from('par_templates').select('name, lines')).catch(() => []),
    query((sb) => sb.from('locations').select('id, name, type, station_number').eq('active', true).order('station_number')).catch(() => []),
  ]);
  return { categories, locations, items, suggested: freeholdOnlySuggestions(templates) };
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

const BLANK_ITEM = { id: null, name: '', category_id: '', pack_note: '', unit: 'each', pieces_in_box: '', case_size: '', supply_location_id: '', tracks_expiry: false, active: true, hub_only: false, aliases: '', tank_size: '', empty_of: '', tank_role: '' };

export default function Supplies() {
  const catalog = useAsync(loadCatalog, 'catalog');
  const [search, setSearch] = useState('');
  // No header clicked = the admin's own order (Edit order). Item / Status headers sort on top of it.
  const { sort, onSort } = useSort();
  const [orderEdit, setOrderEdit] = useState(null); // { category, ids }
  const [showInactive, setShowInactive] = useState(false);
  const [bulkEach, setBulkEach] = useState(false);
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

  const bulkEachItems = items.filter((i) => (showInactive || i.active) && bulkCountedAsEach(i));
  const shown = items.filter((i) => (showInactive || i.active) && matchesSearch(i, search) && (!bulkEach || bulkCountedAsEach(i)));
  const searching = search.trim() !== '';
  const [review, setReview] = useState(null);
  const chosen = items.filter(i => selected.has(i.id));
  const conflict = itemEdit?.hub_only && itemEdit.supply_location_id;
  const blocked = review === 'Freehold only' && chosen.some(i => i.supply_location_id);
  const closeItem = () => { if (!busy) { setError(null); setItemEdit(null); } };
  const closeOrder = () => { if (!busy) { setError(null); setOrderEdit(null); } };
  const closeReview = () => { if (!busy) { setError(null); setReview(null); } };
  const confirmHide = name => askConfirm(`Deactivate ${name}? This hides it from crew logs and counts.`, 'Deactivate');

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
    if (items.some(i => i.id === it.id && i.active) && !it.active && !(await confirmHide(it.name))) return;
    const num = (v) => (v === '' || v == null ? null : Number(v));
    const units = num(it.pieces_in_box);
    const pieces = null;
    const caseSize = num(it.case_size);
    const unit = it.unit.trim().toLowerCase() || 'each';
    const saved = items.find((i) => i.id === it.id);
    const savedSize = (saved?.units_per_box || saved?.pieces_per_unit) ? (saved.units_per_box || 1) * (saved.pieces_per_unit || 1) : null;
    const packChanged = Boolean(it.id) && savedSize !== units;
    const payload = (packUnits, packPieces, nextUnit = unit) => ({
      id: it.id, name: it.name.trim(), category_id: it.category_id, pack_note: it.pack_note.trim(),
      unit: nextUnit, tracks_expiry: it.tracks_expiry,
      active: it.active, hub_only: it.hub_only,
      units_per_box: packUnits,
      pieces_per_unit: packPieces,
      case_size: caseSize,
      tank_size: it.tank_role ? it.tank_size || null : null,
      empty_of: it.tank_role === 'empty' ? it.empty_of || null : null,
    });
    const addingPack = Boolean(it.id) && num(saved?.units_per_box) == null && num(saved?.pieces_per_unit) == null && (units != null || pieces != null);
    if (addingPack && it.countBasis !== 'pieces' && it.countBasis !== 'boxes') {
      setError('Choose whether the current counts are single pieces or already boxes.');
      return;
    }
    const done = await run(async () => {
      const args = {
        p_item: payload(units, pieces),
        p_source: it.supply_location_id || null,
        p_aliases: aliasList,
      };
      if (!packChanged && unit === (saved?.unit || 'each')) {
        await rpc('admin_save_supply', args);
        return;
      }
      if (!it.id) {
        await rpc('admin_save_supply', args);
        return;
      }
      try {
        await rpc('admin_save_packed_supply', {
          ...args,
          p_current_numbers_are_pieces: it.countBasis === 'pieces',
        });
      } catch (err) {
        if (!/admin_save_packed_supply|Could not find the function|schema cache/i.test(err.message || '')) throw err;
        if (it.countBasis === 'pieces') {
          throw new Error('Saving counts that are already single pieces needs the new database update.', { cause: err });
        }
        await rpc('admin_save_supply', {
          ...args,
          p_item: payload(num(saved?.units_per_box), num(saved?.pieces_per_unit), unit),
        });
        if (packChanged) {
          await rpc('admin_convert_item_pack', { p_item_id: it.id, p_units_per_box: units, p_pieces_per_unit: pieces });
        }
        await rpc('admin_save_supply', args);
      }
    }, it.id ? `${it.name.trim()} saved.` : `${it.name.trim()} added.`);
    if (done) setItemEdit(null);
  };

  const removeItem = async () => {
    const it = itemEdit;
    if (!(await askConfirm(`Remove ${it.name} for good? This only works if it was never logged.`, 'Remove'))) return;
    const done = await run(() => rpc('admin_delete_item', { p_id: it.id }), `${it.name} removed.`);
    if (done) {
      setItemEdit(null);
      setSelected(prev => new Set([...prev].filter(id => id !== it.id)));
    }
  };

  const setActive = async (it, active) => (active || await confirmHide(it.name)) && run(() => rpc('admin_save_item', { p_item: { id: it.id, active } }),
    `${it.name} ${active ? 'is active again' : 'is hidden from every list'}.`);

  const moveSelected = async () => {
    const target = categories.find((c) => c.id === moveTo);
    const ids = chosen.map(i => i.id);
    const done = await run(() => rpc('admin_move_items', { p_item_ids: ids, p_category_id: moveTo }),
      `Moved ${ids.length} item${ids.length === 1 ? '' : 's'} to ${target?.name}.`);
    if (done) {
      setSelected(new Set());
      setMoveTo('');
      setReview(null);
    }
  };

  const setHubOnly = async (hubOnly) => {
    const ids = chosen.map(i => i.id);
    const done = await run(() => rpc('admin_set_items_hub_only', { p_item_ids: ids, p_hub_only: hubOnly }),
      hubOnly
        ? `${ids.length} item${ids.length === 1 ? ' is' : 's are'} now Freehold only: counted at Freehold, hidden from the crew log and stations.`
        : `${ids.length} item${ids.length === 1 ? ' is' : 's are'} back on the crew log and stations.`);
    if (done) { setSelected(new Set()); setReview(null); setMoveTo(''); }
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
  const countExample = (edit, basis) => {
    const sample = edit.exampleCount;
    if (!sample) return '';
    const size = Number(edit.pieces_in_box) || 1;
    const unit = unitWord(edit.unit, 2) || 'boxes';
    if (basis === 'pieces') {
      const boxes = size > 0 && sample.qty % size === 0 ? sample.qty / size : null;
      return ` ${sample.name}: ${sample.qty} stays ${sample.qty} pieces${boxes != null ? ` (${boxes} ${boxes === 1 ? unitWord(edit.unit, 1) : unit})` : ''}.`;
    }
    return ` ${sample.name}: ${sample.qty} becomes ${sample.qty * size} pieces (${sample.qty} ${sample.qty === 1 ? unitWord(edit.unit, 1) : unit}).`;
  };
  const openItem = (it, catName) => { setError(null); setItemEdit(it
    ? { id: it.id, name: it.name, category_id: catByName.get(it.category)?.id || '', pack_note: it.pack_note || '', unit: it.unit || 'each', pieces_in_box: (it.units_per_box || it.pieces_per_unit) ? String((it.units_per_box || 1) * (it.pieces_per_unit || 1)) : '', case_size: it.case_size ?? '', supply_location_id: it.supply_location_id || '', tracks_expiry: it.tracks_expiry, active: it.active, hub_only: Boolean(it.hub_only), aliases: (it.aliases || []).join(', '), tank_size: it.tank_size || '', empty_of: it.empty_of || '', tank_role: it.empty_of ? 'empty' : it.tank_size ? 'full' : '' }
    : { ...BLANK_ITEM, category_id: catByName.get(catName)?.id || categories[0]?.id || '' });
    if (it?.id) {
      const station = (catalog.data?.locations || []).find((l) => l.type !== 'hub');
      if (station) {
        rpc('stock_levels', { p_location: station.id }).then((rows) => {
          const row = (rows || []).find((r) => r.item_id === it.id);
          if (row) setItemEdit((cur) => (cur?.id === it.id ? { ...cur, exampleCount: { name: station.name, qty: row.on_hand } } : cur));
        }).catch(() => {});
      }
    }
  };

  if (catalog.loading && !catalog.data) return <Loading />;

  return (
    <div className="stack-lg">
      <PageHeader eyebrow="Admin" title="Supplies" sub="Items and categories, used on every screen.">
        <PrintReport title="Supplies" disabled={!items.length}>
          {props => <SupplyPrint {...props} catalog={items.filter(i => showInactive || i.active)} shown={shown} chosen={chosen} search={search} sort={sort} />}
        </PrintReport>
        <Link className="btn" to="/admin/supplies/par">
          <Gauge size={18} aria-hidden /> PAR <ArrowRight size={16} aria-hidden />
        </Link>
        <button type="button" className="btn" onClick={() => { setError(null); setCatEdit({ id: null, name: '' }); }}><Plus size={18} aria-hidden /> Category</button>
        <button type="button" className="btn btn-primary" onClick={() => openItem(null)}><Plus size={18} aria-hidden /> Item</button>
      </PageHeader>

      {catalog.error && <Notice kind="error">{catalog.error}</Notice>}
      {message && <Notice kind="ok">{message}</Notice>}
      {error && !itemEdit && !catEdit && !catDelete && !orderEdit && !review && <Notice kind="error">{error}</Notice>}

      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
      </div>
      <label className="check"><input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} /> <span>Show inactive items</span></label>
      <label className="check"><input type="checkbox" checked={bulkEach} onChange={(e) => setBulkEach(e.target.checked)} /> <span>Bulk items counted as each{bulkEachItems.length ? ` (${bulkEachItems.length})` : ''}</span></label>
      {bulkEach && bulkEachItems.length === 0 && <p className="muted small">No bulk items are still counted as each.</p>}
      {bulkEach && bulkEachItems.length > 0 && (
        <ul className="plain-list small bulk-each-list">
          {bulkEachItems.map((i) => (
            <li key={i.id} className="need-row">
              <span>{i.name} <span className="muted">· {i.category}</span></span>
              <button type="button" className="btn btn-sm" onClick={() => openItem(i)}>Edit</button>
            </li>
          ))}
        </ul>
      )}

      {selected.size > 0 && (
        <div className="card row-wrap" role="region" aria-label="Move selected items">
          <strong>{selected.size} selected</strong>
          <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Move to category" className="select-sm">
            <option value="">Move to…</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <button type="button" className="btn btn-primary btn-sm" disabled={!moveTo || busy} onClick={() => { setError(null); setReview('Move'); }}><FolderInput size={16} aria-hidden /> Move</button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setError(null); setReview('Freehold only'); }}>Freehold only</button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => { setError(null); setReview('Not Freehold only'); }}>Not Freehold only</button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setSelected(new Set()); setMoveTo(''); }}>Clear</button>
        </div>
      )}

      {!searching && suggestedLeft.length > 0 && selected.size === 0 && (
        <Notice kind="info" title={`${suggestedLeft.length} items look Freehold only`}>
          They have a target in your Freehold template but in no station template. Select them, check the list, untick any that crews do use, then press Freehold only.
          {' '}<button type="button" className="link-btn" onClick={() => setSelected(new Set(suggestedLeft))}>Select these {suggestedLeft.length}</button>
        </Notice>
      )}

      {searching && !shown.length && <p className="muted" role="status">{showInactive ? 'No items match. Try a different search.' : 'No items match. Try a different search or show inactive items.'}</p>}
      <CategoryList open={searching}>
      {categories.map((c) => {
        const all = items.filter((i) => i.category === c.name);
        const list = shown.filter((i) => i.category === c.name);
        if (searching && list.length === 0) return null;
        const title = searching ? <>{c.name} <span className="muted">({list.length})</span></> : c.name;
        return (
          <CategorySection key={c.id} title={title} group="supplies-category" open={searching} count={list.length}
            done={all.filter((i) => selected.has(i.id)).length} doneLabel="selected" actions={
              <span className="row-wrap">
                {all.length > 1 && <button type="button" className="btn btn-sm btn-ghost" disabled={Boolean(orderEdit)} onClick={() => { setError(null); setOrderEdit({ category: c.name, ids: all.map((i) => i.id) }); }}><ListOrdered size={16} aria-hidden /> Edit order</button>}
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => openItem(null, c.name)}><Plus size={16} aria-hidden /> Item</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setError(null); setCatEdit({ id: c.id, name: c.name }); }}><Pencil size={16} aria-hidden /> Rename</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setError(null); setCatDelete({ id: c.id, name: c.name, count: all.length, moveTo: '' }); }}><Trash2 size={16} aria-hidden /> Delete</button>
              </span>}>
            {list.length === 0 ? (
              <EmptyState title="No items here">{all.length && !showInactive ? 'Only inactive items. Tick "Show inactive items".' : 'Add one, or delete this category.'}</EmptyState>
            ) : (
              <SupplyPages key={JSON.stringify([search, showInactive, sort])} name={c.name} rows={sortRows(list, ITEM_SORT, sort)}>
                {page => <div className="table-wrap">
                  <table className="table">
                    <thead><tr><th aria-label="Select"></th><SortTh label="Item" sortKey="item" sort={sort} onSort={onSort} /><SortTh label="Status" sortKey="status" sort={sort} onSort={onSort} className="num" /></tr></thead>
                    <tbody>
                      {page.map((i) => (
                        <tr key={i.id} className={i.active ? '' : 'row-inactive'}>
                          <td><label className="cell-check"><input type="checkbox" checked={selected.has(i.id)} onChange={() => toggle(i.id)} aria-label={`Select ${i.name}`} /></label></td>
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
                </div>}
              </SupplyPages>
            )}
          </CategorySection>
        );
      })}
      </CategoryList>

      <Modal open={Boolean(orderEdit)} title={`Edit order: ${orderEdit?.category || ''}`} onClose={closeOrder}
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={closeOrder}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={saveOrder}>Save order</button>
        </>}>
        {orderEdit && <>
          <p className="muted small">Move items with the arrows. This sets the default order for this category, including inactive items.</p>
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
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy || n === 0} onClick={() => move(n - 1)} aria-label={`Move ${it?.name} up`}><ArrowUp size={16} aria-hidden /></button>
                <button type="button" className="btn btn-sm btn-ghost" disabled={busy || n === orderEdit.ids.length - 1} onClick={() => move(n + 1)} aria-label={`Move ${it?.name} down`}><ArrowDown size={16} aria-hidden /></button>
              </li>;
            })}
          </ol>
          {error && <Notice kind="error">{error}</Notice>}
        </>}
      </Modal>

      <Modal open={Boolean(review)} title="Review selected supplies" onClose={closeReview}
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={closeReview}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || blocked || !chosen.length}
            onClick={() => review === 'Move' ? moveSelected() : setHubOnly(review === 'Freehold only')}>Apply changes</button>
        </>}>
        <strong>{review === 'Move' ? `Move to ${categories.find(c => c.id === moveTo)?.name}` : review} ({chosen.length})</strong>
        {blocked && <Notice kind="error">Uncheck station-supplied items or edit their source to Freehold first.</Notice>}
        <div className="supply-review stack-sm">
          {chosen.map(i => <label key={i.id} className="check">
            <input type="checkbox" checked disabled={busy} onChange={() => toggle(i.id)} />
            <span>{i.name} <span className="muted small">{i.category}
              {i.supply_location_id && ` / from ${catalog.data.locations.find(l => l.id === i.supply_location_id)?.name || 'station'}`}
              {!shown.includes(i) && ' / hidden by filters'}</span></span>
          </label>)}
        </div>
        {error && <Notice kind="error">{error}</Notice>}
      </Modal>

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

      <Modal open={Boolean(itemEdit)} onClose={closeItem} title={itemEdit?.id ? 'Edit item' : 'Add item'}
        actions={<>
          {itemEdit?.id && <button type="button" className="btn btn-danger-ghost" disabled={busy} onClick={removeItem}>Remove</button>}
          <button type="button" className="btn" disabled={busy} onClick={closeItem}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || Boolean(conflict) || !itemEdit?.name.trim() || !itemEdit?.category_id} onClick={saveItem}>Save</button>
        </>}>
        {itemEdit && (
          <div className="stack">
            <label className="field"><span>Name</span>
              <input value={itemEdit.name} maxLength={120} autoFocus onChange={(e) => setItemEdit({ ...itemEdit, name: e.target.value })} />
            </label>
            <label className="field counted-in-field"><span>Stations count in</span>
              <input list="unit-choices" value={itemEdit.unit} maxLength={20} onChange={(e) => setItemEdit({ ...itemEdit, unit: e.target.value })} />
              <datalist id="unit-choices">{UNIT_CHOICES.map((u) => <option key={u} value={u} />)}</datalist>
              <span className="muted small">Stations count, log and restock in this unit. For bulk items pick box or roll.</span>
            </label>
            {String(itemEdit.unit || 'each').trim().toLowerCase() !== 'each' && (
              <label className="field"><span>Pieces in one {String(itemEdit.unit || 'box').trim().toLowerCase() || 'box'} <span className="muted small">(optional)</span></span>
                <input inputMode="numeric" value={itemEdit.pieces_in_box ?? ''} onChange={(e) => setItemEdit({ ...itemEdit, pieces_in_box: e.target.value.replace(/[^\d]/g, '') })} />
                <span className="muted small">Only when crews log single pieces. Leave blank to keep today’s counting.</span>
              </label>
            )}
            <label className="field"><span>Usually comes in a case of <span className="muted small">(optional)</span></span>
              <input inputMode="numeric" value={itemEdit.case_size ?? ''} onChange={(e) => setItemEdit({ ...itemEdit, case_size: e.target.value.replace(/[^\d]/g, '') })} />
              <span className="muted small">Station units in one case, such as 12 boxes or 50 each. Receive uses this as a starting number. It does not change stock.</span>
            </label>
            {itemEdit.id && !items.find((i) => i.id === itemEdit.id)?.units_per_box && !items.find((i) => i.id === itemEdit.id)?.pieces_per_unit
              && itemEdit.pieces_in_box && (
              <fieldset className="stack-sm">
                <legend>What do the current counts mean?</legend>
                <label className="check">
                  <input type="radio" name="count-basis" checked={itemEdit.countBasis === 'pieces'} onChange={() => setItemEdit({ ...itemEdit, countBasis: 'pieces' })} />
                  <span>Current counts are in single pieces (for example 200 pads).{countExample(itemEdit, 'pieces')}</span>
                </label>
                <label className="check">
                  <input type="radio" name="count-basis" checked={itemEdit.countBasis === 'boxes'} onChange={() => setItemEdit({ ...itemEdit, countBasis: 'boxes' })} />
                  <span>Current counts are already in boxes.{countExample(itemEdit, 'boxes')}</span>
                </label>
              </fieldset>
            )}
            <label className="field"><span>Category</span>
              <select value={itemEdit.category_id} onChange={(e) => setItemEdit({ ...itemEdit, category_id: e.target.value })}>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="field"><span>Restocked from</span>
              <select value={itemEdit.supply_location_id} onChange={(e) => setItemEdit({ ...itemEdit, supply_location_id: e.target.value })}>
                <option value="">Freehold (normal)</option>
                {(catalog.data.locations || []).filter((l) => l.type !== 'hub').map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
              <span className="muted small">For oxygen tanks: Station 32. That station then receives deliveries of this item and Needs lists it in its own load list.</span>
            </label>
            <label className="field"><span>Pack note <span className="muted small">(optional, e.g. "case of 50, box of 10")</span></span>
              <input value={itemEdit.pack_note} maxLength={120} onChange={(e) => setItemEdit({ ...itemEdit, pack_note: e.target.value })} />
            </label>
            <label className="field"><span>Other names or codes <span className="muted small">(optional, comma between each: how invoices and receipts write it, e.g. a short name or a supplier code)</span></span>
              <input value={itemEdit.aliases} maxLength={600} onChange={(e) => setItemEdit({ ...itemEdit, aliases: e.target.value })} />
            </label>
            {(categories.find((c) => c.id === itemEdit.category_id)?.name === 'Oxygen Tanks' || itemEdit.tank_size || itemEdit.empty_of) && (
              <div className="stack-sm">
                <strong className="small">Oxygen tank</strong>
                <label className="field"><span>This item is</span>
                  <select value={itemEdit.tank_role || ''} onChange={(e) => setItemEdit({ ...itemEdit, tank_role: e.target.value, empty_of: e.target.value === 'empty' ? itemEdit.empty_of : '' })}>
                    <option value="">Not a tank</option>
                    <option value="full">Full tank</option>
                    <option value="empty">Empty tank</option>
                  </select>
                </label>
                {itemEdit.tank_role && (
                  <label className="field"><span>Size</span>
                    <select value={itemEdit.tank_size || ''} onChange={(e) => setItemEdit({ ...itemEdit, tank_size: e.target.value })}>
                      <option value="">Pick a size</option>
                      <option value="D">D</option>
                      <option value="M">M</option>
                      <option value="E">E</option>
                    </select>
                  </label>
                )}
                {itemEdit.tank_role === 'empty' && (
                  <label className="field"><span>Empty twin of</span>
                    <select value={itemEdit.empty_of || ''} onChange={(e) => setItemEdit({ ...itemEdit, empty_of: e.target.value })}>
                      <option value="">Pick the full tank</option>
                      {items.filter((i) => i.tank_size === itemEdit.tank_size && !i.empty_of && i.id !== itemEdit.id).map((i) => (
                        <option key={i.id} value={i.id}>{i.name}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
            )}
            <label className="check"><input type="checkbox" checked={itemEdit.tracks_expiry} onChange={(e) => setItemEdit({ ...itemEdit, tracks_expiry: e.target.checked })} /> <span>Track expiry dates</span></label>
            <label className="check"><input type="checkbox" checked={itemEdit.active} onChange={(e) => setItemEdit({ ...itemEdit, active: e.target.checked })} /> <span>Active (shown in the EMT log and counts)</span></label>
            <label className="check"><input type="checkbox" checked={itemEdit.hub_only} onChange={(e) => setItemEdit({ ...itemEdit, hub_only: e.target.checked })} /> <span>Freehold only (counted at Freehold; crews and stations don't see it)</span></label>
            {conflict && <Notice kind="error">Choose Freehold under Restocked from or turn off Freehold only.</Notice>}
            <p className="muted small">PAR per station is set on the PAR page. Remove only works for items that were never logged; otherwise deactivate.</p>
            {error && <Notice kind="error">{error}</Notice>}
          </div>
        )}
      </Modal>
    </div>
  );
}

function SupplyPrint({ catalog, shown, chosen, search, sort, ...props }) {
  const [scope, setScope] = useState('catalog');
  const [picked, setPicked] = useState([]);
  const list = scope === 'selected' ? chosen : scope === 'matches' ? shown : catalog;
  const categories = [...new Set(list.map(i => i.category))].sort();
  const groups = categories.filter(c => !picked.length || picked.includes(c)).map(name => ({
    name,
    rows: sortRows(list.filter(i => i.category === name), ITEM_SORT, sort).map(i => [
      i.name + (i.active ? '' : ' (inactive)'), i.unit, i.pack_note, i.tracks_expiry ? 'Yes' : 'No',
    ]),
  }));
  const controls = <>
    {(chosen.length > 0 || search.trim()) && <label className="field">Print from
      <select value={scope} onChange={e => { setScope(e.target.value); setPicked([]); }}>
        <option value="catalog">Full catalog ({catalog.length})</option>
        {chosen.length > 0 && <option value="selected">Selected supplies ({chosen.length})</option>}
        {search.trim() && <option value="matches">Search results ({shown.length})</option>}
      </select>
    </label>}
    <CategoryPicker categories={categories} picked={picked} onChange={setPicked} />
  </>;
  return <ReportPicker {...props} controls={controls} reports={[{
    name: scope === 'selected' ? 'Selected supplies' : scope === 'matches' ? 'Matching supplies · ' + search.trim() : 'Supply catalog',
    roomy: true, columns: ['Supply', 'Unit', 'Pack', 'Track expiry'], groups, rows: groups.flatMap(g => g.rows),
  }]} />;
}
