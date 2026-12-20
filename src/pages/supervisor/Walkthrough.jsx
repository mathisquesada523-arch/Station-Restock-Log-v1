import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useItemUnits } from '../../lib/hooks.js';
import { newSubmissionId, readLocal, writeLocal } from '../../lib/device.js';
import { useAuth } from '../../auth/context.js';
import { MAX_COUNT } from '../../lib/countBoxes.js';
import { matchesSearch, supplyGroups } from '../../lib/usage.js';
import { formatDateTime } from '../../lib/time.js';
import { asideLines, badAsides, changedEntries, countDraftKey, draftItemCount, emptyTankChanges, groupForCount, lastCountEntries, onHandEntries, walkthroughLines } from '../../lib/walkthrough.js';
import { naturalByGroup } from '../../lib/sort.js';
import { LastCounted } from '../../components/StockView.jsx';
import BoxCount from '../../components/BoxCount.jsx';
import { CategoryList, CategorySection, Loading, Modal, Notice, PageHeader, Stepper, UnitNote, NoteToggle, EmptyState } from '../../components/ui.jsx';

// A station walkthrough: enter on-hand counts and/or what the station needs.
// Counts SET stock (they never add). Needs don't change stock; they feed the Needs list.
export default function Walkthrough() {
  const { id } = useParams();
  const { session } = useAuth();
  const [params] = useSearchParams();
  const key = countDraftKey(session?.user?.id, id, params.get('mode') === 'need');
  // ?continue=1 (station page > Edit > Yes), or an unfinished Edit kept on this device:
  // every item opens filled with what should be there now, so only differences are typed.
  const cont = params.get('continue') === '1' || Boolean(key && readLocal(key, null)?.edit);
  const last = useAsync(async () => {
    if (!cont) return null;
    const [events, rows] = await Promise.all([
      query((sb) => sb.from('stock_events')
        .select('item_id, quantity, recorded_at, expiry_date, is_void, event_type')
        .eq('location_id', id).eq('event_type', 'count').eq('is_void', false)
        .order('recorded_at', { ascending: false }).limit(1000)),
      rpc('stock_levels', { p_location: id }),
    ]);
    const lastCount = lastCountEntries(events);
    return { at: lastCount.at, entries: onHandEntries(rows, lastCount) };
  }, `last-count-${id}-${cont}`);
  if (cont && last.loading && !last.data) return <Loading />;
  if (cont && last.error) return <Notice kind="error">{last.error}</Notice>;
  return <CountWalkthrough key={`${key ?? id}-${cont}`} id={id} draftKey={key} prefill={last.data} />;
}

