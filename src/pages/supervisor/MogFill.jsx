import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { BOTTLE_STATUS, bottleWhere, hydroStatus } from '../../lib/bottles.js';
import { fleetTime } from '../../lib/vpm.js';
import { formatDateTime } from '../../lib/time.js';
import { readLocal, writeLocal } from '../../lib/device.js';
import { EmptyState, Loading, Notice, PageHeader } from '../../components/ui.jsx';
import {
  HYDRO_LABELS, MOG_LOCATION_KEY, MOG_NOTE_MAX, MOG_SIZES, MOG_TARGET_PSI,
  defaultMogLocation, mogBottleNumber, mogFillProblem, mogFillWarnings, parsePsi,
} from '../../lib/mog.js';

const todayInNJ = () => fleetTime().slice(0, 10);
const PAGE = 50;

export default function MogFill() {
  const [tab, setTab] = useState('refill');
  return (
    <div className="stack">
      <p><Link to="/oxygen" className="back-link">← Oxygen bottles</Link></p>
      <PageHeader eyebrow="Oxygen" title="MOG" sub="Mobile Oxygen Generator: refill bottles in-house." />
      <div className="segmented" role="tablist" aria-label="MOG">
        {[['refill', 'Refill'], ['history', 'History']].map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key}
            className={tab === key ? 'seg on' : 'seg'} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>
      {tab === 'refill' ? <RefillForm /> : <FillHistory />}
    </div>
  );
}

