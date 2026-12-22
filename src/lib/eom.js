// EOM (End of Month) checklist: pieces, sections and key dates (owner, Dec 19, 2026).
// Section contents are the highlighted items from the agency's ambulance inspection sheet.
// `ui: true` = part of the unit kit (only on trucks running as a unit).

export const PIECES = [
  // The whole unitized items set (owner, Dec 20). No fixed shift: done any time on the 25th.
  { key: 'unitized', label: 'Unitized items', shift: '25th, any shift', day: null, night: null, kit: true },
  { key: 'oxygen_bag', label: 'Oxygen bag', shift: '25th Day', day: 25, night: false, kit: true },
  { key: 'jump_bag', label: 'Jump bag', shift: '25th Night', day: 25, night: true, kit: true },
  { key: 'driver_ext', label: 'Driver side exterior', shift: '26th Day', day: 26, night: false, kit: false },
  { key: 'driver_int', label: 'Driver side interior', shift: '26th Night', day: 26, night: true, kit: false },
  { key: 'passenger_ext', label: 'Passenger side exterior', shift: '27th Day', day: 27, night: false, kit: false },
  { key: 'passenger_int', label: 'Passenger side interior', shift: '27th Night', day: 27, night: true, kit: false },
];
export const PIECE = Object.fromEntries(PIECES.map((p) => [p.key, p]));
export const KIT_PIECES = PIECES.filter((p) => p.kit);
export const VEHICLE_PIECES = PIECES.filter((p) => !p.kit);

const INTERIOR = [
  { title: 'Cabinet 1', items: ['Triage Tags x50', 'Streamlight Box Light', 'Streamlight Box Light charger',
    { name: 'AED, BCON bag, Adult Pads x2, Pediatric Pads', ui: true }, { name: 'Suction Unit', ui: true }] },
  { title: 'Cabinet 4, Bin 1 (Suction)', items: ['Soft Suction sizes 8-18 (1 each)', 'Ducanto Suction Kit x2'] },
  { title: 'Cabinet 4, Bin 2 (Pediatric oxygen)', items: ['Pediatric NRB x3', 'Pediatric NC x3', 'Bulb Syringe'] },
  { title: 'Cabinet 4, Bin 3 (Adult oxygen)', items: ['Adult NRB x5', 'Adult NC x5', 'Nebulizer with Mask'] },
  { title: 'Cabinet 4, Bin 4 (Airway)', items: ['NPAs sizes 16-36 (1 each)', 'Water Soluble Lube x6', 'Oral Airway Kit'] },
  { title: 'Cabinet 4, Bin 5 + unbinned', items: ['CPAP x2', 'Adult BVM x2 (PEEP inc.)', 'Pediatric BVM w/ assorted masks (PEEP inc.)',
    'Suction Lid x2', 'Suction Canister x2', 'System 5 BP Cuff Kit', 'Stethoscope'] },
  { title: 'Cabinet 6, Bin 1 (Miscellaneous)', items: ['OB Kit x2', 'Burn Dressings x4', 'Multi-Trauma Dressings x4', 'Ice Packs x6'] },
  { title: 'Cabinet 6, Bin 2 (PPE/BSI)', items: ['Gowns x6', 'Bio-Hazard Bags x5', 'Face Shields x2', 'Goggles/Eye Protection x4', 'N95s x20'] },
  { title: 'Cabinet 6, unbinned', items: ['Box of Surgical Masks', 'Emergency Blankets (yellow) x2', 'Cavicide Spray x2', 'Purple Top Wipes x2'] },
  { title: 'Cabinet 7, Bin 1 (Bandaging)', items: ['4x4 x25', '5x9 x10', '8x10 x4', 'Tape x4 (assorted)', '3 inch Roller Gauze x3',
    '4 inch Roller Gauze x3', 'Petroleum Gauze x4'] },
  { title: 'Cabinet 7, Bin 2 (Misc. equipment)', items: ['Tourniquet x2', 'SAM Splint', 'Penlight x2', 'O2 Key x2', 'Oral Glucose x2', 'Trauma Shears x2'] },
  { title: 'Cabinet 7, unbinned', items: ['Adhesive Bandages (1 box)', 'Cravats x12', 'Normal Saline (2 liters)'] },
  { title: 'Bench seat', items: ['KED', 'Traction Splint', 'ACR Child Restraint System', 'MegaMover x2'] },
  { title: 'Patient care compartment', items: ['Oxygen bottle on stretcher w/ regulator', 'Spare Portable Oxygen x2',
    'Onboard suction working', 'Suction Canister', 'Suction Tubing with DuCanto', 'Gloves: 1 box S, M, L per holder'] },
  { title: 'Vehicle cab', items: ['Traffic Safety Vest x2 (1 in each door)'] },
];

