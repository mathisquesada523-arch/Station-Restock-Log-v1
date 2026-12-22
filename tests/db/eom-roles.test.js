import { checkDates } from './eom-fixture.js';
// EOM by role (owner, Dec 19, 2026): EMT (badge only, no sign-in), FTO, Supervisor, Director, Admin.
// Complements eom.test.js with the edge cases each role can hit.
import { beforeAll, describe, expect, test } from 'vitest';
import { CREW, ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, emtBadge, fto, sup, director, admin, board;
const j = (v) => JSON.stringify(v);
const ok = j([{ key: 'main', ok: true }]);
const loadBoard = async (who = ANON, month = null) => (await call(db, who, 'eom_board', [month])).value;
const vehicle = (label) => board.vehicles.find((v) => v.label === label).id;
const kit = (label) => board.kits.find((k) => k.label === label).id;
const send = (who, piece, v, k, extra = {}) => call(db, who, 'submit_eom_check', [
  extra.badge ?? emtBadge, piece, v, k, extra.sections ?? ok, j(extra.findings ?? []), j(checkDates(piece, v, extra)),
  extra.note ?? null, extra.sid ?? sid(), extra.device ?? null,
]);
const count = async (sql, params = []) => (await db.query(sql, params)).rows[0].n;
const usageAt = (loc) => count(`select count(*)::int n from public.stock_events where location_id = $1 and event_type = 'usage'`, [loc]);

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  emtBadge = '70200';
  await makeUser(db, { badge: emtBadge, name: 'Emma EMT', role: 'emt', signIn: false });
  await makeUser(db, { badge: '70201', name: 'Gone Person', role: 'emt', signIn: false });
  await db.query(`update public.app_users set active = false where badge = '70201'`);
  fto = await makeUser(db, { badge: '70210', name: 'Finn FTO', role: 'fto' });
  sup = await makeUser(db, { badge: '70220', name: 'Sue Super', role: 'supervisor' });
  director = await makeUser(db, { badge: '70230', name: 'Dee Director', role: 'director' });
  admin = await makeUser(db, { badge: '70240', name: 'Al Admin', role: 'admin' });
  board = await loadBoard();
}, 60000);

