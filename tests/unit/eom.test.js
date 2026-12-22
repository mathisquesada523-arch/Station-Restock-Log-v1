import { describe, expect, test } from 'vitest';
import {
  PIECES, SECTIONS, cellStatus, currentShiftPiece, datesPayload, expiringList, expiryTone, formatMonth,
  isPastDue, monthsUntil, parseMonthText, summaryFor, toMonthInput, KIT_DATES, VEHICLE_DATES,
} from '../../src/lib/eom.js';

const at = (iso) => new Date(iso);

describe('EOM helpers', () => {
  test('six pieces, each with at least one section', () => {
    expect(PIECES.map((p) => p.key)).toEqual(['unitized', 'oxygen_bag', 'jump_bag', 'driver_ext', 'driver_int', 'passenger_ext', 'passenger_int']);
    for (const p of PIECES) expect(SECTIONS[p.key].length).toBeGreaterThan(0);
  });

  test('month typing', () => {
    expect(parseMonthText('3/27')).toBe('2027-03');
    expect(parseMonthText('03/2027')).toBe('2027-03');
    expect(parseMonthText('0627')).toBe('2027-06');
    expect(parseMonthText('627')).toBe('2027-06');
    expect(parseMonthText('062027')).toBe('2027-06');
    expect(parseMonthText('1327')).toBe(null);
    expect(parseMonthText('2027-3')).toBe('2027-03');
    expect(parseMonthText('12.26')).toBe('2026-12');
    expect(parseMonthText('')).toBe('');
    expect(parseMonthText('13/27')).toBeNull();
    expect(parseMonthText('soon')).toBeNull();
    expect(toMonthInput('2027-03-01')).toBe('2027-03');
    expect(formatMonth('2027-03-01')).toBe('Mar 2027');
  });

  test('expiry tone: this month or earlier = now, next month = soon', () => {
    expect(monthsUntil('2027-01-01', '2026-12-01')).toBe(1);
    expect(expiryTone('2026-11-01', '2026-12-01')).toBe('now');
    expect(expiryTone('2026-12-01', '2026-12-01')).toBe('now');
    expect(expiryTone('2027-01-01', '2026-12-01')).toBe('soon');
    expect(expiryTone('2027-02-01', '2026-12-01')).toBeNull();
  });

  test('overdue from 7am on the 28th (New York time)', () => {
    expect(isPastDue('2026-12-01', at('2026-12-28T11:59:00Z'))).toBe(false); // 6:59am EST
    expect(isPastDue('2026-12-01', at('2026-12-28T12:00:00Z'))).toBe(true); // 7:00am EST
    expect(isPastDue('2026-12-01', at('2026-12-20T12:00:00Z'))).toBe(false);
    expect(isPastDue('2026-11-01', at('2026-12-02T12:00:00Z'))).toBe(true);
  });

  test('usual shift: night counts for the day it started', () => {
    expect(currentShiftPiece(at('2026-12-25T15:00:00Z'))).toBe('oxygen_bag'); // 10am
    expect(currentShiftPiece(at('2026-12-26T01:00:00Z'))).toBe('jump_bag'); // 8pm on the 25th
    expect(currentShiftPiece(at('2026-12-26T10:00:00Z'))).toBe('jump_bag'); // 5am on the 26th
    expect(currentShiftPiece(at('2026-12-27T01:00:00Z'))).toBe('driver_int');
    expect(currentShiftPiece(at('2026-12-20T15:00:00Z'))).toBeNull();
  });

  test('cell status', () => {
    const checks = [{ piece: 'jump_bag', kit_id: 'k1' }];
    expect(cellStatus(checks, 'jump_bag', 'kit_id', 'k1', false).status).toBe('done');
    expect(cellStatus(checks, 'oxygen_bag', 'kit_id', 'k1', false).status).toBe('waiting');
    expect(cellStatus(checks, 'oxygen_bag', 'kit_id', 'k1', true).status).toBe('overdue');
  });

  test('expiring list mixes key dates and found items, skips replaced ones', () => {
    const board = {
      month: '2026-12-01',
      dates: [
        { kit_id: 'k1', key: 'narcan', value_month: '2027-01-01' },
        { kit_id: 'k1', key: 'albuterol', value_month: '2028-01-01' },
        { vehicle_id: 'v1', key: 'insurance_card', value_bool: true },
      ],
      findings: [
        { id: 'f1', vehicle_id: 'v1', item: 'Tape', exp_month: '2026-12-01', replaced: false, needs_supervisor: true },
        { id: 'f2', vehicle_id: 'v1', item: 'Gauze', exp_month: '2026-12-01', replaced: true },
      ],
    };
    const rows = expiringList(board, (r) => (r.kit_id ? 'MS321' : 'SO-60'));
    expect(rows.map((r) => [r.target, r.item, r.tone])).toEqual([
      ['SO-60', 'Tape', 'now'],
      ['MS321', 'Narcan (1)', 'soon'],
    ]);
  });

  test('dates payload sends only what was filled', () => {
    expect(datesPayload(VEHICLE_DATES, { registration: '2027-06', insurance_card: false, ob_kit: '' }))
      .toEqual([{ key: 'registration', month: '2027-06' }, { key: 'insurance_card', present: false }]);
    expect(datesPayload(KIT_DATES, {})).toEqual([]);
    expect(datesPayload(VEHICLE_DATES, { registration: 'missing', inspection: 'missing', ob_kit: 'missing' }))
      .toEqual([{ key: 'registration', present: false }, { key: 'inspection', present: false }, { key: 'ob_kit', present: false }]);
  });
});

describe('EOM print summary', () => {
  const board = {
    month: '2026-12-01',
    checks: [
      { id: 'c1', piece: 'driver_ext', vehicle_id: 'v1', kit_id: 'k1', all_ok: true },
      { id: 'c2', piece: 'jump_bag', vehicle_id: 'v1', kit_id: 'k1', all_ok: false },
      { id: 'c3', piece: 'driver_ext', vehicle_id: 'v1', kit_id: null, all_ok: false },
    ],
    dates: [
      { vehicle_id: 'v1', key: 'registration', value_month: '2026-12-01' },
      { vehicle_id: 'v1', key: 'insurance_card', value_bool: false },
      { kit_id: 'k1', key: 'narcan', value_month: '2027-01-01' },
    ],
    findings: [{ id: 'f1', check_id: 'c2', item: 'Narcan' }, { id: 'f2', check_id: 'c3', item: 'Tape' }],
    reviews: [{ kit_id: 'k1', reviewed_at: 'x' }],
  };

  test('vehicle: only vehicle pieces, latest check wins, dates toned', () => {
    const s = summaryFor(board, 'vehicle', { id: 'v1' });
    expect(s.total).toBe(4);
    expect(s.done).toBe(1);
    const ext = s.pieces.find((p) => p.key === 'driver_ext');
    expect(ext.check.id).toBe('c3');
    expect(ext.count).toBe(2);
    expect(s.findings.map((f) => f.id)).toEqual(['f2']);
    expect(s.dates.find((d) => d.key === 'registration').tone).toBe('now');
    expect(s.dates.find((d) => d.key === 'insurance_card').missing).toBe(true);
    expect(s.review).toBeNull();
  });

  test('kit: bag pieces only, its findings and review', () => {
    const s = summaryFor(board, 'kit', { id: 'k1' });
    expect(s.total).toBe(3);
    expect(s.done).toBe(1);
    expect(s.findings.map((f) => f.id)).toEqual(['f1']);
    expect(s.dates.find((d) => d.key === 'narcan').tone).toBe('soon');
    expect(s.review).not.toBeNull();
  });
});
