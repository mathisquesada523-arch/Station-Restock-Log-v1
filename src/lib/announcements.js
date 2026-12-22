import { useCallback, useEffect, useState } from 'react';
import { rpc } from './supabase.js';
import { landingRoute } from './nav.js';
import { rigForm, vehicleGroups } from './rigcheck.js';
import { unitName } from './unitNames.js';

// Is there anything to show crews right now?
export const showing = (page) => !!page?.on
  && ((page.announcements || []).some((a) => a.active) || !!(page.show_units && page.units?.length));

// In a region: units from lowest to highest, then the spare, then the FTO unit (MS110, MS210...) last.
const place = (unit) => (/^MS\d10$/i.test(unit) ? 2 : /spare/i.test(unitName(unit)) ? 1 : 0);
const byUnit = (a, b) => place(a.unit) - place(b.unit) || a.unit.localeCompare(b.unit, 'en', { numeric: true, sensitivity: 'base' });

// [[region, units]], regions in the order the database sends them; units without a region are "Other".
export function unitsByRegion(units) {
  const groups = new Map();
  for (const u of units) {
    const region = u.region || 'Other';
    groups.set(region, [...(groups.get(region) || []), u]);
  }
  return [...groups].map(([region, list]) => [region, list.sort(byUnit)]);
}

// The boxes read down the left column first, then the next one: how many rows 2 or 4 columns need (.ann-units).
export const columnRows = (n) => ({ '--rows2': Math.ceil(n / 2), '--rows4': Math.ceil(n / 4) });

// Every unit to edit, with the vehicles it is on now (`now`, normally none or one). A unit typed in
// VPM that is not on the units lists can only be taken off its vehicle.
export function unitRows(page) {
  const same = (a, b) => a.toUpperCase() === b.toUpperCase();
  const all = page.all_units || [];
  const extra = (page.units || []).filter((u, i, list) => !all.some((x) => same(x.unit, u.unit))
    && list.findIndex((x) => same(x.unit, u.unit)) === i).map((u) => ({ unit: u.unit, region: u.region, unlisted: true }));
  return [...all, ...extra].map((row) => ({ ...row, now: (page.units || []).filter((u) => same(u.unit, row.unit)).map((u) => u.vehicle_id) }));
}

// Vehicles a unit can go on: supervisor and FTO units the SUVs / QRVs, the rest everything else (as in the rig check).
export const vehiclesFor = (row, vehicles) =>
  (row.unlisted ? [] : vehicleGroups(vehicles.filter((v) => (rigForm(v) === 'suv') === !!row.suv)));

// What the picks (`draft`: unit -> vehicle id, '' = no vehicle) change:
// changes = what to save, lost = units left without a vehicle (supervisor units too, which are not listed), clash = two units picked for one vehicle.
export function unitPlan(rows, draft, vehicles = []) {
  const changed = (r) => draft[r.unit] !== undefined && (r.now.length > 1 || (r.now[0] || '') !== draft[r.unit]);
  const changes = rows.filter(changed).map((r) => ({ unit: r.unit, vehicle: draft[r.unit] || null, was: r.now }));
  const taken = new Map();
  let clash = null;
  for (const c of changes) {
    if (!c.vehicle) continue;
    if (taken.has(c.vehicle)) clash ||= { units: [taken.get(c.vehicle), c.unit], vehicle: c.vehicle };
    else taken.set(c.vehicle, c.unit);
  }
  const lost = rows.filter((r) => !changed(r) && r.now.length > 0 && r.now.every((v) => taken.has(v))).map((r) => r.unit);
  const hidden = vehicles.filter((v) => v.unit && taken.has(v.id) && !rows.some((r) => r.now.includes(v.id))).map((v) => v.unit);
  return { changes, lost: [...lost, ...hidden], clash };
}

// Where Continue goes: the page the person was opening before sign-in, else their usual first page.
export const nextStop = (next, can) => (next && !['/', '/signin', '/announcements'].includes(next) ? next : landingRoute(can));

const WAIT_MS = 5000;

// The announcement page for the signed-in person (`who` = badge, null when signed out).
// `ready` turns true once it is loaded, or could not be: sign-in never gets stuck on it.
export function useAnnouncements(who) {
  const [state, setState] = useState({ who: null, page: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    const put = (next) => alive && setState((s) => ({ page: s.who === who ? s.page : null, error: null, ...next, who }));
    if (!who) {
      Promise.resolve().then(() => put({ page: null }));
      return () => { alive = false; };
    }
    const timer = setTimeout(() => put({ error: 'No connection. Check your signal and try again.' }), WAIT_MS);
    rpc('announcement_page')
      .then((page) => put({ page }), (e) => put({ error: e.message }))
      .finally(() => clearTimeout(timer));
    return () => { alive = false; clearTimeout(timer); };
  }, [who, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  const mine = !!who && state.who === who;
  return { page: mine ? state.page : null, error: mine ? state.error : null, ready: mine, reload };
}
