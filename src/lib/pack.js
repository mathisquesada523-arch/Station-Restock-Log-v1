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
    const ratio = abs / pack;
    const approx = ratio >= 0.95 ? ratio.toFixed(2) : ratio.toFixed(1).replace(/\.0$/, '');
    const wordN = Number(approx);
    return `${sign}about ${approx} ${unitWord(unit, wordN)} (${loose} pieces)`;
  }
  return `${sign}${qtyLabel(boxes, unit)} + ${loose}`;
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

export function packHint(item) {
  const pack = packSize(item);
  if (!pack) return null;
  return `${pack} pieces in one ${unitWord(item.unit, 1) || 'unit'}`;
}

export { unitPlural };
