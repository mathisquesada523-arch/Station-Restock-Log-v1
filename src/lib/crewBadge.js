import { rpc } from './supabase.js';

// Before a crew save: a badge from 70001 to 70999 not on the roster yet is added as an EMT
// (owner, Dec 21, 2026). Until migration 20261221001800 is live the call is skipped quietly,
// so the save behaves as before.
export async function crewBadgeReady(badge) {
  try {
    await rpc('crew_badge_ready', { p_badge: badge });
  } catch (err) {
    if (/function|schema cache/i.test(err.message)) return;
    throw err;
  }
}
