// Username + password sign-in (owner, Dec 22, 2026).
import { beforeAll, expect, test } from 'vitest';
import { ANON, as, call, freshDb, makeUser } from './harness.js';

let db, admin, supervisor;
const PRESET = 'Preset-for-tests1!';
const check = async (u, p) => (await db.query('select public.staff_login_check($1, $2) as v', [u, p])).rows[0].v;
const person = async (badge) => (await db.query('select * from public.app_users where badge = $1', [badge])).rows[0];
const base = async (name) => (await db.query('select public._username_base($1) as v', [name])).rows[0].v;

beforeAll(async () => {
  db = await freshDb();
  admin = await makeUser(db, { badge: '70901', name: 'Ada Admin', role: 'admin' });
  supervisor = await makeUser(db, { badge: '70902', name: 'Sue Super', role: 'supervisor' });
});

test('username = first initial + last name', async () => {
  expect(await base('Mathis Quesada')).toBe('mquesada');
  expect(await base("Mary Ann O'Brien-Smith")).toBe('mobriensmith');
  expect(await base('Quesada, Mathis')).toBe('mquesada');
  expect(await base('John Smith Jr.')).toBe('jsmith');
  expect(await base('Smith, John, III')).toBe('jsmith');
  expect(await base('Maria De La Cruz')).toBe('mdelacruz');
  expect(await base('José Núñez (Nights)')).toBe('jnunez');
  expect(await base('Badge 70123')).toBeNull();
});

test('two people with the same username get different ones, in one import too', async () => {
  const rows = ['John Smith', 'Jane Smith', 'Jack Smith'].map((name, i) => ({ badge: `7081${i}`, name, role: 'emt' }));
  expect((await call(db, admin, 'import_roster', [JSON.stringify(rows), false])).value).toMatchObject({ ok: true, inserted: 3 });
  expect([(await person('70810')).username, (await person('70811')).username, (await person('70812')).username])
    .toEqual(['jsmith', 'jsmith2', 'jsmith3']);
  // Importing again changes nobody's username.
  await call(db, admin, 'import_roster', [JSON.stringify(rows), false]);
  expect((await person('70811')).username).toBe('jsmith2');
});

test('nobody can sign in until the starting password is set', async () => {
  expect((await check('aadmin', PRESET)).status).toBe('off');
  await db.query("insert into public.login_settings (preset_hash) values (extensions.crypt($1, extensions.gen_salt('bf', 4)))", [PRESET]);
});

test('first sign-in, own password, forgot password, admin reset', async () => {
  const p = await person('70810');
  expect(await check(' JSmith ', PRESET)).toMatchObject({ status: 'new', user_id: p.id, badge: '70810', auth_user_id: null });
  const own = 'Mine-1234!';
  const auth = (await db.query("insert into auth.users (email, encrypted_password) values ($1, extensions.crypt($2, extensions.gen_salt('bf', 4))) returning id",
    [`user-${p.id}@restock.invalid`, own])).rows[0].id;
  await db.query('select public.staff_login_ready($1, $2)', [p.id, auth]);
  expect((await person('70810')).role).toBe('emt');
  expect((await check('jsmith', PRESET)).status).toBe('wrong');
  expect(await check('jsmith', own)).toMatchObject({ status: 'ok', email: `user-${p.id}@restock.invalid` });

  // Forgot password: anyone can ask, an unknown name gives the same answer, admins see it.
  expect((await call(db, ANON, 'request_password_reset', ['nobody'])).ok).toBe(true);
  expect((await call(db, ANON, 'request_password_reset', ['JSmith'])).ok).toBe(true);
  const state = async () => (await as(db, admin, 'select * from public.people_login_state()')).rows.find((r) => r.user_id === p.id);
  expect((await state()).reset_requested_at).not.toBeNull();
  expect((await check('jsmith', own)).status).toBe('ok'); // asking alone changes nothing
  expect((await state()).reset_requested_at).toBeNull(); // they remembered it

  await db.query('insert into auth.sessions (user_id) values ($1)', [auth]);
  expect((await call(db, admin, 'admin_reset_login', [p.id])).ok).toBe(true);
  expect((await db.query('select * from auth.sessions where user_id = $1', [auth])).rows).toEqual([]);
  expect((await check('jsmith', own)).status).toBe('wrong');
  expect(await check('jsmith', PRESET)).toMatchObject({ status: 'new', auth_user_id: auth });
});

test('the badge number works in place of the username', async () => {
  const p = await person('70811');
  expect(await check('70811', PRESET)).toMatchObject({ status: 'new', user_id: p.id });
  expect((await check('70811', 'nope')).status).toBe('wrong');
  expect((await check('79999', PRESET)).status).toBe('wrong');
  await call(db, ANON, 'request_password_reset', ['70811']);
  expect((await db.query('select reset_requested_at from public.staff_logins where user_id = $1', [p.id])).rows[0].reset_requested_at).not.toBeNull();
  await check('70811', PRESET); // a good try clears the wrong one
});

test('5 wrong tries lock the account, even for the right password', async () => {
  for (let i = 0; i < 4; i++) expect((await check('jsmith2', 'nope')).status).toBe('wrong');
  expect((await check('jsmith2', 'nope')).status).toBe('locked');
  expect((await check('jsmith2', PRESET)).status).toBe('locked');
  await db.query("update public.staff_logins set locked_until = now() - interval '1 minute' where user_id = $1", [(await person('70811')).id]);
  expect((await check('jsmith2', PRESET)).status).toBe('new');
});

test('a deactivated person cannot sign in', async () => {
  await db.query("update public.app_users set active = false where badge = '70812'");
  expect((await check('jsmith3', PRESET)).status).toBe('inactive');
  expect((await check('jsmith3', 'nope')).status).toBe('wrong');
});

test('fixing a name fixes the username only until they set a password', async () => {
  await db.query("update public.app_users set display_name = 'Jane Smithe' where badge = '70811'");
  expect((await person('70811')).username).toBe('jsmithe');
  await db.query("update public.staff_logins set password_set_at = now() where user_id = $1", [(await person('70811')).id]);
  await db.query("update public.app_users set display_name = 'Jane Jones' where badge = '70811'");
  expect((await person('70811')).username).toBe('jsmithe');
});

test('sign-in tables and functions are closed to the app', async () => {
  for (const who of [ANON, supervisor, admin]) {
    expect((await as(db, who, 'select * from public.staff_logins')).ok).toBe(false);
    expect((await as(db, who, 'select * from public.login_settings')).ok).toBe(false);
    expect((await call(db, who, 'staff_login_check', ['aadmin', 'x'])).ok).toBe(false);
    expect((await call(db, who, 'staff_login_ready', [admin.userId, admin.uid])).ok).toBe(false);
  }
  for (const who of [ANON, supervisor]) {
    expect((await call(db, who, 'admin_reset_login', [admin.userId])).ok).toBe(false);
    expect((await as(db, who, 'select * from public.people_login_state()')).ok).toBe(false);
  }
});
