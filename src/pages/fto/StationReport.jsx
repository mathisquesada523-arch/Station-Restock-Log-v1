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
// come from PAR minus the count). Every item opens at the station's live on-hand (last count,
// minus crew use, plus restocks); only numbers changed, or confirmed with Same, are sent.
// It goes to the supervisors' "FTO reports" list; stock changes only when a supervisor accepts it.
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
  // Live on-hand for this station (needs migration 1600; without it the boxes start blank).
  const [round, setRound] = useState(0);
  const live = useAsync(() => (station
    ? rpc('station_live_counts', { p_location_id: station })
      .then((r) => new Map((r || []).map((x) => [x.item_id, x.on_hand])), () => null)
    : null), `live-${station}-${round}`);
  const liveMap = live.data || null;
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const [locations, items] = data.data || [[], []];
  const byRegion = useMemo(() => groupBy(locations, (l) => l.region_name || 'Other'), [locations]);
  const tanks = kept.data?.tanks || new Set();
  // What a box shows: what was typed, else the live on-hand (prev = the live number).
  const valueOf = (id, typed = entries) => typed[id]
    ?? (liveMap?.has(id) && liveMap.get(id) >= 0 ? { count: liveMap.get(id), prev: liveMap.get(id) } : {});
  // A line has a count (changed from live, or confirmed with Same), and for a tank maybe an empty number.
  const sent = {};
  for (const [item_id, e] of Object.entries(entries)) {
    const count = e?.count != null && (e.prev == null || e.count !== e.prev || e.confirm) ? e.count : null;
    const empty = tanks.has(item_id) ? e?.empty ?? null : null;
    if (count != null || empty != null) sent[item_id] = { count, empty };
  }
  const lines = Object.entries(sent).map(([item_id, { count, empty }]) => ({ item_id, count, ...(empty != null ? { empty } : {}) }));
  const entered = (id) => Boolean(sent[id]);
  const stationName = locations.find((l) => l.id === station)?.name;

  // Same for this category: every item still at its live number is marked counted, same.
  const sameAll = (ids) => {
    setSubmissionId(null);
    setError(null);
    setEntries((cur) => {
      const next = { ...cur };
      for (const id of ids) {
        const e = valueOf(id, cur);
        if (e.prev != null && e.count === e.prev && !e.confirm) next[id] = { ...e, confirm: true };
      }
      return next;
    });
  };

  const edit = (itemId, patch) => {
    setSubmissionId(null);
    setError(null);
    setEntries((e) => ({ ...e, [itemId]: { ...valueOf(itemId, e), ...patch } }));
  };

  // Numbers belong to one station: switching starts a clean count (asks first if any were typed).
  const changeStation = (id) => {
    if (id === station) return;
    const typed = lines.length > 0;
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
      setRound((n) => n + 1);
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
        <Notice kind="ok" title="Submitted">
          {done.duplicate ? 'This report was already submitted.' : `Thanks, your count for ${done.name} is in.`}
        </Notice>
        <button type="button" className="btn btn-primary btn-xl" onClick={() => setDone(null)}>Count another station</button>
        {profile?.home_location_id && <Link to="/stock" className="btn btn-xl">My station</Link>}
      </div>
    );
  }

  const keptSet = kept.data?.set;
  const base = keptSet && !showAll ? items.filter((r) => keptSet.has(r.id) || entered(r.id)) : items;
  const required = keptSet ? items.filter((r) => keptSet.has(r.id)) : items;
  const keptCount = required.length;
  const covered = countCovered(required, tanks, sent);
  const shown = base.filter((r) => matchesSearch({ name: r.name, category: r.category, pack_note: r.pack_note }, search)
    && (!onlyEntered || entered(r.id)));
  const grouped = supplyGroups(shown);
  const listOpen = Boolean(search.trim()) || onlyEntered;

  return (
    <div className="stack walkthrough">
      <PageHeader title="Station report" sub="Count a station's shelves." />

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
        {liveMap && liveMap.size > 0 && (
          <Notice kind="info" title="These are live counts">
            Each box shows what should be on {stationName || 'this station'}'s shelf now (last count, minus crew use, plus restocks). As you count, change any number that is off. Counted the same number? Tap Same. Only changed or Same items are submitted.
          </Notice>
        )}
        <p className={covered === keptCount ? 'small' : 'muted small'} aria-live="polite">
          <strong>{covered} of {keptCount}</strong> items checked{covered === keptCount && keptCount > 0 ? ': full count' : ' · enter both tank counts, using 0 for none'}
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
            done={list.filter((r) => entered(r.id)).length}>
            {(() => {
              const left = list.filter((r) => { const e = valueOf(r.id); return e.prev != null && e.count === e.prev && !e.confirm; });
              return left.length > 1 && (
                <button type="button" className="link-btn small" onClick={() => sameAll(left.map((r) => r.id))}
                  aria-label={`${cat}: mark the ${left.length} unchanged items as counted, same`}>
                  Same for the rest of {cat} ({left.length})
                </button>
              );
            })()}
            <ul className="item-list">
              {list.map((r) => {
                const e = valueOf(r.id);
                const same = e.prev != null && e.count === e.prev;
                return (
                  <li key={r.id} className={`${entered(r.id) ? 'item-row on' : 'item-row'}${tanks.has(r.id) ? ' tank-row' : ''}`}>
                    <div className="item-name static">
                      <span>{r.name}
                        {e.prev != null && e.count != null && e.count !== e.prev && <span className="muted small"> · changed (was {e.prev})</span>}
                        {same && e.confirm && <span className="muted small"> · counted, same</span>}
                      </span>
                      {!tanks.has(r.id) && <UnitNote unit={r.unit} />}
                      {same && !e.confirm && (
                        <button type="button" className="link-btn small" onClick={() => edit(r.id, { confirm: true })}
                          aria-label={`${r.name}: counted the same number`}>Same</button>
                      )}
                      {same && e.confirm && (
                        <button type="button" className="link-btn small" onClick={() => edit(r.id, { confirm: undefined })}>Undo same</button>
                      )}
                    </div>
                    {tanks.has(r.id) ? (
                      <div className="tank-steppers">
                        <div className="tank-box"><span>Full</span>
                          <Stepper allowBlank size="md" value={e.count ?? null} label={`full ${r.name} count`}
                            onChange={(v) => edit(r.id, { count: v, confirm: undefined })} /></div>
                        <div className="tank-box"><span>Empty</span>
                          <Stepper allowBlank size="md" value={e.empty ?? null} label={`empty ${r.name} count`}
                            onChange={(v) => edit(r.id, { empty: v })} /></div>
                      </div>
                    ) : (
                      <Stepper allowBlank value={e.count ?? null} label={`On hand for ${r.name}`}
                        onChange={(v) => edit(r.id, { count: v, confirm: undefined })} />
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
        <NoteToggle label="Note" maxLength={1000} value={note} onChange={(v) => { setNote(v); setSubmissionId(null); }}>
          <button type="button" className="btn btn-primary btn-xl" disabled={busy || !station || (lines.length === 0 && !note.trim())} onClick={send}>
            {busy ? 'Submitting…' : !station ? 'Pick a station' : lines.length === 0 && !note.trim() ? 'Enter a count or note'
              : `Submit${lines.length ? ` (${lines.length} item${lines.length === 1 ? '' : 's'})` : ''}`}
          </button>
        </NoteToggle>
      </div>
    </div>
  );
}
