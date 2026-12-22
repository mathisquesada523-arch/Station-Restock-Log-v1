import { useCallback, useEffect, useState } from 'react';
import { rpc } from './supabase.js';
import { landingRoute } from './nav.js';

// Is there anything to show crews right now?
export const showing = (page) => !!page?.on
  && ((page.announcements || []).some((a) => a.active) || !!(page.show_units && page.units?.length));

// [[region, units]] in the order the database sends them; units without a region are "Other".
export function unitsByRegion(units) {
  const groups = new Map();
  for (const u of units) {
    const region = u.region || 'Other';
    groups.set(region, [...(groups.get(region) || []), u]);
  }
  return [...groups];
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
