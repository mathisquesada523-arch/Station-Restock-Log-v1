export function fleetTime(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date).replace(' ', 'T');
}
export const friday = day => new Date(day + 'T12:00Z').getUTCDay() === 5;
export const pending = v => (v.onRoster ?? v.active) && !v.away && !v.daily;
export const current = v => v.info.transfer || v.info;
export const reading = v => v.latest || v.info.scan || {};
// Keep a number with its unit so a phone line cannot split "12 mi" or "3 h".
export function meterText(value, unit) {
  const shown = value == null || value === '' ? '—' : value;
  return String(shown) + '\u00a0' + unit;
}
export const status = v => v.info.status || 'Unverified';
export function service(v) {
  const {basis, target, warning} = v.info;
  const value = reading(v)[basis];
  if (basis === 'off') return ['off', 'Tracking off'];
  if (!basis || target == null || value == null) return ['unknown', 'Needs setup'];
  const left = Math.round((target - value)*100)/100;
  if (!left) return ['due', 'At target'];
  return [left < 0 ? 'due' : left <= warning ? 'soon' : 'ok',
    Math.abs(left).toLocaleString() + ' ' + basis + (left < 0 ? ' overdue' : ' left')];
}
export const extinguisherDue = (v, day) => Date.parse(v.info.expires) <= Date.parse(day) + 30*86400000;
// Search by vehicle number: "SO-67", "so 67" or just "67" find SO-67 ("6" finds SO-6x, "tmu" TMU-1/2).
// A full Fleet barcode typed exactly still finds its vehicle; partial barcodes do not.
export function matches(v, query) {
  const q = query.trim().toUpperCase();
  if (!q) return true;
  const label = v.label.toUpperCase();
  const num = text => text.replace(/^SO[- ]?/, '');
  const so = q.match(/^SO[- ]?(.*)$/);
  if (so) return /^SO[- ]?/.test(label) && num(label).startsWith(so[1]);
  return num(label).startsWith(q) || String(v.info.barcode || '').toUpperCase() === q;
}
// "so 67", "so67", "SO-67" -> "SO-67"; other numbers (66-08, TMU-1) only uppercased.
export function vehicleNumber(text) {
  const t = String(text || '').trim().toUpperCase();
  const so = t.match(/^SO[- ]?(\d+)$/);
  return so ? 'SO-' + so[1] : t;
}
// Miles or hours typed below the previous reading.
export function lower(previous, data) {
  const below = key => data[key] !== '' && data[key] != null && previous[key] != null && Number(data[key]) < Number(previous[key]);
  return below('miles') || below('hours');
}
// A reading far above the last one, or timed before the last check, needs a tick.
export function unusual(v, data, today) {
  const r = reading(v);
  const last = r.checked ? fleetTime(new Date(r.checked)) : today;
  return Number(data.miles) > Number(r.miles) + 1000 || Number(data.hours) > Number(r.hours) + 100
    || String(data.time || '') < String(last || '');
}
const blank = x => x === '' || x == null;
// Bulk readings: a row counts once anything is typed in it.
export const entered = values => !!values && ['miles', 'hours', 'note'].some(k => !blank(values[k]));
// First thing missing in a bulk row ({field, message}), or null when it can be saved.
export function readingIssue(v, values, shared, today) {
  const data = { ...shared, ...values };
  if (blank(data.miles)) return { field: 'miles', message: 'enter the mileage' };
  if (v.info?.meter !== false && blank(data.hours)) return { field: 'hours', message: 'enter the engine hours' };
  if (lower(reading(v), data) && blank(String(data.note || '').trim())) return { field: 'note', message: 'give a reason for the lower reading' };
  if (unusual(v, data, today) && !data.confirm) return { field: 'confirm', message: 'confirm the unusual or backdated reading' };
  if (v.duplicate && !data.sure) return { field: 'sure', message: 'shared barcode, confirm this is ' + v.label };
  return null;
}
// Board tabs: Ambulance -> Ambulances, QRV/SUV -> SUVs, anything else (TMU-2, Gator, no type) -> Other.
// Owner (Dec 21): SO-90/SO-91 (Ford Transits) sit with the ambulances, TMU-1 with the SUVs.
export const FLEET_TABS = ['Ambulances', 'SUVs', 'Other'];
const TAB_OF = { 'SO-90': 'Ambulances', 'SO-91': 'Ambulances', 'TMU-1': 'SUVs' };
export function fleetTab(v) {
  const own = TAB_OF[String(v.label || '').trim().toUpperCase()];
  if (own) return own;
  const t = String(v.info?.type || '').trim().toUpperCase();
  if (t === 'AMBULANCE') return 'Ambulances';
  if (t === 'QRV' || t === 'SUV') return 'SUVs';
  return 'Other';
}
