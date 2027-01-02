import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useItemPacks, useItemUnits } from '../../lib/hooks.js';
import { boxesFromPieces, packCaption, packSize, stockLabel } from '../../lib/pack.js';
import { newSubmissionId, readLocal, writeLocal } from '../../lib/device.js';
import { useAuth } from '../../auth/context.js';
import { MAX_COUNT } from '../../lib/countBoxes.js';
import { matchesSearch, supplyGroups } from '../../lib/usage.js';
import { formatDateTime } from '../../lib/time.js';
import { asideLines, asideQty, badAsides, changedEntries, countDraftKey, draftItemCount, emptyTankChanges, groupForCount, hubLooseCount, lastCountEntries, onHandEntries, walkthroughLines } from '../../lib/walkthrough.js';
import { naturalByGroup } from '../../lib/sort.js';
import { LastCounted } from '../../components/StockView.jsx';
import BoxCount from '../../components/BoxCount.jsx';
import { CategoryList, CategorySection, Loading, Modal, Notice, PageHeader, Stepper, UnitNote, NoteToggle, EmptyState } from '../../components/ui.jsx';
import { countedAsEach, qtyLabel, unitPlural } from '../../lib/units.js';

// A station count: every item opens at its live on-hand (last count, minus crew use, plus
// restocks). Change only what you counted and Save: only changed (or confirmed) items are
// recorded. Counts SET stock (they never add). Needs come from PAR minus on-hand only.
export default function Walkthrough() {
  const { id } = useParams();
  const { session } = useAuth();
  const key = countDraftKey(session?.user?.id, id);
  const last = useAsync(async () => {
    const [events, snapshot] = await Promise.all([
      query((sb) => sb.from('stock_events')
        .select('item_id, quantity, recorded_at, expiry_date, is_void, event_type')
        .eq('location_id', id).eq('event_type', 'count').eq('is_void', false)
        .order('recorded_at', { ascending: false }).limit(1000)),
      rpc('count_snapshot', { p_location_id: id, p_report: false }),
    ]);
    const lastCount = lastCountEntries(events);
    return { ...snapshot, at: lastCount.at, entries: onHandEntries(import.meta.env.MODE === 'demo' ? snapshot.rows.filter(r => r.last_count_at) : snapshot.rows, lastCount) };
  }, `last-count-${id}`);
  if (last.error) return <Notice kind="error">{last.error} <button type="button" onClick={last.reload}>Retry</button></Notice>;
  if (last.loading || last.refreshing || last.data?.station !== id) return <Loading />;
  return <CountWalkthrough key={key ?? id} id={id} draftKey={key} prefill={last.data} restart={last.reload} />;
}

