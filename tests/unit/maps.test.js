import { expect, test } from 'vitest';
import { appleMapsUrl, googleMapsUrl, googleRouteUrl } from '../../src/lib/maps.js';

test('directions links encode the address', () => {
  expect(appleMapsUrl('1 Main St, Freehold NJ')).toBe('https://maps.apple.com/?daddr=1%20Main%20St%2C%20Freehold%20NJ&dirflg=d');
  expect(googleMapsUrl('1 Main St')).toBe('https://www.google.com/maps/dir/?api=1&destination=1%20Main%20St&travelmode=driving');
});

test('a run starts at Freehold and ends at the last stop', () => {
  const url = googleRouteUrl('Hub Rd', ['A St', null, 'B St', 'C St']);
  expect(url).toBe('https://www.google.com/maps/dir/?api=1&origin=Hub%20Rd&destination=C%20St&waypoints=A%20St%7CB%20St&travelmode=driving');
  expect(googleRouteUrl('Hub', [])).toBeNull();
});
