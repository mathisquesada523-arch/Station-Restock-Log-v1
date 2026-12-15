// Pasted invoice lines -> delivery lines. Each line is matched to an item by its name or one
// of its "other names or codes" (aliases), and the quantity and items per box are read from it.
// Nothing here is trusted blindly: the Receive page shows every match for the supervisor to fix.

const UNIT_WORDS = {
  bx: 'box', box: 'box', boxes: 'box',
  cs: 'case', case: 'case', cases: 'case',
  pk: 'pack', pack: 'pack', packs: 'pack', pkg: 'pack',
  bg: 'bag', bag: 'bag', bags: 'bag',
  ea: 'each', each: 'each', ct: 'each', pc: 'each', pcs: 'each', unit: 'each', units: 'each',
};
const UNIT_RE = Object.keys(UNIT_WORDS).join('|');
const MAX_QTY = 100000;
const MAX_PER_BOX = 10000;

export function normalize(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const words = (s) => normalize(s).split(' ').filter(Boolean);

// "100/box", "100 per box", "100/bx", "50 ea/bx" -> 100. Null when the text says nothing.
export function perBoxFrom(text) {
  const m = String(text || '').toLowerCase().match(new RegExp(`(\\d+)\\s*(?:ea|each|ct|pcs?)?\\s*(?:/|per)\\s*(?:${UNIT_RE})\\b`));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= MAX_PER_BOX ? n : null;
}

// The app's own pack notes read "case of 50, box of 10". A line in cases uses the case size;
// anything else (boxes, packs, or no unit) uses the box size. Null when the note says nothing.
export function packSizeFrom(note, unit) {
  const s = String(note || '').toLowerCase();
  const m = unit === 'case' ? s.match(/\bcase\s+of\s+(\d+)/) : (s.match(/\bbox\s+of\s+(\d+)/) || s.match(/\bpack\s+of\s+(\d+)/));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= MAX_PER_BOX ? n : null;
}

// Best item for one line. Exact name/alias inside the line wins (longest first); otherwise the
// item sharing the most words. Returns { item, phrase, exact } or null.
export function matchItem(line, items) {
  const hay = ` ${normalize(line)} `;
  let best = null;
  for (const it of items) {
    for (const phrase of [it.item_name, ...(it.aliases || [])]) {
      const p = normalize(phrase);
      if (p && hay.includes(` ${p} `) && (!best || p.length > best.phrase.length)) best = { item: it, phrase: p, exact: true };
    }
  }
  if (best) return best;
  const lineWords = new Set(words(line));
  let fuzzy = null;
  for (const it of items) {
    const nameWords = words(it.item_name).filter((w) => !/^\d+$/.test(w));
    if (nameWords.length === 0) continue;
    const hit = nameWords.filter((w) => lineWords.has(w) || lineWords.has(w.replace(/s$/, '')) || lineWords.has(`${w}s`)).length;
    const score = hit / nameWords.length;
    if (score >= 0.6 && (!fuzzy || score > fuzzy.score || (score === fuzzy.score && nameWords.length > fuzzy.len))) {
      fuzzy = { item: it, phrase: '', exact: false, score, len: nameWords.length };
    }
  }
  return fuzzy && { item: fuzzy.item, phrase: '', exact: false };
}

// Quantity and unit from what is left of the line once the item name/code is taken out.
export function quantityFrom(rest) {
  let s = String(rest || '').toLowerCase()
    .replace(new RegExp(`(\\d+)\\s*(?:ea|each|ct|pcs?)?\\s*(?:/|per)\\s*(?:${UNIT_RE})\\b`, 'g'), ' ') // "100/bx" is box size
    .replace(/\$\s*[\d,]*\.?\d+/g, ' ') // prices
    .replace(/\b\d+[.,]\d+\b/g, ' '); // decimals (prices, sizes)
  let m = s.match(new RegExp(`\\b(\\d+)\\s*(${UNIT_RE})\\b`));
  if (m) return { qty: Number(m[1]), unit: UNIT_WORDS[m[2]] };
  m = s.match(/\bqty\s*:?\s*(\d+)\b/) || s.match(/\b(\d+)\s*x\b/) || s.match(/\bx\s*(\d+)\b/);
  if (m) return { qty: Number(m[1]), unit: null };
  s = s.replace(/\b\d+x\d+\b/g, ' ');
  const nums = (s.match(/\b\d{1,4}\b/g) || []).map(Number).filter((n) => n >= 1);
  return nums.length ? { qty: nums[0], unit: null } : { qty: null, unit: null };
}

function cutPhrase(line, phrase) {
  if (!phrase) return line;
  // Remove the matched words from the original text so sizes in names ("4x4", "18 Fr") are not read as quantities.
  const pattern = phrase.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[^a-z0-9]+');
  return line.replace(new RegExp(pattern, 'i'), ' ');
}

// items: [{ item_id, item_name, aliases, pack_note }]. Returns one row per non-empty pasted line.
export function parseInvoice(text, items) {
  return String(text || '').split(/\r?\n/).map((raw) => raw.trim()).filter(Boolean).slice(0, 300).map((raw, n) => {
    const match = matchItem(raw, items);
    const { qty, unit } = quantityFrom(match ? cutPhrase(raw, match.phrase) : raw);
    const perBox = unit === 'each' ? 1 : (perBoxFrom(raw) ?? perBoxFrom(match?.item.pack_note) ?? packSizeFrom(match?.item.pack_note, unit) ?? 1);
    return {
      key: n,
      raw,
      itemId: match?.item.item_id ?? null,
      exact: Boolean(match?.exact),
      qty: qty && qty <= MAX_QTY ? String(qty) : '',
      unit: unit === 'each' ? 'each' : unit,
      perBox: String(perBox),
    };
  });
}

// Total for an edited row, or an error. A row with no item is skipped, not an error.
export function invoiceRowTotal(row) {
  if (!row.itemId) return { skip: true };
  const q = /^\d+$/.test(String(row.qty).trim()) ? Number(row.qty) : 0;
  const p = /^\d+$/.test(String(row.perBox).trim()) ? Number(row.perBox) : 0;
  if (q < 1 || p < 1) return { error: 'Enter whole numbers of 1 or more.' };
  const total = q * p;
  if (total > 1000000) return { error: 'Too many for one line.' };
  return { total, text: p === 1 ? `Invoice: ${q} each = ${total}` : `Invoice: ${q} × ${p} per box = ${total}` };
}
