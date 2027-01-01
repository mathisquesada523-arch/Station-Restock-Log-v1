import PrintReport from '../../components/PrintReport.jsx';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronDown, Search } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { useAuth } from '../../auth/context.js';
import { hydroStatus, BOTTLE_STATUS, BOTTLE_TYPE, BOTTLE_SIZES, BOTTLE_SIZE_LABEL, bottleSummary, bottleType, filterBottles, bottleWhere, bottleNumber, parseBottleRange, inferAddBottleSize } from '../../lib/bottles.js';
import { askConfirm } from '../../lib/ask.js';
import { fleetTime } from '../../lib/vpm.js';
import { formatDate, formatDateTime } from '../../lib/time.js';
import { Modal, EmptyState, Loading, Notice, PageHeader, RefreshButton, Stat } from '../../components/ui.jsx';

const KIND = { seen: 'Marked seen', move: 'Moved', crew: 'Crew log', vendor_out: 'Out for fill', vendor_back: 'Back from vendor', mog_fill: 'MOG fill', rename: 'Number changed' };
const titles = { number: 'Bottle', type: 'Type', status: 'Status', where: 'Where', changed: 'Last changed' };

const hydroLabels = { expired: 'Expired', today: 'Due today', soon: 'Due within 60 days', current: 'Current', missing: 'Dates missing' };
const todayInNJ = () => fleetTime().slice(0,10);
const displayDate = value => value ? formatDate(value + 'T12:00:00Z') : 'Not set';
const bottleReport = (name, list, today) => ({
  name, columns: ['Bottle','Type','Status','Location','Last test','Due','Hydro status'],
  rows: list.map(b => [b.number, bottleType(b), BOTTLE_STATUS[b.status], bottleWhere(b),
    displayDate(b.hydro_last), displayDate(b.hydro_due), hydroLabels[hydroStatus(b.hydro_due, today)]]),
});

