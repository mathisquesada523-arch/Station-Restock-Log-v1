// Testing-phase badge + PIN sign-in helpers (see supabase/functions/pin-login).
// Agency badges run from 70001 (the director) upward in hiring order.
export const BADGE_PATTERN = /^70\d{3}$/;

export function cleanBadge(raw) {
  return String(raw ?? '').replace(/\D/g, '').slice(0, 5);
}

export function isValidBadge(badge) {
  return BADGE_PATTERN.test(String(badge ?? ''));
}
