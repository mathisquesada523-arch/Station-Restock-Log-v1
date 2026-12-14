// Testing-phase badge + PIN sign-in helpers (see supabase/functions/pin-login).
// Agency badges run from 70001 (the director) upward in hiring order.
export const BADGE_PATTERN = /^70\d{3}$/;

export function cleanBadge(raw) {
  return String(raw ?? '').replace(/\D/g, '').slice(0, 5);
}

export function isValidBadge(badge) {
  return BADGE_PATTERN.test(String(badge ?? ''));
}

// Personal PIN chosen on the first badge sign-in: exactly 4 digits.
export function cleanPin(raw) {
  return String(raw ?? '').replace(/\D/g, '').slice(0, 4);
}

// Returns an error message, or null when the new PIN and its confirmation are fine.
export function newPinProblem(newPin, confirm) {
  if (!/^\d{4}$/.test(String(newPin ?? ''))) return 'Your new PIN must be exactly 4 digits.';
  if (newPin !== confirm) return 'The two PINs do not match.';
  return null;
}
