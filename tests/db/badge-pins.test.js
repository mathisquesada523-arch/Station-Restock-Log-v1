import { afterAll, beforeAll, expect, test } from 'vitest';
import { ANON, as, call, freshDb, makeUser } from './harness.js';

let db;
beforeAll(async () => { db = await freshDb(); });
afterAll(async () => { await db?.close(); });

const HASH = `pbkdf2$100000$${'a'.repeat(32)}$${'b'.repeat(64)}`;

test('personal PINs are unreadable from the app and only admins can reset one', async () => {
  const admin = await makeUser(db, { badge: '70019', role: 'admin' });
  const supervisor = await makeUser(db, { badge: '70020', role: 'supervisor' });
  await db.query('insert into public.badge_pins (badge, pin_hash) values ($1, $2), ($3, $2)', ['70019', HASH, '70020']);

  for (const who of [ANON, supervisor, admin]) {
    const result = await as(db, who, 'select count(*) from public.badge_pins');
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/permission denied/);
  }

  expect((await call(db, ANON, 'admin_reset_badge_pin', ['70020'])).ok).toBe(false);
  expect((await call(db, supervisor, 'admin_reset_badge_pin', ['70020'])).ok).toBe(false);
  expect((await call(db, admin, 'admin_reset_badge_pin', ['70999'])).ok).toBe(false);
  expect((await call(db, admin, 'admin_reset_badge_pin', ['70020'])).ok).toBe(true);
  expect((await db.query('select badge from public.badge_pins order by badge')).rows).toEqual([{ badge: '70019' }]);
});

test('stored PINs must be a salted hash, never the plain PIN', async () => {
  await expect(db.query("insert into public.badge_pins (badge, pin_hash) values ('70030', '1234')")).rejects.toThrow();
});
