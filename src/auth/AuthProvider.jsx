import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthContext } from './context.js';
import { friendlyError, supabase } from '../lib/supabase.js';

// Roles and permissions come from the database (my_profile → app_users + role_permissions),
// never from editable auth metadata. The UI uses them only to show the right screens;
// RLS and the server functions enforce them.
export default function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [status, setStatus] = useState(supabase ? 'loading' : 'signed_out');

  const loadProfile = useCallback(async (sess) => {
    if (!sess) {
      setProfile(null);
      setStatus('signed_out');
      return;
    }
    const { data, error } = await supabase.rpc('my_profile');
    if (error) {
      setProfile(null);
      setStatus('signed_out');
      return;
    }
    setProfile(data);
    setStatus(data ? 'signed_in' : 'not_rostered');
  }, []);

  useEffect(() => {
    if (!supabase) return undefined;
    let alive = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setSession(data.session);
      loadProfile(data.session);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, sess) => {
      if (!alive) return;
      setSession(sess);
      // Token refreshes don't change who you are; skip the extra round trip.
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') {
        // Defer: calling Supabase inside this callback can deadlock the auth lock.
        setTimeout(() => alive && loadProfile(sess), 0);
      }
    });
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const signIn = useCallback(async (email, password) => {
    if (!supabase) throw new Error('The app is not connected to a database yet.');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    if (error) {
      if (/invalid login credentials/i.test(error.message)) throw new Error('Wrong email or password.');
      throw new Error(friendlyError(error));
    }
  }, []);

  // Testing phase: badge + PIN, checked by the pin-login Edge Function, which returns a
  // normal session for that badge's own account. On a first sign-in (shared PIN) it asks
  // for a personal 4-digit PIN: this returns { needNewPin: true } and the caller sends
  // the same badge + PIN again with newPin.
  const signInWithBadge = useCallback(async (badge, pin, newPin = null) => {
    if (!supabase) throw new Error('The app is not connected to a database yet.');
    const body = newPin ? { badge, pin, new_pin: newPin } : { badge, pin };
    const { data, error } = await supabase.functions.invoke('pin-login', { body });
    if (error) {
      let msg = null;
      try {
        msg = (await error.context?.json())?.error;
      } catch {
        // not a JSON reply; fall through to the generic message
      }
      throw new Error(msg || friendlyError(error));
    }
    if (data?.need_new_pin) return { needNewPin: true };
    if (!data?.access_token || !data?.refresh_token) throw new Error('Could not sign in. Try again.');
    const { error: setErr } = await supabase.auth.setSession({
      access_token: data.access_token,
      refresh_token: data.refresh_token,
    });
    if (setErr) throw new Error(friendlyError(setErr));
    return { needNewPin: false };
  }, []);

  const signOut = useCallback(async () => {
    if (supabase) await supabase.auth.signOut();
    setSession(null);
    setProfile(null);
    setStatus('signed_out');
  }, []);

  const refreshProfile = useCallback(() => loadProfile(session), [loadProfile, session]);

  const value = useMemo(() => {
    const perms = new Set(profile?.permissions || []);
    return {
      session,
      profile,
      status,
      signIn,
      signInWithBadge,
      signOut,
      refreshProfile,
      can: (p) => perms.has(p),
    };
  }, [session, profile, status, signIn, signInWithBadge, signOut, refreshProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