// Interior layouts differ by truck model, so each interior piece is one answer with the
// whole interior list behind "See list".
export const SECTIONS = {
  oxygen_bag: [
    { key: 'main', title: 'Main compartment', items: ['Oxygen bottle with regulator', 'Pocket 1: OPA Kit',
      'Pocket 2: Pedi NRB x2, Pedi NC x2', 'Pocket 3: Adult NRB x2, Adult NC x2',
      'Pocket 4: NPA set (20-36), Water Soluble Lube x8', 'Top pouch: Bulb Syringe, Nebulizer, Nebulizer Mask'] },
    { key: 'exterior', title: 'Bag exterior', items: ['Large pocket: Adult BVM, Pediatric/Infant BVM', 'Small pocket: Large CPAP'] },
  ],
  unitized: [
    { key: 'equipment', title: 'Equipment', items: ['AED', 'Getac with charger', 'Portable Suction with charger', 'BCON Bag',
      'Pry Bar, or Axe and Halligan', 'Laminated unitized item sheet', 'Jump bag', 'Oxygen bag'] },
    { key: 'red_bag', title: 'Red bag', items: ['Turnout Coats x2', 'Helmets x2', 'Extrication Goggles x2',
      'Extrication Gloves x2 pair'] },
  ],
  jump_bag: [
    { key: 'main', title: 'Main compartment', items: ['A1 Tourniquet x1', 'A2 Tape x2', 'A3 Saline x1', 'A4 Cravat x4',
      'B1 SAM Splint x1, Biohazard Bag x2', 'B2 Roller Gauze x4', 'B3 Adhesive Bandages x15, Emesis Bags x2',
      'C1 Ice Pack x3', 'C2 4x4 Gauze x10, 5x9 Gauze x3', 'C3 Bag Valve Mask', 'Adult C-Collar'] },
    { key: 'meds', title: 'Pocket 1: Medication pouch', items: ['Adult Epi-Pen', 'Pediatric Epi-Pen', 'Aspirin', 'Narcan x2',
      'Nasal Atomizer x2', 'Albuterol x3', 'Oral Glucose x2', 'Narcan Leave Behind Kit'] },
    { key: 'assessment', title: 'Pocket 2: Assessment pouch', items: ['Trauma Shears', 'Large BP Cuff', 'Regular Adult BP Cuff',
      'Stethoscope', 'Masimo Pulse Oximeter', 'Glucometer kit: glucometer, test strips, lancets x10, adhesive bandages x10, alcohol preps x10'] },
    { key: 'bandaging', title: 'Pocket 3: Large bandaging', items: ['Multi-Trauma Dressing', 'Burn Sheet'] },
  ],
  driver_ext: [
    { key: 'front', title: 'Driver front', items: ['Oxygen main with regulator', 'Reeves', 'Board Splints (kit)', 'Mounted Oxygen Wrench'] },
    { key: 'middle', title: 'Driver middle', items: ['Tool kit: ring cutter, flat and Phillips screwdrivers, centerpunch, seatbelt cutter',
      'Road Triangles'] },
    { key: 'rear', title: 'Driver rear', items: [{ name: 'Pry Bar', ui: true }, { name: 'Extrication Coats x2', ui: true },
      { name: 'Extrication Helmet x2', ui: true }, { name: 'Extrication Gloves x2 pair', ui: true }, 'Fire Extinguisher (mounted)'] },
  ],
  driver_int: [{ key: 'interior', title: 'Driver side interior cabinets', interior: true, items: [] }],
  passenger_ext: [
    { key: 'rear', title: 'Passenger rear', items: ['Backboard', 'Combi-Carrier (with straps)', 'StairChair (straps attached)'] },
    { key: 'collar', title: 'Collar bag', items: ['Adult C-Collar x4', 'Pediatric C-Collar x2', 'Head Blocks x2', 'Straps for Backboard'] },
  ],
  passenger_int: [{ key: 'interior', title: 'Passenger side interior cabinets', interior: true, items: [] }],
};
export const INTERIOR_LIST = INTERIOR;

