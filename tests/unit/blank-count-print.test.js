import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  NO_BROWSER, findBrowser,
} from '../layout/measure-activity-layout.mjs';
import {
  blankCountPrintProblems, measureBlankCountPrint,
} from '../layout/measure-blank-count-print.mjs';

test('print CSS keeps every report on portrait letter and wraps blank-count names', () => {
  const printCss = readFileSync(new URL('../../src/components/print.css', import.meta.url), 'utf8');
  const indexCss = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8');
  expect(indexCss).toMatch(/@page \{ size: 8\.5in 11in;/);
  expect(printCss).toMatch(/@page blank-count \{ size: 8\.5in 11in;/);
  expect(printCss).toMatch(/@page rig-check \{\s*size: 8\.5in 11in;/);
  expect(printCss).toMatch(/overflow-wrap:\s*anywhere/);
  expect(printCss).toMatch(/table-layout:\s*fixed/);
  expect(printCss).toMatch(/\.blank-count-cat th \{[^}]*font-size:\s*12\.5pt/s);
  expect(printCss).toMatch(/\.blank-count-cat th \{[^}]*font-weight:\s*700/s);
  expect(printCss).not.toMatch(/\.blank-count-table td, \.blank-count-table th \{ white-space: nowrap; \}/);
});

test('Blank for count prints portrait for Station 35, wraps a long name, and keeps bold category titles', async ({ skip }) => {
  const browser = await findBrowser();
  if (!browser) skip(NO_BROWSER);
  const results = await measureBlankCountPrint();
  expect(results.map((page) => page.station)).toEqual(['Station 31', 'Station 35']);
  expect(blankCountPrintProblems(results)).toEqual([]);
}, 30000);
