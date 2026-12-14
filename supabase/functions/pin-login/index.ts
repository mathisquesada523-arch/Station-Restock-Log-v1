// Supabase Edge Function: pin-login. TESTING PHASE ONLY (owner decision, Dec 14, 2026).
// Staff sign in with their badge number (70001 to 70999) and a PIN.
// - First sign-in: the shared PIN, then the person must create their own 4-digit PIN
//   (the reply asks for it with need_new_pin; the app sends it back as new_pin).
//   After that only their own PIN works for that badge. An admin can reset it.
// - 5 wrong tries lock that badge for 15 minutes (public.badge_pins).
// - A badge already on the roster as supervisor, admin or director keeps that role.
// - Any other badge signs in with basic FTO access. A new badge gets a roster row
//   ("Badge 70123") so every action is still recorded under the badge that did it.
// Replace this with individual email + password sign-ins before real use.
//
// Only a SHA-256 hash of the PIN is stored, in the locked table public.test_login
// (no policies, no grants; only this function's service key reads it). Never in Git.
// Each sign-in sets a fresh random password on that badge's own sign-in account and
// returns a normal Supabase session, so RLS and permissions work exactly as usual.
//
// Personal PINs are stored as salted PBKDF2 hashes in public.badge_pins (locked like test_login).
//
// Body: { badge: string, pin: string, new_pin?: string }
// Replies: 200 { access_token, refresh_token } or 200 { need_new_pin: true }, else { error }.
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

const BADGE = /^70\d{3}$/;
const KEEP_ROLES = ['fto', 'supervisor', 'admin', 'director'];
const PIN4 = /^\d{4}$/;
const MAX_TRIES = 5;
const LOCK_MINUTES = 15;
const PBKDF2_ROUNDS = 100000;

const toHex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (hex: string): Uint8Array<ArrayBuffer> => new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));

async function pbkdf2(pin: string, salt: Uint8Array<ArrayBuffer>, rounds: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256);
  return toHex(new Uint8Array(bits));
}

