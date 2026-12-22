import { checkDates } from './eom-fixture.js';
// Owner request Dec 19, 2026: EOM (End of Month) checklist. See docs/eom-plan.md.
import { beforeAll, describe, expect, test } from 'vitest';
import { CREW, ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, sup, admin, fto, board;
const j = (v) => JSON.stringify(v);
const okSections = j([{ key: 'main', ok: true }, { key: 'exterior', ok: true }]);
const loadBoard = async (who = ANON) => (await call(db, who, 'eom_board', [null])).value;
const vehicle = (label) => board.vehicles.find((v) => v.label === label).id;
const kit = (label) => board.kits.find((k) => k.label === label).id;
const send = (who, piece, v, k, extra = {}) => call(db, who, 'submit_eom_check', [
  extra.badge ?? '70100', piece, v, k, extra.sections ?? okSections, j(extra.findings ?? []), j(checkDates(piece, v, extra)),
  extra.note ?? null, extra.sid ?? sid(), null,
]);

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  sup = await makeUser(db, { badge: 'S1', name: 'Sam Super', role: 'supervisor' });
  admin = await makeUser(db, { badge: 'A1', name: 'Ada Admin', role: 'admin' });
  fto = await makeUser(db, { badge: 'F1', name: 'Fay FTO', role: 'fto' });
  await makeUser(db, { badge: '70100', name: 'Eli EMT', role: 'emt', signIn: false });
  board = await loadBoard();
}, 60000);

describe('EOM roster seed and board', () => {
  test('vehicles SO-50..87 plus SO-90/91 and the 26 active unit kits, with home stations', async () => {
    expect(board.vehicles).toHaveLength(40);
    expect(board.vehicles[0].label).toBe('SO-50');
    expect(board.vehicles.at(-1).label).toBe('SO-91');
    expect(board.kits).toHaveLength(26);
    expect(board.kits.some((k) => k.label === 'MS111')).toBe(false); // turned off (owner)
    const ms321 = board.kits.find((k) => k.label === 'MS321');
    expect(ms321.home_location_id).toBe(L.station[32]);
    const st = (label) => board.kits.find((k) => k.label === label).home_location_id;
    expect(st('MS352')).toBe(st('MS351'));
    expect(st('MS352')).toBeTruthy();
    expect(board.kits.find((k) => k.label === 'MS124').is_spare).toBe(true);
    expect(board.kits.find((k) => k.label === 'Event 1').home_location_id).toBeNull();
    expect(board.staff).toBe(false);
  });

  test('tables are closed to direct reads, even for staff', async () => {
    for (const t of ['eom_vehicles', 'eom_kits', 'eom_checks', 'eom_findings', 'eom_dates', 'eom_reviews']) {
      expect((await as(db, ANON, `select * from public.${t}`)).error).toBeDefined();
      expect((await as(db, sup, `select * from public.${t}`)).error).toBeDefined();
    }
  });
});

