import { useEffect, useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { CalendarCheck, ChevronRight, CircleCheck, ClipboardList, Plus, Search, X } from 'lucide-react';
import { rpc } from '../../lib/supabase.js';
import { useAsync } from '../../lib/hooks.js';
import { deviceLabel, newSubmissionId, readLocal, writeLocal } from '../../lib/device.js';
import { bumpRecents, cartLines, clampQty, groupBy, loadRecents, matchesSearch, orderItems, saveRecents, supplyGroups } from '../../lib/usage.js';
import { formatTime } from '../../lib/time.js';
import { Badge, Loading, Notice, Stepper } from '../../components/ui.jsx';
import { cleanBadge, isValidBadge } from '../../lib/badge.js';
import { tankSize } from '../../lib/oxygen.js';
import { useAuth } from '../../auth/context.js';
import { bottleNumber } from '../../lib/bottles.js';
import { crewBadgeReady } from '../../lib/crewBadge.js';

const HARD_MAX = 100; // The server's limit (app_settings) is the real one; this just stops typos early.
const CATALOG_KEY = 'restock.catalog';

async function loadCatalog() {
  const [locations, items] = await Promise.all([rpc('public_locations'), rpc('public_items')]);
  writeLocal(CATALOG_KEY, { locations, items, at: Date.now() });
  return { locations, items };
}

export default function UsageLog({ requireBadge = false }) {
  const cached = useMemo(() => readLocal(CATALOG_KEY, null), []);
  const catalog = useAsync(loadCatalog, 'catalog');
  const data = catalog.data || cached;

  const [badge, setBadge] = useState(() => {
    const saved = readLocal('restock.badge', '');
    return !requireBadge && isValidBadge(saved) ? saved : '';
  });
  const [badgeDraft, setBadgeDraft] = useState('');
  const [editingBadge, setEditingBadge] = useState(false);
  // A signed-in FTO starts at their home station; others at this device's last station.
  const { profile } = useAuth();
  const [pickedId, setStationId] = useState(null);
  const stationId = pickedId ?? profile?.home_location_id ?? readLocal('restock.station', null);
  const [pickingStation, setPickingStation] = useState(requireBadge);
  const [cart, setCart] = useState({});
  const [search, setSearch] = useState('');
  const [showList, setShowList] = useState(false);
  const [submissionId, setSubmissionId] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [receipt, setReceipt] = useState(null);
  const [recents, setRecents] = useState(loadRecents);
  const [bottles, setBottles] = useState({}); // { D: { full, empty }, M: {...} }

  const stations = useMemo(() => data?.locations ?? [], [data]);
  const items = useMemo(() => data?.items ?? [], [data]);
  const station = stations.find((s) => s.id === stationId) || null;
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const lines = cartLines(cart);
  const totalQty = lines.reduce((s, l) => s + l.qty, 0);
  // Oxygen tanks in this entry: ask for the bottle numbers (optional, never blocks the log).
  const tankSizes = [...new Set(lines.map((l) => {
    const name = itemById.get(l.item_id)?.name;
    const sz = tankSize(name);
    return sz !== name && (sz === 'D' || sz === 'M') ? sz : null;
  }).filter(Boolean))];
  const bottleLines = tankSizes
    .map((size) => ({ size, full: (bottles[size]?.full || '').trim(), empty: (bottles[size]?.empty || '').trim() }))
    .filter((b) => b.full || b.empty);
  const setBottle = (size, key, v) => setBottles((b) => ({ ...b, [size]: { ...b[size], [key]: v.replace(/[^0-9a-z]/gi, '').slice(0, 6) } }));

  // Any edit after a failed send starts a fresh submission id.
  const touch = () => {
    setSubmissionId(null);
    setError(null);
  };
  const setQty = (id, q) => {
    touch();
    setCart((c) => ({ ...c, [id]: clampQty(q, HARD_MAX) }));
  };

  const saveBadge = (e) => {
    e.preventDefault();
    const b = badgeDraft.trim();
    if (!isValidBadge(b)) return;
    touch();
    setBadge(b);
    writeLocal('restock.badge', b);
    setEditingBadge(false);
    setBadgeDraft('');
  };

  const chooseStation = (id) => {
    touch();
    setStationId(id);
    writeLocal('restock.station', id);
    setPickingStation(false);
  };

  const submit = async () => {
    if (!badge || !station || lines.length === 0) return;
    const sid = submissionId || newSubmissionId();
    setSubmissionId(sid);
    setBusy(true);
    setError(null);
    try {
      await crewBadgeReady(badge);
      const r = await rpc('submit_usage', {
        p_badge: badge,
        p_location_id: station.id,
        p_lines: lines,
        p_client_submission_id: sid,
        p_device_label: deviceLabel(),
      });
      let bottleResult = null;
      if (bottleLines.length) {
        try {
          bottleResult = await rpc('crew_bottle_numbers', { p_badge: badge, p_client_submission_id: sid, p_lines: bottleLines, p_device_label: deviceLabel() });
        } catch (err) {
          bottleResult = { error: err.message };
        }
      }
      const next = bumpRecents(recents, lines.map((l) => l.item_id));
      saveRecents(next);
      setRecents(next);
      setReceipt({ ...r, bottles: bottleResult, station: station.name, lines: lines.map((l) => ({ ...l, name: itemById.get(l.item_id)?.name })) });
      setCart({});
      setBottles({});
      setSearch('');
      setShowList(false);
      setSubmissionId(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (editingBadge || !badge) {
    return (
      <form className="stack narrow card badge-cover" onSubmit={saveBadge}>
        <HideTabs />
        <div className="cover-head">
          <span className="cover-icon" aria-hidden><ClipboardList size={24} /></span>
          <h1>Log supplies</h1>
          <p>Record what you took from a station. About 30 seconds, no sign-in needed.</p>
          <div className="cover-steps" aria-hidden>
            <span className="now"><b>1</b>Badge</span>
            <span><b>2</b>Station</span>
            <span><b>3</b>Items</span>
          </div>
        </div>
        <div className="cover-body">
          <label className="field">
            <span>Badge number <span className="muted small">(5 digits)</span></span>
            <input className="input-xl" inputMode="numeric" autoComplete="off" maxLength={5} autoFocus
              value={badgeDraft} onChange={(e) => setBadgeDraft(cleanBadge(e.target.value))} />
          </label>
          <button className="btn btn-primary btn-xl" disabled={!isValidBadge(badgeDraft)}>
            Continue <ChevronRight size={20} aria-hidden />
          </button>
          {badge && <button type="button" className="btn" onClick={() => setEditingBadge(false)}>Keep {badge}</button>}
        </div>
      </form>
    );
  }

  if (!data && catalog.loading) return <Loading label="Loading stations and items…" />;
  if (!data && catalog.error) {
    return (
      <Notice kind="error" title="Could not load the item list">
        {catalog.error} <button type="button" className="link-btn" onClick={catalog.reload}>Try again</button>
      </Notice>
    );
  }

  if (receipt) {
    return (
      <div className="stack-lg narrow">
        <div className="receipt" role="status">
          <CircleCheck size={48} aria-hidden />
          <h1>Saved</h1>
          <p>
            {(() => { const n = receipt.lines.reduce((t, l) => t + l.qty, 0); return `${n} item${n === 1 ? '' : 's'}`; })()} for <strong>{receipt.station}</strong>
            {receipt.name ? <> by <strong>{receipt.name}</strong></> : null} at {formatTime(receipt.recorded_at)}.
          </p>
          <ul className="receipt-lines">
            {receipt.lines.map((l) => (
              <li key={l.item_id}><span>{l.name}</span><strong>{l.qty}</strong></li>
            ))}
          </ul>
          {receipt.flagged > 0 && (
            <Notice kind="warn">
              {receipt.flagged} line{receipt.flagged === 1 ? ' is' : 's are'} higher than usual, so a supervisor will double-check.
            </Notice>
          )}
          {receipt.bottles?.saved > 0 && !receipt.bottles.unknown?.length && <p className="muted small">Bottle numbers saved.</p>}
          {receipt.bottles?.unknown?.length > 0 && (
            <Notice kind="warn">Not on the bottle list: {receipt.bottles.unknown.join(', ')}. Your supplies were saved; tell a supervisor the right number.</Notice>
          )}
          {receipt.bottles?.error && <Notice kind="warn">Your supplies were saved, but the bottle numbers were not: {receipt.bottles.error}</Notice>}
          {receipt.duplicate && <Notice kind="info">This entry was already saved, so it was not counted twice.</Notice>}
        </div>
        <button type="button" className="btn btn-primary btn-xl" onClick={() => setReceipt(null)}>Log more</button>
        {requireBadge ? <button type="button" className="btn btn-xl" onClick={() => {
          setReceipt(null);
          setBadge('');
          setPickingStation(true);
        }}>Done</button> : <Link to="/" className="btn btn-xl">Done</Link>}
        <p className="muted small center">Made a mistake? Tell a supervisor. They can void an entry.</p>
      </div>
    );
  }

  // ---- step 2: station
  if (!station || pickingStation) {
    const byRegion = groupBy(stations, (s) => s.region_name || 'Other');
    return (
      <div className="stack-lg">
        <WhoBar badge={badge} onChange={() => setEditingBadge(true)}>
          <HideTabs flag="setHideEomTab" />
          <Link to="/eom" className="who-eom">
            <span className="eom-callout-icon" aria-hidden><CalendarCheck size={20} /></span>
            <span className="eom-callout-text">
              <strong>End of month check (EOM)</strong>
              <span>Checking a vehicle or unitized items? Start here.</span>
            </span>
            <ChevronRight size={18} aria-hidden />
          </Link>
        </WhoBar>
        <div className="page-header">
          <div>
            {!profile && <span className="page-eyebrow">Step 2 of 3</span>}
            <h1>Which station?</h1>
            <p className="muted">Pick the station you took supplies from.</p>
          </div>
        </div>
        {[...byRegion.entries()].map(([region, list]) => (
          <section key={region} className="stack">
            <h2 className="section-title">{region}</h2>
            <div className="station-grid">
              {[...list].sort((a, b) => (a.type === 'main' ? 0 : 1) - (b.type === 'main' ? 0 : 1)).map((s) => (
                <button key={s.id} type="button" className={s.id === stationId ? 'station-btn on' : 'station-btn'} onClick={() => chooseStation(s.id)}>
                  <span className="small">{s.id === profile?.home_location_id ? 'Home' : s.type === 'main' ? 'Main' : 'Sub'}</span>
                  {s.station_number ?? s.name}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }

  // ---- step 3: items
  const searching = Boolean(search.trim());
  const visible = searching ? items.filter((i) => matchesSearch(i, search)) : items;
  const grouped = supplyGroups(visible);
  const { recent } = orderItems(items, recents);

  return (
    <div className="usage stack">
      <WhoBar badge={badge} onChange={() => setEditingBadge(true)}>
        <button type="button" className="who-station" onClick={() => setPickingStation(true)}>
          <strong>{station.name}</strong> <span className="who-change">Change</span>
        </button>
      </WhoBar>

      <div className="search-row">
        <Search size={20} aria-hidden className="search-icon" />
        <input type="search" className="search" placeholder="Search items" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search items" />
        {search && (
          <button type="button" className="icon-btn" aria-label="Clear search" onClick={() => setSearch('')}><X size={20} aria-hidden /></button>
        )}
      </div>
      {searching ? grouped.map(([cat, list]) => (
        <section key={cat} className="stack-sm">
          <h2 className="section-title">{cat}</h2>
          <ItemList items={list} cart={cart} setQty={setQty} />
        </section>
      )) : (
        <div className="supply-categories">
          {recent.length > 0 && <SupplyCategory title="Your usual items" items={recent} cart={cart} setQty={setQty} />}
          {grouped.map(([cat, list]) => (
            <SupplyCategory key={cat} title={cat} items={list} cart={cart} setQty={setQty} />
          ))}
        </div>
      )}
      {visible.length === 0 && <p className="muted center">No items match “{search}”.</p>}

      {(lines.length > 0 || error) && <div className="submit-bar">
        {error && <Notice kind="error">{error}</Notice>}
        {showList && lines.length > 0 && (
          <div className="card supply-list-panel">
            <ItemList items={items.filter((item) => cart[item.id] > 0)} cart={cart} setQty={setQty} />
          </div>
        )}
        {tankSizes.length > 0 && (
          <details className="card" name="supply-review">
            <summary>Oxygen bottle numbers <span className="muted small">{bottleLines.length ? '(entered)' : '(optional)'}</span></summary>
            <div className="bottle-fields stack-sm">
              {tankSizes.map((size) => (
                <div key={size} className="row-wrap">
                  <label className="field small">
                    <span>{size} bottle you took (full)</span>
                    <input inputMode="numeric" autoComplete="off" value={bottles[size]?.full || ''} placeholder={size === 'D' ? 'e.g. 123' : 'e.g. 7'}
                      onChange={(e) => setBottle(size, 'full', e.target.value)} aria-invalid={Boolean(bottles[size]?.full) && !bottleNumber(bottles[size].full, size)} />
                  </label>
                  <label className="field small">
                    <span>{size} empty you left here</span>
                    <input inputMode="numeric" autoComplete="off" value={bottles[size]?.empty || ''}
                      onChange={(e) => setBottle(size, 'empty', e.target.value)} aria-invalid={Boolean(bottles[size]?.empty) && !bottleNumber(bottles[size].empty, size)} />
                  </label>
                </div>
              ))}
            </div>
          </details>
        )}
        <div className="submit-row">
          {lines.length > 0 && (
            <button type="button" className="btn note-toggle" aria-expanded={showList} onClick={() => setShowList((v) => !v)}>
              List ({lines.length})
            </button>
          )}
          <button type="button" className="btn btn-primary btn-xl" disabled={busy || lines.length === 0} onClick={submit}>
            {busy ? 'Saving…' : `Submit ${totalQty} item${totalQty === 1 ? '' : 's'}`}
          </button>
        </div>
      </div>}
    </div>
  );
}

function WhoBar({ badge, onChange, children }) {
  return (
    <div className="who-bar">
      {children}
      <span className="who-me">
        <span>Badge <strong className="who-badge">{badge}</strong></span>
        <button type="button" className="link-btn" onClick={onChange}>Not you?</button>
      </span>
    </div>
  );
}

function SupplyCategory({ title, items, cart, setQty }) {
  const selected = items.filter((item) => cart[item.id] > 0).length;
  return (
    <details name="supply-category">
      <summary>
        <span>{title}</span>
        {selected > 0 && <Badge kind="ok">{selected} selected</Badge>}
        <ChevronRight size={18} aria-hidden />
      </summary>
      <ItemList items={items} cart={cart} setQty={setQty} />
    </details>
  );
}

function ItemList({ items, cart, setQty }) {
  return (
    <ul className="item-list">
      {items.map((i) => {
        const q = cart[i.id] || 0;
        return (
          <li key={i.id} className={q > 0 ? 'item-row on' : 'item-row'}>
            <button type="button" className="item-name" onClick={() => setQty(i.id, q + 1)} aria-label={`Add one ${i.name}`}>
              <span>{i.name}</span>
            </button>
            {q > 0 ? (
              <Stepper value={q} onChange={(v) => setQty(i.id, v)} max={HARD_MAX} label={i.name} />
            ) : (
              <button type="button" className="add-btn" onClick={() => setQty(i.id, 1)} aria-label={`Add ${i.name}`}>
                <Plus size={24} aria-hidden />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// While mounted, tells the app shell to hide the top tabs (badge screen), or with
// flag="setHideEomTab" only the EOM tab (station step, which has its own EOM link).
function HideTabs({ flag = 'setBadgeScreen' }) {
  const set = useOutletContext()?.[flag];
  useEffect(() => {
    set?.(true);
    return () => set?.(false);
  }, [set]);
  return null;
}