async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${PBKDF2_ROUNDS}$${toHex(salt)}$${await pbkdf2(pin, salt, PBKDF2_ROUNDS)}`;
}

async function checkPin(pin: string, stored: string): Promise<boolean> {
  const [kind, rounds, salt, hash] = stored.split('$');
  if (kind !== 'pbkdf2' || !rounds || !salt || !hash) return false;
  return sameText(await pbkdf2(pin, fromHex(salt), Number(rounds)), hash);
}

function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes));
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Constant-time string compare, so the PIN can't be guessed by timing.
function sameText(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return reply(500, { error: 'The server is missing its settings.' });

  let body: { badge?: unknown; pin?: unknown; new_pin?: unknown };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'Bad request.' });
  }
  const badge = String(body.badge ?? '').trim();
  const pin = String(body.pin ?? '').trim();
  const newPin = body.new_pin == null ? null : String(body.new_pin).trim();
  if (!BADGE.test(badge)) return reply(400, { error: 'Enter your 5-digit badge number (70001 to 70999).' });
  if (newPin !== null && !PIN4.test(newPin)) return reply(400, { error: 'Your new PIN must be exactly 4 digits.' });
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: setting } = await admin.from('test_login').select('pin_sha256').maybeSingle();
  if (!setting?.pin_sha256) return reply(503, { error: 'Badge sign-in is turned off.' });

  // 0. Check the PIN: the badge's own PIN once it has one, otherwise the shared PIN.
  const { data: guard, error: guardErr } = await admin
    .from('badge_pins')
    .select('pin_hash, failed_count, locked_until')
    .eq('badge', badge)
    .maybeSingle();
  if (guardErr) return reply(500, { error: 'Could not check the PIN. Try again.' });
  const now = Date.now();
  const locked = guard?.locked_until && new Date(guard.locked_until).getTime() > now;
  if (locked) return reply(429, { error: `Too many wrong PINs. Try again in ${LOCK_MINUTES} minutes, or ask an admin to reset your PIN.` });
  const hasOwnPin = Boolean(guard?.pin_hash);
  const pinOk = hasOwnPin
    ? await checkPin(pin, guard!.pin_hash)
    : sameText(await sha256Hex(pin), setting.pin_sha256);
  if (!pinOk) {
    // A lock that has run out starts a fresh count.
    const before = guard?.locked_until ? 0 : (guard?.failed_count ?? 0);
    const tries = before + 1;
    await admin.from('badge_pins').upsert({
      badge,
      failed_count: tries >= MAX_TRIES ? 0 : tries,
      locked_until: tries >= MAX_TRIES ? new Date(now + LOCK_MINUTES * 60000).toISOString() : null,
      updated_at: new Date(now).toISOString(),
    }, { onConflict: 'badge' });
    if (tries >= MAX_TRIES) return reply(429, { error: `Too many wrong PINs. Try again in ${LOCK_MINUTES} minutes, or ask an admin to reset your PIN.` });
    return reply(401, { error: hasOwnPin ? 'Wrong PIN.' : 'Wrong PIN. First time signing in? Use the shared PIN.' });
  }

  // 1. Find or add the roster row for this badge.
  const { data: found, error: findErr } = await admin
    .from('app_users')
    .select('id, role, active, auth_user_id')
    .eq('badge', badge)
    .maybeSingle();
  if (findErr) return reply(500, { error: 'Could not check the roster. Try again.' });

  let person = found;
  if (person && !person.active) return reply(403, { error: 'This badge is turned off. Ask an admin.' });

  // First sign-in with the shared PIN: the person must create their own PIN first.
  if (!hasOwnPin) {
    if (newPin === null) return reply(200, { need_new_pin: true });
    if (sameText(await sha256Hex(newPin), setting.pin_sha256)) {
      return reply(400, { error: 'Choose a PIN that is different from the shared PIN.' });
    }
  }

  if (!person) {
    const { data: added, error: addErr } = await admin
      .from('app_users')
      .insert({ badge, display_name: `Badge ${badge}`, role: 'fto' })
      .select('id, role, active, auth_user_id')
      .single();
    if (addErr || !added) return reply(500, { error: 'Could not add this badge. Try again.' });
    person = added;
  } else if (!KEEP_ROLES.includes(person.role)) {
    // EMT rows get basic FTO access while testing (EMTs have no sign-in screens otherwise).
    const { error: upErr } = await admin.from('app_users').update({ role: 'fto' }).eq('id', person.id);
    if (upErr) return reply(500, { error: 'Could not update this badge. Try again.' });
  }

  // 2. Make sure the badge has its own sign-in account, with a fresh random password.
  //    The account email is a placeholder; it is never used to send mail.
  const email = `badge-${badge}@restock.invalid`;
  const password = randomPassword();
  let authId = person.auth_user_id as string | null;
  if (authId) {
    const { error: pwErr } = await admin.auth.admin.updateUserById(authId, { password });
    if (pwErr) authId = null; // account was removed by hand; make a new one below
  }
  if (!authId) {
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email, password, email_confirm: true, user_metadata: {},
    });
    if (createErr || !created?.user) return reply(500, { error: 'Could not set up the sign-in. Try again.' });
    authId = created.user.id;
  }
  const { error: linkErr } = await admin
    .from('app_users')
    .update({ auth_user_id: authId, must_change_password: false })
    .eq('id', person.id);
  if (linkErr) return reply(500, { error: 'Could not link the sign-in. Try again.' });

  // Save the new personal PIN, or clear old wrong tries after a good sign-in.
  if (!hasOwnPin || (guard?.failed_count ?? 0) > 0 || guard?.locked_until) {
    const row: Record<string, unknown> = { badge, failed_count: 0, locked_until: null, updated_at: new Date().toISOString() };
    if (!hasOwnPin) row.pin_hash = await hashPin(newPin!);
    const { error: pinErr } = await admin.from('badge_pins').upsert(row, { onConflict: 'badge' });
    if (pinErr) return reply(500, { error: 'Could not save your PIN. Try again.' });
  }

  // 3. Sign in as that account and hand the session to the browser.
  const asUser = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: authUser } = await admin.auth.admin.getUserById(authId);
  const { data: signed, error: signErr } = await asUser.auth.signInWithPassword({
    email: authUser?.user?.email ?? email, password,
  });
  if (signErr || !signed?.session) return reply(500, { error: 'Could not sign in. Try again.' });

  return reply(200, {
    access_token: signed.session.access_token,
    refresh_token: signed.session.refresh_token,
  });
});
