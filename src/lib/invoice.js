// Pasted invoice lines -> delivery lines. Each line is matched to an item by its name or one
// of its "other names or codes" (aliases), and the quantity is converted into the supply's
// counted unit. Nothing here is trusted blindly: the Receive page shows every match for the
// supervisor to fix. If a pack note cannot be read for that unit, the line is flagged.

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

function noteSize(note, word) {
  const m = String(note || '').toLowerCase().match(new RegExp(`\\b${word}\\s+of\\s+(\\d+)`));
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= MAX_PER_BOX ? n : null;
}

// How many of the supply's counted units are in one case. Null when the note cannot say.
// Gloves counted in boxes, "case of 10" -> 10. 4x4 counted in boxes, "case of 1200, box of 100" -> 12.
export function countedPerCase(note, countedUnit) {
  const unit = String(countedUnit || 'each').trim().toLowerCase();
  const caseSize = noteSize(note, 'case');
  if (unit === 'each') return caseSize;
  const inner = noteSize(note, unit) || (unit === 'box' ? noteSize(note, 'pack') : null);
  if (caseSize && inner) {
    if (caseSize % inner === 0 && caseSize / inner >= 1) return caseSize / inner;
    if (caseSize < inner) return caseSize;
    return null;
  }
  if (caseSize) return caseSize;
  return null;
}

// Convert a pasted invoice quantity into the supply's counted unit.
// Returns { factor, manual, reason }. factor is what to multiply the invoice quantity by.
export function invoiceFactor({ invoiceUnit, countedUnit, packNote, line, caseSize }) {
  const counted = String(countedUnit || 'each').trim().toLowerCase();
  const lineSize = perBoxFrom(line) ?? perBoxFrom(packNote);
  if (counted === 'each') {
    if (invoiceUnit === 'each') return { factor: 1, manual: false };
    const factor = (invoiceUnit === 'case' && caseSize) ? caseSize : (lineSize ?? packSizeFrom(packNote, invoiceUnit) ?? 1);
    return { factor, manual: false };
  }
  if (!invoiceUnit) {
    return { factor: null, manual: true, reason: `No unit on the invoice line. Enter how many ${counted === 'box' ? 'boxes' : counted + 's'} this is.` };
  }
  if (invoiceUnit === counted || (counted === 'box' && invoiceUnit === 'pack')) {
    return { factor: 1, manual: false };
  }
  if (invoiceUnit === 'case') {
    const perCase = caseSize || countedPerCase(packNote, counted);
    if (perCase) return { factor: perCase, manual: false };
    return { factor: null, manual: true, reason: `Pack note does not say how many ${counted === 'box' ? 'boxes' : counted + 's'} are in a case. Enter the count by hand.` };
  }
  return { factor: null, manual: true, reason: `Invoice unit does not match counted-in ${counted}. Enter the count by hand.` };
}

export function applyInvoiceItem(row, item) {
  if (!item) {
    return { ...row, itemId: null, exact: true, needsManual: false, manualReason: '', countedUnit: 'each' };
  }
  const converted = invoiceFactor({
    invoiceUnit: row.unit,
    countedUnit: item.unit || 'each',
    packNote: item.pack_note,
    line: row.raw,
    caseSize: item.case_size || null,
  });
  return {
    ...row,
    itemId: item.item_id,
    exact: true,
    countedUnit: item.unit || 'each',
    perBox: converted.manual ? '' : String(converted.factor),
    needsManual: Boolean(converted.manual),
    manualReason: converted.reason || '',
  };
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

// items: [{ item_id, item_name, aliases, pack_note, unit }]. Returns one row per non-empty pasted line.
export function parseInvoice(text, items) {
  return String(text || '').split(/\r?\n/).map((raw) => raw.trim()).filter(Boolean).slice(0, 300).map((raw, n) => {
    const match = matchItem(raw, items);
    const { qty, unit } = quantityFrom(match ? cutPhrase(raw, match.phrase) : raw);
    const countedUnit = match?.item.unit || 'each';
    const converted = invoiceFactor({
      invoiceUnit: unit,
      countedUnit,
      packNote: match?.item.pack_note,
      line: raw,
      caseSize: match?.item.case_size || null,
    });
    const perBox = converted.manual ? '' : String(converted.factor);
    return {
      key: n,
      raw,
      itemId: match?.item.item_id ?? null,
      exact: Boolean(match?.exact),
      qty: qty && qty <= MAX_QTY ? String(qty) : '',
      unit: unit === 'each' ? 'each' : unit,
      countedUnit,
      perBox,
      needsManual: Boolean(converted.manual),
      manualReason: converted.reason || '',
    };
  });
}

// Total for an edited row, or an error. A row with no item is skipped, not an error.
export function invoiceRowTotal(row) {
  if (!row.itemId) return { skip: true };
  const q = /^\d+$/.test(String(row.qty).trim()) ? Number(row.qty) : 0;
  const p = /^\d+$/.test(String(row.perBox).trim()) ? Number(row.perBox) : 0;
  if (row.needsManual && p < 1) {
    return { error: row.manualReason || 'Enter the count by hand. The pack note could not be read for this unit.' };
  }
  if (q < 1 || p < 1) return { error: 'Enter whole numbers of 1 or more.' };
  const total = q * p;
  if (total > 1000000) return { error: 'Too many for one line.' };
  const counted = String(row.countedUnit || 'each').trim().toLowerCase();
  if (counted !== 'each') {
    const word = total === 1 ? counted : (counted === 'box' ? 'boxes' : `${counted}s`);
    return { total, text: p === 1 ? `Invoice: ${q} ${word} = ${total}` : `Invoice: ${q} × ${p} = ${total} ${word}` };
  }
  return { total, text: p === 1 ? `Invoice: ${q} each = ${total}` : `Invoice: ${q} × ${p} per box = ${total}` };
}
