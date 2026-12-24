// SPDX-License-Identifier: AGPL-3.0-or-later
// Story E2-45a, page-start window (Appendix D.1 P18), adapted from E2-39's trace-inline.mjs; run it with sw.sh.
// Usage (web dev shell): [DIST=<dist dir>] node startwin.mjs <mb-studio checkout> <runs> [rate]
// Serves the checkout's production build (apps/pwa/dist) with an HTTP cache lifetime. Each run opens a fresh
// Chromium, loads the editor once to fill the HTTP cache (unmeasured), then loads it again in a new page of the same
// context with CDP Emulation.setCPUThrottlingRate and a trace from navigation until the SDK is ready (the footer
// names the Studio build) and the inline host has made its start-up `evaluate` calls. Every task of the page's main
// thread in that window is listed, and classed by the marks an init script sets inside it:
// - printer: the page's instantiation of the printer module (the posted one, or the one it compiled itself) resolving,
//   or a call of any of its exports;
// - inline: the page's instantiation of the Studio module resolving, or a call of its `evaluate` export;
// - other: the rest; the app's first render is the longest of them before the first contentful paint.
// The worker's printer-module and ready messages are timed from the worker's construction, as the page receives them,
// on the cold load (coldMessages) and the measured one (probe.messages), with the SDK's ready (probe.sdkReadyAt).
// Prints one JSON line per run and a summary with medians.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';