function CountWalkthrough({ id, draftKey, prefill }) {
  const { state } = useLocation();
  const navigate = useNavigate();
  // ?mode=need = "Jot down needs": a quick list of what the station needs, no counting.
  const [params] = useSearchParams();
  const jot = params.get('mode') === 'need';
  const stock = useAsync(() => rpc('stock_levels', { p_location: id }), id);
  const units = useItemUnits(query);
  const rows = useMemo(() => naturalByGroup(stock.data || [], (r) => r.category, (r) => r.item_name), [stock.data]);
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

  const [mode, setMode] = useState(jot ? 'need' : 'count');
  const [savedDraft] = useState(() => draftKey ? readLocal(draftKey, null) : null);
  // Edit: every item starts at today's on-hand; a draft on this device wins for what it holds.
  const continuing = Boolean(prefill);
  const [entries, setEntries] = useState(() => (continuing
    ? { ...prefill.entries, ...(savedDraft?.entries ?? {}) }
    : savedDraft?.entries ?? {}));
  const [search, setSearch] = useState('');
  const [onlyEntered, setOnlyEntered] = useState(false);
  const [note, setNote] = useState(savedDraft?.note ?? '');
  const [submissionId, setSubmissionId] = useState(savedDraft?.submissionId ?? null);
  const [confirm, setConfirm] = useState(null);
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
    const typed = changedEntries(entries);
    const keep = draftItemCount({ entries: typed }) > 0 || note.trim() !== '';
    writeLocal(draftKey, keep ? { entries: typed, note, submissionId, edit: continuing, savedAt: new Date().toISOString() } : null);
  }, [draftKey, entries, note, submissionId, continuing]);

  const lines = walkthroughLines(changedEntries(entries));
  const asides = jot ? [] : asideLines(entries);
  const tooMuchAside = jot ? [] : badAsides(entries);
  const emptyFixes = jot ? [] : emptyTankChanges(entries, oxygen.data);
  const total = lines.length + emptyFixes.filter((f) => !lines.some((l) => l.item_id === f.item_id)).length;
  const changedCount = Object.keys(changedEntries(entries)).filter((k) => entries[k]?.count != null || entries[k]?.need != null).length;
  const lastCount = rows.reduce((best, r) => (r.last_count_at && (!best || r.last_count_at > best.last_count_at) ? r : best), null);

  const edit = (itemId, patch) => {
    setSubmissionId(null);
    setError(null);
    setEntries((e) => ({ ...e, [itemId]: { ...e[itemId], ...patch } }));
  };

  const fillFromPar = () => {
    setSubmissionId(null);
    setEntries((e) => {
      const next = { ...e };
      for (const r of rows) {
        if (!r.par_set) continue;
        const cur = next[r.item_id] || {};
        if (cur.need !== undefined && cur.need !== null) continue;
        const onHand = cur.count ?? r.on_hand;
        const need = Math.max(r.par - onHand, 0);
        if (need > 0) next[r.item_id] = { ...cur, need, source: 'computed_from_par' };
      }
      return next;
    });
    setMode('need');
  };

  const send = async (confirmRecount = false) => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const r = lines.length ? await rpc('record_walkthrough', {
        p_location_id: id,
        p_lines: lines,
        p_confirm_recount: confirmRecount || continuing,
        p_client_submission_id: sid,
        p_note: note.trim() || null,
      }) : { status: 'ok', counts: 0, needs: 0 };
      // Empty tanks: saved only after the count went through (setting a number twice is harmless).
      if (r.status !== 'confirm_needed') {
        for (const f of emptyFixes) await rpc('set_empty_tanks', { p_location_id: id, p_full_item_id: f.item_id, p_qty: f.qty });
        r.empties = emptyFixes.length;
        if (emptyFixes.length) oxygen.reload();
        // Extras taken out of the count wait on the Set aside list for an Add elsewhere.
        if (asides.length) {
          const a = await rpc('record_set_aside', { p_location_id: id, p_lines: asides, p_client_submission_id: `${sid}-aside` });
          r.asides = asides.reduce((n, l) => n + l.qty, 0);
          r.asideLines = a?.set_aside ?? asides.length;
        }
      }
      if (r.status === 'confirm_needed') {
        setConfirm(r);
      } else {
        setConfirm(null);
        setDone(r);
        setEntries({});
        setNote('');
        setSubmissionId(null);
        stock.reload();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (stock.loading && !stock.data) return <Loading />;
  if (stock.error && !stock.data) return <Notice kind="error">{stock.error}</Notice>;

  const name = rows[0]?.location_name || 'Station';

  if (done) {
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title={jot ? 'Needs saved' : 'Count or needs saved'}>
          {done.duplicate ? 'This entry was already saved.' : jot ? `${done.needs} need${done.needs === 1 ? '' : 's'} written down for ${name}. They show on Needs (Temporarily: Inventory Needs).` : `${done.counts} count${done.counts === 1 ? '' : 's'} and ${done.needs} need${done.needs === 1 ? '' : 's'} recorded for ${name}.`}
          {done.empties > 0 && ` Empty tanks updated for ${done.empties} tank size${done.empties === 1 ? '' : 's'}.`}
          {done.asides > 0 && ` ${done.asides} extra${done.asides === 1 ? '' : 's'} set aside: add them at another station with Add (they wait on the Set aside list).`}
          {done.replaced > 0 && ` ${done.replaced} older need${done.replaced === 1 ? ' was' : 's were'} replaced.`}
        </Notice>
        {!isHub && !jot && <Link to={`/stations/${id}/restock`} className="btn btn-primary btn-xl">Restock {name} now</Link>}
        {jot && <Link to="/needs" className="btn btn-primary btn-xl">Open Needs</Link>}
        {state?.needsSearch && <Link to={{ pathname: '/needs', search: state.needsSearch }} className="btn btn-xl">Back to regional needs</Link>}
        <Link to={`/stations/${id}`} className="btn btn-xl">Back to {name}</Link>
        <button type="button" className="btn" onClick={() => setDone(null)}>Enter more</button>
      </div>
    );
  }

  const shown = rows.filter((r) =>
    matchesSearch({ name: r.item_name, category: r.category, pack_note: r.pack_note }, search)
    && (!onlyEntered || isTyped(entries[r.item_id])));
  const grouped = groupForCount(shown, spots, groupMode, supplyGroups);
  const listOpen = Boolean(search.trim()) || onlyEntered;

  return (
    <div className="stack walkthrough">
      <p><Link to={`/stations/${id}`} className="back-link">← {name}</Link></p>
      <PageHeader eyebrow={jot ? 'Jot down needs' : isHub ? 'Hub count' : 'Station count'} title={name} sub={<LastCounted at={lastCount?.last_count_at} by={lastCount?.last_count_by_name} />} />

      {!isHub && !jot && <div className="segmented" role="radiogroup" aria-label="What are you entering?">
        <button type="button" role="radio" aria-checked={mode === 'count'} className={mode === 'count' ? 'seg on' : 'seg'} onClick={() => setMode('count')}>On-hand counts</button>
        <button type="button" role="radio" aria-checked={mode === 'need'} className={mode === 'need' ? 'seg on' : 'seg'} onClick={() => setMode('need')}>Needs</button>
      </div>}
      <p className="muted small">
        {jot ? 'Type how many of each item the station needs. No counting needed. 0 clears an open need. Leave the rest blank.' : mode === 'count'
          ? 'Type what is on the shelf now. A count replaces the old number. Leave an item blank to skip it.'
          : 'Type how many the station needs. 0 clears an open need. Leave blank to skip.'}
      </p>
      {!jot && (spots.length > 0 || isHub || mode === 'count') && (
        <div className="row-wrap">
          {spots.length > 0 && <div className="segmented" role="radiogroup" aria-label="List items">
            <button type="button" role="radio" aria-checked={groupMode !== 'spot'} className={groupMode !== 'spot' ? 'seg on' : 'seg'} onClick={() => setGroupMode('category')}>By category</button>
            <button type="button" role="radio" aria-checked={groupMode === 'spot'} className={groupMode === 'spot' ? 'seg on' : 'seg'} onClick={() => setGroupMode('spot')}>By storage spot</button>
          </div>}
          <Link to={`/stations/${id}/spots`} className="link-btn small">{spots.length ? 'Edit storage spots' : 'Set up storage spots (count by where things sit)'}</Link>
        </div>
      )}
      {!jot && spots.length > 0 && <p className="muted small">Switching views keeps every number you typed. Each item is counted once, wherever it is listed.</p>}
      <div className="row-wrap">
        {!isHub && !jot && <button type="button" className="btn" onClick={fillFromPar}>Fill needs from PAR</button>}
        <label className="check"><input type="checkbox" checked={onlyEntered} onChange={(e) => setOnlyEntered(e.target.checked)} /> <span>{continuing ? 'Only items I changed' : 'Only items I entered'}</span></label>
      </div>
      {continuing && (
        <Notice kind="ok">Every item is filled in with what should be there now{prefill.at ? <> (last count {formatDateTime(prefill.at)}, minus crew use, plus restocks)</> : null}. Fix only the numbers that are different, then press Save. Only changed numbers are saved{changedCount ? ` (${changedCount} so far)` : ''}.</Notice>
      )}
      {!continuing && savedDraft && draftItemCount(savedDraft) > 0 && (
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
            setConfirm(null);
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
          done={list.filter((r) => isTyped(entries[r.item_id])).length}>
          <ul className="item-list">
            {list.map((r) => {
              const e = entries[r.item_id] || {};
              const val = mode === 'count' ? e.count ?? null : e.need ?? null;
              const tank = tanks.get(r.item_id);
              const tankCount = tank && mode === 'count' && !jot;
              return (
                <li key={r.item_id} className={`${e.count != null || e.need != null || e.empty != null ? 'item-row on' : 'item-row'}${tankCount ? ' tank-row' : ''}`}>
                  <div className="item-name static">
                    <span>{r.item_name}</span>
                    {!tank && <UnitNote unit={units[r.item_id]} />}
                    {!jot && <span className="muted small">
                      {tank ? `${r.on_hand} full · ${tank.empties} empty` : `On hand ${r.on_hand}`}{r.par_set ? ` · PAR ${r.par}` : ' · PAR not set'}
                      {mode === 'count' && e.prev != null && e.count !== e.prev && ' · changed'}
                      {mode === 'count' && e.need != null && ` · need ${e.need}`}
                      {mode === 'need' && e.count != null && ` · counted ${e.count}`}
                    </span>}
                    {mode === 'count' && !jot && !isHub && !tank && e.count > 0 && (e.aside == null ? (
                      <button type="button" className="link-btn small" disabled={busy}
                        onClick={() => edit(r.item_id, { aside: r.par_set && e.count > r.par ? e.count - r.par : 1 })}
                        aria-label={`Set aside extra ${r.item_name}`}>
                        Set aside extra{r.par_set && e.count > r.par ? ` (${e.count - r.par} over PAR)` : ''}
                      </button>
                    ) : (
                      <div className="aside-row">
                        <span className="small">Set aside</span>
                        <Stepper size="md" value={e.aside} min={1} max={e.count} label={`set aside ${r.item_name}`}
                          onChange={(v) => edit(r.item_id, { aside: v })} />
                        <span className={e.aside > e.count ? 'small error-text' : 'muted small'}>
                          {e.aside > e.count ? 'More than you counted' : `Shelf keeps ${e.count - e.aside}`}
                        </span>
                        <button type="button" className="link-btn small" disabled={busy} onClick={() => edit(r.item_id, { aside: undefined })}>Undo</button>
                      </div>
                    ))}
                    {mode === 'count' && r.tracks_expiry && e.count != null && (
                      <label className="inline-field small">
                        Earliest expiry <input type="date" value={e.expiry || ''} onChange={(ev) => edit(r.item_id, { expiry: ev.target.value })} />
                      </label>
                    )}
                    {isHub && mode === 'count' && (
                      <div className="row-wrap">
                        <button type="button" className="link-btn small" disabled={busy} onClick={() => setBoxItem(r)}
                          aria-label={`Count ${r.item_name} by box`}>Use boxes</button>
                        <button type="button" className="link-btn small" disabled={busy} onClick={() => {
                          setLooseDraft(e.loose == null ? '' : String(e.loose));
                          setLooseItem(r);
                        }} aria-label={`Add loose items for ${r.item_name}`}>{e.loose == null ? 'Add loose items' : 'Edit loose items'}</button>
                        {e.boxed != null && <span className="muted small">{e.boxed} boxed</span>}
                        {e.loose != null && <span className="muted small">{e.loose} loose</span>}
                      </div>
                    )}
                  </div>
                  {tankCount ? (
                    <div className="tank-steppers">
                      <div className="tank-box"><span>Full</span>
                        <Stepper allowBlank size="md" value={val} label={`full ${r.item_name} count`}
                          onChange={(v) => edit(r.item_id, { count: v })} /></div>
                      <div className="tank-box"><span>Empty</span>
                        <Stepper allowBlank size="md" value={e.empty ?? null} label={`empty ${r.item_name} count`}
                          onChange={(v) => edit(r.item_id, { empty: v })} /></div>
                    </div>
                  ) : (
                    <Stepper allowBlank value={val} label={`${mode} for ${r.item_name}`}
                      onChange={(v) => edit(r.item_id, mode === 'count' ? { count: v, boxed: undefined, loose: undefined } : { need: v, source: 'entered' })} />
                  )}
                </li>
              );
            })}
          </ul>
        </CategorySection>
      ))}
      </CategoryList>
      {shown.length === 0 && search.trim() && <EmptyState title="No items match">Nothing matches "{search.trim()}". Check the spelling or try another word.</EmptyState>}

      <div className="submit-bar">
        {error && <Notice kind="error">{error}</Notice>}
        {tooMuchAside.length > 0 && <Notice kind="error">More is set aside than was counted for {tooMuchAside.length} item{tooMuchAside.length === 1 ? '' : 's'}. Fix it to save.</Notice>}
        <NoteToggle value={note} onChange={(v) => { setNote(v); setSubmissionId(null); }}>
          <button type="button" className="btn btn-primary btn-xl" disabled={busy || total === 0 || tooMuchAside.length > 0} onClick={() => send(false)}>
            {busy ? 'Saving…' : total === 0 ? (jot ? 'Enter a need' : isHub ? 'Enter a count' : 'Enter a count or need') : `Save ${total} item${total === 1 ? '' : 's'}`}
          </button>
        </NoteToggle>
        {draftKey && total > 0 && (
          <button type="button" className="btn" disabled={busy} onClick={() => navigate(`/stations/${id}`, { state: { draftKept: total } })}>
            Save and finish later
          </button>
        )}
      </div>

      {boxItem && (
        <BoxCount name={boxItem.item_name} packNote={boxItem.pack_note} unit={units[boxItem.item_id]}
          max={MAX_COUNT - (entries[boxItem.item_id]?.loose ?? 0)}
          onClose={() => setBoxItem(null)}
          onApply={(count) => {
            edit(boxItem.item_id, { boxed: count, count: count + (entries[boxItem.item_id]?.loose ?? 0) });
            setBoxItem(null);
          }} />
      )}
      {looseItem && (() => {
        const entry = entries[looseItem.item_id] ?? {};
        const base = entry.boxed ?? ((entry.count ?? 0) - (entry.loose ?? 0));
        const loose = /^\d+$/.test(looseDraft) ? Number(looseDraft) : NaN;
        const total = base + loose;
        const valid = Number.isSafeInteger(total) && total <= MAX_COUNT;
        return <Modal open title={`${looseItem.item_name}: loose items`} onClose={() => setLooseItem(null)}
          actions={<>
            <button type="button" className="btn" onClick={() => setLooseItem(null)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={!valid} onClick={() => {
              edit(looseItem.item_id, { loose, count: total });
              setLooseItem(null);
            }}>Use loose count</button>
          </>}>
          <label className="field"><span>Loose individual items</span>
            <input inputMode="numeric" value={looseDraft} onChange={(event) => setLooseDraft(event.target.value)} />
          </label>
          <p aria-live="polite">{valid ? `Count total: ${total.toLocaleString()}` : `Enter a whole number from 0 to ${(MAX_COUNT - base).toLocaleString()}.`}</p>
        </Modal>;
      })()}

      <Modal open={Boolean(confirm)} onClose={() => setConfirm(null)} title="Count again?"
        actions={<>
          <button type="button" className="btn" onClick={() => setConfirm(null)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => send(true)}>Yes, count again</button>
        </>}>
        {confirm && (
          <p>
            {confirm.location_name} was counted <strong>{formatDateTime(confirm.last_count_at)}</strong>
            {confirm.last_count_by ? <> by <strong>{confirm.last_count_by}</strong></> : null}. Your new counts will replace those numbers.
          </p>
        )}
      </Modal>
    </div>
  );
}

// Typed in this count: a number with nothing to compare (new), or one changed from today's on-hand.
function isTyped(e) {
  if (!e) return false;
  if (e.need != null || e.empty != null) return true;
  return e.count != null && (e.prev == null || e.count !== e.prev);
}
