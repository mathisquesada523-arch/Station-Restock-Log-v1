import { beforeAll, expect, test } from 'vitest';
import { CREW, ANON, call, freshDb, makeUser, sid } from './harness.js';

let db, admin, sup, emt, emt2, fto, vehicles, units;
const good = {
  miles: 20000, hours: 1000, ewd: true, fuel: true, def: true, damage: false, radios: true, radio_ids: '324A, 324B',
  unitized: true, aed_pads: true, suction: true, lifting: true, glucose1: 95, glucose2: 240,
  o2_main: 2000, o2_jump: 1800, o2_stretcher: 1900, spares: true, meds: true, cabinet: true,
};
const send = (badge, vehicle, unit, answers = good, reason = null, why = null, id = sid('rig')) =>
  call(db, CREW, 'submit_rig_check', [badge, vehicle, unit, JSON.stringify(answers), reason, why, id, 'test device']);
const vid = (label) => vehicles.find((v) => v.label === label).id;
const info = async (label) => (await db.query(`select p.info from public.vpm_profiles p join public.eom_vehicles v on v.id = p.vehicle where v.label = $1`, [label])).rows[0]?.info;
const events = async (label, kind) => (await db.query(`select e.* from public.vpm_events e join public.eom_vehicles v on v.id = e.vehicle
  where v.label = $1 and e.kind = $2 order by e.entered`, [label, kind])).rows;

beforeAll(async () => {
  db = await freshDb();
  [admin, sup, fto] = await Promise.all([['admin', '72000'], ['supervisor', '72001'], ['fto', '72002']]
    .map(([role, badge]) => makeUser(db, { role, badge })));
  emt = await makeUser(db, { role: 'emt', badge: '72010', signIn: false });
  emt2 = await makeUser(db, { role: 'emt', badge: '72011', signIn: false });
  const form = await call(db, ANON, 'rig_check_form');
  expect(form.ok, form.error).toBe(true);
  vehicles = form.value.vehicles;
  units = form.value.units;
  expect(form.value.lists.unitized).toContain('AED');
  expect(form.value.lists.lifting).toContain('Stair chair');
}, 120000);

test('crew rig check saves, sets the current unit and sends the reading to VPM', async () => {
  const r = await send(emt.badge, vid('SO-50'), units[0]);
  expect(r.ok, r.error).toBe(true);
  expect(r.value.problems).toEqual([]);
  expect(r.value.reading).toBe(true);
  expect((await info('SO-50')).transfer.unit).toBe(units[0]);
  const [reading] = await events('SO-50', 'Reading');
  expect(Number(reading.details.miles)).toBe(20000);
  expect(reading.details.source).toBe('Rig check');
  // Retry with the same submission id is not saved twice.
  const again = await call(db, CREW, 'submit_rig_check', [emt.badge, vid('SO-50'), units[0], JSON.stringify(good), null, null, 'same-id-123', null]);
  const twice = await call(db, CREW, 'submit_rig_check', [emt.badge, vid('SO-50'), units[0], JSON.stringify(good), 'early', null, 'same-id-123', null]);
  expect(again.ok, again.error).toBe(false); // already checked this shift, no reason
  expect(twice.ok, twice.error).toBe(true);
  const thrice = await call(db, CREW, 'submit_rig_check', [emt.badge, vid('SO-50'), units[0], JSON.stringify(good), 'early', null, 'same-id-123', null]);
  expect(thrice.value.duplicate).toBe(true);
});

test('bad answers are refused and nothing is saved', async () => {
  const before = (await db.query('select count(*)::int n from public.rig_checks')).rows[0].n;
  const bad = [
    { ...good, miles: '' }, { ...good, hours: null }, { ...good, ewd: null }, { ...good, glucose1: 5000 },
    { ...good, o2_main: 3001 }, { ...good, radio_ids: ' ' },
    { ...good, meds: false }, { ...good, damage: true },
  ];
  for (const a of bad) expect((await send(emt2.badge, vid('SO-55'), units[5], a)).ok).toBe(false);
  expect((await send('99999', vid('SO-55'), units[5])).ok).toBe(false);
  expect((await send(emt2.badge, vid('SO-55'), 'MS999')).ok).toBe(false);
  expect((await db.query('select count(*)::int n from public.rig_checks')).rows[0].n).toBe(before);
});