describe('EMT (badge, no sign-in)', () => {
  test('every piece can be sent for an active vehicle or kit', async () => {
    for (const p of ['oxygen_bag', 'jump_bag']) expect((await send(CREW, p, null, kit('MS111'))).error).toBeUndefined();
    for (const p of ['driver_ext', 'driver_int', 'passenger_ext', 'passenger_int']) {
      expect((await send(CREW, p, vehicle('SO-50'), null)).error).toBeUndefined();
    }
    const b = await loadBoard();
    expect(b.checks.filter((c) => c.vehicle_id === vehicle('SO-50'))).toHaveLength(4);
    expect(b.checks.filter((c) => c.kit_id === kit('MS111'))).toHaveLength(2);
  });

  test('all 17 key dates in one go (kit piece with its truck) are saved', async () => {
    const dates = [
      { key: 'registration', month: '2027-06' }, { key: 'inspection', month: '2027-01' },
      { key: 'insurance_card', present: false }, { key: 'ob_kit', month: '2026-12' }, { key: 'ob_kit_2', month: '2027-03' },
      ...['narcan', 'narcan_2', 'epi_adult', 'epi_pedi', 'albuterol', 'glucose_1', 'glucose_2', 'aspirin',
        'leave_behind', 'aed_pads_1', 'aed_pads_2', 'aed_pads_3']
        .map((key) => ({ key, month: '2027-02' })),
    ];
    const r = await send(CREW, 'jump_bag', vehicle('SO-51'), kit('MS121'), { dates });
    expect(r.error).toBeUndefined();
    expect(r.value.dates).toBe(17);
    const b = await loadBoard();
    expect(b.dates.filter((d) => d.vehicle_id === vehicle('SO-51'))).toHaveLength(5);
    expect(b.dates.filter((d) => d.kit_id === kit('MS121'))).toHaveLength(12);
    expect(b.dates.find((d) => d.key === 'insurance_card' && d.vehicle_id === vehicle('SO-51')).value_bool).toBe(false);
  });

  test('badge with spaces is trimmed; inactive or unknown badge is refused', async () => {
    expect((await send(CREW, 'oxygen_bag', null, kit('MS122'), { badge: '  70200 ' })).error).toBeUndefined();
    expect((await send(CREW, 'oxygen_bag', null, kit('MS122'), { badge: '70201' })).error).toMatch(/not on the active roster/);
    expect((await send(CREW, 'oxygen_bag', null, kit('MS122'), { badge: '' })).error).toMatch(/not on the active roster/);
  });

  test('names, notes, sections and who resolved stay hidden from the public board', async () => {
    await send(CREW, 'driver_int', vehicle('SO-52'), null, {
      note: 'private note', sections: j([{ key: 'interior', ok: false }]),
      findings: [{ item: 'Epi Pen', needs_supervisor: true }],
    });
    const f = (await loadBoard(sup)).findings.find((x) => x.item === 'Epi Pen');
    await call(db, sup, 'eom_resolve_finding', [f.id, true]);
    const pub = await loadBoard();
    const c = pub.checks.find((x) => x.vehicle_id === vehicle('SO-52'));
    expect(c).toMatchObject({ name: null, note: null, sections: null, all_ok: false });
    expect(pub.findings.find((x) => x.id === f.id)).toMatchObject({ resolved_by_name: null, resolved_at: expect.any(String) });
    expect(pub.staff).toBe(false);
  });

  test('cannot use any supervisor or admin function, nor read the tables', async () => {
    const c = (await loadBoard(sup)).checks[0];
    expect((await call(db, ANON, 'eom_save_vehicle', [null, 'SO-99', true, true, null])).error).toBeDefined();
    expect((await call(db, ANON, 'eom_save_kit', [null, 'MS999', null, false, true])).error).toBeDefined();
    expect((await call(db, ANON, 'eom_set_review', [board.month, vehicle('SO-50'), null, true])).error).toBeDefined();
    expect((await call(db, ANON, 'eom_resolve_finding', [c.id, true])).error).toBeDefined();
    expect((await call(db, ANON, 'eom_delete_check', [c.id])).error).toBeDefined();
    expect((await call(db, ANON, '_eom_month', [null])).error).toBeDefined();
    expect((await as(db, ANON, `insert into public.eom_checks (month) values (current_date)`)).error).toBeDefined();
  });

  test('found items: bad quantity, bad expiry, missing name are refused and nothing is half-saved', async () => {
    const item = L.items[1];
    const before = await usageAt(L.station[21]);
    const checksBefore = (await loadBoard()).checks.length;
    for (const findings of [
      [{ item: 'Tape', qty: 0 }], [{ item: 'Tape', qty: 51 }], [{ item: 'Tape', exp: '13/27' }], [{ item: '' }],
      // First line is fine and takes stock; the second is bad: the first must roll back too.
      [{ item: item.name, item_id: item.id, replaced: true, from_location_id: L.station[21] }, { item: 'Tape', exp: '2027-13' }],
    ]) {
      expect((await send(CREW, 'driver_int', vehicle('SO-53'), null, { findings })).error).toBeDefined();
    }
    expect(await usageAt(L.station[21])).toBe(before);
    expect((await loadBoard()).checks.length).toBe(checksBefore);
  });

  test('"Needs a supervisor" wins over "Replaced": no stock taken', async () => {
    const item = L.items[2];
    const before = await usageAt(L.station[22]);
    const r = await send(CREW, 'driver_int', vehicle('SO-54'), null, {
      findings: [{ item: item.name, item_id: item.id, replaced: true, from_location_id: L.station[22], needs_supervisor: true }],
    });
    expect(r.value).toMatchObject({ findings: 1, used: 0 });
    expect(await usageAt(L.station[22])).toBe(before);
    const f = (await loadBoard()).findings.find((x) => x.vehicle_id === vehicle('SO-54'));
    expect(f).toMatchObject({ replaced: false, needs_supervisor: true, from_location_id: null });
  });

  test('replaced with a typed name (not from Supplies) is noted but takes no stock', async () => {
    const before = await usageAt(L.station[22]);
    const r = await send(CREW, 'driver_int', vehicle('SO-55'), null, {
      findings: [{ item: 'Some odd thing', replaced: true, from_location_id: L.station[22] }],
    });
    expect(r.value).toMatchObject({ findings: 1, used: 0 });
    expect(await usageAt(L.station[22])).toBe(before);
  });

  test('replacement stock: refused from Freehold (hub), hub-only items and empty tanks, like the crew log', async () => {
    const item = L.items[3];
    const hubOnly = (await db.query(`update public.items set hub_only = true where id = (
      select id from public.items where active and not hub_only and empty_of is null and supply_location_id is null
      order by sort_order desc limit 1) returning id, name`)).rows[0];
    const empty = (await db.query(`select id, name from public.items where empty_of is not null and active limit 1`)).rows[0];
    expect((await send(CREW, 'driver_int', vehicle('SO-56'), null, {
      findings: [{ item: item.name, item_id: item.id, replaced: true, from_location_id: L.hub }] })).error).toMatch(/station/i);
    expect((await send(CREW, 'driver_int', vehicle('SO-56'), null, {
      findings: [{ item: hubOnly.name, item_id: hubOnly.id, replaced: true, from_location_id: L.station[22] }] })).error).toBeDefined();
    if (empty) {
      expect((await send(CREW, 'driver_int', vehicle('SO-56'), null, {
        findings: [{ item: empty.name, item_id: empty.id, replaced: true, from_location_id: L.station[22] }] })).error).toBeDefined();
    }
    await db.query(`update public.items set hub_only = false where id = $1`, [hubOnly.id]);
  });

  test('a full oxygen tank used as a replacement leaves an empty at that station (same as a crew log)', async () => {
    const full = (await db.query(`select f.id, f.name, e.id as empty_id from public.items f
      join public.items e on e.empty_of = f.id where f.active limit 1`)).rows[0];
    if (!full) return;
    const empties = () => count(`select coalesce(sum(quantity), 0)::int n from public.stock_events
      where item_id = $1 and location_id = $2 and not is_void`, [full.empty_id, L.station[23]]);
    const before = await empties();
    const r = await send(CREW, 'passenger_int', vehicle('SO-57'), null, {
      findings: [{ item: full.name, item_id: full.id, replaced: true, from_location_id: L.station[23] }] });
    expect(r.error).toBeUndefined();
    expect(await empties()).toBe(before + 1);
  });

  test('out-of-service (but listed) trucks can still be checked; removed ones cannot', async () => {
    const v = await call(db, sup, 'eom_save_vehicle', [vehicle('SO-58'), 'SO-58', false, true, 'In the shop']);
    expect(v.error).toBeUndefined();
    expect((await send(CREW, 'driver_ext', vehicle('SO-58'), null)).error).toBeUndefined();
    const k = await call(db, sup, 'eom_save_kit', [kit('MS123'), 'MS123', null, false, false]);
    expect(k.error).toBeUndefined();
    expect((await send(CREW, 'oxygen_bag', null, kit('MS123'))).error).toMatch(/not on the list/);
    expect((await loadBoard()).kits.find((x) => x.label === 'MS123')).toBeUndefined();
    await call(db, sup, 'eom_save_kit', [kit('MS123'), 'MS123', null, false, true]);
  });

  test('rate limit: 60 checks per badge per hour', async () => {
    await db.query(`insert into public.submission_guard (fn, badge) select 'submit_eom', '70200' from generate_series(1, 60)`);
    expect((await send(CREW, 'oxygen_bag', null, kit('MS211'))).error).toMatch(/Too many checks/);
    // Crew supply logging uses its own counter.
    await db.query(`delete from public.submission_guard where fn = 'submit_eom' and badge = '70200'`);
    expect((await send(CREW, 'oxygen_bag', null, kit('MS211'))).error).toBeUndefined();
  });

  test('another month is empty and older months stay readable', async () => {
    const next = await loadBoard(ANON, '2099-01-15');
    expect(next.month).toBe('2099-01-01');
    expect(next.checks).toHaveLength(0);
    // Dates carry forward: latest value up to that month.
    expect(next.dates.find((d) => d.key === 'narcan' && d.kit_id === kit('MS121'))).toMatchObject({ this_month: false });
    const old = await loadBoard(ANON, '2000-01-01');
    expect(old.dates).toHaveLength(0);
  });
});

