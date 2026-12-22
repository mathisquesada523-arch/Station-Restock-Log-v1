// "Busy agency day" simulation against the real SQL (offline PGlite, no live data).
// Placeholder numbers throughout: PAR, counts, usage and deliveries are made up to
// exercise every path a crew member, supervisor, FTO or admin will hit.
// Each test asserts what MUST hold; `note()` records behaviour worth a human look.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { CREW, ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, admin, sup1, sup2, fto32, director;
const emts = [];
const notes = [];
const note = (area, text) => notes.push({ area, text });
const item = {};
const j = (v) => JSON.stringify(v);

const ITEMS = ['Adult NC', 'Adult NRB', 'Alcohol Prep Pads', 'Glucometer Test Strips', 'Adult AED Pads',
  'Medium Nitrile Gloves', 'Large Nitrile Gloves', 'Narcan 2mg', 'Aspirin', 'Glucose', 'Cravats',
  'Trauma Shears', 'Emesis Bags', 'Surgical Masks', 'Saline Bottles 250ML', 'Suction Tubing'];

// Placeholder default PAR per ambulance (+ buffer at a main).
const DEFAULT_PAR = {
  'Adult NC': [4, 6], 'Adult NRB': [4, 6], 'Alcohol Prep Pads': [50, 100], 'Glucometer Test Strips': [2, 2],
  'Adult AED Pads': [2, 2], 'Medium Nitrile Gloves': [3, 5], 'Large Nitrile Gloves': [3, 5], 'Narcan 2mg': [4, 4],
  'Aspirin': [2, 2], 'Glucose': [3, 3], 'Cravats': [6, 6], 'Trauma Shears': [2, 2],
  'Emesis Bags': [10, 10], 'Surgical Masks': [20, 30], 'Saline Bottles 250ML': [4, 4], 'Suction Tubing': [2, 2],
};

const stock = async (who, loc) => {
  const r = await as(db, who, 'select * from public.stock_levels($1)', [loc]);
  if (!r.ok) throw new Error(r.error);
  return Object.fromEntries(r.rows.map((x) => [x.item_name, x]));
};
const needsRows = async (who = sup1) => {
  const r = await as(db, who, 'select * from public.station_needs()');
  if (!r.ok) throw new Error(r.error);
  return r.rows;
};
const use = (badge, loc, lines, opts = {}) => call(db, CREW, 'submit_usage', [
  badge, loc, j(lines.map(([n, qty]) => ({ item_id: item[n], qty }))), opts.sid ?? sid('u'), opts.device ?? null, opts.earlier ?? false]);
const walk = (who, loc, lines, confirm = false, csid = null) => call(db, who, 'record_walkthrough', [
  loc, j(lines.map(([n, v]) => ({ item_id: item[n], ...v }))), confirm, csid, null]);

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  for (const n of ITEMS) {
    item[n] = (await db.query('select id from public.items where name = $1', [n])).rows[0]?.id;
    if (!item[n]) throw new Error(`seed item missing: ${n}`);
  }
  admin = await makeUser(db, { badge: '70019', name: 'Owner Admin', role: 'admin' });
  sup1 = await makeUser(db, { badge: '70100', name: 'Sup Day', role: 'supervisor' });
  sup2 = await makeUser(db, { badge: '70101', name: 'Sup Night', role: 'supervisor' });
  director = await makeUser(db, { badge: '70102', name: 'Dir Ector', role: 'director' });
  fto32 = await makeUser(db, { badge: '70200', name: 'FTO 32', role: 'fto', home: L.station[32] });
  for (let b = 70300; b < 70330; b++) emts.push(await makeUser(db, { badge: String(b), role: 'emt', signIn: false }));
  await makeUser(db, { badge: '70999', role: 'emt', signIn: false });
  await db.query(`update public.app_users set active = false where badge = '70999'`);
}, 120000);

afterAll(() => {
  const out = env.SCENARIO_NOTES;
  if (out) writeFileSync(out, JSON.stringify(notes, null, 2));
});