test('No answers and damage go on the supervisor list; damage becomes a VPM damage report', async () => {
  const r = await send(emt2.badge, vid('SO-55'), units[5], {
    ...good, meds: false, expired: [{name:'Narcan', expiry:'2025-01'}], damage: true, damage_location: 'Rear', concerns: 'Back door sticks', missing: { meds: 'Narcan expired', damage: 'Dent on rear bumper' },
  });
  expect(r.ok, r.error).toBe(true);
  expect(r.value.problems).toEqual(['New damage: Rear - Dent on rear bumper', 'Medications in date: No. Narcan (01/2025)', 'Concern: Back door sticks']);
  const [damage] = await events('SO-55', 'Damage');
  expect(damage.details).toMatchObject({ description: 'Dent on rear bumper', location: 'Rear', stage: 'New', source: 'Rig check' });
  // Vehicle status is never changed by a rig check.
  expect((await info('SO-55')).status).toBeUndefined();
});

test('lower or huge readings are kept on the check but not sent to VPM', async () => {
  const r = await send('72020', vid('SO-50'), units[0]);
  expect(r.ok).toBe(false); // badge not on the roster
  const crew = await makeUser(db, { role: 'emt', badge: '72021', signIn: false });
  const low = await send(crew.badge, vid('SO-56'), units[6], { ...good, miles: 100 });
  expect(low.ok, low.error).toBe(true);
  const lower = await send(crew.badge, vid('SO-56'), units[6], { ...good, miles: 50 }, 'early');
  expect(lower.ok, lower.error).toBe(true);
  expect(lower.value.reading).toBe(false);
  expect(lower.value.problems.at(-1)).toBe('Readings not sent to VPM: mileage 50 is lower than the last reading (100)');
  expect((await events('SO-56', 'Reading')).length).toBe(1);

  // Finding 14: the crew checked the gauge and ticked "I checked": the reading is sent and counts.
  const confirmed = await send(crew.badge, vid('SO-56'), units[6], { ...good, miles: 60, reading_confirmed: true }, 'early');
  expect(confirmed.ok, confirmed.error).toBe(true);
  expect(confirmed.value.reading).toBe(true);
  expect(confirmed.value.problems.at(-1)).toBe('Crew checked and confirmed (sent to VPM): mileage 60 is lower than the last reading (100)');
  const sentReadings = await events('SO-56', 'Reading');
  expect(sentReadings.length).toBe(2);
  expect(sentReadings.at(-1).details.note).toMatch(/^Crew checked and confirmed at rig check: mileage 60/);
});

test('a glucometer control outside its range is saved and flagged (finding 3)', async () => {
  const crew = await makeUser(db, { role: 'emt', badge: '72022', signIn: false });
  const r = await send(crew.badge, vid('SO-57'), units[7], { ...good, glucose1: 80, glucose2: 270 });
  expect(r.ok, r.error).toBe(true);
  expect(r.value.problems).toEqual(['Glucometer control 1 out of range','Glucometer control 2 out of range']);
  const saved = await db.query('select problems from rig_checks where id=$1',[r.value.id]);
  expect(saved.rows[0].problems).toEqual([
    'Glucometer control 1 out of range: 80 (should be 87 to 109)',
    'Glucometer control 2 out of range: 270 (should be 215 to 269)',
  ]);
});

test('a unit moves to the new vehicle and off the old one; switching needs a reason', async () => {
  const crew = await makeUser(db, { role: 'emt', badge: '72030', signIn: false });
  expect((await send(crew.badge, vid('SO-60'), units[10])).ok).toBe(true);
  expect((await info('SO-60')).transfer.unit).toBe(units[10]);
  const conflicts = await call(db, CREW, 'rig_check_conflicts', [crew.badge, vid('SO-61'), units[10]]);
  expect(conflicts.value[0]).toMatchObject({ vehicle: 'SO-60', unit: units[10], same: 'unit' });
  expect((await send(crew.badge, vid('SO-61'), units[10], good, 'switch')).ok).toBe(false);
  const r = await send(crew.badge, vid('SO-61'), units[10], good, 'switch', 'Broke down');
  expect(r.ok, r.error).toBe(true);
  expect(r.value.problems).toContain(`Crew moved off SO-60 (${units[10]}): Broke down`);
  expect((await info('SO-61')).transfer.unit).toBe(units[10]);
  expect((await info('SO-60')).transfer.unit).toBeUndefined();
  expect((await events('SO-60', 'Transfer')).length).toBe(2);
});