describe('FTO', () => {
  test('signed in, an FTO can still send a check with their badge', async () => {
    const r = await send(fto, 'oxygen_bag', null, kit('MS213'), { badge: '70210' });
    expect(r.error).toBeUndefined();
    expect(r.value.name).toBe('Finn FTO');
  });

  test('sees the public board (no names) and cannot run supervisor tools', async () => {
    const b = await loadBoard(fto);
    expect(b.staff).toBe(false);
    const any = b.checks[0];
    expect(any.name).toBeNull();
    expect((await call(db, fto, 'eom_save_vehicle', [null, 'SO-98', true, true, null])).error).toMatch(/access/i);
    expect((await call(db, fto, 'eom_save_kit', [null, 'MS998', null, false, true])).error).toMatch(/access/i);
    expect((await call(db, fto, 'eom_set_review', [b.month, vehicle('SO-50'), null, true])).error).toMatch(/access/i);
    const f = (await loadBoard(sup)).findings[0];
    expect((await call(db, fto, 'eom_resolve_finding', [f.id, true])).error).toMatch(/access/i);
    expect((await call(db, fto, 'eom_delete_check', [any.id])).error).toMatch(/access/i);
  });
});

describe('Director', () => {
  test('reads names and notes, cannot change anything', async () => {
    const b = await loadBoard(director);
    expect(b.staff).toBe(true);
    expect(b.checks.find((c) => c.vehicle_id === vehicle('SO-52')).name).toBe('Emma EMT');
    expect((await call(db, director, 'eom_save_vehicle', [null, 'SO-97', true, true, null])).error).toBeDefined();
    expect((await call(db, director, 'eom_set_review', [b.month, vehicle('SO-50'), null, true])).error).toBeDefined();
    expect((await call(db, director, 'eom_delete_check', [b.checks[0].id])).error).toBeDefined();
  });
});

