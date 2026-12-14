// The one Supabase client. Config comes from env vars only; the publishable key is
// public by design (RLS protects the data). No service keys ever live in the client.
import { createClient } from '@supabase/supabase-js';
import { createMockClient } from '../dev/mockSupabase.js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

const sampleWorkspace = import.meta.env.DEV && typeof window !== 'undefined'
  && window.location.pathname === '/sample-workspace.html';
// DEV ONLY preview data: ?mock=admin (signed in) or ?mock=crew (signed out); ?mock=0 turns it off.
const mockMode = (() => {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const asked = new URLSearchParams(window.location.search).get('mock');
  if (asked === '0') window.sessionStorage.removeItem('restock.mock');
  else if (asked) window.sessionStorage.setItem('restock.mock', asked === '1' ? 'admin' : asked);
  return window.sessionStorage.getItem('restock.mock');
})();
export const configured = Boolean(mockMode) || (!sampleWorkspace && Boolean(url && key));

// Sessions live in sessionStorage: a reload keeps you signed in, closing the tab or
// app signs you out. Safer on shared station tablets than a long-lived login.
export const supabase = import.meta.env.DEV && mockMode
  ? createMockClient(mockMode)
  : configured
  ? createClient(url, key, {
      auth: {
        storage: typeof window !== 'undefined' ? window.sessionStorage : undefined,
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    })
  : null;

// Turns a Supabase/PostgREST error into one plain-English sentence.
export function friendlyError(error) {
  const msg = error?.message || String(error || 'Something went wrong.');
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(msg)) {
    return 'No connection. Check your signal and try again.';
  }
  if (/jwt expired|invalid jwt|refresh token/i.test(msg)) {
    return 'Your sign-in expired. Sign in again.';
  }
  if (/permission denied|42501/i.test(msg) && !/You /.test(msg)) {
    return 'You do not have access to do this.';
  }
  return msg;
}

// Calls a database function and throws a plain-English Error on failure.
export async function rpc(fn, args = {}) {
  if (!supabase) throw new Error('The app is not connected to a database yet.');
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(friendlyError(error));
  return displayLocations(data);
}

// Runs a table query built by `build(supabase)` and throws a plain-English Error.
export async function query(build) {
  if (!supabase) throw new Error('The app is not connected to a database yet.');
  const { data, error } = await build(supabase);
  if (error) throw new Error(friendlyError(error));
  return displayLocations(data);
}

function displayLocations(data) {
  if (Array.isArray(data)) return data.map(displayLocations);
  if (!data || typeof data !== 'object') return data;
  return Object.fromEntries(Object.entries(data).map(([field, value]) => {
    if (['name', 'location_name', 'from_location_name'].includes(field) && value === 'Station 11 / Freehold') {
      return [field, 'Freehold'];
    }
    return [field, displayLocations(value)];
  }));
}