describe('1. Admin sets PAR (placeholders)', () => {
  test('default PAR per ambulance for 16 common items', async () => {
    for (const [n, [per, buf]] of Object.entries(DEFAULT_PAR)) {
      const r = await call(db, admin, 'admin_save_item', [j({ id: item[n], par_per_ambulance: per, main_station_buffer: buf })]);
      expect(r.error).toBeUndefined();
    }
    const s12 = await stock(sup1, L.station[12]); // main
    const s32 = await stock(sup1, L.station[32]); // sub
    expect(s12['Adult NC'].par).toBe(4 + 6);
    expect(s32['Adult NC'].par).toBe(4);
    const hub = await stock(sup1, L.hub);
    // hub PAR = sum of all 10 stations: 10x4 + 4 mains x6 buffer
    expect(hub['Adult NC'].par).toBe(10 * 4 + 4 * 6);
  });

  test('station override, edit it, set 0 (not kept), clear back to default', async () => {
    const st = L.station[34];
    let r = await call(db, admin, 'admin_set_par', [st, j([{ item_id: item['Narcan 2mg'], par: 10 }, { item_id: item.Cravats, par: 0 }])]);
    expect(r.value).toMatchObject({ set: 2, cleared: 0 });
    expect((await stock(sup1, st))['Narcan 2mg'].par).toBe(10);
    r = await call(db, admin, 'admin_set_par', [st, j([{ item_id: item['Narcan 2mg'], par: 8 }])]); // edit
    expect(r.value.set).toBe(1);
    expect((await stock(sup1, st))['Narcan 2mg'].par).toBe(8);
    const s = await stock(sup1, st);
    expect(s.Cravats.par).toBe(0);
    if (s.Cravats.par_set === true) note('PAR', 'An item set to PAR 0 ("not kept here") still shows on that station\'s stock list and walkthrough with "PAR 0". A station that does not keep an item should hide it from its walkthrough to keep counting short.');
    r = await call(db, admin, 'admin_set_par', [st, j([{ item_id: item['Narcan 2mg'], par: null }])]); // back to default
    expect(r.value.cleared).toBe(1);
    expect((await stock(sup1, st))['Narcan 2mg'].par).toBe(4);
    const audit = (await db.query(`select action from public.config_changes where table_name = 'par_overrides' order by id`)).rows.map((x) => x.action);
    expect(audit.length).toBeGreaterThanOrEqual(3);
  });

  test('saving the same PAR again reports it as "set" even though nothing changed', async () => {
    const st = L.station[34];
    await call(db, admin, 'admin_set_par', [st, j([{ item_id: item.Aspirin, par: 5 }])]);
    const before = (await db.query(`select count(*)::int n from public.config_changes where table_name='par_overrides'`)).rows[0].n;
    const r = await call(db, admin, 'admin_set_par', [st, j([{ item_id: item.Aspirin, par: 5 }])]);
    const after = (await db.query(`select count(*)::int n from public.config_changes where table_name='par_overrides'`)).rows[0].n;
    expect(after).toBe(before); // no audit noise
    if (r.value.set === 1) note('PAR', 'admin_set_par counts an unchanged value as "set" in its reply (the UI only sends changed rows, so users will not see this; harmless).');
  });

  test('bad PAR input is refused', async () => {
    for (const bad of [-1, 2.5, 100001, '"ten"']) {
      const r = await as(db, admin, `select public.admin_set_par($1, ('[{"item_id":"${item.Aspirin}","par":' || $2 || '}]')::jsonb)`, [L.station[34], String(bad)]);
      expect(r.ok).toBe(false);
    }
    const dup = await call(db, admin, 'admin_set_par', [L.station[34], j([{ item_id: item.Aspirin, par: 1 }, { item_id: item.Aspirin, par: 2 }])]);
    expect(dup.ok).toBe(false);
  });

  test('only admins can change PAR', async () => {
    for (const who of [sup1, director, fto32, ANON]) {
      const r = await call(db, who, 'admin_set_par', [L.station[34], j([{ item_id: item.Aspirin, par: 9 }])]);
      expect(r.ok).toBe(false);
    }
  });

  test('hub PAR override replaces the station sum', async () => {
    await call(db, admin, 'admin_set_par', [L.hub, j([{ item_id: item['Surgical Masks'], par: 1000 }])]);
    expect((await stock(sup1, L.hub))['Surgical Masks'].par).toBe(1000);
  });
});

