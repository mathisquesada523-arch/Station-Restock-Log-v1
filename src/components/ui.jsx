import { useEffect, useId, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Minus, Navigation, Plus, RefreshCw, TriangleAlert, CircleCheck } from 'lucide-react';
import { appleMapsUrl, googleMapsUrl } from '../lib/maps.js';
import { countedIn, unitWord } from '../lib/units.js';

export function ChipBar({ label, children }) {
  const track = useRef(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const row = track.current;
    const bar = row.parentElement;
    const content = row.firstElementChild;
    const update = () => {
      // Compare with the entire bar so the arrows never cause their own overflow.
      const fits = content.offsetWidth <= bar.clientWidth;
      const left = !fits && row.scrollLeft > 0.5;
      const right = !fits && row.scrollWidth - row.clientWidth - row.scrollLeft > 0.5;
      setEdges((prev) => prev.left === left && prev.right === right ? prev : { left, right });
    };
    const observer = new ResizeObserver(update);
    observer.observe(row);
    observer.observe(bar);
    observer.observe(content);
    row.addEventListener('scroll', update);
    return () => {
      observer.disconnect();
      row.removeEventListener('scroll', update);
    };
  }, []);

  const move = (direction) => {
    const row = track.current;
    row.scrollBy({ left: direction * row.clientWidth * 0.8 });
  };
  const overflow = edges.left || edges.right;
  return (
    <div className="chip-bar" role="group" aria-label={label}>
      {overflow && <button type="button" className="chip-arrow" aria-label={`Scroll ${label} left`}
        disabled={!edges.left} onClick={() => move(-1)}><ChevronLeft size={20} aria-hidden /></button>}
      <div className="chips" ref={track}><div className="chip-options">{children}</div></div>
      {overflow && <button type="button" className="chip-arrow" aria-label={`Scroll ${label} right`}
        disabled={!edges.right} onClick={() => move(1)}><ChevronRight size={20} aria-hidden /></button>}
    </div>
  );
}