describe('Supervisor', () => {
  test('sees names, notes and sections; sees inactive vehicles and kits', async () => {
    await call(db, sup, 'eom_save_vehicle', [vehicle('SO-59'), 'SO-59', true, false, null]);
    const b = await loadBoard(sup);
    expect(b.staff).toBe(true);
    expect(b.checks.find((c) => c.vehicle_id === vehicle('SO-52'))).toMatchObject({ name: 'Emma EMT', note: 'private note',
      sections: [{ key: 'interior', ok: false }] });
    expect(b.vehicles.find((v) => v.label === 'SO-59')).toMatchObject({ active: false });
    await call(db, sup, 'eom_save_vehicle', [vehicle('SO-59'), 'SO-59', true, true, null]);
  });

  test('roster edits: rename, clean-up of typed labels, duplicates and bad input refused', async () => {
    const add = await call(db, sup, 'eom_save_vehicle', [null, '  so-92  ', true, true, '  ']);
    expect(add.error).toBeUndefined();
    let b = await loadBoard(sup);
    expect(b.vehicles.find((v) => v.id === add.value)).toMatchObject({ label: 'SO-92', note: null });
    expect((await call(db, sup, 'eom_save_vehicle', [add.value, 'so-50', true, true, null])).error).toMatch(/already/);
    expect((await call(db, sup, 'eom_save_vehicle', [null, '', true, true, null])).error).toMatch(/vehicle number/);
    expect((await call(db, sup, 'eom_save_vehicle', [null, 'X'.repeat(31), true, true, null])).error).toBeDefined();
    expect((await call(db, sup, 'eom_save_vehicle', ['00000000-0000-0000-0000-000000000000', 'SO-93', true, true, null])).error).toMatch(/not found/);
    const k = await call(db, sup, 'eom_save_kit', [null, 'ms  431', L.station[43] ?? L.station[42], false, true]);
    expect(k.error).toBeUndefined();
    b = await loadBoard(sup);
    expect(b.kits.find((x) => x.id === k.value).label).toBe('MS431');
    expect((await call(db, sup, 'eom_save_kit', [null, 'MS431', null, false, true])).error).toMatch(/already/);
    expect((await call(db, sup, 'eom_save_kit', [null, 'Event 9', '00000000-0000-0000-0000-000000000000', false, true])).error).toMatch(/station/);
    // Renaming keeps the checks attached.
    expect((await call(db, sup, 'eom_save_kit', [kit('MS111'), 'MS111', L.station[11] ?? null, false, true])).error).toBeUndefined();
    expect((await loadBoard(sup)).checks.filter((c) => c.kit_id === kit('MS111')).length).toBeGreaterThan(0);
  });

  test('Mark reviewed: once per truck per month, can be undone, needs exactly one target', async () => {
    const m = board.month;
    expect((await call(db, sup, 'eom_set_review', [m, vehicle('SO-50'), null, true])).error).toBeUndefined();
    expect((await call(db, sup, 'eom_set_review', [m, null, kit('MS111'), true])).error).toBeUndefined();
    expect((await call(db, sup, 'eom_set_review', [m, vehicle('SO-50'), kit('MS111'), true])).error).toMatch(/one/);
    expect((await call(db, sup, 'eom_set_review', [m, null, null, true])).error).toMatch(/one/);
    let b = await loadBoard(sup);
    expect(b.reviews).toHaveLength(2);
    expect(b.reviews.every((r) => r.name === 'Sue Super')).toBe(true);
    // A past month is its own review.
    expect((await call(db, sup, 'eom_set_review', ['2026-11-01', vehicle('SO-50'), null, true])).error).toBeUndefined();
    expect((await loadBoard(sup, '2026-11-01')).reviews).toHaveLength(1);
    await call(db, sup, 'eom_set_review', [m, null, kit('MS111'), false]);
    b = await loadBoard(sup);
    expect(b.reviews).toHaveLength(1);
    expect((await loadBoard()).reviews[0].name).toBeNull();
  });

  test('Supervisor items: resolve and reopen', async () => {
    const f = (await loadBoard(sup)).findings.find((x) => x.needs_supervisor);
    expect((await call(db, sup, 'eom_resolve_finding', [f.id, false])).error).toBeUndefined();
    expect((await loadBoard(sup)).findings.find((x) => x.id === f.id)).toMatchObject({ resolved_at: null, resolved_by_name: null });
    expect((await call(db, sup, 'eom_resolve_finding', [f.id, true])).error).toBeUndefined();
    expect((await call(db, sup, 'eom_resolve_finding', ['00000000-0000-0000-0000-000000000000', true])).error).toMatch(/not found/);
  });

  test('cannot delete a check', async () => {
    const c = (await loadBoard(sup)).checks[0];
    expect((await call(db, sup, 'eom_delete_check', [c.id])).error).toMatch(/access/i);
  });
});