// Every oxygen bottle by number: where it is, full or empty, and its history.
export default function OxygenBottles() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const station = params.get('station') || '';
  const bottles = useAsync(() => Promise.all([
    rpc('oxygen_bottles'), rpc('location_summary'),
  ]), 'oxygen-bottles');
  const [filters, setFilters] = useState({});
  const [column, setColumn] = useState(null);
  const [sort, setSort] = useState(null);
  const [search, setSearch] = useState('');
  const all = useMemo(() => bottles.data?.[0] || [], [bottles.data]);
  const summary = useMemo(() => bottleSummary(all, bottles.data?.[1]), [all, bottles.data]);
  const options = {
    number: BOTTLE_SIZES.map((size) => [size, BOTTLE_SIZE_LABEL[size]]),
    type: Object.entries(BOTTLE_TYPE),
    status: Object.entries(BOTTLE_STATUS),
    where: [
      ...summary.rows.map(r => [r.location_id, r.name]),
      ...['truck', 'vendor', 'unknown'].map(key => [key, BOTTLE_STATUS[key]]),
    ],
    changed: [['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['never', 'Never changed']],
  };
  const active = { ...filters, where: station || params.get('where') || '' };
  const activeKeys = Object.keys(titles).filter(key => key !== 'number' && active[key]);
  const [hydro, setHydro] = useState('');
  const [picks, setPicks] = useState([]);
  const picked = all.filter(b => picks.includes(b.id));
  const togglePick = id => setPicks(ids => ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]);
  const [today, setToday] = useState(todayInNJ);
  useEffect(() => {
    const id = setInterval(() => setToday(todayInNJ()), 60000);
    return () => clearInterval(id);
  }, []);
  const scoped = filterBottles(all, active, search, sort);
  const counts = {};
  for (const b of scoped) {
    const key = hydroStatus(b.hydro_due, today);
    counts[key] = (counts[key] || 0) + 1;
  }
  const shown = hydro ? scoped.filter(b => hydroStatus(b.hydro_due, today) === hydro) : scoped;
  const choose = (key, value) => {
    if (key === 'where') {
      const other = ['truck', 'vendor', 'unknown'].includes(value);
      setParams(value ? { [other ? 'where' : 'station']: value } : {});
    } else {
      setFilters({ ...filters, [key]: value });
    }
    setColumn(null);
  };
  const order = (direction) => {
    setSort(direction ? { column, direction } : null);
    setColumn(null);
  };
  const write = can('walkthrough.write');
  const q = station ? `&station=${station}` : '';

  if (bottles.loading && !bottles.data) return <Loading />;
  if (bottles.error && !bottles.data) return <Notice kind="error">{bottles.error}</Notice>;

  return (
    <div className="stack">
      <PageHeader eyebrow="Oxygen" title="Oxygen bottles"
        sub="Every bottle by number: mark, move, vendor swap, MOG fill.">
        <RefreshButton source={bottles} />
        <PrintReport title="Oxygen bottles" disabled={!all.length} reports={() => {
          const statusOf = b => hydroStatus(b.hydro_due, today);
          const report = (name, list) => bottleReport(name, list, today);
          const labels = Object.keys(active).map(k => options[k]?.find(([v]) => v === active[k])?.[1]);
          return [
            ...(picked.length ? [report('Selected bottles', picked)] : []),
            { ...report('Current list', shown), note: [...labels, hydroLabels[hydro], search].filter(Boolean).join(' · ') },
            report('All bottles', all),
            { name: 'By station', columns: ['Station','D full','D empty','M full','M empty','E full','E empty'],
              rows: summary.rows.map(r => [r.name, r.D.full, r.D.empty, r.M.full, r.M.empty, r.E.full, r.E.empty]) },
            report('Assigned bottles by station', all.filter(b => ['full','empty'].includes(b.status))
              .sort((a,b) => (bottleWhere(a) || '').localeCompare(bottleWhere(b) || '', 'en', { numeric: true }))),
            ...Object.entries(hydroLabels).map(([key, label]) => report(key === 'soon' ? 'Due soon · 60 days' : label,
              all.filter(b => statusOf(b) === key).sort((a,b) => (a.hydro_due || '').localeCompare(b.hydro_due || '')))),
            ...summary.rows.map(r => report(r.name, all.filter(b => b.location_id === r.location_id && ['full','empty'].includes(b.status)))),
          ];
        }} />
      </PageHeader>

      {(write || can('admin.manage')) && (
        <OxygenActions write={write} admin={can('admin.manage')} q={q} onSaved={bottles.reload} />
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

      <div className="row-wrap" role="group" aria-label="Hydrostatic test filters">
        <strong className="small">Hydrostatic tests</strong>
        {Object.entries(hydroLabels).map(([key,label]) => (counts[key] || hydro === key) ?
          <button type="button" key={key} className={'chip' + (hydro === key ? ' on' : '')}
            aria-pressed={hydro === key} onClick={() => setHydro(hydro === key ? '' : key)}>
            {label} · {counts[key] || 0}{hydro === key && ' ×'}
          </button> : null)}
      </div>

      {summary.rows.length > 0 && (
        <details className="card stop-drop oxygen-stations" aria-label="Bottles by station">
          <summary className="stop-summary">
            By station
            <span className="small muted">{summary.rows.length} {summary.rows.length === 1 ? 'station' : 'stations'}</span>
          </summary>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Station</th><th>D full</th><th>D empty</th><th>M full</th><th>M empty</th><th>E full</th><th>E empty</th></tr></thead>
              <tbody>
                {summary.rows.map((r) => (
                  <tr key={r.location_id}>
                    <td><button type="button" className="link-btn" onClick={() => setParams(station === r.location_id ? {} : { station: r.location_id })}>{r.name}</button></td>
                    <td>{r.D.full || 0}</td><td>{r.D.empty || 0}</td><td>{r.M.full || 0}</td><td>{r.M.empty || 0}</td><td>{r.E.full || 0}</td><td>{r.E.empty || 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <section className="stack-sm" aria-label="Bottle list">
        <div className="bottle-tools">
          <label className="search-row">
            <Search className="search-icon" size={18} aria-hidden />
            <input type="search" className="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search bottle number" aria-label="Find a bottle number" inputMode="text" />
          </label>
          <div className="segmented" role="group" aria-label="Bottle size">
            {[['', 'All'], ...options.number].map(([value, label]) => (
              <button key={value} type="button" className={(active.number || '') === value ? 'seg on' : 'seg'}
                aria-pressed={(active.number || '') === value} onClick={() => choose('number', value)}>{label}</button>
            ))}
          </div>
        </div>
        {activeKeys.length > 0 && (
          <div className="row-wrap">
            {activeKeys.map(key => {
              const label = options[key].find(([value]) => value === active[key])?.[1] || 'Selected station';
              return <button key={key} className="chip on" type="button" onClick={() => choose(key, '')}
                aria-label={`Clear ${titles[key]} filter, ${label}`}>{titles[key]} · {label} ×</button>;
            })}
          </div>
        )}
        <div className="row-wrap">
          <span className="small">Selected for print · {picked.length}</span>
          {picked.length > 0 && <>
            <PrintReport title="Oxygen bottles" label="Print selected" reports={() => [bottleReport('Selected bottles', picked, today)]} />
            <button type="button" className="link-btn" onClick={() => setPicks([])}>Clear selection</button>
          </>}
        </div>
        <BottleList picks={picks} togglePick={togglePick} today={today} key={JSON.stringify([active, search, sort, hydro])} shown={shown} active={active} sort={sort} onFilter={setColumn}
          admin={can('admin.manage')} onSaved={bottles.reload} />
        <Modal open={!!column} title={titles[column]} onClose={() => setColumn(null)}
          actions={<button type="button" className="btn" onClick={() => setColumn(null)}>Close</button>}>
          {column && <div className="stack">
            <div className="row-wrap">
              {[1, -1].map(direction => (
                <button key={direction} type="button" className="btn btn-sm" onClick={() => order(direction)}
                  aria-pressed={sort?.column === column && sort.direction === direction}>
                  {column === 'changed' ? (direction === 1 ? 'Oldest first' : 'Newest first') : (direction === 1 ? 'A–Z' : 'Z–A')}
                </button>
              ))}
              {sort?.column === column && <button type="button" className="link-btn" onClick={() => order(null)}>Clear sort</button>}
            </div>
            <label className="field">Filter by {titles[column].toLowerCase()}
              <select value={active[column] || ''} onChange={e => choose(column, e.target.value)}>
                <option value="">All</option>
                {options[column].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>}
        </Modal>
      </section>
    </div>
  );
}

const PAGE_SIZE = 15;

function BottleList({ picks, togglePick, today, shown, active, sort, onFilter, admin, onSaved }) {
  const [open, setOpen] = useState(null);
  const history = useAsync(() => (open ? rpc('oxygen_bottle_history', { p_number: open }) : []), `bottle-${open}`);
  const lastFill = useAsync(
    () => (open ? rpc('mog_fills', { p_limit: 1, p_number: open }).catch(() => []) : []),
    `mog-${open}`,
  );

  const [page, setPage] = useState(0);
  const current = Math.max(0, Math.min(page, Math.ceil(shown.length / PAGE_SIZE) - 1));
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
        <table className="table bottle-table">
          <thead><tr>
            {Object.entries(titles).map(([key, title]) => {
              const direction = sort?.column === key ? sort.direction : 0;
              return (
                <th key={key} scope="col" className="sortable" aria-sort={direction ? (direction === 1 ? 'ascending' : 'descending') : 'none'}>
                  <button className={active[key] || direction ? 'sort-btn on' : 'sort-btn'} type="button"
                    aria-haspopup="dialog" onClick={() => onFilter(key)}>
                    {title}{direction ? (direction === 1 ? ' ↑' : ' ↓') : <ChevronDown size={14} aria-hidden />}
                  </button>
                </th>
              );
            })}
          </tr></thead>
          <tbody>
            {!shown.length && <tr><td colSpan={5}><EmptyState title="No bottles match">Change the filters or the number.</EmptyState></td></tr>}
            {shown.slice(start, start + PAGE_SIZE).map((b) => (
              <BottleRow picked={picks.includes(b.id)} togglePick={togglePick} today={today} key={b.id} b={b} open={open === b.number} onToggle={() => setOpen(open === b.number ? null : b.number)} history={history}
                admin={admin} onSaved={onSaved} lastFill={lastFill} />
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function BottleRow({ picked, togglePick, today, b, open, onToggle, history, admin, onSaved, lastFill }) {
  const hydro = hydroStatus(b.hydro_due, today);
  const [type, setType] = useState(b.material || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await rpc('set_bottle_type', { p_number: b.number, p_material: type || null });
      onSaved();
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <tr>
        <td data-label="Bottle"><input type="checkbox" aria-label={'Select ' + b.number + ' for print'} checked={picked} onChange={() => togglePick(b.id)} />{' '}<button type="button" className="link-btn" aria-expanded={open} onClick={onToggle}><strong>{b.number}</strong></button>
          {b.hydro_due && hydro !== 'current' &&
            <div className={'small hydro-alert ' + hydro} title={displayDate(b.hydro_due)}>{hydro === 'soon' ? 'Due soon' : hydroLabels[hydro]}</div>}
        </td>
        <td data-label="Type" className={b.material ? undefined : 'muted'}>{bottleType(b)}</td>
        <td data-label="Status">{BOTTLE_STATUS[b.status]}</td>
        <td data-label="Where">{bottleWhere(b)}</td>
        <td data-label="Last changed" className="muted small">{b.updated_at ? <>{KIND[b.last_kind] || ''} · {formatDateTime(b.updated_at)}{b.updated_by_name ? ` · ${b.updated_by_name}` : ''}</> : '—'}</td>
      </tr>
      {open && (
        <tr>
          <td colSpan={5}>
            {admin && (
              <div className="row-wrap bottle-type-edit">
                <label className="field">Type of {b.number}
                  <select value={type} onChange={e => { setType(e.target.value); setError(null); }} disabled={saving}>
                    <option value="">Not set</option>
                    {['steel', 'aluminum'].map(key => <option key={key} value={key}>{BOTTLE_TYPE[key]}</option>)}
                  </select>
                </label>
                <button type="button" className="btn btn-sm btn-primary" onClick={save}
                  disabled={saving || type === (b.material || '')}>{saving ? 'Saving…' : 'Save type'}</button>
                {error && <Notice kind="error">{error}</Notice>}
              </div>
            )}
            {admin && <RenameBottle b={b} onSaved={onSaved} />}
            <HydroDates key={[b.hydro_last,b.hydro_due].join()} b={b} today={today} admin={admin} onSaved={onSaved}/>
            {lastFill?.data?.[0] && (
              <p className="small">Last MOG fill · {lastFill.data[0].start_psi} → {lastFill.data[0].end_psi} PSI
                {' · '}{formatDateTime(lastFill.data[0].filled_at)}
                {lastFill.data[0].location_name ? ` · ${lastFill.data[0].location_name}` : ''}
                {lastFill.data[0].filled_by_name ? ` · ${lastFill.data[0].filled_by_name}` : ''}
              </p>
            )}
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

function OxygenActions({ write, admin, q, onSaved }) {
  const [adding, setAdding] = useState(false);
  return (
    <>
      <div className="oxygen-actions">
        {write && <>
          <Link to={`/oxygen/move?mode=move${q}`} className="btn btn-primary">Move bottles</Link>
          <Link to={`/oxygen/move?mode=mark${q}`} className="btn">Mark bottles at a station</Link>
          <Link to="/oxygen/move?mode=vendor" className="btn">Vendor swap</Link>
          <Link to="/oxygen/mog" className="btn mog-btn">MOG</Link>
        </>}
        {admin && <button type="button" className="btn" onClick={() => setAdding(true)}>Add bottles</button>}
      </div>
      {admin && <AddBottles open={adding} onClose={() => setAdding(false)} onSaved={onSaved} />}
    </>
  );
}

function AddBottles({ open, onClose, onSaved }) {
  const [size, setSize] = useState('E');
  const [text, setText] = useState('');
  const [material, setMaterial] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const inferred = inferAddBottleSize(text, size);
  const activeSize = inferred.mixed ? size : inferred.size;
  const parsed = inferred.mixed ? { numbers: [], bad: [], twice: [] } : parseBottleRange(text, activeSize);
  const save = async () => {
    if (busy || inferred.mixed || !parsed.numbers.length || parsed.bad.length) return;
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('add_oxygen_bottles', { p_numbers: text.trim(), p_size: activeSize, p_material: material || null });
      setResult(r);
      setText('');
      onSaved();
      if (!(r.skipped?.length || r.bad?.length)) onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} title="Add bottles" onClose={onClose}
      actions={<button type="button" className="btn" onClick={onClose}>Close</button>}>
    <div className="stack-sm">
      <div className="segmented" role="radiogroup" aria-label="Bottle size">
        {BOTTLE_SIZES.map((s) => (
          <button key={s} type="button" role="radio" aria-checked={activeSize === s} className={activeSize === s ? 'seg on' : 'seg'}
            onClick={() => setSize(s)}>{BOTTLE_SIZE_LABEL[s]}</button>
        ))}
      </div>
      <label className="field">
        <span>Numbers or a range</span>
        <input value={text} placeholder="e.g. E1-E40 or D0999" autoComplete="off" spellCheck={false}
          onChange={(e) => {
            const next = e.target.value;
            setText(next);
            const picked = inferAddBottleSize(next, size);
            if (!picked.mixed) setSize(picked.size);
            setResult(null);
            setError(null);
          }} />
      </label>
      <p className="muted small">Digits alone use the size above. Type D, M or E to pick the size.</p>
      <label className="field">
        <span>Type (optional)</span>
        <select value={material} onChange={(e) => setMaterial(e.target.value)}>
          <option value="">Not set</option>
          <option value="steel">Steel</option>
          <option value="aluminum">Aluminum</option>
        </select>
      </label>
      {inferred.mixed && <p className="muted small">Add one size at a time (D, M or E).</p>}
      {parsed.numbers.length > 0 && <p className="muted small">{parsed.numbers.length} bottle{parsed.numbers.length === 1 ? '' : 's'}: {parsed.numbers[0]}{parsed.numbers.length > 1 ? `–${parsed.numbers.at(-1)}` : ''}</p>}
      {parsed.bad.length > 0 && <p className="muted small">Not a bottle number: {parsed.bad.join(', ')}</p>}
      {error && <Notice kind="error">{error}</Notice>}
      {result && (
        <Notice kind="ok" title="Saved">
          Added {result.added?.length || 0}.
          {result.skipped?.length ? ` Already on the list: ${result.skipped.join(', ')}.` : ''}
          {result.bad?.length ? ` Not added: ${result.bad.join(', ')}.` : ''}
        </Notice>
      )}
      <button type="button" className="btn btn-primary" disabled={busy || inferred.mixed || !parsed.numbers.length || parsed.bad.length} onClick={save}>
        {busy ? 'Saving…' : 'Add'}
      </button>
    </div>
    </Modal>
  );
}

function RenameBottle({ b, onSaved }) {
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const parsed = bottleNumber(next) || bottleNumber(next, b.size);
  const save = async () => {
    if (!parsed || parsed === b.number) return;
    if (!(await askConfirm(`Change ${b.number} to ${parsed}? History stays with this bottle.`, 'Change number'))) return;
    setBusy(true);
    setError(null);
    try {
      await rpc('rename_bottle', { p_old: b.number, p_new: parsed });
      setNext('');
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack-sm bottle-rename">
      <label className="field">Edit number
        <input value={next} placeholder={b.number} autoComplete="off" spellCheck={false}
          onChange={(e) => { setNext(e.target.value); setError(null); }} />
      </label>
      <button type="button" className="btn" disabled={busy || !parsed || parsed === b.number} onClick={save}>
        {busy ? 'Saving…' : 'Save number'}
      </button>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}

function HydroDates({ b, today, admin, onSaved }) {
  const [last, setLast] = useState(b.hydro_last || '');
  const [due, setDue] = useState(b.hydro_due || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save(e) {
    e.preventDefault();
    if (due <= last) return setError('The due date must be after the last test.');
    setSaving(true);
    setError('');
    try {
      await rpc('set_bottle_hydro', { p_number: b.number, p_last: last, p_due: due });
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }
  return <div className="stack-sm hydro-dates">
    <strong>Hydrostatic test · {hydroLabels[hydroStatus(b.hydro_due, today)]}</strong>
    {admin ? <form className="row-wrap" onSubmit={save}>
      <label className="field">Last hydrostatic test
        <input type="date" required max={today} value={last} onChange={e => setLast(e.target.value)} />
      </label>
      <label className="field">Next test due
        <input type="date" required value={due} onChange={e => setDue(e.target.value)} />
      </label>
      <button type="submit" className="btn btn-sm btn-primary"
        disabled={saving || (last === b.hydro_last && due === b.hydro_due)}>{saving ? 'Saving…' : 'Save dates'}</button>
      {error && <Notice kind="error">{error}</Notice>}
    </form> : <span>Last test · {displayDate(b.hydro_last)} / Next due · {displayDate(b.hydro_due)}</span>}
  </div>;
}
