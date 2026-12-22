import { beforeAll, expect, test } from 'vitest';
import { ANON, call, freshDb, ids, makeUser, sid } from './harness.js';

let db, station, a, b, sup, fto;
beforeAll(async () => {
  db = await freshDb();
  const setup = await ids(db);
  station = setup.station[31];
  [a, b] = setup.items;
  sup = await makeUser(db, { badge: 'S1', name: 'Sam', role: 'supervisor' });
  fto = await makeUser(db, { badge: 'F1', name: 'Fay', role: 'fto' });
}, 60000);

const snapshot = async (user) => (await call(db, user, 'count_snapshot', [station, user === fto])).value;
const save = (user, item, versions, request = sid()) => call(db, user, 'save_checked_count',
  [station, user === fto, JSON.stringify([{ item_id: item.id, count: 7 }]), JSON.stringify(versions), request, null]);

test('a changed item blocks either form, including an identical later count, without blocking unrelated items', async () => {
  const before = await snapshot(sup);
  const report = await snapshot(fto);
  const request = sid();
  expect((await save(sup, a, before.versions, request)).value.status).toBe('ok');
  expect((await save(sup, a, before.versions, request)).value.duplicate).toBe(true);
  expect((await save(sup, a, before.versions)).value.items).toEqual([a.id]);
  expect((await save(fto, a, report.versions)).value.items).toEqual([a.id]);
  expect((await save(sup, b, before.versions)).value.status).toBe('ok');
  const current = await snapshot(sup);
  const sent = await save(fto, a, current.versions);
  expect(sent.value.id).toBeTruthy();
  expect((await call(db, sup, 'stale_report_ids')).value).toEqual([]);
  await save(sup, a, current.versions);
  expect((await call(db, sup, 'stale_report_ids')).value).toContain(sent.value.id);
  expect((await call(db, sup, 'review_fto_report', [sent.value.id, 'accept', null])).error).toMatch(/Stock changed/);
});

test('crew cannot read count snapshots and FTO cannot save stock or review reports', async () => {
  expect((await call(db, ANON, 'count_snapshot', [station, true])).error).toBeTruthy();
  expect((await call(db, fto, 'count_snapshot', [station, false])).error).toBeTruthy();
  expect((await call(db, fto, 'stale_report_ids')).error).toBeTruthy();
  expect((await call(db, fto, 'save_checked_count', [station, false, '[]', '{}', sid(), null])).error).toBeTruthy();
});
