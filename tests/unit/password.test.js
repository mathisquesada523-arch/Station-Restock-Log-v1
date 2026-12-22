import { expect, test } from 'vitest';
import { cleanUsername, passwordProblem } from '../../src/lib/password.js';

test('a new password needs 6 characters, a capital, a number and a symbol', () => {
  expect(passwordProblem('Ab1!x', 'Ab1!x')).toMatch(/6 characters/);
  expect(passwordProblem('abcd1!', 'abcd1!')).toMatch(/capital/);
  expect(passwordProblem('Abcde!', 'Abcde!')).toMatch(/number/);
  expect(passwordProblem('Abcde1', 'Abcde1')).toMatch(/symbol/);
  expect(passwordProblem('Abcd 1', 'Abcd 1')).toMatch(/symbol/);
  expect(passwordProblem('Abcd1!', 'Abcd1?')).toMatch(/do not match/);
  expect(passwordProblem('Abcd1!', 'Abcd1!')).toBeNull();
});
test('usernames are lower case with no spaces', () => {
  expect(cleanUsername(' MQuesada ')).toBe('mquesada');
  expect(cleanUsername(null)).toBe('');
});
