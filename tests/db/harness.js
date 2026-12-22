// Runs the real migrations inside PGlite (Postgres compiled for Node).
// A small stub stands in for Supabase's auth schema and API roles, so RLS
// and SECURITY DEFINER functions behave as they do on Supabase.
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const MIGRATIONS = join(import.meta.dirname, '..', '..', 'supabase', 'migrations');

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text);
  create table auth.sessions (id uuid primary key default gen_random_uuid(), user_id uuid);
  create schema extensions;
  create extension pgcrypto schema extensions;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  grant usage on schema public to anon, authenticated;
`;

export async function freshDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(SUPABASE_STUB);
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
    } catch (error) {
      throw new Error(`Migration ${file} failed: ${error.message}`, { cause: error });
    }
  }
  return db;
}

// Creates a signed-in user (auth row + roster row). Returns { role, uid, userId, badge }.
export async function makeUser(db, { badge, name = badge, role = 'emt', email = null, home = null, signIn = true }) {
  let uid = null;
  if (signIn) {
    const { rows } = await db.query('insert into auth.users (email) values ($1) returning id', [email ?? `${badge}@test.local`]);
    uid = rows[0].id;
  }
  const { rows } = await db.query(
    `insert into public.app_users (badge, display_name, role, email, home_location_id, auth_user_id)
     values ($1, $2, $3, $4, $5, $6) returning id`,
    [badge, name, role, email ?? (signIn ? `${badge}@test.local` : null), home, uid],
  );
  return { role: signIn ? 'authenticated' : 'anon', uid, userId: rows[0].id, badge, appRole: role };
}

export const ANON = { role: 'anon', uid: null };
// For the crew functions: signed in as whoever has the badge in the first argument
// (someone not on the roster is signed in with an account that belongs to nobody).
export const CREW = { role: 'authenticated', crew: true };

async function crewUid(db, badge) {
  const person = (await db.query('select id, auth_user_id from public.app_users where badge = $1', [String(badge ?? '').trim()])).rows[0];
  if (person?.auth_user_id) return person.auth_user_id;
  const uid = (await db.query('insert into auth.users default values returning id')).rows[0].id;
  if (person) await db.query('update public.app_users set auth_user_id = $1 where id = $2', [uid, person.id]);
  return uid;
}

// Runs fn inside a transaction as the given API role. Never throws: returns { ok, rows, error }.
export async function as(db, who, sql, params = []) {
  try {
    const uid = who.crew ? await crewUid(db, params[0]) : who.uid;
    const rows = await db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? '']);
      await tx.exec(`set local role ${who.role}`);
      const result = await tx.query(sql, params);
      return result.rows;
    });
    return { ok: true, rows };
  } catch (error) {
    return { ok: false, rows: [], error: error.message };
  }
}

// Convenience: call an RPC-style function and return its single value.
export async function call(db, who, fn, args = []) {
  const placeholders = args.map((_, i) => `$${i + 1}`).join(', ');
  const result = await as(db, who, `select public.${fn}(${placeholders}) as v`, args);
  return { ...result, value: result.rows[0]?.v };
}

export async function ids(db) {
  const loc = (await db.query(`select station_number, id, type from public.locations`)).rows;
  const byNum = Object.fromEntries(loc.filter((l) => l.station_number).map((l) => [l.station_number, l.id]));
  const hub = loc.find((l) => l.type === 'hub').id;
  const items = (await db.query(`select id, name from public.items where active and supply_location_id is null and empty_of is null order by sort_order`)).rows;
  return { station: byNum, hub, items };
}

let seq = 0;
export const sid = (prefix = 'test') => `${prefix}-${Date.now()}-${++seq}`;
