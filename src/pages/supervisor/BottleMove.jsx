import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { newSubmissionId } from '../../lib/device.js';
import { BOTTLE_STATUS, BOTTLE_SIZES, BOTTLE_SIZE_LABEL, parseBottles } from '../../lib/bottles.js';
import { Loading, Notice, PageHeader } from '../../components/ui.jsx';
import { askConfirm } from '../../lib/ask.js';

const MODES = {
  move: { title: 'Move bottles', sub: 'Fulls go from one station to another; empties picked up there go back (or to Station 32).' },
  mark: { title: 'Mark bottles at a station', sub: 'Type the numbers you see. Only the bottle list changes; tank counts stay the same.' },
  vendor: { title: 'Vendor swap', sub: 'Empties go out for fill, and the vendor brings back the bottles from the last pickup, full.' },
};

// One screen for the three bottle jobs: move (a trip), mark (what is here) and the vendor swap.
export default function BottleMove() {
  const [params, setParams] = useSearchParams();
  const mode = Object.hasOwn(MODES, params.get('mode')) ? params.get('mode') : 'move';
  const station = params.get('station') || '';
  return <BottleJob key={`${mode}:${station}`} mode={mode} station={station} setParams={setParams} />;
}

function BottleJob({ mode, station, setParams }) {
  const data = useAsync(() => Promise.all([rpc('public_locations'), rpc('oxygen_bottles')]), 'bottle-move');
  const [locations, bottles] = data.data || [[], []];
  const byNumber = useMemo(() => new Map(bottles.map((b) => [b.number, b])), [bottles]);
  const oxygenStation = locations.find((l) => l.station_number === 32)?.id || '';

  const [from, setFrom] = useState(station);
  const [to, setTo] = useState('');
  const [emptiesTo, setEmptiesTo] = useState('');
  const [size, setSize] = useState('D');
  const [text, setText] = useState({ a: '', b: '' });
  const [note, setNote] = useState('');
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const touch = () => { setSubmissionId(null); setError(null); };
  const a = parseBottles(text.a, size);
  const b = parseBottles(text.b, size);
  const both = [...a.numbers, ...b.numbers];
  const twice = [...a.twice, ...b.twice, ...a.numbers.filter((n) => b.numbers.includes(n))];
  const bad = [...a.bad, ...b.bad];
  const unknown = both.filter(number => !byNumber.has(number));
  const vendorAt = mode === 'vendor' ? oxygenStation : from;
  const back = emptiesTo || from;
  const name = (id) => locations.find((l) => l.id === id)?.name || 'Station';

  let problem = null;
  if (bad.length) problem = `Not a bottle number: ${bad.join(', ')}`;
  else if (twice.length) problem = `Typed twice: ${[...new Set(twice)].join(', ')}`;
  else if (unknown.length) problem = `Not on the bottle list: ${unknown.join(', ')}`;
  else if (mode === 'vendor' && !oxygenStation) problem = 'Station 32 is unavailable.';
  else if (mode === 'move' && (!from || !to)) problem = 'Pick both stations.';
  else if (mode === 'move' && from === to) problem = 'From and To are the same station.';
  else if (mode === 'move' && b.numbers.length && back === to) problem = 'Empties go to a different station.';
  else if (mode !== 'move' && !vendorAt) problem = 'Pick a station.';
  else if (both.length === 0) problem = 'Type at least one bottle number.';

  const save = async () => {
    if (busy || problem) return;
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      let r;
      if (mode === 'move') {
        const moves = [
          ...a.numbers.map((number) => ({ number, status: 'full', from_location_id: from, to_location_id: to })),
          ...b.numbers.map((number) => ({ number, status: 'empty', from_location_id: to, to_location_id: back })),
        ];
        r = await rpc('move_oxygen_bottles', { p_moves: moves, p_note: note.trim() || null, p_client_submission_id: sid });
      } else if (mode === 'mark') {
        const lines = [...a.numbers.map((number) => ({ number, status: 'full' })), ...b.numbers.map((number) => ({ number, status: 'empty' }))];
        r = await rpc('mark_oxygen_bottles', { p_location_id: vendorAt, p_bottles: lines, p_note: note.trim() || null });
      } else {
        r = await rpc('oxygen_vendor_swap', { p_location_id: vendorAt, p_out: a.numbers, p_back: b.numbers, p_client_submission_id: sid });
      }
      setDone({ ...r, count: both.length });
      setText({ a: '', b: '' });
      setNote('');
      setSubmissionId(null);
      data.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (data.loading && !data.data) return <Loading />;
  if (data.error && !data.data) return <Notice kind="error">{data.error}</Notice>;

  if (done) {
    const elsewhere = done.was_elsewhere || [];
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Saved">
          {done.duplicate ? 'This was already saved.' : `${done.count} bottle${done.count === 1 ? '' : 's'} saved.`}
          {mode === 'move' && !done.duplicate && ' Tank counts moved too; it shows in Activity.'}
          {mode === 'vendor' && !done.duplicate && ' The full bottles back are counted as an oxygen delivery at this station.'}
        </Notice>
        {elsewhere.length > 0 && (
          <Notice kind="warn" title="Recorded somewhere else before">
            {elsewhere.map((w) => `${w.number} (${BOTTLE_STATUS[w.was_status] || w.was_status}${w.was ? ` at ${w.was}` : ''})`).join(', ')}. The list now follows what you saved.
          </Notice>
        )}
        <button type="button" className="btn btn-xl" onClick={() => setDone(null)}>Do another</button>
        <Link to="/oxygen" className="btn btn-xl">Oxygen bottles</Link>
      </div>
    );
  }

  const stationSelect = (label, value, onChange, placeholder = 'Pick a station') => (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => { touch(); onChange(e.target.value); }}>
        <option value="">{placeholder}</option>
        {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
    </label>
  );
  const box = (key, label, parsed) => (
    <label className="field">
      <span>{label}</span>
      <textarea rows={2} value={text[key]} inputMode="text" autoComplete="off" spellCheck={false}
        placeholder="e.g. 12 15 m7" onChange={(e) => { touch(); setText((t) => ({ ...t, [key]: e.target.value })); }} />
      {parsed.numbers.length > 0 && (
        <span className="muted small">
          {parsed.numbers.map((n) => {
            const cur = byNumber.get(n);
            const place = !cur ? 'not on the list' : cur.status === 'full' || cur.status === 'empty' ? `${cur.status} at ${cur.location_name}` : BOTTLE_STATUS[cur.status].toLowerCase();
            return `${n} (${place})`;
          }).join(' · ')}
        </span>
      )}
    </label>
  );

  return (
    <div className="stack bottle-job">
      <p><Link to="/oxygen" className="back-link">← Oxygen bottles</Link></p>
      <div className="segmented" role="radiogroup" aria-label="What are you doing">
        {Object.entries(MODES).map(([k, m]) => (
          <button key={k} type="button" role="radio" aria-checked={mode === k} className={mode === k ? 'seg on' : 'seg'}
            disabled={busy} onClick={async () => {
              if (mode === k) return;
              if ((text.a || text.b || note) && !(await askConfirm('Switch tasks and clear the unsaved bottle entries and note?', 'Switch and clear'))) return;
              setParams({ mode: k });
            }}>{m.title}</button>
        ))}
      </div>
      <PageHeader eyebrow="Oxygen" title={MODES[mode].title} sub={MODES[mode].sub} />

      <div className="segmented" role="radiogroup" aria-label="Size for numbers typed without a letter">
        {BOTTLE_SIZES.map((v) => (
          <button key={v} type="button" role="radio" aria-checked={size === v} className={size === v ? 'seg on' : 'seg'} onClick={() => { touch(); setSize(v); }}>{BOTTLE_SIZE_LABEL[v]}</button>
        ))}
      </div>
      <p className="muted small">Type numbers with spaces or commas. Digits alone are {BOTTLE_SIZE_LABEL[size]} bottles; type a letter for another size (e.g. {size === 'D' ? 'm7 or e12' : 'd12'}).</p>

      {mode === 'move' && (
        <section className="card stack-sm">
          <div className="bottle-stations">
            {stationSelect('From (fulls loaded here)', from, setFrom)}
            {stationSelect('To (fulls dropped here)', to, setTo)}
          </div>
          {box('a', `Full bottles dropped at ${to ? name(to) : 'To'}`, a)}
          {box('b', `Empties picked up at ${to ? name(to) : 'To'}`, b)}
          {b.numbers.length > 0 && stationSelect('Empties go to', emptiesTo, setEmptiesTo, from ? `${name(from)} (back to From)` : 'Pick a station')}
        </section>
      )}
      {mode === 'mark' && (
        <section className="card stack-sm">
          {stationSelect('Station', from, setFrom)}
          {box('a', 'Full bottles here', a)}
          {box('b', 'Empty bottles here', b)}
        </section>
      )}
      {mode === 'vendor' && (
        <section className="card stack-sm">
          <p>Oxygen station <strong>Station 32</strong></p>
          {box('a', 'Empties going out for fill', a)}
          {box('b', 'Full bottles back from the vendor', b)}
          <p className="muted small">Full bottles back are counted as an oxygen delivery here, so do not also use Receive oxygen for them.</p>
        </section>
      )}

      {mode !== 'vendor' && (
        <label className="field small">
          <span>Note (optional)</span>
          <input value={note} maxLength={300} onChange={(e) => { touch(); setNote(e.target.value); }} />
        </label>
      )}
      <div className="submit-bar">
        {error && <Notice kind="error">{error}</Notice>}
        {problem && both.length + bad.length > 0 && <p className="muted small">{problem}</p>}
        <button type="button" className="btn btn-primary btn-xl" disabled={busy || Boolean(problem)} onClick={save}>
          {busy ? 'Saving…' : problem && both.length === 0 ? problem : `Save ${both.length} bottle${both.length === 1 ? '' : 's'}`}
        </button>
      </div>
    </div>
  );
}
