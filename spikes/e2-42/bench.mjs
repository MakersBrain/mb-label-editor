// SPDX-License-Identifier: AGPL-3.0-or-later
// Story E2-42 measurement harness (scratch, not committed). Run from the web dev shell:
//   node bench.mjs <origin> plan <runs> [rate]      page-side plan of 1,000 pages in jobs of at most 255
//   node bench.mjs <origin> e2e <runs> [rate]       planBatch per job: worker render, transfer, page plan
//   node bench.mjs <origin> store <runs> <scenario> worker store growth for 50 MB of resources
//   node bench.mjs <origin> exec <runs> [rate]      execute's start on one 255-label plan, up to its first write;
//                                                   EXEC_INPUT=object passes the plan object to executePlan instead
//                                                   of the editor's plan JSON (toSdkPlanJson)
// The app runs on the editor's dev server in test mode (vite --mode test), as the browser suite runs it.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const studioRoot = process.env.MB_STUDIO;
const require = createRequire(`${studioRoot}/package.json`);
const { chromium } = require('@playwright/test');
const [origin, mode, runsText, extra] = process.argv.slice(2);
const runs = Number(runsText);
const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' ');
const fixture = JSON.parse(readFileSync(`${studioRoot}/tests/fixtures/product-label.mbs.json`, 'utf8'));
const glue = (name) => `/@fs${require.resolve(`${name}/web`)}`;
const context = {
  base: `/@fs${studioRoot}/`,
  studioGlue: glue('@makersbrain/studio-sdk'),
  printerGlue: glue('@makersbrain/printer-sdk'),
  source: fixture,
};

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  args: ['--no-sandbox'],
});

async function openApp() {
  const browserContext = await browser.newContext({
    serviceWorkers: 'block',
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'mb-studio:view', value: 'editor' }] }] },
  });
  const page = await browserContext.newPage();
  await page.goto(origin);
  await page.locator('footer').filter({ hasText: /sdk-[0-9]/ }).waitFor({ timeout: 60000 });
  // Let the start-up tasks (printer warm-up, inline host) finish.
  await page.waitForTimeout(1500);
  return { browserContext, page };
}

/** The longest top-level task on the page's main thread between the two console.timeStamp marks, from the trace. */
function longestTask(traceBuffer) {
  const { traceEvents } = JSON.parse(traceBuffer.toString('utf8'));
  const marks = traceEvents.filter((event) => event.name === 'TimeStamp' && /^e2-42-/.test(event.args?.data?.message ?? ''));
  const begin = marks.find((event) => event.args.data.message === 'e2-42-begin');
  const end = marks.find((event) => event.args.data.message === 'e2-42-end');
  if (!begin || !end) throw new Error('marks missing from the trace');
  const tasks = traceEvents.filter(
    (event) =>
      event.ph === 'X' &&
      event.pid === begin.pid &&
      event.tid === begin.tid &&
      (event.name === 'RunTask' || event.name === 'ThreadControllerImpl::RunTask') &&
      event.ts + event.dur >= begin.ts &&
      event.ts <= end.ts,
  );
  const outer = tasks.some((event) => event.name === 'ThreadControllerImpl::RunTask')
    ? tasks.filter((event) => event.name === 'ThreadControllerImpl::RunTask')
    : tasks;
  const top = outer.map((event) => event.dur / 1000).sort((a, b) => b - a);
  const long = outer
    .filter((event) => event.dur > 50000)
    .map((event) => {
      // The longest JavaScript entry inside the task, to tell what it ran.
      const inner = traceEvents
        .filter((child) => child.pid === event.pid && child.tid === event.tid && child.ph === 'X' && child.ts >= event.ts && child.ts + child.dur <= event.ts + event.dur && child !== event)
        .sort((a, b) => b.dur - a.dur)
        .slice(0, 4)
        .map((child) => `${child.name}:${Math.round(child.dur / 1000)}${child.args?.data?.functionName ? ':' + child.args.data.functionName : ''}${child.args?.data?.type ? ':' + child.args.data.type : ''}`);
      return { at: Math.round((event.ts - begin.ts) / 1000), ms: Math.round(event.dur / 100) / 10, inner };
    });
  return { longest: top[0] ?? 0, over50: top.filter((d) => d > 50).length, top5: top.slice(0, 5), long, window: (end.ts - begin.ts) / 1000 };
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value) => Math.round(value * 10) / 10;