describe('2. Opening counts (morning walkthroughs)', () => {
  test('supervisor counts all 10 stations by hand', async () => {
    for (const num of [12, 21, 22, 23, 31, 32, 34, 35, 41, 42]) {
      const lines = ITEMS.map((n, k) => [n, { count: (num + k) % 9 + 2 }]);
      const r = await walk(sup1, L.station[num], lines);
      expect(r.value?.status).toBe('ok');
      expect(r.value.counts).toBe(ITEMS.length);
    }
  });

  test('hub count with big boxed numbers (entered as already-multiplied totals)', async () => {
    const r = await walk(sup1, L.hub, ITEMS.map((n) => [n, { count: 500 }]));
    expect(r.value?.status).toBe('ok');
    note('Counts', 'Walkthrough/hub count only takes a single typed number per item. There is no "boxes × units per box + loose" helper in the count screen (only Receive delivery has cases × boxes × each). Counting the hub by hand means doing the multiplication in your head.');
  });

  test('a second count within 48 h asks before overwriting', async () => {
    const r = await walk(sup2, L.station[32], [['Adult NC', { count: 7 }]]);
    expect(r.value.status).toBe('confirm_needed');
    expect(r.value.last_count_by).toBe('Sup Day');
    const ok = await walk(sup2, L.station[32], [['Adult NC', { count: 7 }]], true);
    expect(ok.value.status).toBe('ok');
    note('Counts', 'The "count again?" warning fires for ANY count at the station in the last 48 h, even if the new count is for a different item than the earlier one. During a busy day (spot-checking one item after a full count) the supervisor will see this popup every time.');
  });

  test('counting an item twice in one walkthrough is refused', async () => {
    const r = await call(db, sup1, 'record_walkthrough', [L.station[35], j([{ item_id: item.Aspirin, count: 1 }, { item_id: item.Aspirin, count: 2 }]), true, null, null]);
    expect(r.ok).toBe(false);
  });
});

describe('3. Busy shift: 30 EMTs logging usage', () => {
  const stations = () => [12, 21, 22, 23, 31, 32, 34, 35, 41, 42].map((n) => L.station[n]);
  test('120 normal submissions across all stations', async () => {
    const start = await stock(sup1, L.station[31]);
    let expected31 = start['Alcohol Prep Pads'].on_hand;
    for (let k = 0; k < 120; k++) {
      const e = emts[k % emts.length];
      const loc = stations()[k % 10];
      const lines = [['Alcohol Prep Pads', 2], ['Medium Nitrile Gloves', 1]];
      if (k % 3 === 0) lines.push(['Adult NC', 1]);
      const r = await use(e.badge, loc, lines, { device: `dev-${k % 7}` });
      expect(r.error).toBeUndefined();
      if (loc === L.station[31]) expected31 -= 2;
    }
    const after = await stock(sup1, L.station[31]);
    expect(after['Alcohol Prep Pads'].on_hand).toBe(expected31);
  });

  test('flaky signal: same submission sent 3 times counts once', async () => {
    const id = sid('dup');
    const before = (await stock(sup1, L.station[22]))['Narcan 2mg'].on_hand;
    for (let k = 0; k < 3; k++) await use('70300', L.station[22], [['Narcan 2mg', 1]], { sid: id });
    expect((await stock(sup1, L.station[22]))['Narcan 2mg'].on_hand).toBe(before - 1);
  });

  test('same item tapped twice in a cart is combined', async () => {
    const before = (await stock(sup1, L.station[23])).Glucose.on_hand;
    const r = await call(db, CREW, 'submit_usage', ['70301', L.station[23], j([{ item_id: item.Glucose, qty: 1 }, { item_id: item.Glucose, qty: 2 }]), sid(), null, false]);
    expect(r.value.lines).toBe(1);
    expect((await stock(sup1, L.station[23])).Glucose.on_hand).toBe(before - 3);
  });

  test('bad input is refused with a plain message', async () => {
    const cases = [
      ['unknown badge', () => use('12345', L.station[12], [['Aspirin', 1]])],
      ['deactivated badge', () => use('70999', L.station[12], [['Aspirin', 1]])],
      ['hub as station', () => use('70302', L.hub, [['Aspirin', 1]])],
      ['quantity 0', () => use('70302', L.station[12], [['Aspirin', 0]])],
      ['quantity 101', () => use('70302', L.station[12], [['Aspirin', 101]])],
      ['empty cart', () => call(db, CREW, 'submit_usage', ['70302', L.station[12], '[]', sid(), null, false])],
    ];
    for (const [label, fn] of cases) {
      const r = await fn();
      expect(r.ok, label).toBe(false);
      expect(r.error, label).not.toMatch(/syntax|violates|null value|uuid/i);
    }
  });

  test('a big grab (25 gloves) is saved but flagged for review', async () => {
    const r = await use('70303', L.station[41], [['Medium Nitrile Gloves', 25]]);
    expect(r.value.flagged).toBe(1);
    const flagged = await as(db, sup1, `select count(*)::int n from public.stock_events where flagged and event_type = 'usage'`);
    expect(flagged.rows[0].n).toBeGreaterThan(0);
    note('Usage', 'Flag threshold is one number for every item (default 20) unless set per item, and there is no screen to set usage_flag_qty per item. 20 alcohol pads is normal; 20 Narcan is not. Admin → Supplies should expose "flag above".');
  });

  test('rate limit: the 13th entry in an hour from one badge is refused', async () => {
    let refused = null;
    for (let k = 0; k < 14 && !refused; k++) {
      const r = await use('70310', L.station[42], [['Emesis Bags', 1]]);
      if (!r.ok) refused = { k, error: r.error };
    }
    expect(refused).not.toBeNull();
    note('Usage', `One badge is cut off after ${refused.k} entries per hour ("${refused.error}"). In a mass-casualty or a busy multi-call shift a crew member could hit this. Consider 30/hour, or a supervisor override.`);
  });

  test('"used earlier this shift" lands before a count made today and is ignored by on-hand', async () => {
    // Supervisor just counted Station 21 (morning). EMT logs at end of shift with "used earlier".
    const before = (await stock(sup1, L.station[21])).Cravats.on_hand;
    await use('70304', L.station[21], [['Cravats', 2]], { earlier: true });
    const after = (await stock(sup1, L.station[21])).Cravats.on_hand;
    if (after === before) note('Usage', 'An end-of-shift log with "Used earlier this shift" is stamped at shift start (07:00/19:00). If a supervisor counted the station after 07:00, that usage is treated as already included in the count and does not lower on-hand, even if it happened after the count. This can hide real usage. Safer: stamp it now and only label it "earlier", or ask the crew for an approximate time.');
  });
});

