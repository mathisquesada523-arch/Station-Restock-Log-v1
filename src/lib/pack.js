import { countedAsEach, qtyLabel, unitPlural, unitWord } from './units.js';

// Pieces in one station unit (box/roll). Null when pack fields are empty: behave as today.
export function packSize(item) {
  if (!item || countedAsEach(item.unit)) return null;
  const units = item.units_per_box;
  const pieces = item.pieces_per_unit;
  if (units == null && pieces == null) return null;
  const u = Number(units ?? 1);
  const p = Number(pieces ?? 1);
  if (!Number.isInteger(u) || !Number.isInteger(p) || u < 1 || p < 1) return null;
  return u * p;
}

export function logsPieces(item) {
  return Boolean(item?.logs_pieces) || (packSize(item) != null && !countedAsEach(item?.unit));
}

// Station screens: whole boxes, "1 box + 40", or "about 0.6 box".
export function stockLabel(qty, item) {
  if (qty === null || qty === undefined || qty === '') return qty;
  const pack = packSize(item);
  const unit = item?.unit;
  if (!pack || countedAsEach(unit)) return qtyLabel(qty, unit);
  const n = Number(qty);
  if (!Number.isFinite(n)) return String(qty);
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const boxes = Math.floor(abs / pack);
  const loose = abs % pack;
  if (loose === 0) return `${sign}${qtyLabel(boxes, unit)}`;
  if (boxes === 0) {
    const pieces = `${loose.toLocaleString()} pieces`;
    if (abs / pack >= 0.95) return `${sign}${pieces} (just under 1 ${unitWord(unit, 1)})`;
    return `${sign}${pieces}`;
  }
  return `${sign}${qtyLabel(boxes, unit)} + ${loose.toLocaleString()} pieces`;
}

// Whole station units to bring. Freehold delivers whole boxes or rolls.
export function stationUnits(qty, item) {
  const n = Number(qty) || 0;
  const pack = packSize(item);
  if (!pack || n === 0) return n;
  return Math.ceil(Math.abs(n) / pack) * (n < 0 ? -1 : 1);
}

export function deliveryLabel(qty, item) {
  if (!packSize(item)) return stockLabel(qty, item);
  return qtyLabel(stationUnits(qty, item), item?.unit);
}

export function deliveryTotal(rows, itemOf) {
  return (rows || []).reduce((sum, row) => sum + (row.needed > 0 ? stationUnits(row.needed, itemOf(row.item_id)) : 0), 0);
}

export function hasStructuredPack(item) {
  if (!item) return false;
  if (packSize(item) != null) return true;
  const caseSize = item.case_size;
  return caseSize != null && caseSize !== '' && Number(caseSize) > 0;
}

// New case / box / pieces wording. Null when the item has no structured pack fields.
export function structuredPack(item) {
  if (!hasStructuredPack(item)) return null;
  const parts = [];
  const caseSize = Number(item.case_size);
  if (Number.isInteger(caseSize) && caseSize > 0) {
    const word = countedAsEach(item.unit) ? 'each' : unitPlural(item.unit);
    parts.push(`Case of ${caseSize} ${word}`);
  }
  const pack = packSize(item);
  if (pack) parts.push(`${pack} pieces per ${unitWord(item.unit, 1) || 'box'}`);
  return parts.join(' · ') || packHint(item);
}

// Old pack notes stay only when the item has no structured pack fields.
export function visiblePackNote(item) {
  if (!item?.pack_note || hasStructuredPack(item)) return null;
  return item.pack_note;
}

export function packCaption(item) {
  return structuredPack(item) || visiblePackNote(item);
}

export function boxesFromPieces(pieces, item) {
  const pack = packSize(item);
  if (!pack) return { boxes: pieces, loose: 0 };
  const n = Number(pieces) || 0;
  return { boxes: Math.trunc(n / pack), loose: n % pack };
}

export function piecesFromBoxes(boxes, loose, item) {
  const pack = packSize(item);
  const b = Number(boxes) || 0;
  const extra = Number(loose) || 0;
  if (!pack) return b;
  return b * pack + extra;
}

// Activity and last-restock lines keep the pack size they were saved with.
// A null pack_size_at_event means the quantity is still in station units.
export function eventPackItem(event, item) {
  if (!event || !Object.prototype.hasOwnProperty.call(event, 'pack_size_at_event')) return item;
  const unit = item?.unit || event.item?.unit;
  if (event.pack_size_at_event == null) return { unit };
  return { unit, units_per_box: 1, pieces_per_unit: event.pack_size_at_event };
}

export function crewQtyLabel(qty, item, mode) {
  if (!logsPieces(item)) return String(qty);
  if ((mode || 'piece') === 'piece') return `${qty} piece${Number(qty) === 1 ? '' : 's'}`;
  return qtyLabel(qty, item.unit);
}

export function crewSubmitLabel(lines, itemById, qtyUnit = {}) {
  const packed = (lines || []).some((line) => logsPieces(itemById.get(line.item_id)));
  if (!packed) {
    const n = (lines || []).reduce((sum, line) => sum + line.qty, 0);
    return `Submit ${n} item${n === 1 ? '' : 's'}`;
  }
  const parts = [];
  let pieces = 0;
  const units = new Map();
  let each = 0;
  for (const line of lines || []) {
    const item = itemById.get(line.item_id);
    if (logsPieces(item) && (qtyUnit[line.item_id] || 'piece') === 'piece') pieces += line.qty;
    else if (logsPieces(item)) units.set(item.unit, (units.get(item.unit) || 0) + line.qty);
    else each += line.qty;
  }
  if (pieces) parts.push(`${pieces} piece${pieces === 1 ? '' : 's'}`);
  for (const [unit, qty] of units) parts.push(qtyLabel(qty, unit));
  if (each) parts.push(`${each} item${each === 1 ? '' : 's'}`);
  return `Submit ${parts.join(' and ')}`;
}

export function packHint(item) {
  const pack = packSize(item);
  if (!pack) return null;
  return `${pack} pieces in one ${unitWord(item.unit, 1) || 'unit'}`;
}

// Supplies conversion prompt: use a location that actually has stock.
export function bestStockExample(rows, itemId) {
  const mine = (rows || []).filter((row) => row.item_id === itemId);
  if (!mine.length) return null;
  const withStock = mine.filter((row) => Number(row.on_hand) > 0);
  const pool = withStock.length ? withStock : mine;
  const best = pool.reduce((top, row) => (Number(row.on_hand) > Number(top.on_hand) ? row : top));
  return { name: best.location_name, qty: Number(best.on_hand) || 0 };
}

export function conversionExample(sample, size, unit, basis) {
  if (!sample) return '';
  const pack = Number(size) || 1;
  const item = { unit, units_per_box: pack };
  if (basis === 'pieces') {
    return ` ${sample.name}: ${sample.qty} stays ${sample.qty} pieces (${stockLabel(sample.qty, item)}).`;
  }
  const pieces = sample.qty * pack;
  return ` ${sample.name}: ${sample.qty} becomes ${pieces.toLocaleString()} pieces (${qtyLabel(sample.qty, unit)}).`;
}

export { unitPlural };
