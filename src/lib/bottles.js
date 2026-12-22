// Oxygen bottle numbers: portable D0001-D0326, main M001-M053. Same rules as the database's
// _bottle_number(): digits only take the chosen size; leading zeros are added.
export const BOTTLE_WIDTH = { D: 4, M: 3 };

export function bottleNumber(raw, size = null) {
  const v = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let s = (size || '').toUpperCase();
  let digits;
  const lettered = v.match(/^([DM])(\d+)$/);
  if (lettered) {
    if (s && s !== lettered[1]) return null;
    s = lettered[1];
    digits = lettered[2];
  } else if (/^\d+$/.test(v)) {
    digits = v;
  } else {
    return null;
  }
  if (!BOTTLE_WIDTH[s]) return null;
  digits = digits.replace(/^0+/, '');
  if (!digits || digits.length > BOTTLE_WIDTH[s]) return null;
  return s + digits.padStart(BOTTLE_WIDTH[s], '0');
}

// "12, 15 d0300 m7" -> numbers ['D0012', 'D0015', 'D0300', 'M007'] (size D for bare digits),
// plus what could not be read and numbers typed twice.
export function parseBottles(text, size = 'D') {
  const numbers = [];
  const bad = [];
  const twice = [];
  for (const token of String(text ?? '').split(/[\s,;]+/).filter(Boolean)) {
    // A letter without a mixed size ("D12") keeps its letter; bare digits use the chosen size.
    const n = /^[a-z]/i.test(token) ? bottleNumber(token) : bottleNumber(token, size);
    if (!n) bad.push(token);
    else if (numbers.includes(n)) twice.push(n);
    else numbers.push(n);
  }
  return { numbers, bad, twice };
}

export const BOTTLE_STATUS = {
  unknown: 'Not seen yet',
  full: 'Full',
  empty: 'Empty',
  truck: 'On a truck',
  vendor: 'Out for fill',
};

// Per station: { D: {full, empty}, M: {full, empty} }, plus totals for the other statuses.
export function bottleSummary(bottles, locations = []) {
  const places = new Map();
  function addStation({ location_id, name, station_number }) {
    places.set(location_id, { location_id, name, station_number,
      D: { full: 0, empty: 0 }, M: { full: 0, empty: 0 } });
  }
  locations.forEach(addStation);
  const other = { truck: 0, vendor: 0, unknown: 0 };
  for (const b of bottles || []) {
    if (b.location_id && (b.status === 'full' || b.status === 'empty')) {
      if (!places.has(b.location_id)) {
        addStation({ location_id: b.location_id, name: b.location_name, station_number: b.station_number });
      }
      places.get(b.location_id)[b.size][b.status] += 1;
    } else if (b.status in other) {
      other[b.status] += 1;
    }
  }
  const rows = [...places.values()].sort((a, b) => (a.station_number ?? 9999) - (b.station_number ?? 9999) || String(a.name).localeCompare(b.name));
  return { rows, other };
}

// Bottle type from D4H's manufacturer: steel or aluminum; null = not set.
export const BOTTLE_TYPE = { steel: 'Steel', aluminum: 'Aluminum', none: 'Not set' };
export const bottleType = b => BOTTLE_TYPE[b.material || 'none'];

export const bottleWhere = b => b.status === 'full' || b.status === 'empty' ? b.location_name : BOTTLE_STATUS[b.status];

export function filterBottles(all, filters, search, sort, now = Date.now()) {
  const { number, type, status, where, changed } = filters;
  const wanted = ['D', 'M'].map(size => bottleNumber(search, size)).filter(Boolean);
  if (!wanted.length) wanted.push(search.trim().toUpperCase());
  const rows = all.filter(b => {
    if (number && b.size !== number || type && (b.material || 'none') !== type || status && b.status !== status || !wanted.some(token => b.number.includes(token))) return false;
    if (where && where !== (b.status === 'full' || b.status === 'empty' ? b.location_id : b.status)) return false;
    if (!changed) return true;
    if (changed === 'never') return !b.updated_at;
    return !!b.updated_at && Date.parse(b.updated_at) >= now - Number(changed) * 86400000;
  });
  if (!sort) return rows;
  const { column, direction } = sort;
  const label = b => column === 'where' ? bottleWhere(b) : column === 'type' ? bottleType(b) : column === 'status' ? BOTTLE_STATUS[b.status] : b.number;
  return rows.sort((a, b) => {
    if (column === 'changed' && !!a.updated_at !== !!b.updated_at) return a.updated_at ? -1 : 1;
    const diff = column === 'changed' ? Date.parse(a.updated_at) - Date.parse(b.updated_at)
      : String(label(a)).localeCompare(String(label(b)), 'en', { numeric: true });
    return direction * diff || a.number.localeCompare(b.number);
  });
}

// Both inputs are New York calendar dates. UTC arithmetic avoids DST offsets.
export function hydroStatus(due, today) {
  if (!due) return 'missing';
  const days = (Date.parse(due) - Date.parse(today)) / 86400000;
  if (days < 0) return 'expired';
  if (days === 0) return 'today';
  return days <= 60 ? 'soon' : 'current';
}