export const VEHICLE_DATES = [
  { key: 'registration', label: 'Registration exp', hint: 'Glove box', canMiss: true },
  { key: 'inspection', label: 'Inspection exp', hint: 'Windshield sticker, bottom left', canMiss: true },
  { key: 'insurance_card', label: 'Insurance card in glove box', bool: true },
  // Asked inside the Driver side interior check (Cabinet 6), not on the Key dates page.
  { key: 'ob_kit', label: 'OB kit 1 exp', canMiss: true, hint: 'Cabinet 6, Bin 1', piece: 'driver_int', section: 'interior' },
  { key: 'ob_kit_2', label: 'OB kit 2 exp', canMiss: true, hint: 'Cabinet 6, Bin 1', piece: 'driver_int', section: 'interior' },
];
// Asked inside the piece they live in: medications in the Jump bag (Pocket 1), AED pads in
// Unitized items (on the AED). Nothing for unitized items is left on the Key dates page.
export const KIT_DATES = [
  { key: 'narcan', label: 'Narcan (1)', piece: 'jump_bag', section: 'meds' },
  { key: 'narcan_2', label: 'Narcan (2)', piece: 'jump_bag', section: 'meds' },
  { key: 'epi_adult', label: 'Epi Pen (Adult)', piece: 'jump_bag', section: 'meds' },
  { key: 'epi_pedi', label: 'Epi Pen (Pediatric)', piece: 'jump_bag', section: 'meds' },
  { key: 'albuterol', label: 'Albuterol', piece: 'jump_bag', section: 'meds' },
  { key: 'glucose_1', label: 'Oral Glucose (1)', piece: 'jump_bag', section: 'meds' },
  { key: 'glucose_2', label: 'Oral Glucose (2)', piece: 'jump_bag', section: 'meds' },
  { key: 'aspirin', label: 'Aspirin', piece: 'jump_bag', section: 'meds' },
  { key: 'leave_behind', label: 'Narcan Leave Behind Kit', piece: 'jump_bag', section: 'meds' },
  { key: 'aed_pads_1', label: 'AED pads (on the AED)', piece: 'unitized', section: 'equipment' },
  { key: 'aed_pads_2', label: 'AED pads (adult spare)', piece: 'unitized', section: 'equipment' },
  { key: 'aed_pads_3', label: 'AED pads (pediatric)', piece: 'unitized', section: 'equipment' },
].map(def => ({ ...def, canMiss: true }));
export const DATE_LABEL = Object.fromEntries([...VEHICLE_DATES, ...KIT_DATES].map((d) => [d.key, d.label]));

// '2027-03-01' or Date -> '2027-03'. Bad -> ''.
export function toMonthInput(value) {
  if (!value) return '';
  const m = String(value).match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : '';
}

// Free typing like "3/27", "03/2027", "0327", "2027-03" -> '2027-03'; '' if empty; null if it can't be read.
export function parseMonthText(text) {
  const t = String(text ?? '').trim();
  if (!t) return '';
  let m = t.match(/^(\d{4})-(\d{1,2})$/);
  if (m) return monthOk(+m[1], +m[2]);
  // Digits only (phone number pad has no "/"): 0627 or 627 -> June 2027, 062027 -> June 2027.
  m = t.match(/^(\d{1,2})(\d{2})$/) || t.match(/^(\d{2})(\d{4})$/);
  if (m) return monthOk(m[2].length === 2 ? 2000 + +m[2] : +m[2], +m[1]);
  m = t.match(/^(\d{1,2})\s*[/.-]\s*(\d{2}|\d{4})$/);
  if (m) return monthOk(m[2].length === 2 ? 2000 + +m[2] : +m[2], +m[1]);
  return null;
}
function monthOk(y, mo) {
  if (mo < 1 || mo > 12 || y < 2000 || y > 2100) return null;
  return `${y}-${String(mo).padStart(2, '0')}`;
}