describe('4. Supervisors see it', () => {
  test('Needs list shows stations below PAR after the shift, by region', async () => {
    const rows = await needsRows();
    expect(rows.length).toBeGreaterThan(0);
    const regions = new Set(rows.map((r) => r.region_name));
    expect(regions.size).toBeGreaterThan(1);
    expect(rows.every((r) => r.location_type !== 'hub')).toBe(true);
    const r31 = rows.find((r) => r.location_id === L.station[31] && r.item_name === 'Alcohol Prep Pads');
    expect(r31.needed).toBe(Math.max(r31.par - r31.on_hand, 0));
  });

  test('stock below zero shows as "check"', async () => {
    const rows = await needsRows();
    const neg = rows.filter((r) => r.check_flag);
    if (neg.length) note('Needs', `${neg.length} station items went below zero during the simulated shift (counts were placeholders of 2-10, usage was heavier). They show "check". In real use this will be common for alcohol pads/gloves until opening counts are real.`);
  });

  test('FTO sees only home station; cannot see Needs or other stations', async () => {
    expect((await as(db, fto32, 'select * from public.stock_levels($1)', [L.station[32]])).ok).toBe(true);
    expect((await as(db, fto32, 'select * from public.stock_levels($1)', [L.station[12]])).ok).toBe(false);
    expect((await as(db, fto32, 'select * from public.station_needs()')).ok).toBe(false);
    const ls = await as(db, fto32, 'select * from public.location_summary()');
    expect(ls.rows).toHaveLength(1);
  });

  test('director reads everything but cannot count, restock or void', async () => {
    expect((await as(db, director, 'select * from public.station_needs()')).ok).toBe(true);
    expect((await walk(director, L.station[12], [['Aspirin', { count: 1 }]], true)).ok).toBe(false);
  });

  test('anon cannot read any stock or needs', async () => {
    expect((await as(db, ANON, 'select * from public.stock_levels(null)')).ok).toBe(false);
    expect((await as(db, ANON, 'select * from public.station_needs()')).ok).toBe(false);
    expect((await as(db, ANON, 'select * from public.stock_events')).ok).toBe(false);
  });

  test('Review can see who took what (badge, station, time)', async () => {
    const r = await as(db, sup1, `select e.quantity, u.badge, l.name from public.stock_events e
      join public.app_users u on u.id = e.actor_user_id join public.locations l on l.id = e.location_id
      where e.event_type = 'usage' order by e.id desc limit 5`);
    expect(r.ok).toBe(true);
    expect(r.rows[0].badge).toMatch(/^70/);
    note('Review', 'Review shows only the last 14 days, max 200 rows, with no filter by station, badge or item and no search. With 30 crews logging ~100 entries a day, 200 rows is about two days. Supervisors cannot answer "what did badge 70312 take this month?" or "who took Narcan from 34?".');
  });
});