export function Notice({ kind = 'info', children, title }) {
  if (!children && !title) return null;
  const Icon = kind === 'ok' ? CircleCheck : kind === 'info' ? null : TriangleAlert;
  return (
    <div className={`notice notice-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      {Icon && <Icon aria-hidden size={20} />}
      <div>
        {title && <strong className="notice-title">{title}</strong>}
        {children && <div>{children}</div>}
      </div>
    </div>
  );
}

export function Loading({ label = 'Loading…' }) {
  return (
    <div className="loading" role="status">
      <span className="spinner" aria-hidden /> {label}
    </div>
  );
}

export function PageHeader({ title, sub, eyebrow, children }) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <span className="page-eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        {sub && <p className="muted">{sub}</p>}
      </div>
      {children && <div className="page-header-actions">{children}</div>}
    </div>
  );
}

// Big −/+ stepper with a typed value in the middle. `value` null means "blank".
export function Stepper({ value, onChange, max = 100000, min = 0, label, allowBlank = false, size = 'lg', unit }) {
  const v = value ?? (allowBlank ? null : 0);
  // Text that is not a whole number (e.g. "1.5") stays as typed, red, and changes nothing,
  // instead of the dot being dropped ("1.5" used to become 15). Leaving the box puts the count back.
  const [bad, setBad] = useState(null);
  const set = (n) => {
    if (n === null) return onChange(null);
    onChange(Math.max(min, Math.min(max, n)));
  };
  const word = unitWord(unit, v ?? 0);
  return (
    <span className={word ? 'stepper-with-unit' : undefined}>
      <div className={`stepper stepper-${size}`}>
        <button type="button" className="step-btn" aria-label={`Less ${label}`}
          onClick={() => set(v === null ? min : allowBlank && v <= min ? null : Math.max(min, v - 1))}
          disabled={allowBlank ? false : v <= min}>
          <Minus size={22} aria-hidden />
        </button>
        <input
          className={bad != null ? 'step-input bad' : 'step-input'}
          inputMode="numeric"
          pattern="[0-9]*"
          aria-label={label}
          aria-invalid={bad != null || undefined}
          title={bad != null ? 'Whole numbers only' : undefined}
          value={bad ?? (v === null ? '' : String(v))}
          onBlur={() => setBad(null)}
          placeholder={allowBlank ? '–' : '0'}
          onFocus={(e) => e.target.select()}
          onChange={(e) => {
            const text = e.target.value;
            if (!/^[\d,\s]*$/.test(text)) return setBad(text);
            setBad(null);
            const raw = text.replace(/[^0-9]/g, '');
            if (raw === '') return set(allowBlank ? null : 0);
            set(parseInt(raw, 10));
          }}
        />
        <button type="button" className="step-btn" aria-label={`More ${label}`}
          onClick={() => set(v === null ? 1 : v + 1)} disabled={v !== null && v >= max}>
          <Plus size={22} aria-hidden />
        </button>
      </div>
      {word ? <span className="qty-unit">{word}</span> : null}
    </span>
  );
}

// Native <dialog> as a modal. `open` controls it; Escape/backdrop call onClose.
export function Modal({ open, onClose, title, children, actions }) {
  const titleId = useId();
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose?.();
      }}
      aria-labelledby={title ? titleId : undefined}
    >
      <div className="modal-body">
        {title && <h2 id={titleId}>{title}</h2>}
        {children}
        {actions && <div className="modal-actions">{actions}</div>}
      </div>
    </dialog>
  );
}

export function Badge({ kind = 'neutral', children, title }) {
  return (
    <span className={`badge badge-${kind}`} title={title}>
      {children}
    </span>
  );
}

export function EmptyState({ title, children }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

// One headline number. tone: primary | warn | danger | ok | neutral.
export function Stat({ label, value, hint, tone = 'neutral' }) {
  return (
    <div className={`stat stat-${tone}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      {hint && <span className="stat-hint">{hint}</span>}
    </div>
  );
}

// A table header cell you can click to sort. `sort` is { key, dir } from useSort().
export function SortTh({ label, sortKey, sort, onSort, className = '' }) {
  const active = sort?.key === sortKey;
  const dir = active ? sort.dir : null;
  return (
    <th className={`sortable ${className}`.trim()} aria-sort={dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none'}>
      <button type="button" className={`sort-btn${active ? ' on' : ''}`} onClick={() => onSort(sortKey)}
        title={`Sort by ${label}`}>
        <span>{label}</span>
        <span className="sort-arrow" aria-hidden>{dir === 'asc' ? '▲' : dir === 'desc' ? '▼' : '↕'}</span>
      </button>
    </th>
  );
}

// "Sort by" chips for lists that are not tables. options: [[key, label], ...].
export function SortBar({ options, sort, onSort }) {
  return (
    <div className="sort-bar" role="group" aria-label="Sort by">
      <span className="muted small">Sort by</span>
      {options.map(([key, label]) => {
        const on = sort?.key === key;
        return (
          <button key={key} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => onSort(key)}>
            {label}{on && <span aria-hidden> {sort.dir === 'desc' ? '▼' : '▲'}</span>}
          </button>
        );
      })}
    </div>
  );
}

// Refresh button that shows it is working: the icon spins while loading,
// then "Updated 5:42:07 PM" says (seconds, so a reload in the same minute visibly changes it) when the numbers on screen were fetched.
export function RefreshButton({ source }) {
  const time = source.updatedAt
    ? new Date(source.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
    : null;
  return (
    <span className="refresh">
      {time && <span className="muted small" aria-live="polite">Updated {time}</span>}
      <button type="button" className="btn" onClick={source.reload} disabled={source.refreshing}>
        <RefreshCw size={16} aria-hidden className={source.refreshing ? 'spin' : ''} /> {source.refreshing ? 'Refreshing…' : 'Refresh'}
      </button>
    </span>
  );
}

// "Directions" in both apps. Renders nothing without an address.
const MAPS_KEY = 'restock.mapsApp';
const MAPS = { apple: ['Apple Maps', appleMapsUrl], google: ['Google Maps', googleMapsUrl] };
function readMapsApp() {
  try { return MAPS[localStorage.getItem(MAPS_KEY)] ? localStorage.getItem(MAPS_KEY) : null; } catch { return null; }
}

// Directions to an address. The first tap remembers the maps app on this device;
// after that one button opens it, with a link to switch.
export function MapButtons({ address, label = 'Directions' }) {
  const [app, setApp] = useState(readMapsApp);
  if (!address) return null;
  const remember = (value) => {
    try { if (value) localStorage.setItem(MAPS_KEY, value); else localStorage.removeItem(MAPS_KEY); } catch { /* private mode */ }
    setApp(value);
  };
  const link = (key) => <a key={key} className="btn btn-sm" href={MAPS[key][1](address)} target="_blank" rel="noopener noreferrer"
    onClick={() => remember(key)}><Navigation size={14} aria-hidden /> {app ? `Directions (${MAPS[key][0]})` : MAPS[key][0]}</a>;
  const other = app === 'apple' ? 'google' : 'apple';
  return (
    <span className="map-buttons" role="group" aria-label={`${label} to ${address}`}>
      {app ? <>
        {link(app)}
        <button type="button" className="link-btn small" onClick={() => remember(other)}>Use {MAPS[other][0]}</button>
      </> : <>
        {link('apple')}{link('google')}
      </>}
    </span>
  );
}

// A tidy label / value / action list (station page "Last counted", address, ...).
export function InfoList({ children }) {
  return <dl className="info-list">{children}</dl>;
}
export function InfoRow({ label, children, action }) {
  return (
    <div className="info-row">
      <dt>{label}</dt>
      <dd>{children}</dd>
      {action && <div className="info-action">{action}</div>}
    </div>
  );
}

// "Counted in rolls" under an item name, for items not counted one by one.
// Optional note in a page's bottom bar. Closed: a small "Note" button on the same row as the
// main button (children), so the bar stays one row on a phone. Opens on tap, or when a note is typed.
export function NoteToggle({ value, onChange, label = 'Note', maxLength = 500, children }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!open && !value) {
    return (
      <div className="submit-row">
        <button type="button" className="btn note-toggle" aria-label="Add a note" onClick={() => setOpen(true)}><Plus size={16} /> Note</button>
        {children}
      </div>
    );
  }
  return (
    <>
      <label className="field small note-field" htmlFor={id}>
        <span>{label} (optional)</span>
        <input id={id} value={value} maxLength={maxLength} autoFocus={open && !value} onChange={(e) => onChange(e.target.value)} />
      </label>
      {children}
    </>
  );
}

export function UnitNote({ unit }) {
  const text = countedIn(unit);
  return text ? <div className="muted small unit-note">{text}</div> : null;
}

// One supply category that opens on tap (one at a time per `group`), like the crew log.
// With `open` (searching, or a short filtered list) it is a plain heading with its list.
// Wrap a run of these in <CategoryList open={…}>.
export function CategoryList({ open, children }) {
  return <div className={open ? 'stack' : 'supply-categories'}>{children}</div>;
}
export function CategorySection({ title, count, done, doneLabel = 'entered', group, open, actions, children }) {
  if (open) {
    return (
      <section className="stack-sm">
        {actions ? <div className="card-head"><h2 className="section-title">{title}</h2>{actions}</div> : <h2 className="section-title">{title}</h2>}
        {children}
      </section>
    );
  }
  return (
    <details name={group}>
      <summary>
        <span>{title}</span>
        {done > 0 && <Badge kind="ok">{done} {doneLabel}</Badge>}
        {count != null && <span className="small muted">{count} {count === 1 ? 'item' : 'items'}</span>}
        <ChevronRight size={18} aria-hidden />
      </summary>
      {actions && <div className="category-actions">{actions}</div>}
      <div className="category-body">{children}</div>
    </details>
  );
}