// '2027-03-01' -> 'Mar 2027'
export function formatMonth(value) {
  const ym = toMonthInput(value);
  if (!ym) return '—';
  const [y, m] = ym.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${y}`;
}

// Months between the board month and an expiry month: 0 = expires this month, 1 = next month, <0 = already expired.
export function monthsUntil(expMonth, boardMonth) {
  const a = toMonthInput(expMonth);
  const b = toMonthInput(boardMonth);
  if (!a || !b) return null;
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (ay - by) * 12 + (am - bm);
}

export function expiryTone(expMonth, boardMonth) {
  const n = monthsUntil(expMonth, boardMonth);
  if (n === null) return null;
  if (n <= 0) return 'now'; // expired or expires this month: replace now
  if (n === 1) return 'soon'; // next month: order ahead
  return null;
}

// Local wall-clock parts in the agency time zone.
function localParts(now, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { y: +parts.year, m: +parts.month, d: +parts.day, h: +parts.hour };
}

// Overdue once it is 7am on the 28th (or later) of the board month, or the month is over.
export function isPastDue(boardMonth, now = new Date(), tz = 'America/New_York') {
  const ym = toMonthInput(boardMonth);
  if (!ym) return false;
  const [by, bm] = ym.split('-').map(Number);
  const { y, m, d, h } = localParts(now, tz);
  if (y * 12 + m > by * 12 + bm) return true;
  if (y * 12 + m < by * 12 + bm) return false;
  return d > 28 || (d === 28 && h >= 7);
}

// The piece whose usual shift is now (for a "suggested" tag), else null.
export function currentShiftPiece(now = new Date(), tz = 'America/New_York') {
  const { d, h } = localParts(now, tz);
  // Night shift 7pm-7am belongs to the day it started.
  const day = h < 7 ? d - 1 : d;
  const night = h < 7 || h >= 19;
  return PIECES.find((p) => p.day === day && p.night === night)?.key ?? null;
}

// Status of one piece for one vehicle/kit: 'done' | 'overdue' | 'waiting'.
export function cellStatus(checks, piece, targetField, targetId, pastDue) {
  const done = checks.filter((c) => c.piece === piece && c[targetField] === targetId);
  if (done.length) return { status: 'done', check: done[done.length - 1] };
  return { status: pastDue ? 'overdue' : 'waiting', check: null };
}

// Everything expired / expiring this month / next month: key dates + found items.
export function expiringList(board, labelOf) {
  if (!board) return [];
  const rows = [];
  for (const d of board.dates || []) {
    if (!d.value_month) continue;
    const tone = expiryTone(d.value_month, board.month);
    if (!tone) continue;
    rows.push({ id: `d-${d.vehicle_id || d.kit_id}-${d.key}`, target: labelOf(d), item: DATE_LABEL[d.key] || d.key,
      exp: d.value_month, tone, kind: 'date' });
  }
  for (const f of board.findings || []) {
    if (!f.exp_month || f.replaced) continue;
    const tone = expiryTone(f.exp_month, board.month);
    if (!tone) continue;
    rows.push({ id: `f-${f.id}`, target: labelOf(f), item: f.item, exp: f.exp_month, tone, kind: 'found',
      needsSupervisor: f.needs_supervisor, resolved: Boolean(f.resolved_at) });
  }
  return rows.sort((a, b) => String(a.exp).localeCompare(String(b.exp)) || a.target.localeCompare(b.target));
}

// Dates to send: only those typed or confirmed. values = { key: '2027-03' | true/false }.
export function unansweredDates(defs, values) {
  return defs.filter(def => {
    const value = values[def.key];
    if (def.bool) return typeof value !== 'boolean';
    if (def.canMiss && value === 'missing') return false;
    return !parseMonthText(value);
  });
}

export function datesPayload(defs, values) {
  const out = [];
  for (const d of defs) {
    const v = values[d.key];
    if (d.bool) {
      if (v === true || v === false) out.push({ key: d.key, present: v });
    } else if (v === 'missing') {
      if (d.canMiss) out.push({ key: d.key, present: false });
    } else if (v) {
      out.push({ key: d.key, month: v });
    }
  }
  return out;
}

// One vehicle's or kit's month on one page (admin print). type = 'vehicle' | 'kit'.
export function summaryFor(board, type, row) {
  const field = type === 'vehicle' ? 'vehicle_id' : 'kit_id';
  const pieceDefs = type === 'vehicle' ? VEHICLE_PIECES : KIT_PIECES;
  const dateDefs = type === 'vehicle' ? VEHICLE_DATES : KIT_DATES;
  const checks = (board.checks || []).filter((c) => c[field] === row.id && Boolean(PIECE[c.piece]?.kit) === (type === 'kit'));
  const pieces = pieceDefs.map((p) => {
    const done = checks.filter((c) => c.piece === p.key);
    return { ...p, check: done[done.length - 1] || null, count: done.length };
  });
  const dates = dateDefs.map((d) => {
    const v = (board.dates || []).find((x) => x[field] === row.id && x.key === d.key) || null;
    return { ...d, value: v, tone: v && !d.bool ? expiryTone(v.value_month, board.month) : null,
      missing: Boolean(v && v.value_bool === false) };
  });
  const ids = new Set(checks.map((c) => c.id));
  const findings = (board.findings || []).filter((f) => ids.has(f.check_id));
  const review = (board.reviews || []).find((r) => r[field] === row.id) || null;
  return { type, row, pieces, dates, checks, findings, review,
    done: pieces.filter((p) => p.check).length, total: pieces.length };
}
