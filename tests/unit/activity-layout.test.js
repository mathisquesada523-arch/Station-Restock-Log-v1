import { expect, test } from 'vitest';
import {
  NO_BROWSER, browserCandidates, findBrowser, layoutProblems, measureActivityLayout,
} from '../layout/measure-activity-layout.mjs';

test('browser lookup checks CHROME_PATH and Windows Chrome install folders', () => {
  const windows = browserCandidates({
    CHROME_PATH: 'D:\\Tools\\chrome.exe',
    PROGRAMFILES: 'C:\\Program Files',
    'PROGRAMFILES(X86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\owner\\AppData\\Local',
  }, 'win32');
  expect(windows[0]).toBe('D:\\Tools\\chrome.exe');
  expect(windows).toContain('C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe');
  expect(windows).toContain('C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe');
  expect(windows).toContain('C:\\Users\\owner\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe');
});

test('Counts and Activity rows keep the name column wide and Delete for good clickable', async ({ skip }) => {
  const browser = await findBrowser();
  if (!browser) skip(NO_BROWSER);
  const results = await measureActivityLayout();
  expect(results.map((page) => page.width)).toEqual([768, 800, 950, 1280, 390]);
  expect(layoutProblems(results)).toEqual([]);
}, 30000);
