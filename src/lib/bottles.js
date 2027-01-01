// Oxygen bottle numbers. Digit width lives here so E can change later (3 or 4).
// Same rules as the database's _bottle_number(): digits only take the chosen size.
export const BOTTLE_WIDTH = { D: 4, M: 3, E: 4 };
export const BOTTLE_SIZES = ['D', 'M', 'E'];
export const BOTTLE_SIZE_LABEL = { D: 'D (portable)', M: 'M (main)', E: 'E' };

export function bottleNumber(raw, size = null) {
  const v = String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  let s = (size || '').toUpperCase();
  let digits;
  const lettered = v.match(/^([DME])(\d+)$/);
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

// "12, 15 d0300 m7" -> numbers (size D for bare digits), plus unread tokens and doubles.
export function parseBottles(text, size = 'D') {
  const numbers = [];
  const bad = [];
  const twice = [];
  for (const token of String(text ?? '').split(/[\s,;]+/).filter(Boolean)) {
    const n = /^[a-z]/i.test(token) ? bottleNumber(token) : bottleNumber(token, size);
    if (!n) bad.push(token);
    else if (numbers.includes(n)) twice.push(n);
    else numbers.push(n);
  }
  return { numbers, bad, twice };
}

// Add bottles: a typed D/M/E letter picks the size. Bare digits keep the chosen size.
// Mixed letters in one save are reported so the dialog does not silently drop them.
export function inferAddBottleSize(text, fallback = 'E') {
  const raw = String(text ?? '').trim();
  const fallbackSize = BOTTLE_SIZES.includes(String(fallback || '').toUpperCase())
    ? String(fallback).toUpperCase()
    : 'E';
  if (!raw) return { size: fallbackSize, mixed: false };
  const sizes = new Set();
  const range = raw.match(/^([DME]?)(\d+)\s*[-–]\s*([DME]?)(\d+)$/i);
  if (range) {
    if (range[1]) sizes.add(range[1].toUpperCase());
    if (range[3]) sizes.add(range[3].toUpperCase());
  } else {
    for (const token of raw.split(/[\s,;]+/).filter(Boolean)) {
      const letter = token.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/^([DME])/);
      if (letter) sizes.add(letter[1]);
    }
  }
  if (sizes.size > 1) return { size: fallbackSize, mixed: true };
  if (sizes.size === 1) return { size: [...sizes][0], mixed: false };
  return { size: fallbackSize, mixed: false };
}

// "E1-E40", "1-40" with a size, or a normal typed list.
export function parseBottleRange(text, size = 'E') {
  const raw = String(text ?? '').trim();
  const range = raw.match(/^([DME]?)(\d+)\s*[-–]\s*([DME]?)(\d+)$/i);
  if (!range) return parseBottles(raw, size);
  const startSize = (range[1] || size).toUpperCase();
  const endSize = (range[3] || startSize).toUpperCase();
  if (startSize !== endSize) return { numbers: [], bad: [raw], twice: [] };
  const a = Number(range[2]);
  const b = Number(range[4]);
  if (!a || !b || b < a || b - a > 400) return { numbers: [], bad: [raw], twice: [] };
  const numbers = [];
  for (let n = a; n <= b; n += 1) {
    const num = bottleNumber(String(n), startSize);
    if (!num) return { numbers: [], bad: [raw], twice: [] };
    numbers.push(num);
  }
  return { numbers, bad: [], twice: [] };
}

export const BOTTLE_STATUS = {
  unknown: 'Not seen yet',
  full: 'Full',
  empty: 'Empty',
  truck: 'On a truck',
  vendor: 'Out for fill',
};

const emptySize = () => ({ full: 0, empty: 0 });

// Per station: { D, M, E: {full, empty} }, plus totals for the other statuses.
export function bottleSummary(bottles, locations = []) {
  const places = new Map();
  function addStation({ location_id, name, station_number }) {
    places.set(location_id, {
      location_id, name, station_number,
      D: emptySize(), M: emptySize(), E: emptySize(),
    });
  }
  locations.forEach(addStation);
  const other = { truck: 0, vendor: 0, unknown: 0 };
  for (const b of bottles || []) {
    if (b.location_id && (b.status === 'full' || b.status === 'empty')) {
      if (!places.has(b.location_id)) {
        addStation({ location_id: b.location_id, name: b.location_name, station_number: b.station_number });
      }
      const row = places.get(b.location_id);
      if (!row[b.size]) row[b.size] = emptySize();
      row[b.size][b.status] += 1;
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
  const wanted = BOTTLE_SIZES.map(size => bottleNumber(search, size)).filter(Boolean);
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