function RefillForm() {
  const data = useAsync(() => Promise.all([rpc('public_locations'), rpc('oxygen_bottles')]), 'mog-refill');
  const [locations, bottles] = data.data || [[], []];
  const byNumber = useMemo(() => new Map((bottles || []).map((b) => [b.number, b])), [bottles]);
  const [today, setToday] = useState(todayInNJ);
  useEffect(() => {
    const id = setInterval(() => setToday(todayInNJ()), 60000);
    return () => clearInterval(id);
  }, []);

  const [number, setNumber] = useState('');
  const [pickedLocation, setPickedLocation] = useState(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const locationId = pickedLocation ?? defaultMogLocation(locations, readLocal(MOG_LOCATION_KEY, null));
  const parsed = mogBottleNumber(number);
  const bottle = parsed ? byNumber.get(parsed) : null;
  const startPsi = parsePsi(start);
  const endPsi = parsePsi(end);
  const problem = mogFillProblem({ number, bottle, startPsi, endPsi, today });
  const warnings = mogFillWarnings({ bottle, endPsi, today });
  const hydro = bottle ? hydroStatus(bottle.hydro_due, today) : null;
  const showProblem = Boolean(number || start || end) && problem;

  const save = async () => {
    if (busy || problem || !locationId) return;
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('mog_fill', {
        p_number: parsed, p_location_id: locationId, p_start_psi: startPsi, p_end_psi: endPsi,
        p_note: note.trim() || null,
      });
      writeLocal(MOG_LOCATION_KEY, locationId);
      setDone(r);
      data.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const fillAnother = () => {
    setDone(null);
    setNumber('');
    setStart('');
    setEnd('');
    setNote('');
    setError(null);
  };

  if (data.loading && !data.data) return <Loading />;
  if (data.error && !data.data) return <Notice kind="error">{data.error}</Notice>;

  if (done) {
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Filled">
          {done.number} is full at {done.location_name}: {done.start_psi} → {done.end_psi} PSI.
          {done.low_end ? ` Ending PSI is below 1800 (target ${MOG_TARGET_PSI}).` : ''}
        </Notice>
        <button type="button" className="btn btn-xl" onClick={fillAnother}>Fill another</button>
        <Link to="/oxygen" className="btn btn-xl">Oxygen bottles</Link>
      </div>
    );
  }

  return (
    <div className="stack narrow">
      <p className="muted small">One bottle at a time. {MOG_SIZES.join(', ')} only for now. Target {MOG_TARGET_PSI} PSI.</p>
      <label className="field">
        <span>Bottle number</span>
        <input value={number} inputMode="text" autoComplete="off" spellCheck={false} placeholder="e.g. 12"
          onChange={(e) => { setNumber(e.target.value); setError(null); }} />
      </label>
      {parsed && (
        <div className="small">
          {bottle ? (
            <>
              <strong>{bottle.number}</strong>
              {' · '}{BOTTLE_STATUS[bottle.status]}
              {bottleWhere(bottle) && bottle.status !== 'unknown' ? ` · ${bottleWhere(bottle)}` : ''}
              {' · '}
              <span className={hydro && hydro !== 'current' ? `hydro-alert ${hydro}` : undefined}>
                Hydro · {HYDRO_LABELS[hydro]}
              </span>
            </>
          ) : <span className="muted">{parsed} is not on the bottle list.</span>}
        </div>
      )}
      {number.trim() && !parsed && <p className="muted small">Digits become a D bottle (12 → D0012).</p>}

      <label className="field">
        <span>MOG location</span>
        <select value={locationId} onChange={(e) => { setPickedLocation(e.target.value); writeLocal(MOG_LOCATION_KEY, e.target.value); setError(null); }}>
          <option value="">Pick a station</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>

      <div className="row-wrap">
        <label className="field" style={{ flex: 1, minWidth: 120 }}>
          <span>Starting PSI</span>
          <input value={start} inputMode="numeric" autoComplete="off" onChange={(e) => { setStart(e.target.value); setError(null); }} />
        </label>
        <label className="field" style={{ flex: 1, minWidth: 120 }}>
          <span>Ending PSI</span>
          <input value={end} inputMode="numeric" autoComplete="off" onChange={(e) => { setEnd(e.target.value); setError(null); }} />
        </label>
      </div>
      <p className="muted small">Ending PSI must be higher than starting PSI. Target {MOG_TARGET_PSI}.</p>

      <label className="field small">
        <span>Note (optional)</span>
        <input value={note} maxLength={MOG_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
      </label>

      {warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
      {error && <Notice kind="error">{error}</Notice>}
      {showProblem && <p className="muted small">{problem}</p>}
      {!locationId && <p className="muted small">Pick a station.</p>}
      <button type="button" className="btn btn-primary btn-xl" disabled={busy || Boolean(problem) || !locationId} onClick={save}>
        {busy ? 'Saving…' : 'Save fill'}
      </button>
    </div>
  );
}

function FillHistory() {
  const [search, setSearch] = useState('');
  const first = useAsync(
    () => rpc('mog_fills', { p_limit: PAGE, p_before: null, p_number: search.trim() || null }),
    `mog-history-${search}`,
  );
  const [extra, setExtra] = useState({ search: '', rows: [], done: false });
  const [more, setMore] = useState(false);
  const extraRows = extra.search === search ? extra.rows : [];
  const rows = [...(first.data || []), ...extraRows];
  const finished = extra.search === search ? extra.done : (first.data || []).length < PAGE;

  const loadMore = async () => {
    if (!rows.length) return;
    setMore(true);
    try {
      const page = await rpc('mog_fills', {
        p_limit: PAGE, p_before: rows.at(-1).filled_at, p_number: search.trim() || null,
      }) || [];
      setExtra({ search, rows: [...extraRows, ...page], done: page.length < PAGE });
    } catch (err) {
      first.reload();
      setExtra({ search, rows: extraRows, done: extra.done, error: err.message });
    } finally {
      setMore(false);
    }
  };

  return (
    <div className="stack-sm">
      <label className="search-row">
        <Search className="search-icon" size={18} aria-hidden />
        <input type="search" className="search" value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search bottle number" aria-label="Find fills by bottle number" />
      </label>
      {first.error && <Notice kind="error">{first.error}</Notice>}
      {extra.error && extra.search === search && <Notice kind="error">{extra.error}</Notice>}
      {first.loading && !rows.length ? <Loading /> : !rows.length ? (
        <EmptyState title="No fills yet">Saved MOG fills show here, newest first.</EmptyState>
      ) : (
        <ul className="plain-list">
          {rows.map((r) => (
            <li key={r.id}>
              <strong>{r.number}</strong>
              {' · '}{r.start_psi} → {r.end_psi} PSI
              {' · '}{r.location_name}
              <div className="muted small">
                {formatDateTime(r.filled_at)}{r.filled_by_name ? ` · ${r.filled_by_name}` : ''}
                {r.note ? ` · ${r.note}` : ''}
              </div>
            </li>
          ))}
        </ul>
      )}
      {!finished && rows.length > 0 && (
        <button type="button" className="btn" disabled={more || first.loading} onClick={loadMore}>
          {more ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  );
}
