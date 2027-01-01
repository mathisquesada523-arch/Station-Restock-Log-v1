// Measure Activity and Counts row layout in headless Chrome.
// Fails when a desktop name column is under half the row, or a station name is clipped.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep, win32, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const WIDTHS = [768, 800, 950, 1280, 390];
export const NO_BROWSER = 'No Chrome or Chromium found. Set CHROME_PATH, install Chrome, or install Playwright Chromium. Skipping the Activity layout test.';

export function browserCandidates(env = process.env, platform = process.platform) {
  const paths = [];
  if (env.CHROME_PATH) paths.push(env.CHROME_PATH);
  if (platform === 'win32') {
    const joinWin = win32.join;
    const programFiles = env.PROGRAMFILES || env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = env['PROGRAMFILES(X86)'] || env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    paths.push(
      joinWin(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      joinWin(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    );
    if (env.LOCALAPPDATA) paths.push(joinWin(env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  } else if (platform === 'darwin') {
    paths.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    );
  } else {
    paths.push(
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      posix.join('/usr/local/bin', 'google-chrome'),
    );
  }
  return paths;
}

async function playwrightChromium() {
  for (const name of ['playwright', 'playwright-core']) {
    try {
      const mod = await import(name);
      const executable = mod.chromium?.executablePath?.();
      if (executable && existsSync(executable)) return executable;
    } catch {
      // Playwright is optional.
    }
  }
  return null;
}

export async function findBrowser(env = process.env, platform = process.platform) {
  for (const path of browserCandidates(env, platform)) {
    if (path && existsSync(path)) return path;
  }
  return playwrightChromium();
}

const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

function startServer() {
  const server = createServer((req, res) => {
    const url = (req.url === '/' ? '/tests/layout/activity-layout.html' : req.url).split('?')[0].replace(/^\//, '');
    const file = resolve(root, url);
    const rootResolved = resolve(root);
    if ((file !== rootResolved && !file.startsWith(rootResolved + sep)) || !existsSync(file)) {
      res.writeHead(404);
      res.end('missing');
      return;
    }
    res.writeHead(200, { 'content-type': mime[extname(file)] || 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function waitFor(url) {
  for (let i = 0; i < 40; i += 1) {
    try { return await fetch(url).then((r) => r.json()); } catch { await new Promise((r) => setTimeout(r, 150)); }
  }
  throw new Error('Chrome debug port did not start');
}

export async function measureActivityLayout() {
  const chromePath = await findBrowser();
  if (!chromePath) {
    const skip = new Error(NO_BROWSER);
    skip.code = 'NO_BROWSER';
    throw skip;
  }
  const server = await startServer();
  const port = server.address().port;
  const debugPort = 9400 + Math.floor(Math.random() * 200);
  const profile = mkdtempSync(join(tmpdir(), 'activity-layout-'));
  const chrome = spawn(chromePath, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--no-first-run',
    `--user-data-dir=${profile}`, `--remote-debugging-port=${debugPort}`, 'about:blank',
  ], { stdio: 'ignore' });

  try {
    const version = await waitFor(`http://127.0.0.1:${debugPort}/json/version`);
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
    let nextId = 0;
    const pending = new Map();
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && pending.has(msg.id)) pending.get(msg.id)(msg);
    };
    const send = (method, params = {}, sessionId) => {
      const id = ++nextId;
      ws.send(JSON.stringify({ id, method, params, sessionId }));
      return new Promise((resolve) => pending.set(id, resolve));
    };
    const target = await send('Target.createTarget', { url: 'about:blank' });
    const attached = await send('Target.attachToTarget', { targetId: target.result.targetId, flatten: true });
    const sessionId = attached.result.sessionId;
    await send('Page.enable', {}, sessionId);

    const results = [];
    for (const width of WIDTHS) {
      await send('Emulation.setDeviceMetricsOverride', {
        width, height: width <= 390 ? 844 : 800, deviceScaleFactor: 1, mobile: width <= 390,
      }, sessionId);
      await send('Page.navigate', { url: `http://127.0.0.1:${port}/` }, sessionId);
      await new Promise((r) => setTimeout(r, 500));
      const measured = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const rows = [...document.querySelectorAll('[data-row]')].map((row) => {
            const name = row.querySelector('.row-name');
            const main = row.querySelector('.event-main');
            const actions = row.querySelector('.event-actions');
            const rr = row.getBoundingClientRect();
            const nr = name.getBoundingClientRect();
            const mr = main.getBoundingClientRect();
            const ar = actions?.getBoundingClientRect();
            return {
              id: row.dataset.row,
              rowW: Math.round(rr.width),
              nameW: Math.round(nr.width),
              mainW: Math.round(mr.width),
              nameText: name.textContent,
              nameClipped: name.scrollWidth > name.clientWidth + 1,
              actionsOnRight: !ar || ar.right >= rr.right - 16,
              mainShare: mr.width / rr.width,
            };
          });
          return { width: window.innerWidth, overflowX: document.documentElement.scrollWidth > window.innerWidth + 1, rows };
        })()`,
      }, sessionId);

      const moreBefore = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const more = document.getElementById('admin-more').getBoundingClientRect();
          return { top: more.top, left: more.left };
        })()`,
      }, sessionId);
      await send('Runtime.evaluate', { expression: `document.querySelector('#admin-menu > summary').click()` }, sessionId);
      await new Promise((r) => setTimeout(r, 150));
      const beforeMore = moreBefore.result.result.value;
      const click = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const btn = document.getElementById('admin-delete');
          const r = btn.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          const reverseBtn = document.getElementById('admin-reverse').getBoundingClientRect();
          const more = document.getElementById('admin-more').getBoundingClientRect();
          const inner = document.getElementById('inner-name')?.getBoundingClientRect();
          const reverse = document.getElementById('inner-reverse')?.getBoundingClientRect();
          const alum = document.getElementById('alum');
          const tabRow = document.getElementById('tabs');
          const tabs = [...document.querySelectorAll('#tabs .tab')].map((tab) => {
            const box = tab.getBoundingClientRect();
            return { text: tab.textContent.trim(), visible: box.width > 8 && box.right <= window.innerWidth + 1 && box.left >= -1 };
          });
          tabRow.scrollLeft = tabRow.scrollWidth;
          const lastTab = document.getElementById('supplies-tab').getBoundingClientRect();
          const lastReachable = lastTab.width > 8 && lastTab.left < window.innerWidth && lastTab.right > 0;
          tabRow.scrollLeft = 0;
          const firstTab = tabRow.querySelector('.tab').getBoundingClientRect();
          const firstReachable = firstTab.width > 8 && firstTab.left >= -1;
          const header = document.getElementById('topbar')?.getBoundingClientRect();
          const avatar = document.getElementById('avatar')?.getBoundingClientRect();
          const headerName = document.getElementById('header-name')?.getBoundingClientRect();
          const nameCoversAvatar = Boolean(avatar && headerName && avatar.width > 0
            && headerName.left < avatar.right - 1 && headerName.right > avatar.left + 1
            && headerName.top < avatar.bottom && headerName.bottom > avatar.top);
          const stations = [...document.querySelectorAll('#stations select')].map((el) => el.getBoundingClientRect());
          const overlap = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
          return {
            deleteClickable: Boolean(top && (top.id === 'admin-delete' || top.closest('#admin-delete'))),
            menuOverlapsReverse: overlap(r, reverseBtn),
            moreShifted: Math.abs(more.top - ${beforeMore.top}) > 1 || Math.abs(more.left - ${beforeMore.left}) > 1,
            innerNameW: inner ? Math.round(inner.width) : 0,
            reverseOverlapsName: Boolean(inner && reverse && reverse.left < inner.right - 2 && reverse.top < inner.bottom && reverse.bottom > inner.top),
            aluminumIntact: alum ? alum.scrollWidth <= alum.clientWidth + 1 && alum.textContent === 'Aluminum' : false,
            tabs,
            tabsReachable: firstReachable && lastReachable,
            headerH: header ? Math.round(header.height) : 0,
            nameCoversAvatar,
            stationsStacked: stations.length === 2 && (window.innerWidth > 639 || stations[1].top >= stations[0].bottom - 1),
            stationsSpaced: stations.length === 2 && (window.innerWidth <= 639 || stations[1].left >= stations[0].right + 8),
          };
        })()`,
      }, sessionId);

      await send('Runtime.evaluate', { expression: `window.scrollTo(0, 400)` }, sessionId);
      await new Promise((r) => setTimeout(r, 100));
      const sticky = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const banner = document.getElementById('banner').getBoundingClientRect();
          const header = document.getElementById('topbar').getBoundingClientRect();
          const name = document.querySelector('.user-name');
          const nr = name.getBoundingClientRect();
          const hit = document.elementFromPoint(nr.left + 4, nr.top + 4);
          const stacked = header.top >= banner.bottom - 1 && banner.top <= 1;
          const nameVisible = Boolean(hit && (hit === name || name.contains(hit) || hit.closest('.user-chip')));
          document.getElementById('banner').style.display = 'none';
          const liveHeader = document.getElementById('topbar').getBoundingClientRect();
          document.getElementById('banner').style.display = '';
          return {
            bannerStacked: stacked,
            bannerClearsName: nameVisible,
            liveHeaderAtTop: liveHeader.top <= 1,
          };
        })()`,
      }, sessionId);

      results.push({
        ...measured.result.result.value,
        ...click.result.result.value,
        ...sticky.result.result.value,
        moreBefore: moreBefore.result.result.value,
      });
    }
    ws.close();
    return results;
  } finally {
    chrome.kill('SIGTERM');
    server.close();
  }
}

