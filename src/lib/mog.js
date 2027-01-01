import { bottleNumber, hydroStatus } from './bottles.js';

export const MOG_SIZES = ['D', 'M', 'E'];
// Default MOG station number. Change this one constant if the MOG moves.
export const MOG_DEFAULT_STATION = 31;
export const MOG_LOCATION_KEY = 'restock.mog.location';
export const MOG_PSI_MIN = 0;
export const MOG_PSI_MAX = 3000;
export const MOG_TARGET_PSI = 2000;
export const MOG_LOW_PSI = 1800;
export const MOG_NOTE_MAX = 300;

export const HYDRO_LABELS = {
  expired: 'Expired', today: 'Due today', soon: 'Due within 60 days', current: 'Current', missing: 'Dates missing',
};

export function parsePsi(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (!/^\d+$/.test(text)) return null;
  return Number(text);
}

export function mogBottleNumber(raw, size = 'D') {
  const lettered = bottleNumber(raw);
  if (lettered) return MOG_SIZES.includes(lettered[0]) ? lettered : null;
  return bottleNumber(raw, size);
}

export function mogFillProblem({ number, bottle, startPsi, endPsi, today, size = 'D' }) {
  const typed = String(number ?? '').trim();
  if (!typed) return 'Type a bottle number.';
  const parsed = mogBottleNumber(typed, size);
  if (!parsed) return `That is not a ${MOG_SIZES.join('/')} bottle number.`;
  if (!MOG_SIZES.includes(parsed[0])) return `The MOG fills ${MOG_SIZES.join(', ')} bottles.`;
  if (!bottle) return `Bottle ${parsed} is not on the bottle list.`;
  if (!MOG_SIZES.includes(bottle.size)) return `The MOG fills ${MOG_SIZES.join(', ')} bottles.`;
  const hydro = hydroStatus(bottle.hydro_due, today);
  if (hydro === 'expired') return `Bottle ${bottle.number} has an expired hydrostatic test and cannot be filled.`;
  if (startPsi == null) return 'Enter the starting PSI.';
  if (endPsi == null) return 'Enter the ending PSI.';
  if (startPsi < MOG_PSI_MIN || startPsi > MOG_PSI_MAX || endPsi < MOG_PSI_MIN || endPsi > MOG_PSI_MAX) {
    return 'PSI must be from 0 to 3000.';
  }
  if (endPsi <= startPsi) return 'Ending PSI must be higher than starting PSI.';
  return null;
}

export function mogFillWarnings({ bottle, endPsi, today }) {
  const warnings = [];
  if (bottle) {
    const hydro = hydroStatus(bottle.hydro_due, today);
    if (hydro === 'today') warnings.push('Hydrostatic test is due today. You can still fill this bottle.');
    else if (hydro === 'soon') warnings.push('Hydrostatic test is due within 60 days. You can still fill this bottle.');
    else if (hydro === 'missing') warnings.push('Hydrostatic test dates are missing. You can still fill this bottle.');
  }
  if (endPsi != null && endPsi < MOG_LOW_PSI) {
    warnings.push(`Ending PSI is below ${MOG_LOW_PSI}. Target is ${MOG_TARGET_PSI}. You can still save.`);
  }
  return warnings;
}

// Fetch one extra row so Load more only shows when another fill exists.
export function takeFillPage(rows, pageSize = 50) {
  const list = rows || [];
  return { rows: list.slice(0, pageSize), hasMore: list.length > pageSize };
}

// extra.ready is false until Load more has been pressed for this search.
export function fillHistoryHasMore({ firstRows, pageSize = 50, extraReady = false, extraHasMore = false }) {
  if (extraReady) return extraHasMore;
  return takeFillPage(firstRows, pageSize).hasMore;
}

export function defaultMogLocation(locations, savedId) {
  const list = locations || [];
  if (savedId && list.some((l) => l.id === savedId)) return savedId;
  return list.find((l) => l.station_number === MOG_DEFAULT_STATION)?.id || '';
}
