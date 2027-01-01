import { expect, test } from 'vitest';
import { formatAge, formatDateTime, formatDateTimeShort, formatTime, hoursSince } from '../../src/lib/time.js';

test('formats in America/New_York, standard time', () => {
  // 04:40 UTC on Dec 15 = 11:40 PM Mon Dec 14 in New York (EST, UTC-5)
  expect(formatDateTime('2026-12-15T04:40:00Z')).toBe('Mon, Dec 14, 11:40 PM');
});

test('formats in daylight time (EDT, UTC-4)', () => {
  expect(formatTime('2026-07-04T16:05:00Z')).toBe('12:05 PM');
});

test('handles the DST change night', () => {
  // Nov 1, 2026: clocks go back at 2 AM EDT -> 1 AM EST.
  expect(formatTime('2026-11-01T05:30:00Z')).toBe('1:30 AM'); // EDT
  expect(formatTime('2026-11-01T06:30:00Z')).toBe('1:30 AM'); // EST
});

test('a count that crosses midnight shows the right day', () => {
  expect(formatDateTime('2026-12-15T04:59:00Z')).toMatch(/^Mon, Dec 14/);
  expect(formatDateTime('2026-12-15T05:01:00Z')).toMatch(/^Tue, Dec 15/);
});

test('blank or bad values show a dash', () => {
  expect(formatDateTime(null)).toBe('—');
  expect(formatDateTime('nope')).toBe('—');
  expect(formatDateTimeShort(null)).toBe('—');
});

test('short date-time drops the weekday so phone Activity rows can fit', () => {
  expect(formatDateTimeShort('2026-12-15T04:40:00Z')).toBe('Dec 14, 11:40 PM');
  expect(formatDateTimeShort('2026-12-15T04:40:00Z')).not.toMatch(/Mon/);
});

test('ages', () => {
  const now = new Date('2026-12-14T12:00:00Z');
  expect(formatAge('2026-12-14T11:59:30Z', now)).toBe('just now');
  expect(formatAge('2026-12-14T11:35:00Z', now)).toBe('25 min');
  expect(formatAge('2026-12-14T09:00:00Z', now)).toBe('3 h');
  expect(formatAge('2026-12-11T12:00:00Z', now)).toBe('3 d');
  expect(hoursSince('2026-12-14T10:00:00Z', now)).toBe(2);
  expect(hoursSince(null, now)).toBe(Infinity);
});
