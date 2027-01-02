import PrintReport from '../../components/PrintReport.jsx';
import { Link } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { Pencil, Plus, Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useSort } from '../../lib/hooks.js';
import { sortRows } from '../../lib/sort.js';
import { groupBy, matchesSearch, supplyGroups } from '../../lib/usage.js';
import { combinedStationPar, defaultPar, packedParChanges, parEditUnits, parHasLoosePieces, parStorePieces, parseParInput } from '../../lib/par.js';
import SupplyPages from '../../components/SupplyPages.jsx';
import { Modal, Badge, CategoryList, CategorySection, Loading, Notice, PageHeader, SortTh, UnitNote, EmptyState } from '../../components/ui.jsx';
import BoxCount from '../../components/BoxCount.jsx';
import { askConfirm } from '../../lib/ask.js';
import { countedAsEach, qtyLabel, unitWord } from '../../lib/units.js';
import { packCaption, packSize, stockLabel } from '../../lib/pack.js';

// Admin: PAR for every item at one station. View -> Edit -> Save.
// Named PAR templates: create from scratch (type down the item list) or from a station,
// edit, delete, and use one on a station (fills its targets; review, then Save).
// Blank = use the default rule (PAR per ambulance x ambulances, + buffer at a main).
// 0 = this station does not keep the item.
// Empty cylinders are a pickup record, not a stock target.
const loadItems = () => query(sb => sb.from('items')
  .select('id, name, category, pack_note, unit, units_per_box, pieces_per_unit, case_size, par_per_ambulance, main_station_buffer, sort_order, active, hub_only, supply_location_id')
  .is('empty_of', null).order('sort_order').order('name'))
  .catch(() => query(sb => sb.from('items')
    .select('id, name, category, pack_note, unit, units_per_box, pieces_per_unit, par_per_ambulance, main_station_buffer, sort_order, active, hub_only, supply_location_id')
    .is('empty_of', null).order('sort_order').order('name')))
  .catch(() => query(sb => sb.from('items')
    .select('id, name, category, pack_note, unit, par_per_ambulance, main_station_buffer, sort_order, active, hub_only, supply_location_id')
    .is('empty_of', null).order('sort_order').order('name')));

