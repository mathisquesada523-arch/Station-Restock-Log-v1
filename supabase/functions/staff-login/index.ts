// Supabase Edge Function: staff-login (owner, Dec 22, 2026). Username + password sign-in.
// - The database checks the password and counts wrong tries (public.staff_login_check).
// - First sign-in (or after an admin reset): the preset password only opens "choose your own
//   password". No session exists until the person's own password is saved.
// - On success it returns the account's internal email; the browser then signs in with Supabase
//   Auth itself, so the normal per-device rate limits apply and RLS works as usual.
//
// Body: { username: string (username or badge number), password: string, new_password?: string }
// Replies: 200 { email, badge } or 200 { need_new_password: true }, else { error }.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

const LOCKED = 'Too many wrong tries. Wait 15 minutes, or ask an admin to reset your password.';

// Same rules as src/lib/password.js; this is the one that counts.
function weak(pw: string): boolean {
  return pw.length < 6 || pw.length > 72 || !/[A-Z]/.test(pw) || !/[0-9]/.test(pw) || !/[^A-Za-z0-9\s]/.test(pw);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });

  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) return reply(500, { error: 'The server is missing its settings.' });

  let body: { username?: unknown; password?: unknown; new_password?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'Bad request.' });
  }
  const username = String(body?.username ?? '').trim();
  const password = String(body?.password ?? '');
  const newPassword = body?.new_password == null ? null : String(body.new_password);
  if (!username || !password || username.length > 60 || password.length > 200) {
    return reply(400, { error: 'Enter your username or badge number, and your password.' });
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: who, error: checkErr } = await admin.rpc('staff_login_check', { p_username: username, p_password: password });
  if (checkErr || !who) return reply(500, { error: 'Could not sign in. Try again.' });
  if (who.status === 'off') return reply(503, { error: 'Sign-in is not set up yet.' });
  if (who.status === 'locked') return reply(429, { error: LOCKED });
  if (who.status === 'inactive') return reply(403, { error: 'This account is turned off. Ask an admin.' });
  if (who.status === 'ok' && who.email) return reply(200, { email: who.email, badge: who.badge });
  if (who.status !== 'new') return reply(401, { error: 'Wrong username, badge number or password.' });

  // First sign-in: they must choose their own password now.
  if (newPassword === null) return reply(200, { need_new_password: true });
  if (weak(newPassword)) {
    return reply(400, { error: 'Use at least 6 characters with a capital letter, a number and a symbol.' });
  }
  if (newPassword.toLowerCase() === password.toLowerCase()) {
    return reply(400, { error: 'Choose a password that is different from the one you were given.' });
  }

  let authId = who.auth_user_id as string | null;
  let email = who.email as string | null;
  if (authId) {
    const { error } = await admin.auth.admin.updateUserById(authId, { password: newPassword });
    if (error) return reply(500, { error: 'Could not save your password. Try again.' });
  } else {
    email = `user-${who.user_id}@restock.invalid`; // placeholder, never mailed
    const { data: created, error } = await admin.auth.admin.createUser({
      email, password: newPassword, email_confirm: true, user_metadata: {}, // roles never live here
    });
    if (error || !created?.user) return reply(500, { error: 'Could not set up your sign-in. Try again.' });
    authId = created.user.id;
  }
  const { error: readyErr } = await admin.rpc('staff_login_ready', { p_user_id: who.user_id, p_auth_user_id: authId });
  if (readyErr) return reply(500, { error: 'Could not finish your sign-in. Try again.' });
  return reply(200, { email, badge: who.badge });
});