describe('Admin', () => {
  test('does everything a supervisor does', async () => {
    expect((await call(db, admin, 'eom_save_vehicle', [null, 'SO-94', true, true, null])).error).toBeUndefined();
    expect((await call(db, admin, 'eom_set_review', [board.month, vehicle('SO-51'), null, true])).error).toBeUndefined();
  });

  test('deletes a check: its found items go, its stock use stays (reverse in Activity)', async () => {
    const item = L.items[4];
    const r = await send(CREW, 'driver_int', vehicle('SO-60'), null, {
      findings: [{ item: item.name, item_id: item.id, qty: 3, replaced: true, from_location_id: L.station[31] }] });
    expect(r.value.used).toBe(1);
    const batch = (await db.query(`select batch_id from public.eom_findings where check_id = $1`, [r.value.id])).rows[0].batch_id;
    expect((await call(db, admin, 'eom_delete_check', [r.value.id])).error).toBeUndefined();
    const b = await loadBoard(admin);
    expect(b.checks.find((c) => c.id === r.value.id)).toBeUndefined();
    expect(b.findings.find((f) => f.check_id === r.value.id)).toBeUndefined();
    expect(await count(`select count(*)::int n from public.stock_events where batch_id = $1 and not is_void`, [batch])).toBe(1);
    expect((await call(db, admin, 'eom_delete_check', [r.value.id])).error).toMatch(/not found/);
    // Dates typed in that check stay (they are the truck's, not the check's).
  });

  test('a replacement can be reversed in Activity like any crew use', async () => {
    const item = L.items[5];
    const r = await send(CREW, 'driver_int', vehicle('SO-61'), null, {
      findings: [{ item: item.name, item_id: item.id, qty: 1, replaced: true, from_location_id: L.station[31] }] });
    const ev = (await db.query(`select e.id from public.stock_events e join public.eom_findings f on f.batch_id = e.batch_id
      where f.check_id = $1 and e.event_type = 'usage'`, [r.value.id])).rows[0];
    const v = await call(db, admin, 'void_event', [ev.id, 'EOM test']);
    expect(v.error).toBeUndefined();
  });
});