describe('crew sends pieces with a badge', () => {
  test('a kit piece with key dates; names hidden from anon, shown to staff', async () => {
    const dates = [{ key: 'narcan', month: '2027-03' }, { key: 'aed_pads_1', month: '2027-01' }];
    const r = await send(CREW, 'jump_bag', vehicle('SO-60'), kit('MS321'), { dates, note: 'Zipper sticks' });
    expect(r.error).toBeUndefined();
    expect(r.value).toMatchObject({ duplicate: false, dates: 13, name: 'Eli EMT' });
    const pub = await loadBoard();
    const c = pub.checks.find((x) => x.piece === 'jump_bag');
    expect(c).toMatchObject({ badge: '70100', all_ok: true, name: null, note: null });
    expect(pub.dates.find((d) => d.key === 'narcan')).toMatchObject({ value_month: '2027-03-01', this_month: true });
    const staff = await loadBoard(sup);
    expect(staff.staff).toBe(true);
    expect(staff.checks.find((x) => x.piece === 'jump_bag')).toMatchObject({ name: 'Eli EMT', note: 'Zipper sticks' });
  });

  test('the same submission twice is saved once', async () => {
    const id = sid();
    const a = await send(CREW, 'oxygen_bag', null, kit('MS322'), { sid: id });
    const b = await send(CREW, 'oxygen_bag', null, kit('MS322'), { sid: id });
    expect(b.value).toMatchObject({ id: a.value.id, duplicate: true });
  });

  test('a later date entry this month replaces the earlier one', async () => {
    await send(CREW, 'oxygen_bag', null, kit('MS321'), { dates: [{ key: 'narcan', month: '2027-05' }] });
    const b = await loadBoard();
    const narcan = b.dates.filter((d) => d.key === 'narcan' && d.kit_id === kit('MS321'));
    expect(narcan).toHaveLength(1);
    expect(narcan[0].value_month).toBe('2027-05-01');
  });

  test('vehicle piece with vehicle dates and insurance card', async () => {
    const dates = [{ key: 'registration', month: '2027-06' }, { key: 'insurance_card', present: true }, { key: 'ob_kit', month: '2027-02' }];
    const r = await send(CREW, 'passenger_ext', vehicle('SO-60'), null, { dates });
    expect(r.error).toBeUndefined();
    const b = await loadBoard();
    expect(b.dates.find((d) => d.key === 'insurance_card')).toMatchObject({ value_bool: true, vehicle_id: vehicle('SO-60') });
  });

  test('unitized items piece needs a kit and saves AED pad dates', async () => {
    expect((await send(CREW, 'unitized', vehicle('SO-86'), null)).error).toMatch(/kit/);
    const r = await send(CREW, 'unitized', null, kit('MS122'), { dates: [{ key: 'aed_pads_2', month: '2027-08' }] });
    expect(r.error).toBeUndefined();
    const b = await loadBoard();
    expect(b.checks.find((c) => c.piece === 'unitized' && c.kit_id === kit('MS122'))).toBeDefined();
    expect(b.dates.find((d) => d.key === 'aed_pads_2' && d.kit_id === kit('MS122')).value_month).toBe('2027-08-01');
  });

  test('registration and inspection can be marked missing (no month)', async () => {
    const dates = [{ key: 'registration', present: false }, { key: 'inspection', present: false, month: '2027-01' }];
    const r = await send(CREW, 'passenger_ext', vehicle('SO-87'), null, { dates });
    expect(r.error).toBeUndefined();
    const b = await loadBoard();
    for (const key of ['registration', 'inspection']) {
      expect(b.dates.find((d) => d.key === key && d.vehicle_id === vehicle('SO-87')))
        .toMatchObject({ value_bool: false, value_month: null });
    }
  });

  test('refusals: unknown badge, wrong target for the piece, no sections, bad dates, kit date on a vehicle only', async () => {
    expect((await send(CREW, 'jump_bag', vehicle('SO-61'), kit('MS121'), { badge: '79999' })).error).toMatch(/not on the active roster/);
    expect((await send(CREW, 'jump_bag', vehicle('SO-61'), null)).error).toMatch(/unit kit/);
    expect((await send(CREW, 'driver_ext', null, kit('MS121'))).error).toMatch(/vehicle/);
    expect((await send(CREW, 'driver_ext', null, null)).error).toBeDefined();
    expect((await send(CREW, 'nope', vehicle('SO-61'), null)).error).toBeDefined();
    expect((await send(CREW, 'driver_ext', vehicle('SO-61'), null, { sections: '[]' })).error).toMatch(/section/);
    expect((await send(CREW, 'driver_ext', vehicle('SO-61'), null, { dates: [{ key: 'ob_kit', month: '03/27' }] })).error).toMatch(/month and year/);
    expect((await send(CREW, 'driver_ext', vehicle('SO-61'), null, { dates: [{ key: 'narcan', month: '2027-03' }] })).error).toMatch(/kit/);
    expect((await send(CREW, 'driver_ext', vehicle('SO-61'), null, { dates: [{ key: 'bogus', month: '2027-03' }] })).error).toBeDefined();
    // Nothing half-saved by a refused call.
    const b = await loadBoard();
    expect(b.checks.filter((c) => c.vehicle_id === vehicle('SO-61'))).toHaveLength(0);
  });

  test('found items: replaced from a station logs use there; locked items go to supervisors', async () => {
    const item = L.items[0];
    const before = (await db.query(`select count(*)::int n from public.stock_events where location_id = $1 and event_type = 'usage'`, [L.station[32]])).rows[0].n;
    const findings = [
      { item: item.name, item_id: item.id, qty: 2, exp: '2026-12', replaced: true, from_location_id: L.station[32] },
      { item: 'Albuterol', exp: '2027-01', needs_supervisor: true },
      { item: 'Cravats', exp: '2027-01', replaced: true, from_location_id: L.station[32] },
    ];
    const sections = j([{ key: 'cab4', ok: false }, { key: 'cab6', ok: true }]);
    const r = await send(CREW, 'driver_int', vehicle('SO-62'), null, { findings, sections });
    expect(r.error).toBeUndefined();
    expect(r.value).toMatchObject({ findings: 3, used: 1 });
    const after = (await db.query(`select count(*)::int n from public.stock_events where location_id = $1 and event_type = 'usage'`, [L.station[32]])).rows[0].n;
    expect(after).toBe(before + 1);
    const b = await loadBoard();
    const f = b.findings.filter((x) => x.vehicle_id === vehicle('SO-62'));
    expect(f).toHaveLength(3);
    expect(f.find((x) => x.item === 'Albuterol')).toMatchObject({ needs_supervisor: true, replaced: false });
    expect(f.find((x) => x.item === item.name)).toMatchObject({ qty: 2, exp_month: '2026-12-01', from_name: expect.any(String) });
    expect(b.checks.find((c) => c.vehicle_id === vehicle('SO-62')).all_ok).toBe(false);
    // Replaced needs a place.
    expect((await send(CREW, 'driver_int', vehicle('SO-63'), null, { findings: [{ item: 'Tape', replaced: true }] })).error).toMatch(/where/);
  });
});

