import { useMemo, useState } from 'react';
import { Pencil, Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { groupBy, matchesSearch } from '../../lib/usage.js';
import { combinedStationPar, defaultPar, parChanges, parseParInput } from '../../lib/par.js';
import { Badge, Loading, Notice, PageHeader } from '../../components/ui.jsx';
import BoxCount from '../../components/BoxCount.jsx';

// Admin: PAR for every item at one station. View -> Edit -> Save.
// Blank = use the default rule (PAR per ambulance x ambulances, + buffer at a main).
// 0 = this station does not keep the item.
async function loadBase() {
  const [locations, categories, items] = await Promise.all([
    query((sb) => sb.from('locations').select('id, name, type, station_number, ambulance_count, sort_order, region:regions(name, sort_order)').eq('active', true).order('sort_order')),
    query((sb) => sb.from('categories').select('name, sort_order').order('sort_order')),
    query((sb) => sb.from('items').select('id, name, category, pack_note, par_per_ambulance, main_station_buffer, sort_order').eq('active', true).order('sort_order').order('name')),
  ]);
  const catSort = new Map(categories.map((c) => [c.name, c.sort_order]));
  items.sort((a, b) => (catSort.get(a.category) ?? 1e9) - (catSort.get(b.category) ?? 1e9) || a.sort_order - b.sort_order || a.name.localeCompare(b.name));
  return { locations, items };
}

export default function Par() {
  const base = useAsync(loadBase, 'par-base');
  const templates = useAsync(() => query((sb) => sb.from('par_templates').select('id, name, lines').order('name')), 'par-templates');
  const [templateName, setTemplateName] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [templateDraft, setTemplateDraft] = useState(null);
  const [templateSearch, setTemplateSearch] = useState('');
  const [templateError, setTemplateError] = useState(null);
  const [locId, setLocId] = useState('');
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
  const [boxItem, setBoxItem] = useState(null);

  const locations = useMemo(() => base.data?.locations || [], [base.data]);
  const items = useMemo(() => base.data?.items || [], [base.data]);
  const loc = locations.find((l) => l.id === locId);
  const hubDefaults = useAsync(async () => {
    if (loc?.type !== 'hub') return null;
    const stationIds = locations.filter((location) => location.type !== 'hub').map((location) => location.id);
    const rows = [];
    if (stationIds.length === 0) return { location: locId, totals: combinedStationPar(items, locations, rows) };
    for (let offset = 0; ; offset += 500) {
      const page = await query((sb) => sb.from('par_overrides').select('location_id, item_id, par')
        .in('location_id', stationIds).order('location_id').order('item_id').range(offset, offset + 499));
      rows.push(...page);
      if (page.length < 500) break;
    }
    return { location: locId, totals: combinedStationPar(items, locations, rows) };
  }, loc?.type === 'hub' ? locId : null);
  const ready = overrides.data?.location === locId && !overrides.error;
  const saved = useMemo(() => Object.fromEntries((ready ? overrides.data.rows : []).map((o) => [o.item_id, o.par])), [ready, overrides.data]);

  const fallback = (item) => loc?.type === 'hub'
    ? (hubDefaults.data?.location === locId && !hubDefaults.error ? hubDefaults.data.totals[item.id] : null)
    : defaultPar(item, loc);
  const effective = (i) => saved[i.id] ?? fallback(i);
  const isSet = (i) => saved[i.id] !== undefined || (effective(i) ?? 0) > 0;
  const shown = items.filter((i) => matchesSearch(i, search) && (!onlySet || isSet(i) || editing?.[i.id]));
  const grouped = groupBy(shown, (i) => i.category);
  const { lines, invalid } = editing ? parChanges(saved, editing) : { lines: [], invalid: [] };

  const pick = (id) => {
    setLocId(id);
    setEditing(null);
    setError(null);
    setMessage(null);
  };

  const startEdit = () => {
    setMessage(null);
    setError(null);
    setEditing(Object.fromEntries(items.map((i) => [i.id, saved[i.id] === undefined ? '' : String(saved[i.id])])));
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

  const previewTemplate = () => {
    const template = templates.data?.find((entry) => entry.id === templateId);
    if (!template) return;
    const targets = new Map(template.lines.map((line) => [line.item_id, line.par]));
    setEditing(Object.fromEntries(items.map((item) => [
      item.id, String(targets.get(item.id) ?? saved[item.id] ?? ''),
    ])));
    setMessage(`Review ${template.name} for ${loc.name}. Save to apply the changes.`);
    setError(null);
  };

  const selectedTemplate = templates.data?.find((entry) => entry.id === templateId);
  const editedTemplateLines = templateDraft ? Object.entries(templateDraft.targets).flatMap(([itemId, raw]) => {
    const value = parseParInput(raw);
    return value.value === null ? [] : [{ item_id: itemId, par: value.value }];
  }) : [];
  const invalidTemplate = templateDraft && Object.values(templateDraft.targets).some((raw) => !parseParInput(raw).ok);

  const updateTemplate = async () => {
    setBusy(true);
    setTemplateError(null);
    try {
      await rpc('admin_update_par_template', {
        p_id: templateDraft.id,
        p_name: templateDraft.name.trim(),
        p_lines: editedTemplateLines,
      });
      setTemplateDraft(null);
      templates.reload();
    } catch (err) {
      setTemplateError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('admin_set_par', { p_location_id: locId, p_lines: lines });
      setMessage(`Saved ${loc.name}: ${r.set} PAR value${r.set === 1 ? '' : 's'} set${r.cleared ? `, ${r.cleared} back to default` : ''}.`);
      setEditing(null);
      overrides.reload();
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
      <PageHeader title="Stock targets (PAR)" sub="Set how many of each supply a location should keep on hand." />
      {base.error && <Notice kind="error">{base.error}</Notice>}

      <section className="card stack-sm">
        <h2>Saved PAR templates</h2>
        {templates.loading && <Loading />}
        {templates.error && <p className="muted small">Shared templates are unavailable on this database. The PAR templates database update needs to be applied first.</p>}
        {templates.data?.length === 0 && <p className="muted small">No saved templates. Choose a station below and save its targets as a template.</p>}
        {templates.data?.length > 0 && <label className="field"><span>Template</span>
          <select value={templateId} disabled={Boolean(templateDraft) || Boolean(editing)} onChange={(event) => setTemplateId(event.target.value)}>
            <option value="">Select a template</option>
            {templates.data.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </label>}
        {selectedTemplate && !templateDraft && !editing && <div className="row-wrap">
          <button type="button" className="btn" onClick={() => {
            setTemplateError(null);
            setTemplateSearch('');
            setTemplateDraft({
              id: selectedTemplate.id,
              name: selectedTemplate.name,
              targets: Object.fromEntries(selectedTemplate.lines.map((line) => [line.item_id, String(line.par)])),
            });
          }}>Edit name and targets</button>
          <button type="button" className="btn btn-primary" disabled={!loc || !ready || busy} onClick={previewTemplate}>
            {loc ? `Preview for ${loc.name}` : 'Choose a destination below'}
          </button>
        </div>}
        {templateDraft && <>
          <label className="field"><span>Template name</span>
            <input maxLength={60} value={templateDraft.name} onChange={(event) => setTemplateDraft({ ...templateDraft, name: event.target.value })} />
          </label>
          <label className="field"><span>Find an item to edit or add</span>
            <input type="search" value={templateSearch} onChange={(event) => setTemplateSearch(event.target.value)} />
          </label>
          <p className="muted small">Blank leaves an item out of the template. Zero means the item is not kept.</p>
          <ul className="plain-list">
            {items.filter((item) => templateSearch ? matchesSearch(item, templateSearch) : item.id in templateDraft.targets)
              .map((item) => <li className="need-row" key={item.id}>
                <label htmlFor={`target-${item.id}`}>{item.name}</label>
                <input id={`target-${item.id}`} className="par-input" inputMode="numeric" value={templateDraft.targets[item.id] ?? ''}
                  onChange={(event) => setTemplateDraft({ ...templateDraft, targets: { ...templateDraft.targets, [item.id]: event.target.value } })} />
              </li>)}
          </ul>
          {invalidTemplate && <Notice kind="warn">Enter whole numbers from 0 to 100,000, or leave blank.</Notice>}
          {templateError && <Notice kind="error">{templateError}</Notice>}
          <div className="row-wrap">
            <button className="btn" type="button" disabled={busy} onClick={() => setTemplateDraft(null)}>Cancel</button>
            <button className="btn btn-primary" type="button" disabled={busy || invalidTemplate || !templateDraft.name.trim() || !editedTemplateLines.length}
              onClick={updateTemplate}>{busy ? 'Saving…' : 'Save template changes'}</button>
          </div>
        </>}
      </section>

      <label className="field"><span>Stock location</span>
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
              <button type="button" className="btn btn-primary" onClick={startEdit} disabled={!ready || Boolean(templateDraft) || busy}><Pencil size={18} aria-hidden /> Edit targets</button>
            ) : (
              <span className="row-wrap">
                <button type="button" className="btn" onClick={() => { setEditing(null); setError(null); }} disabled={busy}>Cancel</button>
                <button type="button" className="btn btn-primary" onClick={save} disabled={busy || lines.length === 0 || invalid.length > 0}>
                  {busy ? 'Saving…' : `Save${lines.length ? ` (${lines.length})` : ''}`}
                </button>
              </span>
            )}
          </div>
          {message && <Notice kind="ok">{message}</Notice>}
          {error && <Notice kind="error">{error}</Notice>}
          {invalid.length > 0 && <Notice kind="warn">PAR must be a whole number from 0 to 100000, or blank.</Notice>}
          {overrides.error && <Notice kind="error">{overrides.error}</Notice>}
          {loc.type === 'hub' && hubDefaults.error && <Notice kind="error">Could not load the combined station targets. {hubDefaults.error}</Notice>}
          {loc.type !== 'hub' && !editing && !templateDraft && !templates.error && (
            <section className="card stack-sm">
              <h2>Save a new template</h2>
                <label className="field"><span>Save this station’s targets as</span>
                  <input maxLength={60} value={templateName} onChange={(event) => setTemplateName(event.target.value)} placeholder="e.g. 3 rigs" />
                </label>
                <button type="button" className="btn" disabled={!ready || busy || templates.loading || !templateName.trim()} onClick={saveTemplate}>Save template</button>
            </section>
          )}

          <div className="search-row">
            <Search size={20} aria-hidden className="search-icon" />
            <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
          </div>
          <label className="check"><input type="checkbox" checked={onlySet} onChange={(e) => setOnlySet(e.target.checked)} /> <span>Only items with a PAR here</span></label>

          {[...grouped.entries()].map(([cat, list]) => (
            <section key={cat} className="stack-sm">
              <h2 className="section-title">{cat}</h2>
              <div className="table-wrap target-table">
                <table className="table">
                  <thead><tr><th>Item</th><th className="num">{loc.type === 'hub' ? 'All stations' : 'Default target'}</th><th className="num">{loc.type === 'hub' ? 'Freehold target' : 'Station target'}</th></tr></thead>
                  <tbody>
                    {list.map((i) => {
                      const def = fallback(i);
                      const bad = invalid.includes(i.id);
                      return (
                        <tr key={i.id}>
                          <td>{i.name}{i.pack_note && <div className="muted small">{i.pack_note}</div>}</td>
                          <td className="num muted">{def?.toLocaleString() ?? '—'}</td>
                          <td className="num">
                            {editing ? (
                              <><input className={`par-input${bad ? ' bad' : ''}`} inputMode="numeric" aria-label={`PAR for ${i.name}`}
                                placeholder={String(def ?? '')}
                                value={editing[i.id] ?? ''}
                                onChange={(e) => setEditing({ ...editing, [i.id]: e.target.value })} />
                              {loc.type === 'hub' && <button type="button" className="link-btn small par-box-action" onClick={() => setBoxItem(i)} aria-label={`Calculate target from boxes for ${i.name}`}>Use boxes</button>}</>
                            ) : saved[i.id] !== undefined ? (
                              <strong>{saved[i.id]}{saved[i.id] === 0 && <> <Badge>not kept</Badge></>}</strong>
                            ) : def != null ? <span>{def.toLocaleString()}</span> : <span className="muted">—</span>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </>
      )}
      {boxItem && <BoxCount name={boxItem.name} packNote={boxItem.pack_note} purpose="target"
        onClose={() => setBoxItem(null)} onApply={(total) => {
          setEditing((draft) => ({ ...draft, [boxItem.id]: String(total) }));
          setBoxItem(null);
        }} />}
    </div>
  );
}
