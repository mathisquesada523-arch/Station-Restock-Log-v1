// Anonymous per-device tag and small localStorage helpers.

const DEVICE_KEY = 'restock.device';

function randomId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export function newSubmissionId() {
  return randomId();
}

// "dev-1a2b3c4d · Android; GETAC" style label: random id plus a short user-agent hint.
export function deviceLabel() {
  let id = readLocal(DEVICE_KEY, null);
  if (!id) {
    id = `dev-${randomId().slice(0, 8)}`;
    writeLocal(DEVICE_KEY, id);
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  return `${id} · ${ua}`.slice(0, 300);
}

export function deviceInfo() {
  if (typeof window === 'undefined') return '';
  const ua = navigator.userAgent;
  return `${ua} | ${window.innerWidth}x${window.innerHeight}`.slice(0, 500);
}

export function readLocal(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeLocal(key, value) {
  try {
    if (value === null || value === undefined) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or storage full: remembering is a convenience, never required.
  }
}