describe('supervisor and admin tools', () => {
  test('roster: only supervisors/admins add and edit; duplicates refused', async () => {
    expect((await call(db, fto, 'eom_save_vehicle', [null, 'SO-88', true, true, null])).error).toBeDefined();
    expect((await call(db, ANON, 'eom_save_kit', [null, 'MS999', null, false, true])).error).toBeDefined();
    const v = await call(db, sup, 'eom_save_vehicle', [null, ' so-88 ', true, true, null]);
    expect(v.error).toBeUndefined();
    expect((await call(db, sup, 'eom_save_vehicle', [null, 'SO-88', true, true, null])).error).toMatch(/already/);
    const k = await call(db, admin, 'eom_save_kit', [null, 'ms 214', L.station[21], true, true]);
    expect(k.error).toBeUndefined();
    // Out of service and inactive.
    expect((await call(db, sup, 'eom_save_vehicle', [v.value, 'SO-88', false, false, 'LOF'])).error).toBeUndefined();
    const pub = await loadBoard();
    expect(pub.vehicles.find((x) => x.label === 'SO-88')).toBeUndefined();
    expect(pub.kits.find((x) => x.label === 'MS214')).toMatchObject({ is_spare: true, home_location_id: L.station[21] });
    const staff = await loadBoard(sup);
    expect(staff.vehicles.find((x) => x.label === 'SO-88')).toMatchObject({ in_service: false, active: false, note: 'LOF' });
    // An inactive vehicle can't get new checks.
    expect((await send(CREW, 'driver_ext', v.value, null)).error).toBeDefined();
  });

  test('review, resolve, and admin delete', async () => {
    const month = board.current_month;
    expect((await call(db, fto, 'eom_set_review', [month, vehicle('SO-62'), null, true])).error).toBeDefined();
    expect((await call(db, sup, 'eom_set_review', [month, vehicle('SO-62'), null, true])).error).toBeUndefined();
    expect((await call(db, sup, 'eom_set_review', [month, vehicle('SO-62'), null, true])).error).toBeUndefined();
    let b = await loadBoard(sup);
    expect(b.reviews.filter((r) => r.vehicle_id === vehicle('SO-62'))).toHaveLength(1);
    expect(b.reviews[0].name).toBe('Sam Super');
    await call(db, sup, 'eom_set_review', [month, vehicle('SO-62'), null, false]);
    b = await loadBoard(sup);
    expect(b.reviews).toHaveLength(0);

    const alb = b.findings.find((f) => f.item === 'Albuterol');
    expect((await call(db, fto, 'eom_resolve_finding', [alb.id, true])).error).toBeDefined();
    expect((await call(db, sup, 'eom_resolve_finding', [alb.id, true])).error).toBeUndefined();
    b = await loadBoard(sup);
    expect(b.findings.find((f) => f.id === alb.id)).toMatchObject({ resolved_by_name: 'Sam Super' });

    const check = b.checks.find((c) => c.vehicle_id === vehicle('SO-62'));
    expect((await call(db, sup, 'eom_delete_check', [check.id])).error).toBeDefined();
    expect((await call(db, admin, 'eom_delete_check', [check.id])).error).toBeUndefined();
    b = await loadBoard(sup);
    expect(b.checks.find((c) => c.id === check.id)).toBeUndefined();
    expect(b.findings.filter((f) => f.vehicle_id === vehicle('SO-62'))).toHaveLength(0);
  });
});

