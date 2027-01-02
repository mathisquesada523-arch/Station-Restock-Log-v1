// Measure Blank for count print layout in headless Chrome.
// Fails when the sheet overflows a portrait letter page, a long name does not wrap,
// category titles are not bold and large, or Chrome prints a landscape page.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findBrowser, NO_BROWSER } from './measure-activity-layout.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };

function startServer() {
  const server = createServer((req, res) => {
    const url = (req.url === '/' ? '/tests/layout/blank-count-print.html' : req.url).split('?')[0].replace(/^\//, '');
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

function pdfPageBoxes(pdf) {
  const text = Buffer.from(pdf, 'base64').toString('latin1');
  return [...text.matchAll(/\/MediaBox\s*\[\s*([0-9.\-]+)\s+([0-9.\-]+)\s+([0-9.\-]+)\s+([0-9.\-]+)\s*\]/g)]
    .map((match) => ({ width: Number(match[3]) - Number(match[1]), height: Number(match[4]) - Number(match[2]) }));
}

export async function measureBlankCountPrint() {
  const chromePath = await findBrowser();
  if (!chromePath) {
    const skip = new Error(NO_BROWSER);
    skip.code = 'NO_BROWSER';
    throw skip;
  }
  const server = await startServer();
  const port = server.address().port;
  const debugPort = 9500 + Math.floor(Math.random() * 200);
  const profile = mkdtempSync(join(tmpdir(), 'blank-count-print-'));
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
    await send('Emulation.setEmulatedMedia', { media: 'print' }, sessionId);

    const cases = [
      { station: 'Station 31', count: 76, long: false },
      { station: 'Station 35', count: 140, long: true },
    ];
    const results = [];
    for (const fixture of cases) {
      const url = `http://127.0.0.1:${port}/tests/layout/blank-count-print.html?station=${encodeURIComponent(fixture.station)}&count=${fixture.count}&long=${fixture.long ? '1' : '0'}`;
      await send('Emulation.setDeviceMetricsOverride', {
        width: 816, height: 1056, deviceScaleFactor: 1, mobile: false,
      }, sessionId);
      await send('Page.navigate', { url }, sessionId);
      await new Promise((r) => setTimeout(r, 400));
      const measured = await send('Runtime.evaluate', {
        returnByValue: true,
        expression: `(() => {
          const table = document.querySelector('.blank-count-table');
          const cat = document.querySelector('.blank-count-cat th');
          const supply = document.querySelector('.blank-count-supply');
          const paper = document.querySelector('.report-paper');
          const overflowing = [...document.querySelectorAll('.blank-count-table td, .blank-count-table th')]
            .filter((cell) => cell.scrollWidth > cell.clientWidth + 1)
            .map((cell) => cell.textContent.trim());
          const catStyle = getComputedStyle(cat);
          return {
            station: document.querySelector('h2').textContent,
            page: getComputedStyle(paper).page,
            sheetPage: getComputedStyle(document.querySelector('.report-blank-count')).page,
            paperW: Math.round(paper.getBoundingClientRect().width),
            tableW: Math.round(table.getBoundingClientRect().width),
            tableScroll: table.scrollWidth,
            docScroll: document.documentElement.scrollWidth,
            inner: window.innerWidth,
            overflow: overflowing,
            catSize: catStyle.fontSize,
            catWeight: catStyle.fontWeight,
            catText: cat.textContent,
            supplyWrap: getComputedStyle(supply).overflowWrap,
            supplyWhiteSpace: getComputedStyle(supply).whiteSpace,
            longWrapped: (() => {
              const long = [...document.querySelectorAll('.blank-count-supply')]
                .find((cell) => cell.textContent.includes('SuperLongUnbroken'));
              return long ? long.scrollWidth <= long.clientWidth + 1 && long.getBoundingClientRect().height > 16 : true;
            })(),
            columns: table.querySelectorAll('col').length,
          };
        })()`,
      }, sessionId);
      const pdf = await send('Page.printToPDF', {
        printBackground: true,
        preferCSSPageSize: true,
        paperWidth: 8.5,
        paperHeight: 11,
        marginTop: 0,
        marginBottom: 0,
        marginLeft: 0,
        marginRight: 0,
      }, sessionId);
      const boxes = pdfPageBoxes(pdf.result.data);
      results.push({ ...fixture, ...measured.result.result.value, pages: boxes.length, boxes });
    }
    ws.close();
    return results;
  } finally {
    chrome.kill('SIGTERM');
    server.close();
  }
}

export function blankCountPrintProblems(results) {
  const problems = [];
  for (const page of results) {
    if (page.page !== 'blank-count' || page.sheetPage !== 'blank-count') {
      problems.push(`${page.station}: named print page is ${page.page} / ${page.sheetPage}`);
    }
    if (page.tableScroll > page.inner + 1 || page.docScroll > page.inner + 1) {
      problems.push(`${page.station}: print layout is wider than the page`);
    }
    if (page.overflow.length) problems.push(`${page.station}: overflowing cells ${page.overflow.join(', ')}`);
    if (page.columns !== 6) problems.push(`${page.station}: blank count lost the 2-column layout`);
    if (parseFloat(page.catSize) < 12) problems.push(`${page.station}: category title is ${page.catSize}`);
    if (Number(page.catWeight) < 700) problems.push(`${page.station}: category title weight is ${page.catWeight}`);
    if (page.supplyWrap !== 'anywhere') problems.push(`${page.station}: supply names do not wrap anywhere`);
    if (page.long && !page.longWrapped) problems.push(`${page.station}: long supply name did not wrap`);
    if (!page.boxes.length) problems.push(`${page.station}: Chrome did not print any pages`);
    for (const box of page.boxes) {
      if (box.width >= box.height) problems.push(`${page.station}: printed page is ${box.width}x${box.height}, not portrait`);
    }
    if (page.count >= 140 && page.pages > 2) {
      problems.push(`${page.station}: ${page.count} supplies printed on ${page.pages} pages`);
    }
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('measure-blank-count-print.mjs')) {
  try {
    const results = await measureBlankCountPrint();
    const problems = blankCountPrintProblems(results);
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
