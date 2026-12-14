// Supabase Edge Function: admin-create-user (OPEN-QUESTIONS OQ-11).
// An admin creates or resets the sign-in for a rostered FTO, supervisor, admin or director.
// Returns a one-time temporary password; the person must set their own at first sign-in.
//
// The service key is read from the function's environment (set by Supabase), never from Git
// or the browser. The caller is checked twice: a valid session, and admin.manage in the
// database (has_permission runs as the caller, so RLS rules apply).
//
// Body: { app_user_id: uuid, action: 'create' | 'reset' }
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
}

// 12 characters from an alphabet without look-alikes (no 0/O, 1/l/I).
function tempPassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  let out = '';
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8)}`;
}

const SIGN_IN_ROLES = ['fto', 'supervisor', 'admin', 'director'];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply(405, { error: 'Use POST.' });

  const url = Deno.env.get('SUPABASE_URL');
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !anonKey || !serviceKey) return reply(500, { error: 'The server is missing its settings.' });

  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return reply(401, { error: 'Sign in first.' });

  // 1. Who is calling? Use their own token, so RLS and has_permission apply to them.
  const asCaller = createClient(url, anonKey, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: who, error: whoErr } = await asCaller.auth.getUser(auth.slice(7));
  if (whoErr || !who?.user) return reply(401, { error: 'Your sign-in expired. Sign in again.' });
  const { data: isAdmin, error: permErr } = await asCaller.rpc('has_permission', { p_permission: 'admin.manage' });
  if (permErr || isAdmin !== true) return reply(403, { error: 'Only admins can create sign-ins.' });

  let body: { app_user_id?: string; action?: string };
  try {
    body = await req.json();
  } catch {
    return reply(400, { error: 'Bad request.' });
  }
  const action = body.action === 'reset' ? 'reset' : 'create';
  if (!body.app_user_id || !/^[0-9a-f-]{36}$/i.test(body.app_user_id)) return reply(400, { error: 'Pick a person.' });

  // 2. Privileged part, with the service key.
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: callerRow } = await admin.from('app_users').select('organization_id').eq('auth_user_id', who.user.id).eq('active', true).maybeSingle();
  const { data: person, error: personErr } = await admin
    .from('app_users')
    .select('id, organization_id, email, role, active, auth_user_id, display_name')
    .eq('id', body.app_user_id)
    .maybeSingle();
  if (personErr || !person || !callerRow || person.organization_id !== callerRow.organization_id) {
    return reply(404, { error: 'That person is not on the roster.' });
  }
  if (!person.active) return reply(400, { error: 'Reactivate this person first.' });
  if (!SIGN_IN_ROLES.includes(person.role)) return reply(400, { error: 'EMTs log with their badge and do not need a sign-in.' });
  if (!person.email) return reply(400, { error: 'Add an email for this person on the roster first.' });

  const password = tempPassword();

  if (action === 'create') {
    if (person.auth_user_id) return reply(409, { error: 'This person already has a sign-in. Use Reset password.' });
    const { data: created, error: createErr } = await admin.auth.admin.createUser({
      email: person.email,
      password,
      email_confirm: true,
      user_metadata: {}, // roles never live here; they come from app_users
    });
    if (createErr || !created?.user) {
      const exists = /already|registered|exists/i.test(createErr?.message ?? '');
      return reply(exists ? 409 : 500, {
        error: exists ? 'A sign-in with this email already exists. Use Reset password.' : 'Could not create the sign-in. Try again.',
      });
    }
    const { error: linkErr } = await admin
      .from('app_users')
      .update({ auth_user_id: created.user.id, must_change_password: true })
      .eq('id', person.id);
    if (linkErr) return reply(500, { error: 'The sign-in was created but could not be linked. Try Reset password.' });
  } else {
    if (!person.auth_user_id) return reply(400, { error: 'This person has no sign-in yet. Use Create sign-in.' });
    const { error: resetErr } = await admin.auth.admin.updateUserById(person.auth_user_id, { password });
    if (resetErr) return reply(500, { error: 'Could not reset the password. Try again.' });
    await admin.from('app_users').update({ must_change_password: true }).eq('id', person.id);
  }

  return reply(200, { ok: true, temp_password: password });
});
