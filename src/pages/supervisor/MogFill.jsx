import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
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
  defaultMogLocation, fillHistoryHasMore, mogBottleNumber, mogFillProblem, mogFillWarnings, parsePsi, takeFillPage,
} from '../../lib/mog.js';

const todayInNJ = () => fleetTime().slice(0, 10);
const PAGE = 50;

export default function MogFill() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'history' ? 'history' : 'refill';
  const setTab = (key) => setParams(key === 'history' ? { tab: 'history' } : {}, { replace: true });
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
  const [size, setSize] = useState('D');
  const [several, setSeveral] = useState(false);
  const [rows, setRows] = useState([{ number: '', start: '', end: '' }, { number: '', start: '', end: '' }]);
  const [pickedLocation, setPickedLocation] = useState(null);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [rowResults, setRowResults] = useState(null);

  const locationId = pickedLocation ?? defaultMogLocation(locations, readLocal(MOG_LOCATION_KEY, null));
  const parsed = mogBottleNumber(number, size);
  const bottle = parsed ? byNumber.get(parsed) : null;
  const startPsi = parsePsi(start);
  const endPsi = parsePsi(end);
  const problem = mogFillProblem({ number, bottle, startPsi, endPsi, today, size });
  const warnings = mogFillWarnings({ bottle, endPsi, today });
  const hydro = bottle ? hydroStatus(bottle.hydro_due, today) : null;
  const showProblem = Boolean(number || start || end) && problem;
  const many = rows.map((row) => {
    const n = mogBottleNumber(row.number, size);
    const b = n ? byNumber.get(n) : null;
    return {
      ...row, parsed: n, bottle: b,
      problem: mogFillProblem({ number: row.number, bottle: b, startPsi: parsePsi(row.start), endPsi: parsePsi(row.end), today, size }),
      warnings: mogFillWarnings({ bottle: b, endPsi: parsePsi(row.end), today }),
    };
  });
  const manyReady = many.every((row) => !row.problem);

  const save = async () => {
    if (busy || !locationId) return;
    if (!several && problem) return;
    if (several && !manyReady) return;
    setBusy(true);
    setError(null);
    setRowResults(null);
    try {
      if (several) {
        const r = await rpc('mog_fill_many', {
          p_location_id: locationId,
          p_note: note.trim() || null,
          p_rows: many.map((row) => ({ number: row.parsed, start_psi: parsePsi(row.start), end_psi: parsePsi(row.end) })),
        });
        setRowResults(r.rows || []);
        if (r.saved) {
          writeLocal(MOG_LOCATION_KEY, locationId);
          setDone({ many: true, count: (r.rows || []).length, location_name: locations.find((l) => l.id === locationId)?.name });
          data.reload();
        }
      } else {
        const r = await rpc('mog_fill', {
          p_number: parsed, p_location_id: locationId, p_start_psi: startPsi, p_end_psi: endPsi,
          p_note: note.trim() || null,
        });
        writeLocal(MOG_LOCATION_KEY, locationId);
        setDone(r);
        data.reload();
      }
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
    setRowResults(null);
    setRows([{ number: '', start: '', end: '' }, { number: '', start: '', end: '' }]);
  };

  if (data.loading && !data.data) return <Loading />;
  if (data.error && !data.data) return <Notice kind="error">{data.error}</Notice>;

  if (done) {
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Filled">
          {done.many
            ? `${done.count} bottles filled at ${done.location_name}.`
            : `${done.number} is full at ${done.location_name}: ${done.start_psi} → ${done.end_psi} PSI.${done.low_end ? ` Ending PSI is below 1800 (target ${MOG_TARGET_PSI}).` : ''}`}
        </Notice>
        {done.many && rowResults && (
          <ul className="plain-list small">
            {rowResults.map((r, i) => <li key={i}>{r.number}: {r.start_psi} → {r.end_psi} PSI{r.low_end ? ' · below 1800' : ''}</li>)}
          </ul>
        )}
        <button type="button" className="btn btn-xl" onClick={fillAnother}>Fill another</button>
        <Link to="/oxygen" className="btn btn-xl">Oxygen bottles</Link>
      </div>
    );
  }

  return (
    <div className="stack narrow">
      <p className="muted small">Target {MOG_TARGET_PSI} PSI. Digits use the size you pick.</p>
      <div className="segmented" role="radiogroup" aria-label="Bottle size">
        {MOG_SIZES.map((s) => (
          <button key={s} type="button" role="radio" aria-checked={size === s} className={size === s ? 'seg on' : 'seg'}
            onClick={() => { setSize(s); setError(null); }}>{s}</button>
        ))}
      </div>
      <button type="button" className="link-btn" onClick={() => { setSeveral(!several); setError(null); setRowResults(null); }}>
        {several ? 'Fill one bottle' : 'Fill several'}
      </button>
      {!several && <>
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
      {number.trim() && !parsed && <p className="muted small">Digits become a {size} bottle.</p>}
      </>}
      {several && (
        <div className="stack-sm">
          {many.map((row, i) => (
            <div key={i} className="card stack-sm">
              <label className="field">
                <span>Bottle {i + 1}</span>
                <input value={row.number} autoComplete="off" spellCheck={false} placeholder="e.g. 12"
                  onChange={(e) => setRows((list) => list.map((r, n) => n === i ? { ...r, number: e.target.value } : r))} />
              </label>
              <div className="row-wrap">
                <label className="field" style={{ flex: 1, minWidth: 100 }}>
                  <span>Start PSI</span>
                  <input value={row.start} inputMode="numeric" autoComplete="off"
                    onChange={(e) => setRows((list) => list.map((r, n) => n === i ? { ...r, start: e.target.value } : r))} />
                </label>
                <label className="field" style={{ flex: 1, minWidth: 100 }}>
                  <span>End PSI</span>
                  <input value={row.end} inputMode="numeric" autoComplete="off"
                    onChange={(e) => setRows((list) => list.map((r, n) => n === i ? { ...r, end: e.target.value } : r))} />
                </label>
              </div>
              {row.parsed && row.bottle && <p className="muted small">{row.bottle.number} · {BOTTLE_STATUS[row.bottle.status]} · Hydro · {HYDRO_LABELS[hydroStatus(row.bottle.hydro_due, today)]}</p>}
              {row.warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
              {(row.number || row.start || row.end) && row.problem && <p className="muted small">{row.problem}</p>}
              {rowResults?.[i] && !rowResults[i].ok && <Notice kind="error">{rowResults[i].error}</Notice>}
            </div>
          ))}
          {rows.length < 20 && (
            <button type="button" className="btn btn-sm" onClick={() => setRows((list) => [...list, { number: '', start: '', end: '' }])}>Add row</button>
          )}
        </div>
      )}

      <label className="field">
        <span>MOG location</span>
        <select value={locationId} onChange={(e) => { setPickedLocation(e.target.value); writeLocal(MOG_LOCATION_KEY, e.target.value); setError(null); }}>
          <option value="">Pick a station</option>
          {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
        </select>
      </label>

      {!several && <>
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
      </>}

      <label className="field small">
        <span>Note (optional)</span>
        <input value={note} maxLength={MOG_NOTE_MAX} onChange={(e) => setNote(e.target.value)} />
      </label>

      {!several && warnings.map((w) => <Notice key={w} kind="warn">{w}</Notice>)}
      {error && <Notice kind="error">{error}</Notice>}
      {!several && showProblem && <p className="muted small">{problem}</p>}
      {!locationId && <p className="muted small">Pick a station.</p>}
      <button type="button" className="btn btn-primary btn-xl"
        disabled={busy || !locationId || (several ? !manyReady : Boolean(problem))} onClick={save}>
        {busy ? 'Saving…' : several ? `Save ${rows.length} fills` : 'Save fill'}
      </button>
    </div>
  );
}

function FillHistory() {
  const [search, setSearch] = useState('');
  const first = useAsync(
    () => rpc('mog_fills', { p_limit: PAGE + 1, p_before: null, p_number: search.trim() || null }),
    `mog-history-${search}`,
  );
  const [extra, setExtra] = useState({ search: '', rows: [], hasMore: false, ready: false });
  const [more, setMore] = useState(false);
  const firstPage = takeFillPage(first.data || [], PAGE);
  const extraReady = extra.search === search && extra.ready;
  const extraRows = extraReady ? extra.rows : [];
  const rows = [...firstPage.rows, ...extraRows];
  const hasMore = fillHistoryHasMore({
    firstRows: first.data || [], pageSize: PAGE, extraReady, extraHasMore: extra.hasMore,
  });

  const loadMore = async () => {
    if (!rows.length) return;
    setMore(true);
    try {
      const page = takeFillPage(await rpc('mog_fills', {
        p_limit: PAGE + 1, p_before: rows.at(-1).filled_at, p_number: search.trim() || null,
      }) || [], PAGE);
      setExtra({ search, rows: [...extraRows, ...page.rows], hasMore: page.hasMore, ready: true });
    } catch (err) {
      first.reload();
      setExtra({ search, rows: extraRows, hasMore: extra.hasMore, ready: extra.ready, error: err.message });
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
      {first.loading ? <Loading /> : !rows.length ? (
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
      {hasMore && rows.length > 0 && (
        <button type="button" className="btn" disabled={more || first.loading} onClick={loadMore}>
          {more ? 'Loading…' : 'Load more'}
        </button>
      )}
    </div>
  );
}
