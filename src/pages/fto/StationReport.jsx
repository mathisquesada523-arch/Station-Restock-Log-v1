import { countCovered } from '../../lib/ftoReport.js';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { newSubmissionId } from '../../lib/device.js';
import { useAuth } from '../../auth/context.js';
import { groupBy, matchesSearch, supplyGroups } from '../../lib/usage.js';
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
  // Items this station keeps (PAR above 0) or has in stock, and which are oxygen tanks (Full +
  // Empty boxes, like a supervisor count). If it cannot be read, every item is listed.
  const kept = useAsync(() => (station
    ? rpc('station_kept_items', { p_location_id: station }).then((r) => (r?.length
      ? { set: new Set(r.map((x) => x.item_id)), tanks: new Set(r.filter((x) => x.tank).map((x) => x.item_id)) }
      : null), () => null)
    : null), `kept-${station}`);
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const [locations, items] = data.data || [[], []];
  const byRegion = useMemo(() => groupBy(locations, (l) => l.region_name || 'Other'), [locations]);
  const tanks = kept.data?.tanks || new Set();
  // A line has a count, and for a tank maybe an empty number (or only that).
  const lines = Object.entries(entries)
    .map(([item_id, e]) => ({ item_id, count: e?.count ?? null, empty: tanks.has(item_id) ? e?.empty ?? null : null }))
    .filter((l) => l.count != null || l.empty != null)
    .map(({ item_id, count, empty }) => ({ item_id, count, ...(empty != null ? { empty } : {}) }));
  const entered = (e) => e?.count != null || e?.empty != null;
  const stationName = locations.find((l) => l.id === station)?.name;

  const edit = (itemId, patch) => {
    setSubmissionId(null);
    setError(null);
    setEntries((e) => ({ ...e, [itemId]: { ...e[itemId], ...patch } }));
  };

  // Numbers belong to one station: switching starts a clean count (asks first if any were typed).
  const changeStation = (id) => {
    if (id === station) return;
    const typed = Object.values(entries).some(entered);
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

  const keptSet = kept.data?.set;
  const base = keptSet && !showAll ? items.filter((r) => keptSet.has(r.id) || entered(entries[r.id])) : items;
  const required = keptSet ? items.filter((r) => keptSet.has(r.id)) : items;
  const keptCount = required.length;
  const covered = countCovered(required, tanks, entries);
  const shown = base.filter((r) => matchesSearch({ name: r.name, category: r.category, pack_note: r.pack_note }, search)
    && (!onlyEntered || entered(entries[r.id])));
  const grouped = supplyGroups(shown);
  const listOpen = Boolean(search.trim()) || onlyEntered;

  return (
    <div className="stack walkthrough">
      <PageHeader title="Station report" sub="Count a station's shelves for the supervisors." />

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
        <p className={covered === keptCount ? 'small' : 'muted small'} aria-live="polite">
          <strong>{covered} of {keptCount}</strong> items counted{covered === keptCount && keptCount > 0 ? ': full count' : ' · enter both tank counts, using 0 for none'}
        </p>
        {keptSet && (
          <label className="check"><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> <span>Show all items ({items.length}), not only the {keptCount} kept or stocked here</span></label>
        )}
        <label className="check"><input type="checkbox" checked={onlyEntered} onChange={(e) => setOnlyEntered(e.target.checked)} /> <span>Only items I entered</span></label>
        <div className="search-row">
          <Search size={20} aria-hidden className="search-icon" />
          <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
        </div>

        <CategoryList open={listOpen}>
        {grouped.map(([cat, list]) => (
          <CategorySection key={cat} title={cat} group="report-category" open={listOpen} count={list.length}
            done={list.filter((r) => entered(entries[r.id])).length}>
            <ul className="item-list">
              {list.map((r) => {
                const e = entries[r.id] || {};
                return (
                  <li key={r.id} className={`${entered(e) ? 'item-row on' : 'item-row'}${tanks.has(r.id) ? ' tank-row' : ''}`}>
                    <div className="item-name static">
                      <span>{r.name}</span>
                      {!tanks.has(r.id) && <UnitNote unit={r.unit} />}
                    </div>
                    {tanks.has(r.id) ? (
                      <div className="tank-steppers">
                        <div className="tank-box"><span>Full</span>
                          <Stepper allowBlank size="md" value={e.count ?? null} label={`full ${r.name} count`}
                            onChange={(v) => edit(r.id, { count: v })} /></div>
                        <div className="tank-box"><span>Empty</span>
                          <Stepper allowBlank size="md" value={e.empty ?? null} label={`empty ${r.name} count`}
                            onChange={(v) => edit(r.id, { empty: v })} /></div>
                      </div>
                    ) : (
                      <Stepper allowBlank value={e.count ?? null} label={`On hand for ${r.name}`}
                        onChange={(v) => edit(r.id, { count: v })} />
                    )}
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