const [checkout, runsArg = '5', rateArg = '4'] = process.argv.slice(2);
const require = createRequire(`${checkout}/package.json`);
const { chromium } = require('@playwright/test');
const dist = process.env.DIST || `${checkout}/apps/pwa/dist`;
const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' ');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.ttf': 'font/ttf' };
let requests = [];
const server = createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  requests.push(pathname);
  const path = join(dist, normalize(pathname === '/' ? 'index.html' : decodeURIComponent(pathname)));
  readFile(path).then(
    (body) => {
      const cache = extname(path) === '.html' ? 'no-cache' : 'max-age=3600';
      response.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream', 'cache-control': cache });
      response.end(body);
    },
    () => { response.writeHead(404).end(); },
  );
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}/`;

function probe() {
  performance.mark('mb-nav');
  const log = (window.__startwin = { evaluate: 0, printerModules: 0, studioModules: 0 });
  const NativeWorker = window.Worker;
  window.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      if (String(url).includes('engine-worker') && !log.workerStarted) {
        log.workerStarted = true;
        performance.mark('mb-worker-start');
      }
      if (String(url).includes('engine-worker') && !log.messages) {
        log.messages = [];
        const t0 = performance.now();
        log.workerAt = t0;
        this.addEventListener('message', (event) => {
          const type = event.data?.type;
          if (type === 'printer-module' || type === 'ready')
            log.messages.push({ type, at: +(performance.now() - t0).toFixed(1), module: event.data.module instanceof WebAssembly.Module });
        });
      }
    }
  };
  const W = WebAssembly;
  const instantiate = W.instantiate;
  const timed = (instance, kind, names) => {
    const exports = { ...instance.exports };
    for (const name of names) {
      const original = exports[name];
      if (typeof original !== 'function') continue;
      exports[name] = (...args) => {
        performance.mark(`mb-${kind}-call-start`);
        try {
          return original(...args);
        } finally {
          performance.mark(`mb-${kind}-call-end`);
          if (kind === 'inline' && name === 'evaluate') log.evaluate++;
        }
      };
    }
    return Object.create(W.Instance.prototype, { exports: { value: exports } });
  };
  W.instantiate = function (source, imports) {
    const names = source instanceof W.Module ? W.Module.exports(source).map((e) => e.name) : [];
    const result = instantiate.call(this, source, imports);
    const studio = names.includes('evaluate') && names.includes('renderPng');
    const printer = names.includes('printerCapabilities') && names.includes('executePlan');
    if (!studio && !printer) return result;
    const kind = studio ? 'inline' : 'printer';
    performance.mark(`mb-${kind}-instantiate-start`);
    return result.then((instance) => {
      performance.mark(`mb-${kind}-instantiate-end`);
      if (studio) log.studioModules++;
      else log.printerModules++;
      const exported = W.Module.exports(source).filter((e) => e.kind === 'function').map((e) => e.name);
      // Only the inline host's `evaluate` for the Studio module; every function of the printer module.
      return timed(instance, kind, studio ? ['evaluate'] : exported);
    });
  };
  new MutationObserver((_, observer) => {
    const footer = document.querySelector('footer');
    if (footer && /sdk-[0-9]/.test(footer.textContent ?? '')) {
      performance.mark('mb-sdk-ready');
      log.sdkReady = true;
      if (log.workerAt !== undefined) log.sdkReadyAt = +(performance.now() - log.workerAt).toFixed(1);
      observer.disconnect();
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
}

async function run(rate) {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.addInitScript(() => localStorage.setItem('mb-studio:view', 'editor'));
  await context.addInitScript(probe);
  const first = await context.newPage();
  await first.goto(url);
  await first.locator('footer').getByText(/sdk-[0-9]/).waitFor({ timeout: 60000 });
  await first.waitForTimeout(1500);
  const coldMessages = await first.evaluate(() => window.__startwin?.messages ?? null);
  await first.close();
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const events = [];
  cdp.on('Tracing.dataCollected', ({ value }) => events.push(...value));
  const done = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.start', {
    traceConfig: { includedCategories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'v8', 'v8.wasm', 'blink.user_timing', 'loading'] },
    transferMode: 'ReportEvents',
  });
  requests = [];
  await page.goto(url);
  await page.waitForFunction(() => window.__startwin?.sdkReady && window.__startwin.evaluate >= 2, null, { timeout: 60000 });
  await page.waitForTimeout(500);
  const probeLog = await page.evaluate(() => ({ ...window.__startwin }));
  await cdp.send('Tracing.end');
  await done;
  await browser.close();
  const wasmRequests = requests.filter((path) => path.endsWith('.wasm'));

  const mainThreads = new Set(events.filter((e) => e.name === 'thread_name' && e.args?.name === 'CrRendererMain').map((e) => `${e.pid}:${e.tid}`));
  const onMain = (e) => mainThreads.has(`${e.pid}:${e.tid}`);
  const marks = (name) => events.filter((e) => e.name === name && onMain(e)).map((e) => e.ts);
  const nav = Math.max(...marks('mb-nav'));
  const pid = events.find((e) => e.name === 'mb-nav' && onMain(e) && e.ts === nav).pid;
  const mine = (e) => onMain(e) && e.pid === pid;
  const mineMarks = (name) => events.filter((e) => e.name === name && mine(e)).map((e) => e.ts);
  const end = Math.max(...mineMarks('mb-sdk-ready'), ...mineMarks('mb-inline-call-end'));
  const fcp = events.find((e) => e.name === 'firstContentfulPaint' && e.pid === pid)?.ts ?? null;
  const all = events.filter((e) => mine(e) && e.ph === 'X' && (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask'));
  const outer = all.some((e) => e.name === 'ThreadControllerImpl::RunTask') ? all.filter((e) => e.name === 'ThreadControllerImpl::RunTask') : all;
  const tasks = outer.filter((e) => e.ts + e.dur >= nav && e.ts <= end);
  const workerStart = Math.min(...mineMarks('mb-worker-start'));
  const kindMarks = { printer: ['mb-printer-instantiate-end', 'mb-printer-call-start'], inline: ['mb-inline-instantiate-end', 'mb-inline-call-start'] };
  const within = (task, name) => events.some((e) => e.name === name && mine(e) && e.ts >= task.ts && e.ts <= task.ts + task.dur);
  const listed = tasks.map((task) => {
    const kinds = Object.entries(kindMarks).filter(([, names]) => names.some((name) => within(task, name))).map(([kind]) => kind);
    const children = events
      .filter((e) => mine(e) && e.ph === 'X' && e !== task && e.ts >= task.ts && e.ts + (e.dur ?? 0) <= task.ts + task.dur && e.dur >= 1000)
      .sort((a, b) => b.dur - a.dur)
      .slice(0, 5)
      .map((e) => `${e.name}${e.args?.data?.url ? ' ' + e.args.data.url.split('/').pop() : ''}${e.args?.data?.functionName ? ' ' + e.args.data.functionName : ''} ${(e.dur / 1000).toFixed(1)}`);
    // The marks inside the task, in order, to tell what it ran.
    const inside = events
      .filter((e) => mine(e) && /^mb-/.test(e.name) && e.name !== 'mb-nav' && e.ts >= task.ts && e.ts <= task.ts + task.dur)
      .sort((a, b) => a.ts - b.ts)
      .map((e) => e.name.replace(/^mb-/, ''))
      .filter((name, index, names) => names.indexOf(name) === index);
    return { at: +((task.ts - nav) / 1000).toFixed(1), ms: +(task.dur / 1000).toFixed(1), afterWorker: task.ts >= workerStart, kinds, marks: inside, children };
  });
  const longest = (kind) => Math.max(0, ...listed.filter((t) => t.kinds.includes(kind)).map((t) => t.ms));
  // The app's first render: the first task after the worker starts that lays out or paints and is neither the
  // printer module's nor the inline host's (P18 found it in the window from the worker's start, 11 to 16 ms).
  const firstRender =
    listed.find((t) => t.afterWorker && t.kinds.length === 0 && t.children.some((c) => /^(Layout|Paint|UpdateLayoutTree)/.test(c))) ?? null;
  const afterWorker = listed.filter((t) => t.afterWorker);
  return {
    windowMs: +((end - nav) / 1000).toFixed(1),
    printerLongest: longest('printer'),
    printerTasks: listed.filter((t) => t.kinds.includes('printer')).map((t) => t.ms),
    inlineLongest: longest('inline'),
    inlineTasks: listed.filter((t) => t.kinds.includes('inline')).map((t) => t.ms),
    windowLongest: Math.max(...listed.map((t) => t.ms)),
    fromWorkerLongest: Math.max(...afterWorker.map((t) => t.ms)),
    workerStartMs: +((workerStart - nav) / 1000).toFixed(1),
    firstRender,
    fcpMs: fcp === null ? null : +((fcp - nav) / 1000).toFixed(1),
    tasks: listed.filter((t) => t.ms >= 3 || t.kinds.length),
    probe: probeLog,
    coldMessages,
    wasmRequests,
  };
}

/** Medians of when the page received the worker's messages and the SDK was ready, in ms from the worker's start. */
function messageMedians(results) {
  const at = (messages, type) => messages?.find((message) => message.type === type)?.at;
  const of = (values) => {
    const known = values.filter((value) => typeof value === 'number').sort((a, b) => a - b);
    const middle = known.length >> 1;
    return known.length ? (known.length % 2 ? known[middle] : (known[middle - 1] + known[middle]) / 2) : null;
  };
  return {
    readyAtMedian: of(results.map((r) => at(r.probe.messages, 'ready'))),
    printerModuleAtMedian: of(results.map((r) => at(r.probe.messages, 'printer-module'))),
    sdkReadyAtMedian: of(results.map((r) => r.probe.sdkReadyAt)),
    coldReadyAtMedian: of(results.map((r) => at(r.coldMessages, 'ready'))),
    coldPrinterModuleAtMedian: of(results.map((r) => at(r.coldMessages, 'printer-module'))),
  };
}

const rate = Number(rateArg);
console.log(JSON.stringify({ mode: 'startwin', rate, runs: Number(runsArg), load: load(), at: new Date().toISOString() }));
const results = [];
for (let index = 0; index < Number(runsArg); index++) {
  const loadBefore = load();
  const result = await run(rate);
  results.push(result);
  console.log(JSON.stringify({ run: index, loadBefore, loadAfter: load(), ...result }));
}
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const range = (values) => [Math.min(...values), Math.max(...values)];
const pick = (key) => results.map((r) => r[key]);
console.log(JSON.stringify({
  summary: 'startwin',
  ...messageMedians(results),
  printerLongestMedian: median(pick('printerLongest')), printerLongestRange: range(pick('printerLongest')),
  inlineLongestMedian: median(pick('inlineLongest')), inlineLongestRange: range(pick('inlineLongest')),
  windowLongestMedian: median(pick('windowLongest')), windowLongestRange: range(pick('windowLongest')),
  fromWorkerLongestMedian: median(pick('fromWorkerLongest')), fromWorkerLongestRange: range(pick('fromWorkerLongest')),
  firstRenderMedian: median(results.map((r) => r.firstRender?.ms ?? 0)), firstRenderRange: range(results.map((r) => r.firstRender?.ms ?? 0)),
  windowMsMedian: median(pick('windowMs')),
}));
server.close();