describe('5. Restock runs', () => {
  test('walkthrough "need" + PAR shortfall: needed is the larger, not the sum', async () => {
    const st = L.station[32];
    await walk(sup1, st, [['Trauma Shears', { need: 9 }]]);
    const row = (await needsRows()).find((r) => r.location_id === st && r.item_name === 'Trauma Shears');
    expect(row.requested).toBe(9);
    expect(row.needed).toBe(Math.max(row.shortfall, 9));
  });

  test('hub → main restock with partial fill: rest stays open', async () => {
    const st = L.station[12];
    await walk(sup1, st, [['Adult NRB', { need: 10 }]]);
    const open = (await as(db, sup1, 'select * from public.open_needs($1)', [st])).rows.find((n) => n.item_name === 'Adult NRB');
    const hubBefore = (await stock(sup1, L.hub))['Adult NRB'].on_hand;
    const r = await call(db, sup1, 'record_transfer', [L.hub, st, j([{ item_id: item['Adult NRB'], qty: 6, need_id: open.need_id }]), sid(), null]);
    expect(r.value.status).toBe('ok');
    const after = (await as(db, sup1, 'select * from public.open_needs($1)', [st])).rows.find((n) => n.item_name === 'Adult NRB');
    expect(after.remaining).toBe(4);
    expect((await stock(sup1, L.hub))['Adult NRB'].on_hand).toBe(hubBefore - 6);
  });

  test('restock driven by PAR shortfall only (no walkthrough need) has to be added by hand', async () => {
    const st = L.station[31];
    const open = (await as(db, sup1, 'select * from public.open_needs($1)', [st])).rows;
    const short = (await needsRows()).filter((r) => r.location_id === st && r.shortfall > 0);
    if (open.length === 0 && short.length > 0) note('Restock', `Needs page says Station 31 needs ${short.length} items (PAR minus on hand after EMT usage), but the Restock screen for Station 31 is empty: it only lists walkthrough requests (open_needs). The supervisor has to press "Fill needs from PAR" in a walkthrough first, or add every item by hand. The Restock screen should pre-fill from station_needs().`);
  });

  test('two supervisors cannot fill the same request twice', async () => {
    const st = L.station[35];
    await walk(sup1, st, [['Glucose', { need: 5 }]]);
    const n = (await as(db, sup1, 'select * from public.open_needs($1)', [st])).rows.find((x) => x.item_name === 'Glucose');
    const a = await call(db, sup1, 'record_transfer', [L.station[31], st, j([{ item_id: item.Glucose, qty: 5, need_id: n.need_id }]), sid(), null]);
    const b = await call(db, sup2, 'record_transfer', [L.station[31], st, j([{ item_id: item.Glucose, qty: 5, need_id: n.need_id }]), sid(), null]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(false);
    expect(b.error).toMatch(/already filled/);
    const stale = await call(db, sup2, 'record_transfer', [L.station[31], st,
      j([{ item_id: item.Glucose, qty: 5, expected_on_hand: -999 }]), sid(), null]);
    expect(stale.error).toMatch(/Stock changed/);
  });

  test('restock from a station that goes below zero is allowed and reported', async () => {
    const r = await call(db, sup1, 'record_transfer', [L.station[42], L.station[41], j([{ item_id: item['Trauma Shears'], qty: 50 }]), sid(), null]);
    expect(r.value.source_negative.length).toBe(1);
  });

  test('sub restocked from another region\'s main is allowed without a question', async () => {
    const r = await call(db, sup1, 'record_transfer', [L.station[12], L.station[42], j([{ item_id: item.Aspirin, qty: 1 }]), sid(), null]);
    expect(r.ok).toBe(true);
  });
});

describe('6. Hub delivery (cases × boxes × each)', () => {
  test('3 cases × 10 boxes × 100 gloves = 3000 added to hub, maths kept as note', async () => {
    const before = (await stock(sup1, L.hub))['Medium Nitrile Gloves'].on_hand;
    const r = await call(db, sup1, 'receive_delivery', [j([{ item_id: item['Medium Nitrile Gloves'], qty: 3000, note: '3 cases × 10 boxes/case × 100 each/box = 3000' }]), 'PO 4471', sid(), L.hub]);
    expect(r.value.lines).toBe(1);
    expect((await stock(sup1, L.hub))['Medium Nitrile Gloves'].on_hand).toBe(before + 3000);
    note('Units', 'Gloves: the hub now holds 3000 (single gloves) while crews log "1 Medium Nitrile Gloves" meaning a box, and station PAR (placeholder 3) is in boxes. Items have a unit column but no screen shows or sets it, and the crew form never says "box" or "each". The same item must be counted in ONE unit everywhere, or the numbers are meaningless. This is the biggest risk found.');
  });

  test('delivery to a non-hub station is possible by API (UI blocks it)', async () => {
    const r = await call(db, sup1, 'receive_delivery', [j([{ item_id: item.Aspirin, qty: 1 }]), null, sid(), L.station[12]]);
    if (r.ok) note('Receive', 'receive_delivery accepts any active station by id, not just the hub; the page blocks it but the database does not. Low risk; fine to keep if mains ever get direct deliveries.');
  });

  test('duplicate delivery submit is ignored', async () => {
    const id = sid('del');
    const before = (await stock(sup1, L.hub)).Aspirin.on_hand;
    await call(db, sup1, 'receive_delivery', [j([{ item_id: item.Aspirin, qty: 12 }]), null, id, L.hub]);
    await call(db, sup1, 'receive_delivery', [j([{ item_id: item.Aspirin, qty: 12 }]), null, id, L.hub]);
    expect((await stock(sup1, L.hub)).Aspirin.on_hand).toBe(before + 12);
  });

  test('hub reorder view: no screen shows hub below its PAR', async () => {
    const hub = Object.values(await stock(sup1, L.hub)).filter((r) => r.shortfall > 0);
    note('Hub', `Hub is below PAR on ${hub.length} items, but the Needs page leaves the hub out and there is no "order from vendor" list. Hub shortfall is only visible as the "Below PAR" filter on the hub's own stock page.`);
  });
});

describe('7. Corrections', () => {
  test('Needs clears below-zero warnings after a reversal or actual restock', async () => {
    const st = L.station[31];
    const name = 'Adult NC';
    const itemId = item[name];
    const currentNeed = async () => (await needsRows()).find((row) => row.location_id === st && row.item_id === itemId);
    expect((await walk(sup1, st, [[name, { count: 0 }]], true, sid())).ok).toBe(true);
    expect((await use('70305', st, [[name, 3]])).ok).toBe(true);
    expect(await currentNeed()).toMatchObject({ on_hand: -3, check_flag: true });
    const { rows: [event] } = await db.query(
      "select id from public.stock_events where event_type = 'usage' and location_id = $1 and item_id = $2 order by id desc limit 1",
      [st, itemId],
    );
    expect((await call(db, sup1, 'void_event', [event.id, 'Accidental entry'])).ok).toBe(true);
    expect((await currentNeed())?.check_flag ?? false).toBe(false);
    expect((await use('70305', st, [[name, 3]])).ok).toBe(true);
    expect(await currentNeed()).toMatchObject({ on_hand: -3, check_flag: true });
    expect((await call(db, sup1, 'record_transfer', [L.hub, st, j([{ item_id: itemId, qty: 3 }]), sid(), null])).ok).toBe(true);
    expect((await currentNeed())?.check_flag ?? false).toBe(false);
  });

  test('void a wrong usage puts the stock back; voiding twice is refused', async () => {
    const st = L.station[34];
    const before = (await stock(sup1, st))['Saline Bottles 250ML'].on_hand;
    await use('70305', st, [['Saline Bottles 250ML', 9]]);
    const ev = (await db.query(`select id from public.stock_events where event_type='usage' and location_id=$1 and item_id=$2 order by id desc limit 1`, [st, item['Saline Bottles 250ML']])).rows[0].id;
    const v = await call(db, sup1, 'void_event', [ev, 'Typo, meant 1']);
    expect(v.ok).toBe(true);
    expect((await stock(sup1, st))['Saline Bottles 250ML'].on_hand).toBe(before);
    expect((await call(db, sup2, 'void_event', [ev, 'again'])).ok).toBe(false);
    note('Corrections', 'A crew member who typed 9 instead of 1 has no way to fix it themselves; the receipt says "tell a supervisor". There is no "undo last entry" for a few minutes after submit.');
  });

  test('void a restock moves the stock back to the source', async () => {
    const ev = (await db.query(`select id, location_id, from_location_id, item_id, quantity from public.stock_events where event_type='transfer' and not is_void order by id desc limit 1`)).rows[0];
    const src = (await stock(sup1, ev.from_location_id));
    const name = Object.keys(src).find((k) => src[k].item_id === ev.item_id);
    const before = src[name].on_hand;
    await call(db, sup1, 'void_event', [ev.id, 'Wrong station']);
    expect((await stock(sup1, ev.from_location_id))[name].on_hand).toBe(before + ev.quantity);
  });

  test('a count cannot be voided; it is fixed by recounting', async () => {
    const ev = (await db.query(`select id from public.stock_events where event_type='count' limit 1`)).rows[0].id;
    expect((await call(db, sup1, 'void_event', [ev, 'wrong count'])).ok).toBe(false);
  });

  test('history cannot be edited or deleted, even by the database owner role', async () => {
    await expect(db.query('delete from public.stock_events where id = 1')).rejects.toThrow(/cannot be edited/);
  });
});

describe('8. Admin catalog changes mid-day', () => {
  test('deactivating an item drops it from stock and needs silently', async () => {
    const st = L.station[32];
    const had = (await needsRows()).some((r) => r.item_name === 'Suction Tubing');
    await call(db, admin, 'admin_save_item', [j({ id: item['Suction Tubing'], active: false })]);
    const has = (await needsRows()).some((r) => r.item_name === 'Suction Tubing');
    expect(has).toBe(false);
    expect((await stock(sup1, st))['Suction Tubing']).toBeUndefined();
    if (had) note('Catalog', 'Deactivating an item that still has open needs or stock makes it vanish from Needs, stock pages and restock with no warning. Admin → Supplies should say "Station X still has N open needs / stock of this item" before deactivating.');
    await call(db, admin, 'admin_save_item', [j({ id: item['Suction Tubing'], active: true })]);
  });

  test('renaming an item keeps its history', async () => {
    await call(db, admin, 'admin_save_item', [j({ id: item.Cravats, name: 'Cravats (triangular bandage)' })]);
    const n = (await db.query(`select count(*)::int n from public.stock_events where item_id = $1`, [item.Cravats])).rows[0].n;
    expect(n).toBeGreaterThan(0);
    await call(db, admin, 'admin_save_item', [j({ id: item.Cravats, name: 'Cravats' })]);
  });

  test('PAR change mid-day changes needed instantly', async () => {
    const st = L.station[22];
    const before = (await needsRows()).find((r) => r.location_id === st && r.item_name === 'Narcan 2mg');
    await call(db, admin, 'admin_set_par', [st, j([{ item_id: item['Narcan 2mg'], par: 20 }])]);
    const after = (await needsRows()).find((r) => r.location_id === st && r.item_name === 'Narcan 2mg');
    expect(after.par).toBe(20);
    expect(after.needed).toBeGreaterThan(before?.needed ?? 0);
  });
});

describe('9. Scale', () => {
  test('station_needs and stock_levels stay fast after a busy week', async () => {
    const locs = [12, 21, 22, 23, 31, 32, 34, 35, 41, 42].map((n) => L.station[n]);
    await db.query('update public.app_settings set max_submissions_per_badge_per_hour = 100000, max_submissions_per_device_per_hour = 100000');
    for (let k = 0; k < 700; k++) {
      await use(emts[k % 30].badge, locs[k % 10], [['Alcohol Prep Pads', 1], ['Surgical Masks', 1], ['Adult NRB', 1]]);
    }
    let t = performance.now();
    await needsRows();
    const needsMs = Math.round(performance.now() - t);
    t = performance.now();
    await stock(sup1, null);
    const stockMs = Math.round(performance.now() - t);
    const events = (await db.query('select count(*)::int n from public.stock_events')).rows[0].n;
    note('Scale', `With ${events} ledger rows (≈ one busy week), station_needs took ${needsMs} ms and all-station stock_levels ${stockMs} ms in offline Postgres. On-hand is recomputed from the whole history on every read; fine now, worth a snapshot table after a few months.`);
    expect(needsMs).toBeLessThan(10000);
  }, 300000);
});
