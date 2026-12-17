import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { newSubmissionId } from '../../lib/device.js';
import { useAuth } from '../../auth/context.js';
import { groupBy, matchesSearch } from '../../lib/usage.js';
import { walkthroughLines } from '../../lib/walkthrough.js';
import { Loading, Notice, PageHeader, Stepper } from '../../components/ui.jsx';

// FTO station report: a count and/or needs plus a note for ANY station. It goes to the
// supervisors' "FTO reports" list; stock changes only when a supervisor accepts it.
export default function StationReport() {
  const { profile } = useAuth();
  const data = useAsync(() => Promise.all([rpc('public_locations'), rpc('public_items')]), 'fto-report');
  const [stationId, setStationId] = useState(null);
  const station = stationId ?? profile?.home_location_id ?? '';
  const [mode, setMode] = useState('count');
  const [entries, setEntries] = useState({});
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [onlyEntered, setOnlyEntered] = useState(false);
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const [locations, items] = data.data || [[], []];
  const byRegion = useMemo(() => groupBy(locations, (l) => l.region_name || 'Other'), [locations]);
  const lines = walkthroughLines(entries).map(({ item_id, count, need }) => ({ item_id, count, need }));
  const stationName = locations.find((l) => l.id === station)?.name;

  const edit = (itemId, patch) => {
    setSubmissionId(null);
    setError(null);
    setEntries((e) => ({ ...e, [itemId]: { ...e[itemId], ...patch } }));
  };

  const send = async () => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('submit_fto_report', {
        p_location_id: station, p_lines: lines, p_note: note.trim() || null, p_client_submission_id: sid,
      });
      setDone({ ...r, name: stationName });
      setEntries({});
      setNote('');
      setSubmissionId(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (data.loading && !data.data) return <Loading />;
  if (data.error) return <Notice kind="error">{data.error}</Notice>;

  if (done) {
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Sent to the supervisors">
          {done.duplicate ? 'This report was already sent.' : `Your report for ${done.name} is waiting for a supervisor. Stock numbers change only when a supervisor accepts it.`}
        </Notice>
        <button type="button" className="btn btn-primary btn-xl" onClick={() => setDone(null)}>Send another report</button>
        {profile?.home_location_id && <Link to="/stock" className="btn btn-xl">My station</Link>}
      </div>
    );
  }

  const shown = items.filter((r) => matchesSearch({ name: r.name, category: r.category, pack_note: r.pack_note }, search)
    && (!onlyEntered || entries[r.id]?.count != null || entries[r.id]?.need != null));
  const grouped = [...groupBy(shown, (r) => r.category).entries()];

  return (
    <div className="stack walkthrough">
      <PageHeader eyebrow="FTO" title="Station report" sub="Count a station, write what it needs, or leave a note. It goes to the supervisors to review." />

      <label className="field">
        <span>Station</span>
        <select value={station} onChange={(e) => { setStationId(e.target.value); setSubmissionId(null); }}>
          <option value="">Pick a station</option>
          {[...byRegion.entries()].map(([region, list]) => (
            <optgroup key={region} label={region}>
              {list.map((l) => <option key={l.id} value={l.id}>{l.name}{l.id === profile?.home_location_id ? ' (home)' : ''}</option>)}
            </optgroup>
          ))}
        </select>
      </label>

      {station && <>
        <div className="segmented" role="radiogroup" aria-label="What are you entering?">
          <button type="button" role="radio" aria-checked={mode === 'count'} className={mode === 'count' ? 'seg on' : 'seg'} onClick={() => setMode('count')}>On-hand counts</button>
          <button type="button" role="radio" aria-checked={mode === 'need'} className={mode === 'need' ? 'seg on' : 'seg'} onClick={() => setMode('need')}>Needs</button>
        </div>
        <p className="muted small">
          {mode === 'count' ? 'Type what is on the shelf now. Leave an item blank to skip it.' : 'Type how many the station needs. Leave blank to skip.'}
        </p>
        <label className="check"><input type="checkbox" checked={onlyEntered} onChange={(e) => setOnlyEntered(e.target.checked)} /> <span>Only items I entered</span></label>
        <div className="search-row">
          <Search size={20} aria-hidden className="search-icon" />
          <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
        </div>

        {grouped.map(([cat, list]) => (
          <section key={cat} className="stack-sm">
            <h2 className="section-title">{cat}</h2>
            <ul className="item-list">
              {list.map((r) => {
                const e = entries[r.id] || {};
                const val = mode === 'count' ? e.count ?? null : e.need ?? null;
                return (
                  <li key={r.id} className={e.count != null || e.need != null ? 'item-row on' : 'item-row'}>
                    <div className="item-name static">
                      <span>{r.name}</span>
                      {(e.count != null || e.need != null) && <span className="muted small">
                        {e.count != null && `counted ${e.count}`}{e.count != null && e.need != null && ' · '}{e.need != null && `need ${e.need}`}
                      </span>}
                    </div>
                    <Stepper allowBlank value={val} label={`${mode} for ${r.name}`}
                      onChange={(v) => edit(r.id, mode === 'count' ? { count: v } : { need: v })} />
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </>}

      <div className="submit-bar">
        {error && <Notice kind="error">{error}</Notice>}
        <label className="field small">
          <span>Note for the supervisors (optional)</span>
          <textarea rows={2} value={note} maxLength={1000} onChange={(e) => { setNote(e.target.value); setSubmissionId(null); }} />
        </label>
        <button type="button" className="btn btn-primary btn-xl" disabled={busy || !station || (lines.length === 0 && !note.trim())} onClick={send}>
          {busy ? 'Sending…' : !station ? 'Pick a station' : lines.length === 0 && !note.trim() ? 'Enter a count, need or note'
            : `Send to supervisors${lines.length ? ` (${lines.length} item${lines.length === 1 ? '' : 's'})` : ''}`}
        </button>
      </div>
    </div>
  );
}