/** Builds, on the page, the 62 x 29 mm 300 dpi label of record `index`: the product label scaled up, its texts filled. */
const PAGE_SETUP = String.raw`
  const scaled = (source, engine, index) => {
    const label = engine.fromSdkDocument(source);
    const sx = 62 / label.media.width, sy = 29 / label.media.height;
    label.media = { ...label.media, width: 62, height: 29, dpi: 300, orientation: 'landscape',
      printableBounds: { x: 0, y: 0, width: 62, height: 29 }, safeArea: { x: 0, y: 0, width: 62, height: 29 } };
    for (const element of label.elements) {
      const t = element.transform;
      element.transform = { ...t, x: t.x * sx, y: t.y * sy, width: t.width * sx, height: t.height * sy };
      if (typeof element.fontSize === 'number') element.fontSize *= Math.min(sx, sy);
      if (element.type === 'text') element.text = 'Item ' + index + ' ' + (element.text ?? '').replace(/\{\{[^}]*\}\}/g, 'R' + (index * 7919 % 100000));
      if ('data' in element && typeof element.data === 'string') element.data = 'https://example.test/item/' + index;
      if (element.runs) delete element.runs;
    }
    return label;
  };
`;

async function planRun(rate) {
  const { browserContext, page } = await openApp();
  const cdp = await browserContext.newCDPSession(page);
  // Setup, unthrottled: the printer, and 1,000 pages rendered by the app's own Studio instance on the page (20
  // distinct records, each page its own copy of the pixels).
  const setup = await page.evaluate(
    async ({ base, source, setupCode, studioGlue }) => {
      const scaled = new Function('return (' + setupCode.trim().replace(/^const scaled = /, '').replace(/;\s*$/, '') + ')')();
      const urls = performance.getEntriesByType('resource').map((entry) => entry.name);
      const appModule = urls.find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts');
      const printerUrl = urls.find((name) => new URL(name).pathname.endsWith('/mb_printer_wasm.js'));
      const studioUrl = urls.find((name) => new URL(name).pathname.endsWith('/mb_studio_wasm.js')) ?? studioGlue;
      const { loadPrinterSdk } = await import(appModule);
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const sdk = await loadPrinterSdk();
      const printers = await import(printerUrl);
      const studio = await import(studioUrl);
      // The app's instances: init returns the instance it already made.
      await printers.default();
      await studio.default();
      const planner = engine.createPrinterMethods(printers);
      const renderer = engine.createStudioMethods(studio);
      const definitions = await sdk.printerDefinitions();
      const distinct = [];
      for (let index = 0; index < 20; index++) distinct.push(scaled(source, engine, index));
      const rendered = await renderer.renderMonoPages(distinct);
      const candidates = definitions.filter((item) => item.protocols.includes('brother') && item.dpi === 300);
      let printer;
      for (const candidate of candidates) {
        try {
          await planner.planPages(candidate, [rendered[0]], { copies: 1, streaming: true }, true);
          printer = candidate;
          break;
        } catch {}
      }
      window.__e242 = { planner, printer, rendered, printers };
      return {
        printer: printer?.id,
        candidates: candidates.map((item) => item.id),
        page: { width: rendered[0].width, height: rendered[0].height, bytes: rendered[0].pixels.byteLength, media: rendered[0].media },
        printerUrl,
        studioUrl,
      };
    },
    { ...context, setupCode: PAGE_SETUP },
  );
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await browser.startTracing(page, { categories: ['devtools.timeline', 'toplevel', 'disabled-by-default-devtools.timeline'] });
  const result = await page.evaluate(async () => {
    const { planner, printer, rendered } = window.__e242;
    const longTasks = [];
    const observer = new PerformanceObserver((list) => list.getEntries().forEach((entry) => longTasks.push(entry.duration)));
    observer.observe({ type: 'longtask' });
    const pages = Array.from({ length: 1000 }, (_, index) => {
      const page = rendered[index % rendered.length];
      return { ...page, pixels: page.pixels.slice() };
    });
    const jobs = [];
    for (let start = 0; start < pages.length; start += 255) jobs.push(pages.slice(start, start + 255));
    await new Promise((resolve) => setTimeout(resolve, 50));
    console.timeStamp('e2-42-begin');
    const times = [];
    const writeBytes = [];
    const started = performance.now();
    for (const job of jobs) {
      const t0 = performance.now();
      const plan = await planner.planPages(printer, job, { copies: 1, streaming: true }, true);
      times.push(performance.now() - t0);
      writeBytes.push(plan.actions.reduce((sum, action) => sum + (action.data?.byteLength ?? 0), 0));
      // A job is executed before the next is planned; yield as the print loop does.
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const total = performance.now() - started;
    console.timeStamp('e2-42-end');
    await new Promise((resolve) => setTimeout(resolve, 50));
    observer.disconnect();
    // Breakdown, after the measured window: the module's plan alone on one full job, and the editor's adapter on it.
    const { printers } = window.__e242;
    const options = JSON.stringify({ copies: 1, streaming: true, lzo: false, batch: true });
    const r0 = performance.now();
    const raw = printers.plan(printer.id, jobs[1], options);
    const moduleMs = performance.now() - r0;
    const a0 = performance.now();
    for (const action of raw.actions) if (action.bytes) Uint8Array.from(action.bytes);
    const adaptMs = performance.now() - a0;
    const one = performance.now();
    printers.plan(printer.id, [jobs[1][0]], JSON.stringify({ copies: 1, streaming: true, lzo: false }));
    const singleMs = performance.now() - one;
    return { jobs: jobs.map((job) => job.length), times, total, writeBytes, longTasks, breakdown: { moduleMs, adaptMs, singleMs, actions: raw.actions.length } };
  });
  const trace = await browser.stopTracing();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await browserContext.close();
  return { setup, ...result, trace: longestTask(trace) };
}

/** Review addition: the page-side start of execute (toSdkPlanJson + executePlan up to its first write) on one 255-label plan. */
async function execRun(rate) {
  const { browserContext, page } = await openApp();
  const cdp = await browserContext.newCDPSession(page);
  await page.evaluate(
    async ({ base, source, setupCode, studioGlue, printerGlue }) => {
      const scaled = new Function('return (' + setupCode.trim().replace(/^const scaled = /, '').replace(/;\s*$/, '') + ')')();
      const urls = performance.getEntriesByType('resource').map((entry) => entry.name);
      // The printer glue is missing from the resource timing when the page loaded it before the buffer filled or
      // from the module cache; the context names it then.
      const printerUrl = urls.find((name) => new URL(name).pathname.endsWith('/mb_printer_wasm.js')) ?? printerGlue;
      const studioUrl = urls.find((name) => new URL(name).pathname.endsWith('/mb_studio_wasm.js')) ?? studioGlue;
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const printers = await import(printerUrl);
      const studio = await import(studioUrl);
      await printers.default();
      await studio.default();
      const planner = engine.createPrinterMethods(printers);
      const renderer = engine.createStudioMethods(studio);
      const distinct = [];
      for (let index = 0; index < 20; index++) distinct.push(scaled(source, engine, index));
      const rendered = await renderer.renderMonoPages(distinct);
      const pages = Array.from({ length: 255 }, (_, index) => ({ ...rendered[index % 20], pixels: rendered[index % 20].pixels.slice() }));
      const printer = { id: 'ql-1110nwb' };
      const plan = await planner.planPages(printer, pages, { copies: 1, streaming: true }, true);
      // Warm the executor once on a one-page plan, as a print after the warm-up would be.
      const small = await planner.planPages(printer, [pages[0]], { copies: 1, streaming: true }, false);
      const warm = new AbortController();
      const never = { payloadLimit: 512, subscribeNotifications: () => Promise.resolve(false), write: () => new Promise(() => {}), waitForResponse: () => new Promise(() => {}) };
      const w = planner.executePlan(small, never, undefined, warm.signal);
      await new Promise((r) => setTimeout(r, 100));
      warm.abort();
      await w.catch(() => {});
      window.__e242x = { planner, plan, never, printers };
      window.__e242base = base;
    },
    { ...context, setupCode: PAGE_SETUP },
  );
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await browser.startTracing(page, { categories: ['devtools.timeline', 'toplevel', 'disabled-by-default-devtools.timeline'] });
  const result = await page.evaluate(async (input) => {
    const { planner, plan, never, printers } = window.__e242x;
    const objectInput = input === 'object';
    await new Promise((resolve) => setTimeout(resolve, 50));
    let firstWriteAt = 0;
    const t0 = performance.now();
    const transport = { ...never, write: () => { firstWriteAt ||= performance.now(); return new Promise(() => {}); } };
    const controller = new AbortController();
    console.timeStamp('e2-42-begin');
    // `object`: the printer module's executePlan given the plan object, its writes still Uint8Arrays (E2-37), as
    // the editor's executor would call it without toSdkPlanJson.
    const running = objectInput
      ? printers.executePlan(
          { protocol: plan.protocol, source_commit: plan.sdkSourceCommit ?? 'mb-studio', actions: plan.sdkActions },
          { ...transport, disconnect: async () => {} },
          {},
          controller.signal,
        )
      : planner.executePlan(plan, transport, undefined, controller.signal);
    const syncMs = performance.now() - t0;
    await new Promise((resolve) => setTimeout(resolve, 300));
    console.timeStamp('e2-42-end');
    controller.abort();
    await running.catch(() => {});
    const { toSdkPlanJson } = await import(window.__e242base + 'packages/studio-editor/dist/engine/sdk-executor.js');
    const j0 = performance.now();
    const json = toSdkPlanJson(plan);
    const jsonMs = performance.now() - j0;
    return {
      input: input ?? 'json',
      jsonMs,
      jsonChars: json.length,
      syncMs,
      firstWriteMs: firstWriteAt ? firstWriteAt - t0 : null,
      actions: plan.actions?.length,
    };
  }, process.env.EXEC_INPUT ?? 'json');
  const trace = await browser.stopTracing();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await browserContext.close();
  return { ...result, trace: longestTask(trace) };
}

async function e2eRun(rate) {
  const { browserContext, page } = await openApp();
  const cdp = await browserContext.newCDPSession(page);
  const setup = await page.evaluate(
    async ({ base, source, setupCode, count }) => {
      const scaled = new Function('return (' + setupCode.trim().replace(/^const scaled = /, '').replace(/;\s*$/, '') + ')')();
      const urls = performance.getEntriesByType('resource').map((entry) => entry.name);
      const appModule = urls.find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts');
      const { loadPrinterSdk } = await import(appModule);
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const sdk = await loadPrinterSdk();
      const definitions = await sdk.printerDefinitions();
      const documents = Array.from({ length: count }, (_, index) => scaled(source, engine, index));
      const printer = definitions.find((item) => item.id === 'ql-1110nwb');
      // One job planned first, so the worker's render is warm as after a preview.
      await sdk.planBatch(documents.slice(0, 2), printer, { copies: 1, streaming: true });
      window.__e242 = { sdk, printer, documents };
      return { printer: printer.id };
    },
    { ...context, setupCode: PAGE_SETUP, count: Number(process.env.E2E_DOCS ?? 1000) },
  );
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  await browser.startTracing(page, { categories: ['devtools.timeline', 'toplevel', 'disabled-by-default-devtools.timeline'] });
  const result = await page.evaluate(async () => {
    const { sdk, printer, documents } = window.__e242;
    const jobs = [];
    for (let start = 0; start < documents.length; start += 255) jobs.push(documents.slice(start, start + 255));
    await new Promise((resolve) => setTimeout(resolve, 50));
    console.timeStamp('e2-42-begin');
    const times = [];
    const started = performance.now();
    for (const job of jobs) {
      const t0 = performance.now();
      await sdk.planBatch(job, printer, { copies: 1, streaming: true });
      times.push(performance.now() - t0);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    const total = performance.now() - started;
    console.timeStamp('e2-42-end');
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { times, total };
  });
  const trace = await browser.stopTracing();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await browserContext.close();
  return { setup, ...result, trace: longestTask(trace) };
}

/** Sizes in bytes summing to 50,000,000: deterministic pseudo-random weights. */
function mixedSizes(count, total) {
  let seed = 42;
  const next = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const weights = Array.from({ length: count }, () => 0.2 + next() * 2);
  const sum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((weight) => Math.floor((weight / sum) * total));
  sizes[0] += total - sizes.reduce((a, b) => a + b, 0);
  return sizes;
}

const SCENARIOS = {
  equal: () => [Array(20).fill(2_500_000)],
  mixed: () => [mixedSizes(20, 50_000_000)],
  ascending: () => [mixedSizes(20, 50_000_000).sort((a, b) => a - b)],
  descending: () => [mixedSizes(20, 50_000_000).sort((a, b) => b - a)],
  single: () => [[50_000_000]],
  // A second document of other images after the first, and the first again: what never-evicting keeps.
  twoDocuments: () => [mixedSizes(20, 50_000_000), mixedSizes(20, 50_000_000).reverse(), 'repeat-first'],
};

/** Reads the worker's Studio instance memory; puts resources there, directly (`via: 'direct'`) or through the app. */
async function storeRun(scenario, via) {
  const { browserContext, page } = await openApp();
  const worker = page.workers().find((item) => /engine-worker/.test(item.url()));
  if (!worker) throw new Error('no engine worker');
  const memory = () =>
    worker.evaluate(async (url) => {
      const glue = await import(url);
      const wasm = await glue.default();
      return { bytes: wasm.memory.buffer.byteLength, url };
    }, context.studioGlue);
  const before = await memory();
  const steps = [];
  const plan = SCENARIOS[scenario]();
  let seedBase = 1;
  const documents = [];
  for (const step of plan) {
    const sizes = step === 'repeat-first' ? documents[0] : step;
    const seed = step === 'repeat-first' ? 1 : seedBase;
    if (step !== 'repeat-first') documents.push(step);
    if (via === 'direct') {
      await worker.evaluate(
        async ({ sizes, seed, url }) => {
          const glue = await import(url);
          let index = 0;
          for (const size of sizes) {
            const bytes = new Uint8Array(size);
            // Deterministic content per (seed, index): the same document puts the same bytes again.
            let x = (seed * 1000 + index + 1) >>> 0;
            const words = new Uint32Array(bytes.buffer, 0, size >> 2);
            for (let i = 0; i < words.length; i++) {
              x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
              words[i] = x;
            }
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            const hex = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
            glue.putResource(hex, 'image/png', bytes);
            index++;
          }
        },
        { sizes, seed, url: context.studioGlue },
      );
    } else {
      // Through the app: a document whose resources carry base64 data; the page shares them, the worker puts them.
      await page.evaluate(
        async ({ base, source, sizes, seed }) => {
          const urls = performance.getEntriesByType('resource').map((entry) => entry.name);
          const appModule = urls.find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts');
          const { loadPrinterSdk } = await import(appModule);
          const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
          const sdk = await loadPrinterSdk();
          const label = engine.fromSdkDocument(source);
          const resources = [];
          let index = 0;
          for (const size of sizes) {
            const bytes = new Uint8Array(size);
            let x = (seed * 1000 + index + 1) >>> 0;
            const words = new Uint32Array(bytes.buffer, 0, size >> 2);
            for (let i = 0; i < words.length; i++) {
              x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0;
              words[i] = x;
            }
            const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
            const hex = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
            let binary = '';
            for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
            resources.push({ id: 'res-e242-' + index, name: 'image ' + index, mimeType: 'image/png', sha256: hex, data: btoa(binary) });
            index++;
          }
          label.resources = [...label.resources, ...resources];
          try {
            await sdk.validate(label);
          } catch {}
        },
        { ...context, sizes, seed },
      );
    }
    const after = await memory();
    steps.push({ bytes: sizes.reduce((a, b) => a + b, 0), memory: after.bytes });
    seedBase++;
  }
  await browserContext.close();
  return { before: before.bytes, url: before.url, steps };
}

console.log(JSON.stringify({ mode, extra, runs, load: load(), at: new Date().toISOString() }));
const results = [];
for (let run = 0; run < runs; run++) {
  const loadBefore = load();
  let result;
  if (mode === 'plan') result = await planRun(Number(extra ?? 4));
  else if (mode === 'e2e') result = await e2eRun(Number(extra ?? 4));
  else if (mode === 'exec') result = await execRun(Number(extra ?? 4));
  else if (mode === 'store') result = await storeRun(extra, process.env.VIA ?? 'direct');
  results.push(result);
  console.log(JSON.stringify({ run, loadBefore, loadAfter: load(), ...result }));
}
if (mode === 'plan' || mode === 'e2e' || mode === 'exec') {
  console.log(
    JSON.stringify({
      summary: mode,
      longestTaskMedian: round(median(results.map((r) => r.trace.longest))),
      longestTaskRange: [round(Math.min(...results.map((r) => r.trace.longest))), round(Math.max(...results.map((r) => r.trace.longest)))],
      totalMedian: round(median(results.map((r) => r.total ?? r.syncMs))),
      totalRange: [
        round(Math.min(...results.map((r) => r.total ?? r.syncMs))),
        round(Math.max(...results.map((r) => r.total ?? r.syncMs))),
      ],
      perJobMedian: (results[0].times ?? []).map((_, index) => round(median(results.map((r) => r.times[index])))),
    }),
  );
}
await browser.close();
