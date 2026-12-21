export function fleetTime(date = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(date).replace(' ', 'T');
}
export const friday = day => new Date(day + 'T12:00Z').getUTCDay() === 5;
export const pending = v => (v.onRoster ?? v.active) && !v.away && !v.daily;
export const current = v => v.info.transfer || v.info;
export const reading = v => v.latest || v.info.scan || {};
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
export function matches(v, query) {
  const q = query.trim().toUpperCase().replace(/^SO[- ]?/, '');
  return v.label.toUpperCase().includes(q) || String(v.info.barcode || '').toUpperCase().includes(q);
}
