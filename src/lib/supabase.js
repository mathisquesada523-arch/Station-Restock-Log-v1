// The one Supabase client. Config comes from env vars only; the publishable key is
// public by design (RLS protects the data). No service keys ever live in the client.
import { createClient } from '@supabase/supabase-js';
import { unitName } from './unitNames.js';

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const configured = Boolean(url && key);

// Sessions live in sessionStorage: a reload keeps you signed in, closing the tab or
// app signs you out. Safer on shared station tablets than a long-lived login.
export const supabase = configured
  ? createClient(url, key, {
      auth: {
        // Do not reuse a legacy badge/PIN session after the live cutover.
        ...(import.meta.env.MODE === 'production' && { storageKey: 'restock.staff.' + new URL(url).hostname }),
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
  if (/violates foreign key constraint/i.test(msg)) {
    return 'Something else saved in the app still points at this, so it cannot be removed. Nothing was changed.';
  }
  return unitName(msg);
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