test('supervisors list, review and reassign; crews and FTOs cannot', async () => {
  const day = (await db.query(`select (public._rig_shift() at time zone 'America/New_York')::date d,
    extract(hour from public._rig_shift() at time zone 'America/New_York') = 19 n`)).rows[0];
  for (const who of [ANON, fto]) expect((await call(db, who, 'rig_checks_list', [day.d, day.n])).ok).toBe(false);
  const list = await call(db, sup, 'rig_checks_list', [day.d, day.n]);
  expect(list.ok, list.error).toBe(true);
  const check = list.value.checks.find((c) => c.vehicle === 'SO-55');
  expect(check.name).toBeTruthy();
  expect((await call(db, fto, 'rig_check_review', [check.id, true])).ok).toBe(false);
  expect((await call(db, sup, 'rig_check_review', [check.id, true])).ok).toBe(true);
  const first = list.value.checks.find((c) => c.vehicle === 'SO-50' && c.reading);
  const moved = await call(db, sup, 'rig_check_reassign', [first.id, vid('SO-70'), units[0]]);
  expect(moved.ok, moved.error).toBe(true);
  expect((await info('SO-70')).transfer.unit).toBe(units[0]);
  expect((await events('SO-70', 'Reading')).length).toBe(1);
  const after = (await call(db, sup, 'rig_checks_list', [day.d, day.n])).value.checks;
  expect(after.find((c) => c.id === check.id).reviewed_by).toBeTruthy();
  expect(after.find((c) => c.id === first.id)).toMatchObject({ vehicle: 'SO-70' });
  expect(after.find((c) => c.id === first.id).changes[0].from).toBe('SO-50 · ' + units[0]);
});

test('admins edit the lists; supervisors cannot', async () => {
  expect((await call(db, sup, 'rig_set_list', ['lifting', JSON.stringify(['Stretcher'])])).ok).toBe(false);
  expect((await call(db, admin, 'rig_set_list', ['lifting', JSON.stringify([])])).ok).toBe(false);
  const r = await call(db, admin, 'rig_set_list', ['lifting', JSON.stringify(['Stretcher', ' Stair chair '])]);
  expect(r.ok, r.error).toBe(true);
  expect((await call(db, ANON, 'rig_check_form')).value.lists.lifting).toEqual(['Stretcher', 'Stair chair']);
});

test('gas vehicles skip DEF; vehicles without an hour meter skip engine hours', async () => {
  const v = (await call(db, sup, 'vpm_board', [null, null])).value.vehicles.find((x) => x.label === 'SO-80');
  const saved = await call(db, admin, 'vpm_save', [JSON.stringify([{ id: v.id, rev: v.rev, kind: 'Profile',
    data: { label: 'SO-80', basis: 'miles', interval: 5000, warning: 500, meter: false, fuel: 'Gas' } }])]);
  expect(saved.ok, saved.error).toBe(true);
  const bad = await call(db, admin, 'vpm_save', [JSON.stringify([{ id: v.id, rev: v.rev + 1, kind: 'Profile',
    data: { label: 'SO-80', basis: 'miles', interval: 5000, warning: 500, fuel: 'Petrol' } }])]);
  expect(bad.ok).toBe(false);
  const crew = await makeUser(db, { role: 'emt', badge: '72040', signIn: false });
  const { def, hours, ...rest } = good;
  void def; void hours;
  const r = await send(crew.badge, vid('SO-80'), units[12], rest);
  expect(r.ok, r.error).toBe(true);
});

