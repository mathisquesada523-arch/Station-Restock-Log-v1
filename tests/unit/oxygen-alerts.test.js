import { test, expect } from 'vitest';
import { hydroStatus } from '../../src/lib/bottles.js';
import { oxygenAlert } from '../../src/lib/rigcheck.js';

test('hydro calendar includes the 60th day, distinguishes due today from expired', () => {
  const status = due => hydroStatus(due,'2026-03-01');
  expect([null,'2026-02-28','2026-03-01','2026-04-30','2026-05-01'].map(status))
    .toEqual(['missing','expired','today','soon','current']);
});
test('PSI thresholds match supervisor flags', () => {
  for (const key of ['o2_main','o2_jump','o2_stretcher']) {
    expect(['',0,499,500,501,700,701].map(n=>oxygenAlert(key,n)))
      .toEqual(['','Replace','Replace',key==='o2_main'?'Low':'Replace','Low','Low','']);
  }
});
