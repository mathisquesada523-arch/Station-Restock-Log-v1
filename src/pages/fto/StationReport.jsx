import { countCovered } from '../../lib/ftoReport.js';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Search } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync, useItemPacks } from '../../lib/hooks.js';
import { query } from '../../lib/supabase.js';
import { boxesFromPieces, packSize } from '../../lib/pack.js';
import { newSubmissionId } from '../../lib/device.js';
import { useAuth } from '../../auth/context.js';
import { groupBy, matchesSearch, supplyGroups } from '../../lib/usage.js';
import { CategoryList, CategorySection, Loading, Modal, Notice, PageHeader, Stepper, UnitNote, NoteToggle, EmptyState } from '../../components/ui.jsx';
import { askConfirm } from '../../lib/ask.js';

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
  const [round, setRound] = useState(0);
  const [conflict, setConflict] = useState(null);
  const live = useAsync(() => (station
    ? rpc('count_snapshot', { p_location_id: station, p_report: true }).then(r => ({ ...r, round }))
    : null), `live-${station}-${round}`);
  const ready = live.data?.station === station && live.data?.round === round;
  const packs = useItemPacks(query);
  const liveMap = ready ? new Map(live.data.rows.map((x) => {
    const item = packs[x.item_id];
    if (!packSize(item) || x.on_hand == null || x.on_hand < 0) return [x.item_id, x.on_hand];
    return [x.item_id, boxesFromPieces(x.on_hand, item).boxes];
  })) : null;
  const liveLoose = ready ? new Map(live.data.rows.map((x) => {
    const item = packs[x.item_id];
    if (!packSize(item) || x.on_hand == null || x.on_hand < 0) return [x.item_id, 0];
    return [x.item_id, boxesFromPieces(x.on_hand, item).loose];
  })) : null;
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const [locations, items] = data.data || [[], []];
  const byRegion = groupBy(locations, (l) => l.region_name || 'Other');
  const tanks = kept.data?.tanks || new Set();
  // What a box shows: what was typed, else the live on-hand (prev = the live number). An item
  // with no stock row here has 0 on hand, so it shows 0 (not a blank box). Below zero stays
  // blank so the FTO types the real number.
  const liveOf = (id) => (liveMap ? liveMap.get(id) ?? 0 : null);
  const valueOf = (id, typed = entries) => typed[id]
    ?? (liveMap && liveOf(id) >= 0 ? { count: liveOf(id), prev: liveOf(id) } : {});
  // A line has a count (changed from live, or confirmed with Same), and for a tank maybe an empty number.
  const sent = {};
  for (const [item_id, e] of Object.entries(entries)) {
    const looseChanged = packSize(packs[item_id]) && (e?.loose ?? liveLoose?.get(item_id) ?? 0) !== (liveLoose?.get(item_id) ?? 0);
    const count = e?.count != null && (e.prev == null || e.count !== e.prev || e.confirm || looseChanged) ? e.count : null;
    const empty = tanks.has(item_id) ? e?.empty ?? null : null;
    if (count != null || empty != null) sent[item_id] = { count, empty };
  }
  const lines = Object.entries(sent).map(([item_id, { count, empty }]) => {
    const loose = entries[item_id]?.loose ?? liveLoose?.get(item_id) ?? 0;
    return { item_id, count, ...(packSize(packs[item_id]) ? { loose } : {}), ...(empty != null ? { empty } : {}) };
  });
  const entered = (id) => Boolean(sent[id]);
  const stationName = locations.find((l) => l.id === station)?.name;

  const edit = (itemId, patch) => {
    setSubmissionId(null);
    setError(null);
    setEntries((e) => ({ ...e, [itemId]: { version: live.data.versions[itemId] ?? null, ...valueOf(itemId, e), ...patch } }));
  };

  // Numbers belong to one station: switching starts a clean count (asks first if any were typed).
  const changeStation = async (id) => {
    if (id === station) return;
    const typed = lines.length > 0;
    if (typed && !(await askConfirm('Switch station? The numbers you typed will be cleared.', 'Switch station'))) return;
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
      const r = await rpc('save_checked_count', {
        p_report: true, p_versions: Object.fromEntries(lines.map(({ item_id }) => [item_id, entries[item_id].version])),
        p_location_id: station, p_lines: lines, p_note: note.trim() || null, p_client_submission_id: sid,
      });
      if (r.status === 'conflict') {
        setConflict(r.items);
        return;
      }
      setDone({ ...r, name: stationName, noteOnly: lines.length === 0 });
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
          {done.duplicate ? 'This report was already submitted.' : `Thanks, your ${done.noteOnly ? 'note' : 'count'} for ${done.name} is in.`}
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

      {station && !ready && (live.error ? <Notice kind="error">{live.error} <button type="button" onClick={live.reload}>Retry</button></Notice> : <Loading />)}
      {station && ready && <>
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
            <ul className="item-list">
              {list.map((r) => {
                const e = valueOf(r.id);
                const same = e.prev != null && e.count === e.prev;
                return (
                  <li key={r.id} className={`${entered(r.id) ? 'item-row on' : 'item-row'}${tanks.has(r.id) ? ' tank-row' : ''}`}>
                    <div className="item-name static">
                      <span>{r.name}
                        {e.prev != null && e.count != null && e.count !== e.prev && <span className="muted small"> · changed (was {e.prev})</span>}
                      </span>
                      {!tanks.has(r.id) && <UnitNote unit={r.unit} />}
                    </div>
                    <div className="count-right">
                    {/* Same: a small tick box right beside the count (hidden, but keeping its place, once the number is changed). */}
                    <button type="button" className={`same-check${e.confirm ? ' on' : ''}`}
                      style={same ? undefined : { visibility: 'hidden' }} tabIndex={same ? 0 : -1}
                      aria-pressed={Boolean(same && e.confirm)} aria-label={`${r.name}: counted the same number`}
                      onClick={() => edit(r.id, { confirm: e.confirm ? undefined : true })}>
                      <Check size={15} strokeWidth={2.5} aria-hidden />
                      <span className="same-text" aria-hidden>Same</span>
                    </button>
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
                    {packSize(packs[r.id]) && !tanks.has(r.id) && (
                      <label className="inline-field small">Loose pieces
                        <input inputMode="numeric" value={e.loose ?? liveLoose?.get(r.id) ?? ''} onChange={(ev) => edit(r.id, { loose: ev.target.value === '' ? 0 : Number(ev.target.value.replace(/[^\d]/g, '')), confirm: undefined })} />
                      </label>
                    )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </CategorySection>
        ))}
        </CategoryList>
        {shown.length === 0 && <EmptyState title="No items match">{search.trim() ? `Nothing matches "${search.trim()}". Check the spelling or try another word.` : "No items entered yet."}</EmptyState>}
      </>}

      <Modal open={Boolean(conflict)} title="Recount needed" onClose={() => setConflict(null)}
        actions={<button type="button" className="btn btn-primary" onClick={() => {
          setEntries(Object.fromEntries(Object.entries(entries).filter(([id]) => !conflict.includes(id))));
          setOnlyEntered(false);
          setSearch('');
          setConflict(null);
          setSubmissionId(null);
          setRound(n => n + 1);
        }}>Refresh affected items</button>}>
        Stock changed. Nothing submitted. Refresh to clear only these entries and count them again. Other entries are kept.
        <ul>{items.filter(i => conflict?.includes(i.id)).map(i => <li key={i.id}>{i.name}</li>)}</ul>
      </Modal>
      <div className="submit-bar">
        {error && <Notice kind="error">{error}</Notice>}
        <NoteToggle label="Note" maxLength={1000} value={note} onChange={(v) => { setNote(v); setSubmissionId(null); }}>
          <button type="button" className="btn btn-primary btn-xl" disabled={busy || !ready || !station || (lines.length === 0 && !note.trim())} onClick={send}>
            {busy ? 'Submitting…' : !station ? 'Pick a station' : lines.length === 0 && !note.trim() ? 'Enter a count or note'
              : `Submit${lines.length ? ` (${lines.length} item${lines.length === 1 ? '' : 's'})` : ''}`}
          </button>
        </NoteToggle>
      </div>
    </div>
  );
}
