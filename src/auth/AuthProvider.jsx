import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthContext } from './context.js';
import { friendlyError, supabase } from '../lib/supabase.js';
import { canLoadProfile } from './session.js';

// Roles and permissions come from the database (my_profile → app_users + role_permissions),
// never from editable auth metadata. The UI uses them only to show the right screens;
// RLS and the server functions enforce them.
export default function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [status, setStatus] = useState(supabase ? 'loading' : 'signed_out');

  const loadProfile = useCallback(async (sess) => {
    if (!canLoadProfile(sess)) {
      setProfile(null);
      setStatus('signed_out');
      return;
    }
    // Re-read the client session so a signed-out tab never sends my_profile as anon.
    const { data: current } = await supabase.auth.getSession();
    if (!canLoadProfile(current.session)) {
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

  // Username + password. The staff-login function checks them; on a first sign-in (preset
  // password) it asks for the person's own password: this returns { needNewPassword: true }
  // and the caller sends the same username + password again with newPassword.
  const signIn = useCallback(async (username, password, newPassword = null) => {
    if (!supabase) throw new Error('The app is not connected to a database yet.');
    const body = newPassword ? { username, password, new_password: newPassword } : { username, password };
    const { data, error } = await supabase.functions.invoke('staff-login', { body });
    if (error) {
      let msg = null;
      try {
        msg = (await error.context?.json())?.error;
      } catch {
        // not a JSON reply; fall through to the generic message
      }
      throw new Error(msg || friendlyError(error));
    }
    if (data?.need_new_password) return { needNewPassword: true };
    if (!data?.email) throw new Error('Could not sign in. Try again.');
    const { error: inErr } = await supabase.auth.signInWithPassword({ email: data.email, password: newPassword ?? password });
    if (inErr) throw new Error(friendlyError(inErr));
    return { needNewPassword: false };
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
      signOut,
      refreshProfile,
      can: (p) => perms.has(p),
    };
  }, [session, profile, status, signIn, signOut, refreshProfile]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
