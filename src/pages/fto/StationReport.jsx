import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { newSubmissionId } from '../../lib/device.js';
import { useAuth } from '../../auth/context.js';
import { groupBy, matchesSearch, supplyGroups } from '../../lib/usage.js';
import { walkthroughLines } from '../../lib/walkthrough.js';
import { CategoryList, CategorySection, Loading, Notice, PageHeader, Stepper, UnitNote, NoteToggle, EmptyState } from '../../components/ui.jsx';

// FTO station report: an on-hand count plus a note for ANY station (counts only: needs
// come from PAR minus the count). It goes to the
// supervisors' "FTO reports" list; stock changes only when a supervisor accepts it.
export default function StationReport() {
  const { profile } = useAuth();
  const data = useAsync(() => Promise.all([rpc('public_locations'), rpc('public_items')]), 'fto-report');
  const [stationId, setStationId] = useState(null);
  const station = stationId ?? profile?.home_location_id ?? '';
  const [entries, setEntries] = useState({});
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [onlyEntered, setOnlyEntered] = useState(false);
  const [showAll, setShowAll] = useState(false);
  // Items this station keeps (PAR above 0). If it cannot be read, every item is listed.
  const kept = useAsync(() => (station
    ? rpc('station_kept_items', { p_location_id: station }).then((r) => (r?.length ? new Set(r.map((x) => x.item_id)) : null), () => null)
    : null), `kept-${station}`);
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const [locations, items] = data.data || [[], []];
  const byRegion = useMemo(() => groupBy(locations, (l) => l.region_name || 'Other'), [locations]);
  const lines = walkthroughLines(entries).filter((l) => l.count != null).map(({ item_id, count }) => ({ item_id, count }));
  const stationName = locations.find((l) => l.id === station)?.name;

  const edit = (itemId, patch) => {
    setSubmissionId(null);
    setError(null);
    setEntries((e) => ({ ...e, [itemId]: { ...e[itemId], ...patch } }));
  };

  // Numbers belong to one station: switching starts a clean count (asks first if any were typed).
  const changeStation = (id) => {
    if (id === station) return;
    const typed = Object.values(entries).some((e) => e?.count != null);
    if (typed && !window.confirm('Switch station? The numbers you typed will be cleared.')) return;
    setStationId(id);
    setEntries({});
    setOnlyEntered(false);
    setShowAll(false);
    setSubmissionId(null);
    setError(null);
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

  const keptSet = kept.data;
  const base = keptSet && !showAll ? items.filter((r) => keptSet.has(r.id) || entries[r.id]?.count != null) : items;
  const keptCount = keptSet ? items.filter((r) => keptSet.has(r.id)).length : items.length;
  const shown = base.filter((r) => matchesSearch({ name: r.name, category: r.category, pack_note: r.pack_note }, search)
    && (!onlyEntered || entries[r.id]?.count != null));
  const grouped = supplyGroups(shown);
  const listOpen = Boolean(search.trim()) || onlyEntered;

  return (
    <div className="stack walkthrough">
      <PageHeader eyebrow="FTO" title="Station report" sub="Count what is on the shelves at a station and leave a note. It goes to the supervisors to review." />

      <label className="field">
        <span>Station</span>
        <select value={station} onChange={(e) => changeStation(e.target.value)}>
          <option value="">Pick a station</option>
          {[...byRegion.entries()].map(([region, list]) => (
            <optgroup key={region} label={region}>
              {list.map((l) => <option key={l.id} value={l.id}>{l.name}{l.id === profile?.home_location_id ? ' (home)' : ''}</option>)}
            </optgroup>
          ))}
        </select>
      </label>

      {station && <>
        <p className="muted small">Type what is on the shelf now for every item. Type 0 if there are none. A full count means every item has a number.</p>
        <p className={lines.length === items.length ? 'small' : 'muted small'} aria-live="polite">
          <strong>{lines.length} of {keptCount}</strong> items counted{lines.length >= keptCount && keptCount > 0 ? ': full count' : ''}
        </p>
        {keptSet && (
          <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> <span>Show all items ({items.length}), not only the {keptCount} kept here</span></label>
        )}
        <label className="check"><input type="checkbox" checked={onlyEntered} onChange={(e) => setOnlyEntered(e.target.checked)} /> <span>Only items I entered</span></label>
        <div className="search-row">
          <Search size={20} aria-hidden className="search-icon" />
          <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
        </div>

        <CategoryList open={listOpen}>
        {grouped.map(([cat, list]) => (
          <CategorySection key={cat} title={cat} group="report-category" open={listOpen} count={list.length}
            done={list.filter((r) => entries[r.id]?.count != null).length}>
            <ul className="item-list">
              {list.map((r) => {
                const e = entries[r.id] || {};
                return (
                  <li key={r.id} className={e.count != null ? 'item-row on' : 'item-row'}>
                    <div className="item-name static">
                      <span>{r.name}</span>
                      <UnitNote unit={r.unit} />
                      {r.pack_note && <span className="muted small">{r.pack_note}</span>}
                    </div>
                    <Stepper allowBlank value={e.count ?? null} label={`On hand for ${r.name}`}
                      onChange={(v) => edit(r.id, { count: v })} />
                  </li>
                );
              })}
            </ul>
          </CategorySection>
        ))}
        </CategoryList>
        {shown.length === 0 && <EmptyState title="No items match">{search.trim() ? `Nothing matches "${search.trim()}". Check the spelling or try another word.` : "No items entered yet."}</EmptyState>}
      </>}

      <div className="submit-bar">
        {error && <Notice kind="error">{error}</Notice>}
        <NoteToggle label="Note for the supervisors" maxLength={1000} value={note} onChange={(v) => { setNote(v); setSubmissionId(null); }}>
          <button type="button" className="btn btn-primary btn-xl" disabled={busy || !station || (lines.length === 0 && !note.trim())} onClick={send}>
            {busy ? 'Sending…' : !station ? 'Pick a station' : lines.length === 0 && !note.trim() ? 'Enter a count or note'
              : `Send to supervisors${lines.length ? ` (${lines.length} item${lines.length === 1 ? '' : 's'})` : ''}`}
          </button>
        </NoteToggle>
      </div>
    </div>
  );
}
