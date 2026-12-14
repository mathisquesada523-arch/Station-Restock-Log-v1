import { useMemo, useState } from 'react';
import { Pencil, Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { groupBy, matchesSearch } from '../../lib/usage.js';
import { defaultPar, parChanges } from '../../lib/par.js';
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
  const ready = overrides.data?.location === locId && !overrides.error;
  const saved = useMemo(() => Object.fromEntries((ready ? overrides.data.rows : []).map((o) => [o.item_id, o.par])), [ready, overrides.data]);

  const effective = (i) => saved[i.id] ?? defaultPar(i, loc);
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
    <div className="stack-lg">
      <PageHeader title="PAR levels" sub="The target stock for each item at each station. Needs = PAR minus what is on hand." />
      {base.error && <Notice kind="error">{base.error}</Notice>}

      <label className="field"><span>Stock location</span>
        <select value={locId} onChange={(e) => pick(e.target.value)} disabled={Boolean(editing)}>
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
              {loc.type === 'hub' ? 'Freehold has its own target. Enter a total or calculate it from boxes. Leave blank to use the combined station targets.' : `${loc.ambulance_count} ambulance${loc.ambulance_count === 1 ? '' : 's'}${loc.type === 'main' ? ' · main station' : ''}. Blank = default. 0 = not kept here.`}
            </span>
            {!editing ? (
              <button type="button" className="btn btn-primary" onClick={startEdit} disabled={!ready}><Pencil size={18} aria-hidden /> Edit targets</button>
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
          {loc.type !== 'hub' && !editing && (
            <section className="card stack-sm">
              <h2>PAR templates</h2>
              {templates.error ? <p className="muted small">Shared templates are unavailable on this database.</p> : <>
                <label className="field"><span>Saved template</span>
                  <select value={templateId} onChange={(event) => setTemplateId(event.target.value)}>
                    <option value="">Select a template</option>
                    {templates.data?.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                  </select>
                </label>
                <button type="button" className="btn" disabled={!ready || busy || !templateId} onClick={previewTemplate}>Preview for {loc.name}</button>
                <label className="field"><span>Save this station’s targets as</span>
                  <input maxLength={60} value={templateName} onChange={(event) => setTemplateName(event.target.value)} placeholder="e.g. 3 rigs" />
                </label>
                <button type="button" className="btn" disabled={!ready || busy || templates.loading || !templateName.trim()} onClick={saveTemplate}>Save template</button>
              </>}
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
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Item</th><th className="num">Default</th><th className="num">PAR here</th></tr></thead>
                  <tbody>
                    {list.map((i) => {
                      const def = defaultPar(i, loc);
                      const bad = invalid.includes(i.id);
                      return (
                        <tr key={i.id}>
                          <td>{i.name}{i.pack_note && <div className="muted small">{i.pack_note}</div>}</td>
                          <td className="num muted">{loc.type === 'hub' ? 'sum' : def || '—'}</td>
                          <td className="num">
                            {editing ? (
                              <><input className={`par-input${bad ? ' bad' : ''}`} inputMode="numeric" aria-label={`PAR for ${i.name}`}
                                placeholder={loc.type === 'hub' ? 'sum' : String(def ?? '')}
                                value={editing[i.id] ?? ''}
                                onChange={(e) => setEditing({ ...editing, [i.id]: e.target.value })} />
                              {loc.type === 'hub' && <button type="button" className="link-btn small par-box-action" onClick={() => setBoxItem(i)} aria-label={`Calculate target from boxes for ${i.name}`}>Use boxes</button>}</>
                            ) : saved[i.id] !== undefined ? (
                              <strong>{saved[i.id]}{saved[i.id] === 0 && <> <Badge>not kept</Badge></>}</strong>
                            ) : def ? <span>{def}</span> : <span className="muted" title="PAR not set">—</span>}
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