async function loadBase() {
  const [locations, categories, items, links] = await Promise.all([
    query((sb) => sb.from('locations').select('id, name, type, station_number, ambulance_count, sort_order, region:regions(name, sort_order)').eq('active', true).order('sort_order')),
    query((sb) => sb.from('categories').select('name, sort_order').order('sort_order')),
    loadItems(),
    // Which template each station follows (needs the Dec 18 database update; null until then).
    query((sb) => sb.from('locations').select('id, par_template_id').eq('active', true)),
  ]);
  const catSort = new Map(categories.map((c) => [c.name, c.sort_order]));
  items.sort((a, b) => (catSort.get(a.category) ?? 1e9) - (catSort.get(b.category) ?? 1e9) || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  const linkBy = links && Object.fromEntries(links.map((l) => [l.id, l.par_template_id]));
  return { locations: locations.map((l) => ({ ...l, par_template_id: linkBy?.[l.id] ?? null })), items, linksReady: Boolean(links) };
}

export default function Par() {
  const base = useAsync(loadBase, 'par-base');
  const templates = useAsync(() => query((sb) => sb.from('par_templates').select('id, name, lines').order('name')), 'par-templates');
  const [templateName, setTemplateName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [templateDraft, setTemplateDraft] = useState(null);
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateError, setTemplateError] = useState(null);
  const [templateMessage, setTemplateMessage] = useState(null);
  const [locId, setLocId] = useState('');
  const [review, setReview] = useState(false);
  const [pendingLink, setPendingLink] = useState(null); // template id picked with Use template, linked on Save
  const overrides = useAsync(
    async () => ({
      location: locId,
      rows: locId ? await query((sb) => sb.from('par_overrides').select('item_id, par').eq('location_id', locId)) : [],
    }),
    `par-${locId}`,
  );
  const [editing, setEditing] = useState(null); // { itemId: string } while editing
  const [search, setSearch] = useState('');
  const [onlySet, setOnlySet] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  const [boxItem, setBoxItem] = useState(null); // { item, into: 'station' | 'template' }
  const { sort, onSort } = useSort();
  const th = (label, key, className) => <SortTh label={label} sortKey={key} sort={sort} onSort={onSort} className={className} />;
  const num = (raw) => { const v = parseParInput(raw ?? ''); return v.ok ? v.value : null; };

  const locations = useMemo(() => base.data?.locations || [], [base.data]);
  const allItems = useMemo(() => base.data?.items || [], [base.data]);
  const loc = locations.find((l) => l.id === locId);
  const linksReady = Boolean(base.data?.linksReady);
  const templateById = useMemo(() => new Map((templates.data || []).map((t) => [t.id, t])), [templates.data]);
  const followers = (templateIdToFind) => locations.filter((l) => l.par_template_id === templateIdToFind);
  // A station's PAR list: active items, minus Freehold-only ones (Freehold sees those too).
  const items = useMemo(() => allItems.filter((i) => i.active && (loc?.type === 'hub' ? !i.supply_location_id : !i.hub_only)), [allItems, loc?.type]);
  const hubDefaults = useAsync(async () => {
    if (loc?.type !== 'hub') return null;
    const stationIds = locations.filter((location) => location.type !== 'hub').map((location) => location.id);
    const rows = [];
    if (stationIds.length === 0) return { location: locId, totals: combinedStationPar(items.filter((i) => !i.hub_only), locations, rows) };
    for (let offset = 0; ; offset += 500) {
      const page = await query((sb) => sb.from('par_overrides').select('location_id, item_id, par')
        .in('location_id', stationIds).order('location_id').order('item_id').range(offset, offset + 499));
      rows.push(...page);
      if (page.length < 500) break;
    }
    return { location: locId, totals: combinedStationPar(items.filter((i) => !i.hub_only), locations, rows) };
  }, loc?.type === 'hub' ? locId : null);
  const ready = overrides.data?.location === locId && !overrides.error;
  const saved = useMemo(() => Object.fromEntries((ready ? overrides.data.rows : []).map((o) => [o.item_id, o.par])), [ready, overrides.data]);

  const fallback = (item) => loc?.type === 'hub'
    ? (hubDefaults.data?.location === locId && !hubDefaults.error ? hubDefaults.data.totals[item.id] : null)
    : parStorePieces(defaultPar(item, loc), item);
  const effective = (i) => saved[i.id] ?? fallback(i);
  const editDefault = (item) => {
    const pieces = fallback(item);
    return pieces == null ? null : parEditUnits(pieces, item);
  };
  const isSet = (i) => saved[i.id] !== undefined || (effective(i) ?? 0) > 0;
  const shown = items.filter((i) => matchesSearch(i, search) && (!onlySet || isSet(i) || editing?.[i.id]));
  const grouped = supplyGroups(shown);
  const { lines, invalid } = editing ? packedParChanges(saved, editing, items) : { lines: [], invalid: [] };

  const linkChange = Boolean(linksReady && pendingLink && pendingLink !== loc?.par_template_id);
  const canSave = ready && (lines.length > 0 || linkChange) && !invalid.length;
  const changedTargets = !review ? [] : lines.map(line => {
    const item = items.find(i => i.id === line.item_id);
    return { item, before: effective(item), after: line.par == null ? fallback(item) : parStorePieces(line.par, item), reset: line.par === null };
  });

  const pick = (id) => {
    setLocId(id);
    setPendingLink(null);
    setEditing(null);
    setError(null);
    setMessage(null);
  };

  const startEdit = () => {
    setMessage(null);
    setError(null);
    setEditing(Object.fromEntries(items.map((i) => {
      if (saved[i.id] === undefined) return [i.id, ''];
      const pack = packSize(i);
      return [i.id, String(pack ? parEditUnits(saved[i.id], i) : saved[i.id])];
    })));
  };

  const saveTemplate = async () => {
    setBusy(true);
    setError(null);
    try {
      const id = await rpc('admin_save_par_template', { p_name: templateName.trim(), p_location_id: locId });
      setTemplateId(id);
      setMessage(`Saved template: ${templateName.trim()}.`);
      setTemplateName('');
      templates.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  // Use a template on the chosen station: its items get the template's targets, every
  // other item keeps what the station has now. Nothing is saved until Save.
  const previewTemplate = () => {
    const template = templates.data?.find((entry) => entry.id === templateId);
    if (!template) return;
    const targets = new Map(template.lines.map((line) => [line.item_id, line.par]));
    setEditing(Object.fromEntries(items.map((item) => [
      item.id, String(targets.get(item.id) ?? (saved[item.id] === undefined ? '' : parEditUnits(saved[item.id], item))),
    ])));
    const used = items.filter((item) => targets.has(item.id)).length;
    const missing = items.length - used;
    setPendingLink(used ? template.id : null);
    setMessage(`"${template.name}" filled in ${used} of the ${items.length} items at ${loc.name}.`
      + (missing ? ` ${missing} item${missing === 1 ? ' is' : 's are'} not in the template and keep${missing === 1 ? 's' : ''} ${missing === 1 ? 'its' : 'their'} current target (tick "Only items with a PAR here" off to find them).` : '')
      + ' Change any number you want, then review the changes.'
      + (linksReady && used ? ` After Save, ${loc.name} follows "${template.name}": editing that template later updates ${loc.name} too.` : ''));
    setError(null);
  };

  const openTemplate = (template) => {
    setTemplateError(null);
    setTemplateMessage(null);
    setTemplateSearch('');
    setMessage(null);
    setTemplateDraft(template
      ? { id: template.id, name: template.name, targets: Object.fromEntries(template.lines.map((line) => [line.item_id, String(line.par)])) }
      : { id: null, name: '', targets: {} });
  };

  const deleteTemplate = async (template) => {
    if (!(await askConfirm(`Delete the template "${template.name}"? Stations keep the targets they already have.`, 'Delete template'))) return;
    setBusy(true);
    setTemplateError(null);
    try {
      await rpc('admin_delete_par_template', { p_id: template.id });
      if (templateId === template.id) setTemplateId('');
      templates.reload();
    } catch (err) {
      setTemplateError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const editedTemplateLines = templateDraft ? Object.entries(templateDraft.targets).flatMap(([itemId, raw]) => {
    const value = parseParInput(raw);
    return value.value === null ? [] : [{ item_id: itemId, par: value.value }];
  }) : [];
  const originalTargets = new Map((templateById.get(templateDraft?.id)?.lines || []).map(l => [l.item_id, l.par]));
  const templateChanges = templateDraft?.naming ? allItems.flatMap(item => {
    const before = originalTargets.get(item.id);
    const after = num(templateDraft.targets[item.id]) ?? undefined;
    return before === after ? [] : [{ item, before, after }];
  }) : [];
  const invalidTemplate = templateDraft && Object.values(templateDraft.targets).some((raw) => !parseParInput(raw).ok);

  const updateTemplate = async () => {
    setBusy(true);
    setTemplateError(null);
    try {
      if (templateDraft.id) {
        await rpc('admin_update_par_template', {
          p_id: templateDraft.id,
          p_name: templateDraft.name.trim(),
          p_lines: editedTemplateLines,
        });
      } else {
        await rpc('admin_create_par_template', { p_name: templateDraft.name.trim(), p_lines: editedTemplateLines });
      }
      const using = templateDraft.id && linksReady ? followers(templateDraft.id) : [];
      setTemplateMessage(`Saved template "${templateDraft.name.trim()}".`
        + (using.length ? ` Changed items were updated at the ${using.length} station${using.length === 1 ? '' : 's'} that follow it: ${using.map((l) => l.name).join(', ')}.` : ''));
      setTemplateDraft(null);
      templates.reload();
      overrides.reload();
    } catch (err) {
      setTemplateError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!canSave || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('admin_save_par_changes', {
        p_location_id: locId, p_lines: lines, p_template_id: linkChange ? pendingLink : null,
      });
      let linked = '';
      if (linkChange) {
        linked = ` ${loc.name} now follows "${templateById.get(pendingLink)?.name}".`;
        base.reload();
      }
      setMessage(`Saved ${loc.name}: ${r.set} PAR value${r.set === 1 ? '' : 's'} set${r.cleared ? `, ${r.cleared} back to default` : ''}.${linked}`);
      setReview(false);
      setPendingLink(null);
      setEditing(null);
      overrides.setData((current) => {
        if (!current || current.location !== locId) return current;
        const next = new Map(current.rows.map((row) => [row.item_id, row]));
        for (const line of lines) {
          if (line.par == null) next.delete(line.item_id);
          else next.set(line.item_id, { item_id: line.item_id, par: parStorePieces(line.par, items.find((i) => i.id === line.item_id)) });
        }
        return { ...current, rows: [...next.values()] };
      });
      overrides.reload();
      if (loc?.type === 'hub') hubDefaults.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (base.loading && !base.data) return <Loading />;
  const byRegion = groupBy(locations, (l) => (l.type === 'hub' ? 'Hub' : l.region?.name || 'Other'));

  return (
    <div className="stack-lg operations-page">
      <p><Link className="back-link" to="/admin/supplies">← Supplies</Link></p>
      <PageHeader eyebrow="Admin" title="Stock targets (PAR)" sub="Set how many of each supply a location should keep on hand.">
        <PrintReport title="Stock targets (PAR)" disabled={!base.data || (!ready && !templates.data?.length)} reports={() => {
          const columns = ['Category', 'Supply', 'Unit', 'Pack', 'PAR'];
          const line = (i, par) => [i.category, i.name, i.unit, packCaption(i) || '', par];
          const reports = [];
          if (loc && ready && (loc.type !== 'hub' || (hubDefaults.data?.location === locId && !hubDefaults.error))) {
            reports.push({ name: loc.name + ' · Saved PAR', columns,
              note: [editing && 'Unsaved edits excluded.', search.trim(), onlySet && 'Only items with PAR'].filter(Boolean).join(' · '),
              rows: shown.filter(i => !onlySet || isSet(i)).map(i => line(i, isSet(i) ? stockLabel(effective(i), i) : 'Unset')) });
          }
          const sheets = (templates.data || []).map(t => {
            const targets = new Map(t.lines.map(l => [l.item_id, l.par]));
            return { heading: t.name, columns, rows: allItems.filter(i => targets.has(i.id)).map(i => line(i, qtyLabel(targets.get(i.id), i.unit))),
              note: 'Saved template · ' + (followers(t.id).map(l => l.name).join(', ') || 'No linked stations') };
          });
          if (sheets.length > 1) reports.push({ name: 'All saved templates', sheets });
          return reports.concat(sheets.map(s => ({ ...s, heading: null, name: 'Template · ' + s.heading }))).map(r => ({ ...r, categoryFirst: true }));
        }} />
      </PageHeader>
      {base.error && <Notice kind="error">{base.error}</Notice>}

      <section className="card stack-sm">
        <div className="card-head">
          <h2>Saved PAR templates</h2>
          {!templates.error && !templateDraft && (
            <button type="button" className="btn btn-primary" disabled={busy || Boolean(editing) || templates.loading} onClick={() => openTemplate(null)}>
              <Plus size={18} aria-hidden /> New template
            </button>
          )}
        </div>
        {templates.loading && <Loading />}
        {templates.error && <p className="muted small">Shared templates are unavailable on this database. The PAR templates database update needs to be applied first.</p>}
        {templates.data?.length === 0 && !templateDraft && <p className="muted small">No saved templates yet. Press New template, fill in the targets, then name it when you save.</p>}
        {templates.data?.length > 0 && !templateDraft && (
          <ul className="plain-list">
            {templates.data.map((entry) => (
              <li className="need-row" key={entry.id}>
                <span><strong>{entry.name}</strong> <span className="muted small">{entry.lines.length} item{entry.lines.length === 1 ? '' : 's'}
                  {linksReady && ` · ${followers(entry.id).length ? `used by ${followers(entry.id).map((l) => l.name.replace(/^Station /, '')).join(', ')}` : 'no station follows it'}`}</span></span>
                <span className="row-wrap">
                  <button type="button" className="btn btn-sm" disabled={busy || Boolean(editing)} onClick={() => openTemplate(entry)}>Edit</button>
                  <button type="button" className="btn btn-sm btn-ghost" disabled={busy || Boolean(editing)} onClick={() => deleteTemplate(entry)}>Delete</button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {!templateDraft && templateError && <Notice kind="error">{templateError}</Notice>}
        {!templateDraft && templateMessage && <Notice kind="ok">{templateMessage}</Notice>}
        {templateDraft && !templateDraft.naming && <>
          <p className="muted small">{templateDraft.id ? `Editing "${templateDraft.name}". ` : ''}Type a target next to each item. Blank leaves the item out of the template. 0 means the item is not kept. Includes inactive and Freehold-only supplies. Empty tanks are pickup only. {editedTemplateLines.length} item{editedTemplateLines.length === 1 ? '' : 's'} filled in.</p>
          <div className="search-row">
            <Search size={20} aria-hidden className="search-icon" />
            <input type="search" className="search" placeholder="Search items" value={templateSearch}
              onChange={(event) => setTemplateSearch(event.target.value)} aria-label="Search template items" />
          </div>
          <CategoryList open={Boolean(templateSearch.trim())}>
          {supplyGroups(allItems.filter((item) => matchesSearch(item, templateSearch))).map(([cat, list]) => (
            <CategorySection key={cat} title={cat} group="template-category" open={Boolean(templateSearch.trim())} count={list.length}
              done={list.filter((i) => (templateDraft.targets[i.id] ?? '') !== '').length} doneLabel="filled">
              <SupplyPages key={JSON.stringify([templateSearch, sort])} name={cat} rows={sortRows(list, { item: (i) => i.name, target: (i) => num(templateDraft.targets[i.id]) }, sort)}>
                {page => <div className="table-wrap target-table">
                  <table className="table">
                    <thead><tr>{th('Item', 'item')}{th('Target', 'target', 'num')}</tr></thead>
                    <tbody>
                      {page.map((item) => (
                        <tr key={item.id} className={item.active ? '' : 'row-inactive'}>
                          <td>{item.name}<UnitNote unit={item.unit} /><PackNote note={packCaption(item)} />{!item.active && <> <Badge title="Switched off in Supplies. The target is kept in the template.">inactive</Badge></>}{item.hub_only && <> <Badge>Freehold only</Badge></>}</td>
                          <td className="num">
                            <input className={`par-input${parseParInput(templateDraft.targets[item.id] ?? '').ok ? '' : ' bad'}`} inputMode="numeric"
                              aria-label={`Target for ${item.name}`} value={templateDraft.targets[item.id] ?? ''}
                              onChange={(event) => setTemplateDraft({ ...templateDraft, targets: { ...templateDraft.targets, [item.id]: event.target.value } })} />
                            {!countedAsEach(item.unit) && <span className="qty-unit">{unitWord(item.unit, Number(templateDraft.targets[item.id]) || 1)}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>}
              </SupplyPages>
            </CategorySection>
          ))}
          </CategoryList>
          {invalidTemplate && <Notice kind="warn">Enter whole numbers from 0 to 100,000, or leave blank.</Notice>}
          <div className="row-wrap">
            <button className="btn" type="button" disabled={busy} onClick={() => setTemplateDraft(null)}>Cancel</button>
            <button className="btn btn-primary" type="button" disabled={busy || invalidTemplate || !editedTemplateLines.length}
              onClick={() => { setTemplateError(null); setTemplateDraft({ ...templateDraft, naming: true }); }}>
              Save template ({editedTemplateLines.length})
            </button>
          </div>
        </>}
        {templateDraft?.naming && (
          <form className="stack-sm" onSubmit={(event) => { event.preventDefault(); updateTemplate(); }}>
            <label className="field"><span>Name this template</span>
              <input maxLength={60} required autoFocus value={templateDraft.name}
                onChange={(event) => setTemplateDraft({ ...templateDraft, name: event.target.value })} />
            </label>
            <p className="muted small">{editedTemplateLines.length} item{editedTemplateLines.length === 1 ? '' : 's'} in this template.</p>
            <div className="supply-review stack-sm">
              {templateChanges.map(({ item, before, after }) => (
                <div key={item.id}>{item.name}: {before == null ? 'Unset' : qtyLabel(before, item.unit)} &rarr; {after == null ? 'Remove target' : qtyLabel(after, item.unit)}</div>
              ))}
            </div>
            {templateDraft.id && followers(templateDraft.id).length > 0 && (
              <p>Changes also apply to eligible items at {followers(templateDraft.id).map(l => l.name).join(', ')}.</p>
            )}
            {templateError && <Notice kind="error">{templateError}</Notice>}
            <div className="row-wrap">
              <button className="btn" type="button" disabled={busy} onClick={() => setTemplateDraft({ ...templateDraft, naming: false })}>Back to the list</button>
              <button className="btn btn-primary" type="submit" disabled={busy || !templateDraft.name.trim()}>{busy ? 'Saving…' : 'Save template'}</button>
            </div>
          </form>
        )}
      </section>

      <label className="field field-narrow"><span>Stock location</span>
        <select value={locId} onChange={(e) => pick(e.target.value)} disabled={Boolean(editing) || Boolean(templateDraft) || busy}>
          <option value="">Pick a station…</option>
          {[...byRegion.entries()].map(([region, list]) => (
            <optgroup key={region} label={region}>
              {list.map((l) => <option key={l.id} value={l.id}>{l.name}{l.type === 'main' ? ' (main)' : ''}</option>)}
            </optgroup>
          ))}
        </select>
      </label>

      {loc && (
        <>
          <div className="card-head">
            <span className="muted small">
              {loc.type === 'hub' ? 'Freehold uses the total of all station targets unless you enter a separate Freehold target.' : `${loc.ambulance_count} ambulance${loc.ambulance_count === 1 ? '' : 's'}${loc.type === 'main' ? ' · main station' : ''}. Blank uses the default. Enter 0 for an item this station does not keep.`}
            </span>
            {!editing ? (
              <button type="button" className="btn btn-primary" onClick={startEdit} disabled={!ready || Boolean(templateDraft) || busy}><Pencil size={18} aria-hidden /> Edit PAR levels</button>
            ) : (
              <span className="row-wrap">
                <button type="button" className="btn" onClick={() => { setEditing(null); setPendingLink(null); setError(null); setMessage(null); }} disabled={busy}>Cancel</button>
                <button type="button" className="btn btn-primary" onClick={() => { setReview(true); setError(null); }} disabled={busy || !canSave}>
                  {lines.length ? `Review changes (${lines.length})` : linkChange ? 'Review link' : 'Review changes'}
                </button>
              </span>
            )}
          </div>
          {linksReady && !templateDraft && (
            <p className="small">
              {loc.par_template_id && templateById.get(loc.par_template_id)
                ? <>Follows template <strong>{templateById.get(loc.par_template_id).name}</strong>. Editing that template updates {loc.name} too (only the items you change in it).{' '}
                  {!editing && <button type="button" className="link-btn" disabled={busy} onClick={async () => {
                    if (!(await askConfirm(`Stop ${loc.name} following "${templateById.get(loc.par_template_id).name}"? Its PAR numbers stay as they are.`, 'Stop following'))) return;
                    setBusy(true);
                    try { await rpc('admin_link_par_template', { p_location_id: locId, p_template_id: null }); base.reload(); }
                    catch (err) { setError(err.message); } finally { setBusy(false); }
                  }}>Stop following</button>}</>
                : <span className="muted">Does not follow a template. Use a template below and Save to link it.</span>}
            </p>
          )}
          {!editing && !templateDraft && templates.data?.length > 0 && (
            <div className="row-wrap">
              <label className="field"><span>Or use a saved template on {loc.name}</span>
                <select value={templateId} onChange={(event) => setTemplateId(event.target.value)} disabled={busy}>
                  <option value="">Pick a template…</option>
                  {templates.data.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </select>
              </label>
              <button type="button" className="btn" disabled={!templateId || !ready || busy} onClick={previewTemplate}>Use template</button>
            </div>
          )}
          {message && <Notice kind="ok">{message}</Notice>}
          {error && <Notice kind="error">{error}</Notice>}
          {invalid.length > 0 && <Notice kind="warn">PAR must be a whole number from 0 to 100000, or blank.</Notice>}
          {overrides.error && <Notice kind="error">{overrides.error}</Notice>}
          {loc.type === 'hub' && hubDefaults.error && <Notice kind="error">Could not load the combined station targets. {hubDefaults.error}</Notice>}
          {loc.type !== 'hub' && !editing && !templateDraft && !templates.error && (
            <section className="card stack-sm">
              <h2>Save this station as a template</h2>
                <label className="field"><span>Template name</span>
                  <input maxLength={60} value={templateName} onChange={(event) => setTemplateName(event.target.value)} />
                </label>
                <button type="button" className="btn" disabled={!ready || busy || templates.loading || !templateName.trim()} onClick={saveTemplate}>Save template</button>
            </section>
          )}

          <div className="search-row">
            <Search size={20} aria-hidden className="search-icon" />
            <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
          </div>
          <label className="check"><input type="checkbox" checked={onlySet} onChange={(e) => setOnlySet(e.target.checked)} /> <span>Only items with a PAR here</span></label>

          <CategoryList open={Boolean(search.trim())}>
          {grouped.map(([cat, list]) => (
            <CategorySection key={cat} title={cat} group="par-category" open={Boolean(search.trim())} count={list.length}
              done={editing ? list.filter((i) => lines.some((l) => l.item_id === i.id) || invalid.includes(i.id)).length : 0} doneLabel="changed">
              <SupplyPages key={JSON.stringify([locId, search, onlySet, sort])} name={cat} rows={sortRows(list, {
                      item: (i) => i.name,
                      default: (i) => fallback(i),
                      target: (i) => (editing ? num(editing[i.id]) : effective(i)),
                    }, sort)}>
                {page => <div className="table-wrap target-table">
                  <table className="table">
                    <thead><tr>{th('Item', 'item')}{th(loc.type === 'hub' ? 'All stations' : 'Default target', 'default', 'num')}{th(loc.type === 'hub' ? 'Freehold target' : 'Station target', 'target', 'num')}</tr></thead>
                    <tbody>
                      {page.map((i) => {
                        const def = fallback(i);
                        const bad = invalid.includes(i.id);
                        return (
                          <tr key={i.id}>
                            <td>{i.name}<UnitNote unit={i.unit} /><PackNote note={packCaption(i)} /></td>
                            <td className="num muted">{def == null ? '—' : stockLabel(def, i)}</td>
                            <td className="num">
                              {editing ? (
                                <><input className={`par-input${bad ? ' bad' : ''}`} inputMode="numeric" aria-label={`PAR for ${i.name}`}
                                  placeholder={String(editDefault(i) ?? '')}
                                  value={editing[i.id] ?? ''}
                                  onChange={(e) => setEditing({ ...editing, [i.id]: e.target.value })} />
                                {!countedAsEach(i.unit) && <span className="qty-unit">{unitWord(i.unit, Number(editing[i.id]) || 1)}</span>}
                                {parHasLoosePieces(saved[i.id], i) && <div className="muted small">Saved target is {stockLabel(saved[i.id], i)}. Saving a whole {unitWord(i.unit, 1) || 'box'} count replaces it.</div>}
                                {loc.type === 'hub' && <button type="button" className="link-btn small par-box-action" onClick={() => setBoxItem({ item: i, into: 'station' })} aria-label={`Calculate target from boxes for ${i.name}`}>Use boxes</button>}</>
                              ) : saved[i.id] !== undefined ? (
                                <strong>{stockLabel(saved[i.id], i)}{saved[i.id] === 0 && <> <Badge>not kept</Badge></>}</strong>
                              ) : def != null ? <span>{stockLabel(def, i)}</span> : <span className="muted">—</span>}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>}
              </SupplyPages>
            </CategorySection>
          ))}
          </CategoryList>
          {shown.length === 0 && search.trim() && <EmptyState title="No items match">Nothing matches "{search.trim()}". Check the spelling or try another word.</EmptyState>}
        </>
      )}
      <Modal open={review} title={`Review PAR for ${loc?.name || ''}`} onClose={() => { if (!busy) setReview(false); }}
        actions={<>
          <button type="button" className="btn" disabled={busy} onClick={() => setReview(false)}>Back to editing</button>
          <button type="button" className="btn btn-primary" disabled={busy || !canSave} onClick={save}>
            {busy ? 'Saving...' : lines.length ? 'Save changes' : 'Link template'}
          </button>
        </>}>
        {linkChange && <p>Follow <strong>{templateById.get(pendingLink)?.name}</strong>. Future edits to this template will update this location.</p>}
        {!lines.length ? <p>No quantities will change.</p> : <>
          <p>All {lines.length} changes, including items on other pages or hidden by filters.</p>
          <ul className="supply-review stack-sm">
            {changedTargets.map(({ item, before, after, reset }) => (
              <li key={item.id}><strong>{item.name}</strong> {before == null ? 'Unset' : stockLabel(before, item)} &rarr; {after == null ? 'Unset' : stockLabel(after, item)}{reset ? ' (default)' : ''}</li>
            ))}
          </ul>
        </>}
        {error && <Notice kind="error">{error}</Notice>}
      </Modal>
      {boxItem && <BoxCount name={boxItem.item.name} packNote={packCaption(boxItem.item)} unit={boxItem.item.unit} purpose="target"
        onClose={() => setBoxItem(null)} onApply={(total) => {
          if (boxItem.into === 'template') {
            setTemplateDraft((draft) => ({ ...draft, targets: { ...draft.targets, [boxItem.item.id]: String(total) } }));
          } else {
            setEditing((draft) => ({ ...draft, [boxItem.item.id]: String(total) }));
          }
          setBoxItem(null);
        }} />}
    </div>
  );
}

// Box/unit note under the item name ("box of 10"), so PAR is set in the right unit.
function PackNote({ note }) {
  return note ? <div className="muted small pack-note">{note}</div> : null;
}