test('SUVs and QRVs get the short form: equipment list, jump bag PSI, medications', async () => {
  expect((await call(db, ANON, 'rig_check_form')).value.lists.suv).toContain('CCP Bag');
  const v = (await call(db, sup, 'vpm_board', [null, null])).value.vehicles.find((x) => x.label === 'SO-81');
  const saved = await call(db, admin, 'vpm_save', [JSON.stringify([{ id: v.id, rev: v.rev, kind: 'Profile',
    data: { label: 'SO-81', type: 'QRV', basis: 'miles', interval: 5000, warning: 500, meter: false, fuel: 'Diesel' } }])]);
  expect(saved.ok, saved.error).toBe(true);
  const crew = await makeUser(db, { role: 'emt', badge: '72050', signIn: false });
  const suv = { miles: 30000, ewd: true, fuel: true, damage: false, equipment: true, o2_jump: 1500, meds: true };
  for (const a of [{ ...suv, equipment: null }, { ...suv, o2_jump: null }, { ...suv, meds: null }, { ...suv, equipment: false }]) {
    expect((await send(crew.badge, vid('SO-81'), units[14], a)).ok).toBe(false);
  }
  // SUVs take supervisor / FTO units, not the ambulance MS kits; ambulances the other way round.
  const lists = (await call(db, ANON, 'rig_check_form')).value.lists;
  expect(lists.sup_units).toContain('MS901');
  expect(lists.fto_units).toEqual(['MS110', 'MS210', 'MS310', 'MS410']);
  expect(units).not.toContain('MS101'); // not an EOM unit
  expect((await send(crew.badge, vid('SO-81'), units[14], suv)).ok).toBe(false);
  expect((await send(crew.badge, vid('SO-56'), 'MS101', good)).ok).toBe(false);
  const r = await send(crew.badge, vid('SO-81'), 'ms210', { ...suv, equipment: false, missing: { equipment: 'CCP Bag' } });
  expect(r.ok, r.error).toBe(true);
  expect(r.value.problems).toEqual(['All equipment accounted for: No. CCP Bag']);
  const row = (await db.query('select answers from public.rig_checks where id = $1', [r.value.id])).rows[0].answers;
  expect(row.form).toBe('suv');
  expect(row.radio_ids).toBeUndefined();
  expect(row.glucose1).toBeUndefined();
  expect(Number(row.o2_jump)).toBe(1500);
  expect((await info('SO-81')).transfer.unit).toBe('MS210');
  // Ambulance answers on an SUV are not stored.
  expect(row.cabinet).toBeUndefined();
  expect(row.def).toBeUndefined(); // diesel QRV: no DEF question
  expect((await call(db, admin, 'rig_set_list', ['suv', JSON.stringify(['AED'])])).ok).toBe(true);
  expect((await call(db, admin, 'rig_set_list', ['fto_units', JSON.stringify([' ms510 ', 'MS110'])])).ok).toBe(true);
  expect((await call(db, ANON, 'rig_check_form')).value.lists.fto_units).toEqual(['MS510', 'MS110']);
  // Supervisors can reassign to an SUV unit.
  expect((await call(db, sup, 'rig_check_reassign', [r.value.id, vid('SO-81'), 'MS101'])).ok).toBe(true);
});

test('damage and follow-ups travel with a corrected check, restricted to compatible vehicles and units', async () => {
  const [d] = await events('SO-55', 'Damage');
  const id = d.details.rig;
  expect(id).toBeTruthy();
  await db.query("insert into vpm_events(vehicle,actor,author,kind,details) select vehicle,actor,author,'Damage update',jsonb_build_object('damage',id) from vpm_events where id=$1", [d.id]);
  const move = (label, unit) => call(db, sup, 'rig_check_reassign', [id, vid(label), unit]);
  expect((await move('SO-81','MS101')).error).toMatch(/different checklist/);
  expect((await move('SO-72','MS101')).ok).toBe(false);
  expect((await move('SO-72',units[5])).ok).toBe(true);
  expect(await events('SO-55','Damage')).toHaveLength(0);
  expect((await events('SO-72','Damage'))[0].id).toBe(d.id);
  expect((await events('SO-72','Damage update'))[0].details.damage).toBe(d.id);
});

test('low oxygen saves with distinct portable and main thresholds', async () => {
  const crew = await makeUser(db, { role:'emt', badge:'72888', signIn:false });
  const submit = a => send(crew.badge, vid('SO-50'), units[0], {...good,...a}, 'early');
  for (const a of [{damage:true,missing:{damage:'Dent'}}, {meds:false,expired:[{name:'Aspirin',expiry:'2024-13'}]}]) {
    expect((await submit(a)).ok).toBe(false);
  }
  const r = await submit({o2_main:500, o2_jump:500, o2_stretcher:700});
  expect(r.ok,r.error).toBe(true);
  expect(r.value.problems).toEqual(expect.arrayContaining(['Low oxygen: Main O2 PSI = 500',
    'Replace oxygen: Jump bag portable O2 PSI = 500','Low oxygen: Stretcher portable O2 PSI = 700']));
  const next = await submit({o2_main:499, o2_jump:701, o2_stretcher:0});
  expect(next.value.problems.filter(p=>p.includes('oxygen:'))).toEqual([
    'Replace oxygen: Main O2 PSI = 499','Replace oxygen: Stretcher portable O2 PSI = 0']);
});
