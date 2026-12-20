// Owner request Dec 17, 2026: FTOs send counts/needs/notes for any station; supervisors
// review them (accept = saved as a count, dismiss = no change). Admin sets home station.
import { beforeAll, describe, expect, test } from 'vitest';
import { ANON, as, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, L, sup, admin, fto;
const j = (v) => JSON.stringify(v);
const onHand = async (loc, item) => (await db.query(
  `select coalesce(sum(case when event_type = 'count' then quantity end), 0)::int as n
   from public.stock_events where location_id = $1 and item_id = $2 and not is_void`, [loc, item])).rows[0].n;

beforeAll(async () => {
  db = await freshDb();
  L = await ids(db);
  sup = await makeUser(db, { badge: 'S1', name: 'Sam Super', role: 'supervisor' });
  admin = await makeUser(db, { badge: 'A1', name: 'Ada Admin', role: 'admin' });
  fto = await makeUser(db, { badge: 'F1', name: 'Fay FTO', role: 'fto' });
}, 60000);

describe('FTO reports', () => {
  test('an FTO sends a count and note for a station that is not theirs', async () => {
    const lines = [{ item_id: L.items[0].id, count: 7 }, { item_id: L.items[1].id, count: null }];
    const r = await call(db, fto, 'submit_fto_report', [L.station[41], j(lines), ' Closet door broken ', 'fto-1']);
    expect(r.error).toBeUndefined();
    expect(r.value.lines).toBe(1);
    const again = await call(db, fto, 'submit_fto_report', [L.station[41], j(lines), 'x', 'fto-1']);
    expect(again.value.duplicate).toBe(true);
    // Nothing changes stock yet.
    expect(await onHand(L.station[41], L.items[0].id)).toBe(0);
  });

  test('a note alone is fine; an empty report, the hub, or a repeated item is refused', async () => {
    expect((await call(db, fto, 'submit_fto_report', [L.station[32], '[]', 'Low on gloves', sid()])).error).toBeUndefined();
    expect((await call(db, fto, 'submit_fto_report', [L.station[32], '[]', '  ', sid()])).error).toBeDefined();
    expect((await call(db, fto, 'submit_fto_report', [L.hub, j([{ item_id: L.items[0].id, count: 1 }]), null, sid()])).error).toBeDefined();
    const dup = [{ item_id: L.items[0].id, count: 1 }, { item_id: L.items[0].id, need: 1 }];
    expect((await call(db, fto, 'submit_fto_report', [L.station[32], j(dup), null, sid()])).error).toBeDefined();
    expect((await call(db, fto, 'submit_fto_report', [L.station[32], j([{ item_id: L.items[0].id, count: 1.5 }]), null, sid()])).error).toBeDefined();
    // Counts only: a need is refused.
    expect((await call(db, fto, 'submit_fto_report', [L.station[32], j([{ item_id: L.items[0].id, need: 2 }]), null, sid()])).error).toBeDefined();
  });

  test('anon cannot send; the table is closed to direct reads', async () => {
    expect((await call(db, ANON, 'submit_fto_report', [L.station[32], '[]', 'hi', sid()])).error).toBeDefined();
    expect((await as(db, fto, 'select * from public.fto_reports')).error).toBeDefined();
    expect((await as(db, sup, 'select * from public.fto_reports')).error).toBeDefined();
  });

  test('only supervisors and admins list and review reports', async () => {
    expect((await call(db, fto, 'fto_reports_list', ['open'])).error).toBeDefined();
    const list = await as(db, sup, `select * from public.fto_reports_list('open')`);
    expect(list.error).toBeUndefined();
    expect(list.rows).toHaveLength(2);
    const first = list.rows.find((r) => r.note === 'Closet door broken');
    expect(first).toMatchObject({ submitted_by_name: 'Fay FTO', status: 'open' });
    expect(first.lines[0]).toMatchObject({ count: 7, item_name: L.items[0].name });
    expect(first.items_total).toBeGreaterThan(50);
    expect((await call(db, fto, 'review_fto_report', [first.id, 'accept', null])).error).toBeDefined();
  });

  test('accept saves the count under the supervisor, with the FTO named', async () => {
    const list = await as(db, sup, `select * from public.fto_reports_list('open')`);
    const rep = list.rows.find((r) => r.note === 'Closet door broken');
    const r = await call(db, sup, 'review_fto_report', [rep.id, 'accept', null]);
    expect(r.error).toBeUndefined();
    expect(await onHand(L.station[41], L.items[0].id)).toBe(7);
    const batch = (await db.query(`select note, actor_user_id from public.batches where client_submission_id = $1`, [`fto-report-${rep.id}`])).rows[0];
    expect(batch.note).toContain('FTO report from Fay FTO');
    expect(batch.actor_user_id).toBe(sup.userId);
    expect((await call(db, sup, 'review_fto_report', [rep.id, 'dismiss', null])).error).toBeDefined();
    const done = await as(db, sup, `select * from public.fto_reports_list('accepted')`);
    expect(done.rows[0]).toMatchObject({ reviewed_by_name: 'Sam Super', status: 'accepted' });
  });

  test('a note-only report can only be dismissed (marked read)', async () => {
    const rep = (await as(db, sup, `select * from public.fto_reports_list('open')`)).rows[0];
    expect((await call(db, sup, 'review_fto_report', [rep.id, 'accept', null])).error).toBeDefined();
    expect((await call(db, sup, 'review_fto_report', [rep.id, 'dismiss', 'Ordered'])).error).toBeUndefined();
    expect((await as(db, sup, `select * from public.fto_reports_list('open')`)).rows).toHaveLength(0);
  });
});

describe('home station', () => {
  test('personal count follows the signed-in reporter and home station, ignoring notes', async () => {
    const me = await makeUser(db, { badge: 'F2', role: 'fto' });
    const mine = () => call(db, me, 'my_home_count');
    expect((await call(db, ANON, 'my_home_count')).ok).toBe(false);
    expect((await mine()).value).toBeNull();
    const home = L.station[31];
    const assign = (id) => call(db, admin, 'admin_set_home_station', [me.userId, id]);
    expect((await assign(home)).ok).toBe(true);
    const count = j([{ item_id: L.items[0].id, count: 0 }]);
    const send = (who, loc, lines) => call(db, who, 'submit_fto_report', [loc, lines, 'Note', sid()]);
    const report = await send(me, home, count);
    expect(report.ok).toBe(true);
    const first = (await mine()).value;
    expect(first).toMatchObject({ counted: 1, submitted_at: expect.any(String), total: expect.any(Number) });
    expect((await send(fto, home, count)).ok).toBe(true);
    expect((await send(me, home, '[]')).ok).toBe(true);
    expect((await send(me, L.station[32], count)).ok).toBe(true);
    expect((await mine()).value).toEqual(first);
    expect((await assign(L.station[34])).ok).toBe(true);
    expect((await mine()).value).toBeNull();
  });

  test('admin sets and clears a home station; others cannot', async () => {
    expect((await call(db, sup, 'admin_set_home_station', [fto.userId, L.station[32]])).error).toBeDefined();
    expect((await call(db, admin, 'admin_set_home_station', [fto.userId, L.station[32]])).error).toBeUndefined();
    const home = async () => (await db.query('select home_location_id from public.app_users where id = $1', [fto.userId])).rows[0].home_location_id;
    expect(await home()).toBe(L.station[32]);
    const mine = await call(db, fto, 'stock_levels', [L.station[32]]);
    expect(mine.error).toBeUndefined();
    expect((await call(db, admin, 'admin_set_home_station', [fto.userId, null])).error).toBeUndefined();
    expect(await home()).toBeNull();
  });
});
