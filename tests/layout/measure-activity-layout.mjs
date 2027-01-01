// Measure Activity and Counts row layout in headless Chrome.
// Fails when a desktop name column is under half the row, or a station name is clipped.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../..', import.meta.url));
const WIDTHS = [800, 950, 1280, 390];
const CHROME = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', 'google-chrome'].find((path) => path === 'google-chrome' || existsSync(path));

const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

function startServer() {
  const server = createServer((req, res) => {
    const url = (req.url === '/' ? '/tests/layout/activity-layout.html' : req.url).split('?')[0].replace(/^\//, '');
    const file = join(root, url);
    if (!file.startsWith(root) || !existsSync(file)) {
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
  if (!CHROME) throw new Error('Chrome is required for the Activity layout test');
  const server = await startServer();
  const port = server.address().port;
  const debugPort = 9400 + Math.floor(Math.random() * 200);
  const profile = mkdtempSync(join(tmpdir(), 'activity-layout-'));
  const chrome = spawn(CHROME, [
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

      await send('Runtime.evaluate', { expression: `document.querySelector('#reversed-menu > summary').click()` }, sessionId);
      await new Promise((r) => setTimeout(r, 150));
      const click = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const btn = document.getElementById('reversed-delete');
          const r = btn.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return Boolean(top && (top.id === 'reversed-delete' || top.closest('#reversed-delete')));
        })()`,
      }, sessionId);

      results.push({
        ...measured.result.result.value,
        deleteClickable: click.result.result.value,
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

if (import.meta.url === `file://${process.argv[1]}`) {
  const results = await measureActivityLayout();
  const problems = layoutProblems(results);
  console.log(JSON.stringify(results, null, 2));
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exit(1);
  }
}
