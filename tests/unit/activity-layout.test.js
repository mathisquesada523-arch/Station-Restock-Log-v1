import { expect, test } from 'vitest';
import { layoutProblems, measureActivityLayout } from '../layout/measure-activity-layout.mjs';

test('Counts and Activity rows keep the name column wide and Delete for good clickable', async () => {
  const results = await measureActivityLayout();
  expect(results.map((page) => page.width)).toEqual([800, 950, 1280, 390]);
  expect(layoutProblems(results)).toEqual([]);
}, 30000);
