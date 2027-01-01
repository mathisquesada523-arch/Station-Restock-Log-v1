import { expect, test } from 'vitest';
import { canLoadProfile } from '../../src/auth/session.js';

test('my_profile is only loaded when the session has an access token', () => {
  expect(canLoadProfile(null)).toBe(false);
  expect(canLoadProfile({})).toBe(false);
  expect(canLoadProfile({ access_token: '' })).toBe(false);
  expect(canLoadProfile({ access_token: 'token' })).toBe(true);
});