describe('finding 13: EOM lists ambulances only', () => {
  test('a VPM SUV on the shared vehicle list is left off the EOM board; ambulances stay', async () => {
    const before = (await loadBoard()).vehicles.length;
    await db.query(`insert into public.eom_vehicles (organization_id, label, sort_order) values (public.default_org(), 'SO-20', 900)`);
    const suv = (await db.query(`select id from public.eom_vehicles where label = 'SO-20'`)).rows[0].id;
    await db.query(`insert into public.vpm_profiles (vehicle, info) values ($1, '{"type":"QRV"}')`, [suv]);
    const amb = (await db.query(`select id from public.eom_vehicles where label = 'SO-50'`)).rows[0].id;
    await db.query(`insert into public.vpm_profiles (vehicle, info) values ($1, '{"type":"Ambulance"}') on conflict (vehicle) do update set info = excluded.info`, [amb]);
    const labels = (await loadBoard()).vehicles.map((v) => v.label);
    expect(labels).not.toContain('SO-20');
    expect(labels).toContain('SO-50');
    expect(labels).toHaveLength(before);
  });
});

test('adding and deleting kit checks clear only the affected review', async () => {
  const k = kit('MS122'), v = vehicle('SO-60');
  const mark = (vehicleId, kitId) => call(db, sup, 'eom_set_review', [board.current_month, vehicleId, kitId, true]);
  await mark(v, null);
  await mark(null, k);
  const check = await send(CREW, 'oxygen_bag', v, k);
  expect(check.ok, check.error).toBe(true);
  const reviews = (await loadBoard(sup)).reviews;
  expect(reviews.some(r => r.vehicle_id === v)).toBe(true);
  expect(reviews.some(r => r.kit_id === k)).toBe(false);
  await mark(null,k);
  expect((await loadBoard(sup)).reviews.some(r => r.kit_id === k)).toBe(true);
  expect((await call(db, admin, 'eom_delete_check', [check.value.id])).ok).toBe(true);
  expect((await loadBoard(sup)).reviews.some(r => r.kit_id === k)).toBe(false);
});

test('every piece date is required even on recheck, Missing alerts supervisors without touching stock', async () => {
  const v = vehicle('SO-75'), k = kit('MS321');
  const docs = checkDates('driver_ext',v);
  const post = (piece,rawDates) => send(CREW,piece,v,k,{rawDates});
  expect((await post('driver_ext',[])).error).toMatch(/key dates/);
  const before = (await db.query('select count(*) from stock_events')).rows;
  for (const piece of ['driver_int','unitized','jump_bag']) {
    const dates = checkDates(piece,v);
    for (const def of dates.slice(docs.length)) {
      const without = dates.filter(d=>d.key !== def.key);
      expect((await post(piece,without)).error).toMatch(/expiration/);
      expect((await post(piece,[...without,{key:def.key,month:''}])).error).toMatch(/expiration/);
    }
  }
  const one = {key:'ob_kit',month:'2028-04'};
  const r = await post('driver_int',[...docs,one,{key:'ob_kit_2',present:false}]);
  expect(r.ok,r.error).toBe(true);
  expect(r.value.missing_dates).toBe(1);
  const b = await loadBoard(sup);
  expect(b.checks.find(c=>c.id===r.value.id).all_ok).toBe(false);
  expect(b.findings.find(f=>f.check_id===r.value.id)).toMatchObject({needs_supervisor:true,item:'Missing: OB kit 2'});
  expect((await post('driver_int',[one])).error).toMatch(/OB kit 2/);
  expect((await post('driver_int',[one,{key:'ob_kit_2',month:'2029-05'}])).ok).toBe(true);
  const saved = (await loadBoard(sup)).dates.filter(d=>d.vehicle_id===v && d.key.startsWith('ob_kit'));
  expect(saved.map(d=>d.value_month).sort()).toEqual(['2028-04-01','2029-05-01']);
  expect((await db.query('select count(*) from stock_events')).rows).toEqual(before);
});

test('missing documents belong to the truck even if a unitized check is sent first', async () => {
  const v = vehicle('SO-60'), k = kit('MS321');
  const result = await send(CREW, 'oxygen_bag', v, k, { dates: [{ key: 'registration', present: false }] });
  expect(result.ok, result.error).toBe(true);
  const row = (await loadBoard(sup)).findings.find(f=>f.check_id===result.value.id);
  expect(row).toMatchObject({vehicle_id:v,kit_id:null,needs_supervisor:true,item:'Missing: Registration'});
});