export function layoutProblems(results) {
  const problems = [];
  for (const page of results) {
    if (page.overflowX) problems.push(`${page.width}px: horizontal overflow`);
    if (!page.deleteClickable) problems.push(`${page.width}px: Delete for good is covered`);
    if (page.menuOverlapsReverse) problems.push(`${page.width}px: Delete for good overlaps Reverse`);
    if (page.moreShifted) problems.push(`${page.width}px: opening the menu moved the more button`);
    if (page.width <= 390 && page.innerNameW < 120) problems.push(`${page.width}px: opened crew line name is only ${page.innerNameW}px`);
    if (page.reverseOverlapsName) problems.push(`${page.width}px: Reverse overlaps the inner item name`);
    if (page.width <= 390 && !page.aluminumIntact) problems.push(`${page.width}px: Aluminum is split or clipped`);
    if (page.width <= 390) {
      if (!page.tabsReachable) problems.push(`${page.width}px: a menu item cannot be scrolled into view`);
      if (page.headerH >= 120) problems.push(`${page.width}px: phone header is ${page.headerH}px tall`);
    } else if (page.tabs?.some((tab) => !tab.visible)) {
      problems.push(`${page.width}px: a menu item is cut off`);
    }
    if (page.nameCoversAvatar) problems.push(`${page.width}px: header name covers the avatar`);
    if (!page.bannerStacked) problems.push(`${page.width}px: header sticks behind the test banner`);
    if (!page.bannerClearsName) problems.push(`${page.width}px: banner covers the signed-in name`);
    if (!page.liveHeaderAtTop) problems.push(`${page.width}px: header does not stick at the top without the banner`);
    if (!page.stationsStacked || !page.stationsSpaced) problems.push(`${page.width}px: bottle station dropdowns are cramped`);
    for (const row of page.rows) {
      if (page.width >= 800 && row.mainShare < 0.5) {
        problems.push(`${page.width}px ${row.id}: text column ${row.mainW}px is under half of ${row.rowW}px`);
      }
      if (row.id.startsWith('count-') && (row.nameClipped || row.nameText !== 'Station 31')) {
        problems.push(`${page.width}px ${row.id}: station name is truncated`);
      }
      if (page.width >= 800 && row.actionsOnRight === false) {
        problems.push(`${page.width}px ${row.id}: actions are not on the right`);
      }
    }
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('measure-activity-layout.mjs')) {
  try {
    const results = await measureActivityLayout();
    const problems = layoutProblems(results);
    console.log(JSON.stringify(results, null, 2));
    if (problems.length) {
      console.error(problems.join('\n'));
      process.exit(1);
    }
  } catch (err) {
    if (err.code === 'NO_BROWSER') {
      console.error(NO_BROWSER);
      process.exit(0);
    }
    throw err;
  }
}
