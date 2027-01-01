// Times are stored in UTC and shown in the agency time zone.
export const AGENCY_TZ = 'America/New_York';

const cache = new Map();
function fmt(tz, opts) {
  const key = tz + JSON.stringify(opts);
  if (!cache.has(key)) cache.set(key, new Intl.DateTimeFormat('en-US', { timeZone: tz, ...opts }));
  return cache.get(key);
}

// "Mon Dec 14, 11:40 PM"
export function formatDateTime(value, tz = AGENCY_TZ) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return fmt(tz, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

// "Dec 14, 11:40 PM" — no weekday, so Activity rows fit on a phone.
export function formatDateTimeShort(value, tz = AGENCY_TZ) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return fmt(tz, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d);
}

// "11:40 PM"
export function formatTime(value, tz = AGENCY_TZ) {
  if (!value) return '—';
  return fmt(tz, { hour: 'numeric', minute: '2-digit' }).format(new Date(value));
}

// "Dec 14, 2026"
export function formatDate(value, tz = AGENCY_TZ) {
  if (!value) return '—';
  return fmt(tz, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value));
}

// Short age: "just now", "25 min", "3 h", "2 d".
export function formatAge(value, now = new Date()) {
  if (!value) return '';
  const ms = now - new Date(value);
  if (ms < 60_000) return 'just now';
  const min = Math.floor(ms / 60_000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.floor(h / 24)} d`;
}

// "just now" or "25 min ago" (never "just now ago").
export function formatAgo(value, now = new Date()) {
  const age = formatAge(value, now);
  return !age || age === 'just now' ? age : `${age} ago`;
}

export function hoursSince(value, now = new Date()) {
  if (!value) return Infinity;
  return (now - new Date(value)) / 3_600_000;
}
