// Directions links. Crews prefer different apps, so we offer both.
// Apple Maps links open the Maps app on iPhone (and a web map elsewhere);
// Google Maps links open the Google Maps app when installed, else the website.
const enc = encodeURIComponent;

export function appleMapsUrl(address) {
  return `https://maps.apple.com/?daddr=${enc(address)}&dirflg=d`;
}

export function googleMapsUrl(address) {
  return `https://www.google.com/maps/dir/?api=1&destination=${enc(address)}&travelmode=driving`;
}

// A whole restock run in Google Maps: start at Freehold, stop at each station in order.
// Google allows up to 9 stops between start and end; longer runs are split by the caller.
export const GOOGLE_MAX_WAYPOINTS = 9;
export function googleRouteUrl(origin, stops) {
  const list = stops.filter(Boolean);
  if (!list.length) return null;
  const destination = list[list.length - 1];
  const waypoints = list.slice(0, -1).slice(0, GOOGLE_MAX_WAYPOINTS);
  return `https://www.google.com/maps/dir/?api=1${origin ? `&origin=${enc(origin)}` : ''}`
    + `&destination=${enc(destination)}${waypoints.length ? `&waypoints=${waypoints.map(enc).join('%7C')}` : ''}&travelmode=driving`;
}

// { locationId: address } for every location with one. Empty until the Dec 15 database
// update adds the address column (the query error is swallowed on purpose).
export async function loadAddresses(query) {
  try {
    const rows = await query((sb) => sb.from('locations').select('id, address, type').not('address', 'is', null));
    const map = Object.fromEntries(rows.map((r) => [r.id, r.address]));
    const hub = rows.find((r) => r.type === 'hub');
    if (hub) map.hub = hub.address;
    return map;
  } catch {
    return {};
  }
}