function CountWalkthrough({ id, draftKey, prefill, restart }) {
  const { state } = useLocation();
  const navigate = useNavigate();

  const units = useItemUnits(query);
  const packs = useItemPacks(query);
  const rows = useMemo(() => naturalByGroup(prefill.rows, (r) => r.category, (r) => r.item_name), [prefill.rows]);
  const isHub = rows[0]?.location_type === 'hub';
  // Oxygen tanks here (none at the hub or Station 32): fulls are counted like any item, empties get their own box.
  const oxygen = useAsync(() => rpc('oxygen_status', { p_location: id }).catch(() => []), `oxygen-${id}`);
  const tanks = useMemo(() => new Map((oxygen.data || []).map((r) => [r.item_id, r])), [oxygen.data]);
  // Storage spots are optional (and need the Dec 15 database update); without them the count is by category.
  const layout = useAsync(() => rpc('storage_layout', { p_location_id: id }).catch(() => []), `layout-${id}`);
  const spots = layout.data || [];
  const groupKey = `restock.count-group.${id}`;
  const [groupMode, setGroupModeState] = useState(() => readLocal(groupKey, 'category'));
  const setGroupMode = (m) => { setGroupModeState(m); writeLocal(groupKey, m); };

  const [savedDraft] = useState(() => draftKey ? readLocal(draftKey, null) : null);
  // Every item starts at today's on-hand; a draft on this device wins for what it holds.
  const [entries, setEntries] = useState(() => ({ ...prefill.entries, ...(savedDraft?.entries ?? {}) }));
  const stationEntries = useMemo(() => {
    const next = {};
    for (const [itemId, entry] of Object.entries(entries)) {
      if (!entry || entry.packSplit || entry.count == null || !packSize(packs[itemId])) {
        next[itemId] = entry;
        continue;
      }
      const split = boxesFromPieces(entry.count, packs[itemId]);
      const prevSplit = entry.prev == null ? null : boxesFromPieces(entry.prev, packs[itemId]);
      next[itemId] = {
        ...entry,
        count: split.boxes,
        loose: entry.loose ?? split.loose,
        prev: prevSplit ? prevSplit.boxes : entry.prev,
        prevLoose: prevSplit ? prevSplit.loose : entry.prevLoose,
        packSplit: true,
      };
    }
    return next;
  }, [entries, packs]);
  const [conflict, setConflict] = useState(null);
  // Never attach a fresh baseline to a previously entered draft count.
  const [versions] = useState(() => {
    const result = { ...prefill.versions };
    for (const k of Object.keys(savedDraft?.entries ?? {})) {
      result[k] = savedDraft.versions ? savedDraft.versions[k] : 'unverified';
    }
    return result;
  });
  const [search, setSearch] = useState('');
  const [onlyEntered, setOnlyEntered] = useState(false);
  const [note, setNote] = useState(savedDraft?.note ?? '');
  const [submissionId, setSubmissionId] = useState(savedDraft?.submissionId ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);
  const [boxItem, setBoxItem] = useState(null);
  const [looseItem, setLooseItem] = useState(null);
  const [looseDraft, setLooseDraft] = useState('');

  // Every number typed is kept on this device as it is typed (a save point), so a count
  // can be left for a call and finished later. Nothing changes stock until Save.
  useEffect(() => {
    if (!draftKey) return;
    // Only typed (changed) numbers are kept; an Edit refills the rest from today's on-hand.
    const typed = changedEntries(stationEntries);
    const keep = draftItemCount({ entries: typed }) > 0 || note.trim() !== '';
    writeLocal(draftKey, keep ? { entries: typed, versions, note, submissionId, savedAt: new Date().toISOString() } : null);
  }, [draftKey, stationEntries, note, submissionId, versions]);

  const lines = walkthroughLines(changedEntries(stationEntries));
  const asides = asideLines(stationEntries);
  const tooMuchAside = badAsides(stationEntries);
  const emptyFixes = emptyTankChanges(stationEntries, oxygen.data);
  const total = lines.length + emptyFixes.filter((f) => !lines.some((l) => l.item_id === f.item_id)).length;
  const changedCount = Object.keys(changedEntries(stationEntries)).filter((k) => stationEntries[k]?.count != null).length;
  const lastCount = rows.reduce((best, r) => (r.last_count_at && (!best || r.last_count_at > best.last_count_at) ? r : best), null);

  const edit = (itemId, patch) => {
    setSubmissionId(null);
    setError(null);
    setEntries((e) => ({ ...e, [itemId]: { ...(stationEntries[itemId] || e[itemId]), ...patch, packSplit: true } }));
  };

  const send = async () => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('save_checked_count', {
        p_location_id: id, p_report: false, p_versions: versions,
        p_lines: lines, p_empties: emptyFixes,
        p_client_submission_id: sid, p_note: note.trim() || null,
      });
      if (r.status === 'conflict') {
        setConflict(r.items);
        return;
      }
      r.empties = emptyFixes.length;
      if (emptyFixes.length) oxygen.reload();
      // Extras taken out of the count wait on the Set aside list for an Add elsewhere.
      if (asides.length) {
        const a = await rpc('record_set_aside', { p_location_id: id, p_lines: asides, p_client_submission_id: `${sid}-aside` });
        r.asides = asides.reduce((n, l) => n + l.qty, 0);
        r.asideLines = a?.set_aside ?? asides.length;
      }
      setDone(r);
      setNote('');
      setSubmissionId(null);
      writeLocal(draftKey, null);
      setEntries({});
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const name = rows[0]?.location_name || 'Station';

  if (done) {
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Count saved">
          {done.duplicate ? 'This count was already saved.' : `${done.counts} item${done.counts === 1 ? '' : 's'} updated at ${name}.`}
          {done.empties > 0 && ` Empty tanks updated for ${done.empties} tank size${done.empties === 1 ? '' : 's'}.`}
          {done.asides > 0 && ` ${done.asides} extra${done.asides === 1 ? '' : 's'} set aside: add them at another station with Add (they wait on the Set aside list).`}
          </Notice>
        {!isHub && <Link to={`/stations/${id}/restock`} className="btn btn-primary btn-xl">Restock {name} now</Link>}
        {state?.needsSearch && <Link to={{ pathname: '/needs', search: state.needsSearch }} className="btn btn-xl">Back to regional needs</Link>}
        <Link to={`/stations/${id}`} className="btn btn-xl">Back to {name}</Link>
        <button type="button" className="btn" onClick={restart}>Update more items</button>
      </div>
    );
  }

  const shown = rows.filter((r) =>
    matchesSearch({ name: r.item_name, category: r.category, pack_note: r.pack_note }, search)
    && (!onlyEntered || isTyped(stationEntries[r.item_id])));
  const grouped = groupForCount(shown, spots, groupMode, supplyGroups);
  const listOpen = Boolean(search.trim()) || onlyEntered;

  return (
    <div className="stack walkthrough">
      <p><Link to={`/stations/${id}`} className="back-link">← {name}</Link></p>
      <PageHeader eyebrow={isHub ? 'Hub count' : 'Station count'} title={name} sub={<LastCounted at={lastCount?.last_count_at} by={lastCount?.last_count_by_name} />} />

      <p className="muted small">
        Every item shows what should be on the shelf now{prefill.at ? <> (last count {formatDateTime(prefill.at)}, minus crew use, plus restocks)</> : ' (minus crew use, plus restocks)'}. Change only the items you counted, then press Save. Only those are saved{changedCount ? ` (${changedCount} so far)` : ''}. Counted the same number? Tap Same to record it.
      </p>
      {(spots.length > 0 || isHub) && (
        <div className="row-wrap">
          {spots.length > 0 && <div className="segmented" role="radiogroup" aria-label="List items">
            <button type="button" role="radio" aria-checked={groupMode !== 'spot'} className={groupMode !== 'spot' ? 'seg on' : 'seg'} onClick={() => setGroupMode('category')}>By category</button>
            <button type="button" role="radio" aria-checked={groupMode === 'spot'} className={groupMode === 'spot' ? 'seg on' : 'seg'} onClick={() => setGroupMode('spot')}>By storage spot</button>
          </div>}
          <Link to={`/stations/${id}/spots`} className="link-btn small">{spots.length ? 'Edit storage spots' : 'Set up storage spots (count by where things sit)'}</Link>
        </div>
      )}
      {spots.length > 0 && <p className="muted small">Switching views keeps every number you typed. Each item is counted once, wherever it is listed.</p>}
      <div className="row-wrap">
        <label className="check"><input type="checkbox" checked={onlyEntered} onChange={(e) => setOnlyEntered(e.target.checked)} /> <span>Only items I changed</span></label>
      </div>
      {savedDraft && draftItemCount(savedDraft) > 0 && (
        <Notice kind="ok">Picked up where you left off: {draftItemCount(savedDraft)} item{draftItemCount(savedDraft) === 1 ? '' : 's'} already entered{savedDraft.savedAt ? ` (${formatDateTime(savedDraft.savedAt)})` : ''}. Keep going, then press Save.</Notice>
      )}
      {draftKey && total > 0 && (
        <details className="card small">
          <summary>Your count is kept on this device as you type</summary>
          <p>Every number you type is kept as you go. If you have to leave, press "Save and finish later" (or just close the app). Come back to this station on this device, signed in as you, and press Continue count. Stock only changes when you press Save.</p>
          <button type="button" className="link-btn" disabled={busy} onClick={() => {
            setEntries({});
            setNote('');
            setSubmissionId(null);
            setError(null);
          }}>Discard draft</button>
        </details>
      )}
      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
      </div>

      <CategoryList open={listOpen}>
      {grouped.map(([cat, list]) => (
        <CategorySection key={cat} title={cat} group="count-category" open={listOpen} count={list.length}
          done={list.filter((r) => isTyped(stationEntries[r.item_id])).length}>
          <ul className="item-list">
            {list.map((r) => {
              const e = stationEntries[r.item_id] || {};
              const val = e.count ?? null;
              const tank = tanks.get(r.item_id);
              const tankCount = Boolean(tank);
              const same = e.prev != null && e.count === e.prev;
              return (
                <li key={r.item_id} className={`${isTyped(e) ? 'item-row on' : 'item-row'}${tankCount ? ' tank-row' : ''}`}>
                  <div className="item-name static">
                    <span>{r.item_name}</span>
                    {!tank && <UnitNote unit={units[r.item_id]} />}
                    <span className="muted small">
                      {import.meta.env.MODE === 'demo' && !r.last_count_at ? 'Not counted' : tank ? `${r.on_hand} full · ${tank.empties} empty` : `On hand ${stockLabel(r.on_hand, packs[r.item_id] || { unit: units[r.item_id] })}`}{r.par_set ? ` · PAR ${stockLabel(r.par, packs[r.item_id] || { unit: units[r.item_id] })}` : ' · PAR not set'}
                      {e.prev != null && e.count !== e.prev && ' · changed'}
                      {same && e.confirm && ' · counted, same'}
                    </span>
                    {same && !e.confirm && !asideQty(e) && (
                      <button type="button" className="link-btn small" disabled={busy} onClick={() => edit(r.item_id, { confirm: true })}
                        aria-label={`${r.item_name}: counted the same number`}>Same</button>
                    )}
                    {same && e.confirm && (
                      <button type="button" className="link-btn small" disabled={busy} onClick={() => edit(r.item_id, { confirm: undefined })}>Undo same</button>
                    )}
                    {!isHub && !tank && e.count > 0 && (e.aside != null || (r.par_set && e.count > r.par)) && (e.aside == null ? (
                      <button type="button" className="link-btn small" disabled={busy}
                        onClick={() => edit(r.item_id, { aside: r.par_set && e.count > r.par ? e.count - r.par : 1 })}
                        aria-label={`Set aside extra ${r.item_name}`}>
                        Set aside extra{r.par_set && e.count > r.par ? ` (${e.count - r.par} over PAR)` : ''}
                      </button>
                    ) : (
                      <div className="aside-row">
                        <span className="small">Set aside</span>
                        <Stepper size="md" value={e.aside} min={1} max={e.count} unit={units[r.item_id]} label={`set aside ${r.item_name}`}
                          onChange={(v) => edit(r.item_id, { aside: v })} />
                        <span className={e.aside > e.count ? 'small error-text' : 'muted small'}>
                          {e.aside > e.count ? 'More than you counted' : `Shelf keeps ${e.count - e.aside}`}
                        </span>
                        <button type="button" className="link-btn small" disabled={busy} onClick={() => edit(r.item_id, { aside: undefined })}>Undo</button>
                      </div>
                    ))}
                    {r.tracks_expiry && e.count != null && (
                      <label className="inline-field small">
                        Earliest expiry <input type="date" value={e.expiry || ''} onChange={(ev) => edit(r.item_id, { expiry: ev.target.value })} />
                      </label>
                    )}
                    {isHub && (
                      <div className="row-wrap">
                        <button type="button" className="link-btn small" disabled={busy} onClick={() => setBoxItem(r)}
                          aria-label={`Count ${r.item_name} by box`}>Use boxes</button>
                        <button type="button" className="link-btn small" disabled={busy} onClick={() => {
                          setLooseDraft(e.hubLoose == null ? '' : String(e.hubLoose));
                          setLooseItem(r);
                        }} aria-label={`Add loose items for ${r.item_name}`}>{e.hubLoose == null ? 'Add loose items' : 'Edit loose items'}</button>
                        {e.boxed != null && <span className="muted small">{qtyLabel(e.boxed, units[r.item_id])} boxed</span>}
                        {e.hubLoose != null && <span className="muted small">{qtyLabel(e.hubLoose, units[r.item_id])} loose</span>}
                      </div>
                    )}
                  </div>
                  {tankCount ? (
                    <div className="tank-steppers">
                      <div className="tank-box"><span>Full</span>
                        <Stepper allowBlank size="md" value={val} label={`full ${r.item_name} count`}
                          onChange={(v) => edit(r.item_id, { count: v, confirm: undefined })} /></div>
                      <div className="tank-box"><span>Empty</span>
                        <Stepper allowBlank size="md" value={e.empty ?? null} label={`empty ${r.item_name} count`}
                          onChange={(v) => edit(r.item_id, { empty: v })} /></div>
                    </div>
                  ) : (
                    <Stepper allowBlank value={val} unit={units[r.item_id]} label={`count for ${r.item_name}`}
                      onChange={(v) => edit(r.item_id, { count: v, confirm: undefined, boxed: undefined })} />
                  )}
                  {packSize(packs[r.item_id]) && !tankCount && (
                    <label className="inline-field small">
                      Loose pieces
                      <input inputMode="numeric" value={e.loose ?? ''} onChange={(ev) => edit(r.item_id, { loose: ev.target.value === '' ? 0 : Number(ev.target.value.replace(/[^\d]/g, '')), confirm: undefined })} />
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        </CategorySection>
      ))}
      </CategoryList>
      {shown.length === 0 && search.trim() && <EmptyState title="No items match">Nothing matches "{search.trim()}". Check the spelling or try another word.</EmptyState>}

      <Modal open={Boolean(conflict)} title="Recount needed" onClose={() => setConflict(null)}
        actions={<button type="button" className="btn btn-primary" onClick={() => {
          const keep = changedEntries(stationEntries);
          for (const k of conflict) delete keep[k];
          writeLocal(draftKey, { entries: keep, versions, note, savedAt: new Date().toISOString() });
          restart();
        }}>Refresh affected items</button>}>
        Stock changed or the saved count could not be verified. Nothing saved.
        Refresh to clear only these entries and count them again. Other entries are kept.
        <ul>{rows.filter(r => conflict?.includes(r.item_id)).map(r => <li key={r.item_id}>{r.item_name}</li>)}</ul>
      </Modal>
      <div className="submit-bar">
        {error && <Notice kind="error">{error}</Notice>}
        {tooMuchAside.length > 0 && <Notice kind="error">More is set aside than was counted for {tooMuchAside.length} item{tooMuchAside.length === 1 ? '' : 's'}. Fix it to save.</Notice>}
        <NoteToggle value={note} onChange={(v) => { setNote(v); setSubmissionId(null); }}>
          <button type="button" className="btn btn-primary btn-xl" disabled={busy || total === 0 || tooMuchAside.length > 0} onClick={() => send()}>
            {busy ? 'Saving…' : total === 0 ? 'Change a number to save' : `Save ${total} item${total === 1 ? '' : 's'}`}
          </button>
        </NoteToggle>
        {draftKey && total > 0 && (
          <button type="button" className="btn" disabled={busy} onClick={() => navigate(`/stations/${id}`, { state: { draftKept: total } })}>
            Save and finish later
          </button>
        )}
      </div>

      {boxItem && (
        <BoxCount name={boxItem.item_name} packNote={packCaption({ ...boxItem, ...(packs[boxItem.item_id] || {}) })} unit={units[boxItem.item_id] || 'each'}
          max={MAX_COUNT}
          onClose={() => setBoxItem(null)}
          onApply={(count) => {
            edit(boxItem.item_id, { boxed: count, loose: undefined, count });
            setBoxItem(null);
          }} />
      )}
      {looseItem && (() => {
        const entry = stationEntries[looseItem.item_id] ?? {};
        const base = entry.boxed ?? ((entry.count ?? 0) - (entry.hubLoose ?? 0));
        const loose = /^\d+$/.test(looseDraft) ? Number(looseDraft) : NaN;
        const total = base + loose;
        const valid = Number.isSafeInteger(total) && total <= MAX_COUNT;
        const looseUnit = units[looseItem.item_id];
        return <Modal open title={`${looseItem.item_name}: loose ${countedAsEach(looseUnit) ? 'items' : unitPlural(looseUnit)}`} onClose={() => setLooseItem(null)}
          actions={<>
            <button type="button" className="btn" onClick={() => setLooseItem(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={!valid} onClick={() => {
              edit(looseItem.item_id, hubLooseCount({ ...entry, boxed: base }, loose));
              setLooseItem(null);
            }}>Use loose count</button>
          </>}>
          <label className="field"><span>{countedAsEach(looseUnit) ? 'Loose individual items' : `Loose ${unitPlural(looseUnit)}`}</span>
            <input inputMode="numeric" value={looseDraft} onChange={(event) => setLooseDraft(event.target.value)} />
          </label>
          <p aria-live="polite">{valid ? `Count total: ${qtyLabel(total, looseUnit)}` : `Enter a whole number from 0 to ${(MAX_COUNT - base).toLocaleString()}.`}</p>
        </Modal>;
      })()}

    </div>
  );
}

// Typed in this count: a number with nothing to compare (new), one changed from today's
// on-hand, or the same number confirmed with Same.
function isTyped(e) {
  if (!e) return false;
  if (e.empty != null || e.confirm || asideQty(e)) return true;
  return e.count != null && (e.prev == null || e.count !== e.prev);
}
