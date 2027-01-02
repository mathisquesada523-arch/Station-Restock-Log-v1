import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { query, rpc } from '../../lib/supabase.js';
import { useAsync, useItemPacks } from '../../lib/hooks.js';
import { boxesFromPieces, packSize, stockLabel } from '../../lib/pack.js';
import { newSubmissionId } from '../../lib/device.js';
import { useAuth } from '../../auth/context.js';
import { matchesSearch, supplyGroups } from '../../lib/usage.js';
import { formatDateTime } from '../../lib/time.js';
import { CategoryList, CategorySection, Loading, Notice, PageHeader, Stepper, EmptyState } from '../../components/ui.jsx';
import { askConfirm } from '../../lib/ask.js';

const TANKS = 'Oxygen Tanks';

// Add items to a station, saying where they came from:
//   set aside from a station (extras taken out of a count), Freehold (the Restock screen),
//   or other / not sure (stock just goes up, with a note).
// Supervisors, admins and FTOs. Every Add shows in Activity and can be reversed there.
export default function AddItems() {
  const { id } = useParams();
  const { can } = useAuth();
  const data = useAsync(() => Promise.all([rpc('public_locations'), rpc('public_items'), rpc('set_aside_list')]), `add-${id}`);
  const [source, setSource] = useState(null); // 'aside' | 'other'
  const [qty, setQty] = useState({}); // set-aside id or item id -> number
  const [note, setNote] = useState('');
  const [search, setSearch] = useState('');
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(null);

  const packs = useItemPacks(query);
  const [locations, items, asides] = data.data || [[], [], []];
  const asideItem = (a) => packs[a.item_id] || { unit: 'each' };
  const asideUnits = (a) => {
    const item = asideItem(a);
    return packSize(item) ? boxesFromPieces(a.qty_left, item).boxes : a.qty_left;
  };
  const name = locations.find((l) => l.id === id)?.name || 'Station';
  const shownItems = useMemo(() => items.filter((i) => i.category !== TANKS
    && matchesSearch({ name: i.name, category: i.category, pack_note: i.pack_note }, search)), [items, search]);
  const grouped = useMemo(() => supplyGroups(shownItems, 'Other'), [shownItems]);
  const waiting = asides.filter((a) => a.from_location_id !== id);
  const here = asides.filter((a) => a.from_location_id === id);

  const lines = source === 'aside'
    ? asides.filter((a) => qty[a.id] > 0).map((a) => ({ item_id: a.item_id, qty: qty[a.id], set_aside_id: a.id }))
    : source === 'other' ? Object.entries(qty).filter(([, n]) => n > 0).map(([item_id, n]) => ({ item_id, qty: n })) : [];
  const total = lines.reduce((n, l) => n + l.qty, 0);

  const set = (key, v) => { setSubmissionId(null); setError(null); setQty((q) => ({ ...q, [key]: v })); };
  const pick = (s) => { setSource(s); setQty({}); setSubmissionId(null); setError(null); };

  const send = async () => {
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      const r = await rpc('add_to_station', { p_location_id: id, p_lines: lines, p_note: note.trim() || null, p_client_submission_id: sid });
      setDone({ ...r, total });
      setQty({});
      setNote('');
      setSubmissionId(null);
      data.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const removeFromList = async (a) => {
    if (!(await askConfirm(`Take ${a.qty_left} ${a.item_name} (set aside from ${a.from_location_name}) off the list? Stock does not change anywhere.`, 'Take off the list'))) return;
    try {
      await rpc('close_set_aside', { p_id: a.id, p_reason: 'Removed from the list' });
      data.reload();
    } catch (err) {
      setError(err.message);
    }
  };

  if (data.loading && !data.data) return <Loading />;
  if (data.error && !data.data) return <Notice kind="error">{data.error}</Notice>;

  const back = can('stock.read_all') ? `/stations/${id}` : '/report';

  if (done) {
    return (
      <div className="stack-lg narrow">
        <Notice kind="ok" title="Added">
          {done.duplicate ? 'This was already saved.' : `${done.total} item${done.total === 1 ? '' : 's'} added to ${name}. ${can('events.void') ? 'It shows in Activity, where it can be reversed.' : 'If it was a mistake, tell a supervisor: they can reverse it.'}`}
        </Notice>
        <button type="button" className="btn btn-xl" onClick={() => { setDone(null); setSource(null); }}>Add more</button>
        <Link to={back} className="btn btn-xl">Back to {can('stock.read_all') ? name : 'Station report'}</Link>
      </div>
    );
  }

  return (
    <div className="stack">
      <p><Link to={back} className="back-link">← {can('stock.read_all') ? name : 'Station report'}</Link></p>
      <PageHeader eyebrow="Add items" title={name} sub="Where did these items come from?" />

      <div className="segmented add-source" role="radiogroup" aria-label="Where the items came from">
        <button type="button" role="radio" aria-checked={source === 'aside'} className={source === 'aside' ? 'seg on' : 'seg'} onClick={() => pick('aside')}>
          Set aside from a station{waiting.length ? ` (${waiting.length})` : ''}
        </button>
        {can('walkthrough.write') && <Link to={`/stations/${id}/restock`} className="seg">Freehold (Restock)</Link>}
        <button type="button" role="radio" aria-checked={source === 'other'} className={source === 'other' ? 'seg on' : 'seg'} onClick={() => pick('other')}>Other / not sure</button>
      </div>
      {!can('walkthrough.write') && <p className="muted small">Items from Freehold are added by a supervisor with Restock.</p>}

      {source === 'aside' && (
        <section className="stack-sm">
          {waiting.length === 0 && <Notice>Nothing is waiting on the Set aside list{here.length ? ` from other stations (${here.length} line${here.length === 1 ? ' was' : 's were'} set aside here at ${name})` : ''}. Extras are set aside during a count with "Set aside extra".</Notice>}
          <ul className="item-list">
            {[...waiting, ...here].map((a) => (
              <li key={a.id} className={qty[a.id] > 0 ? 'item-row on' : 'item-row'}>
                <div className="item-name static">
                  <span>{a.item_name}</span>
                  <span className="muted small">
                    {stockLabel(a.qty_left, asideItem(a))}{a.qty_left !== a.qty ? ` of ${stockLabel(a.qty, asideItem(a))}` : ''} set aside from {a.from_location_name}
                    {a.set_by_name ? ` by ${a.set_by_me ? 'you' : a.set_by_name}` : ''} · {formatDateTime(a.set_at)}
                  </span>
                  <div className="row-wrap">
                    <button type="button" className="link-btn small" disabled={busy} onClick={() => set(a.id, asideUnits(a))}>All {stockLabel(a.qty_left, asideItem(a))}</button>
                    <button type="button" className="link-btn small" disabled={busy} onClick={() => removeFromList(a)}>Remove from list</button>
                  </div>
                </div>
                <Stepper allowBlank value={qty[a.id] ?? null} max={asideUnits(a)} label={`add ${a.item_name} from ${a.from_location_name}`}
                  onChange={(v) => set(a.id, v)} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {source === 'other' && (
        <section className="stack-sm">
          <label className="search-row">
            <Search className="search-icon" size={18} aria-hidden />
            <input type="search" className="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search items" aria-label="Search items" />
          </label>
          <CategoryList open={Boolean(search.trim())}>
          {grouped.map(([cat, list]) => (
            <CategorySection key={cat} title={cat} group="add-category" open={Boolean(search.trim())} count={list.length}
              done={list.filter((i) => qty[i.id] > 0).length}>
              <ul className="item-list">
                {list.map((i) => (
                  <li key={i.id} className={qty[i.id] > 0 ? 'item-row on' : 'item-row'}>
                    <div className="item-name static"><span>{i.name}</span></div>
                    <Stepper allowBlank value={qty[i.id] ?? null} label={`add ${i.name}`} onChange={(v) => set(i.id, v)} />
                  </li>
                ))}
              </ul>
            </CategorySection>
          ))}
          </CategoryList>
          {shownItems.length === 0 && search.trim() && <EmptyState title="No items match">Nothing matches "{search.trim()}". Check the spelling or try another word.</EmptyState>}
        </section>
      )}

      {source && (
        <div className="submit-bar">
          {error && <Notice kind="error">{error}</Notice>}
          <label className="field small">
            <span>{source === 'other' ? 'Where did they come from? (note)' : 'Note (optional)'}</span>
            <input value={note} maxLength={300} placeholder={source === 'other' ? 'Where they came from' : 'Note (optional)'}
              onChange={(e) => { setNote(e.target.value); setSubmissionId(null); }} />
          </label>
          <button type="button" className="btn btn-primary btn-xl" disabled={busy || total === 0} onClick={send}>
            {busy ? 'Saving…' : total === 0 ? 'Pick items and how many' : `Add ${total} item${total === 1 ? '' : 's'} to ${name}`}
          </button>
        </div>
      )}
    </div>
  );
}
