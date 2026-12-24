// SPDX-License-Identifier: AGPL-3.0-or-later
// Story E2-41 measurement harness: what sending the whole document on each keystroke would cost `measureText`.
// Run from the web dev shell (run.sh does), against the editor's dev server in test mode:
//   node bench.mjs <origin> <document.json> <runs> [rate] [calls] [container]
// Each run opens the app in a new context, throttles the page's CPU by `rate` (CDP Emulation.setCPUThrottlingRate),
// and makes `calls` calls of each phase on the page, each call in its own task (a setTimeout(0) between calls), each
// after one keystroke: a character added to one story's text.
//   whole     JSON.stringify of the whole document, TextEncoder.encode, then the steps of the glue's validate, timed
//             apart: the copy of the bytes into the module's memory (passArray8ToWasm0), the module's validate, the
//             decode of its result (getStringFromWasm0) and the frees.
//   glue      JSON.stringify, TextEncoder.encode and the glue's own validate, to check that `whole` adds up to it.
//   str       JSON.stringify, then the text written into the module's memory as wasm-bindgen writes a &str
//             argument (passStringToWasm0: encodeInto, then realloc), which is what measure_text(document_json: &str)
//             would pay before the module runs.
//   narrow    the same steps as `whole` on the narrowed request: one page holding only the frame, its story, the
//             fonts, swatches and resources (without data), outputs; the page is the one that holds the frame.
// The validate is the page's own instance of the Studio module, the inline host's (E2-39): the app instantiates the
// module the worker posted, and importing the same glue URL returns that instance.
// Prints one JSON line per run with the load average before and after, then a summary line.
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const studioRoot = process.env.MB_STUDIO;
const require = createRequire(`${studioRoot}/package.json`);
const { chromium } = require('@playwright/test');
const [origin, documentPath, runsText, rateText = '4', callsText = '200', container = 'package'] =
  process.argv.slice(2);
const runs = Number(runsText);
const rate = Number(rateText);
const calls = Number(callsText);
const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' ');
const documentText = readFileSync(documentPath, 'utf8');

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });

async function openApp() {
  const browserContext = await browser.newContext({
    serviceWorkers: 'block',
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'mb-studio:view', value: 'editor' }] }] },
  });
  const page = await browserContext.newPage();
  // The app loads more than the default 250 resources; the harness finds the glue's URL among them.
  await page.addInitScript(() => performance.setResourceTimingBufferSize(100000));
  await page.goto(origin);
  await page
    .locator('footer')
    .filter({ hasText: /sdk-[0-9]/ })
    .waitFor({ timeout: 60000 });
  // Let the start-up tasks (printer warm-up, inline host) finish.
  await page.waitForTimeout(1500);
  return { browserContext, page };
}

const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  // Nearest rank.
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(q * sorted.length) - 1))];
};
const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value) => Math.round(value * 100) / 100;

async function run() {
  const { browserContext, page } = await openApp();
  const cdp = await browserContext.newCDPSession(page);
  const setup = await page.evaluate(async () => {
    const urls = performance.getEntriesByType('resource').map((entry) => entry.name);
    const appModule = urls.find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts');
    const studioUrl = urls.find((name) => new URL(name).pathname.endsWith('/mb_studio_wasm.js'));
    if (!appModule || !studioUrl) throw new Error(`not loaded: ${appModule} ${studioUrl}`);
    const app = await import(appModule);
    const host = app.inlineHost();
    if (!host) throw new Error('the app has no inline host');
    const studio = await import(studioUrl);
    // The app's instance: init returns the instance it already made.
    const wasm = await studio.default();
    window.__e241 = { studio, wasm };
    return { studioUrl, build: host.buildInfo, memory: wasm.memory.buffer.byteLength };
  });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate });
  const before = load();
  const result = await page.evaluate(
    async ({ documentText, calls, container }) => {
      const { studio, wasm } = window.__e241;
      const encoder = new TextEncoder();
      const decoder = new TextDecoder('utf-8', { ignoreBOM: true, fatal: true });
      const now = () => performance.now();
      const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
      const optionsJson = JSON.stringify({ container });
      const document = JSON.parse(documentText);
      // The keystroke goes into the first story without runs (the first cover title).
      const story = document.stories.find((item) => !item.runs);
      const base = story.text;
      const frame = document.pages.flatMap((page) => page.elements).find((element) => element.story === story.id);
      const framePage = document.pages.find((page) => page.elements.includes(frame));
      const narrowStory = { ...story };
      const narrow = {
        ...document,
        pages: [{ ...framePage, elements: [frame] }],
        stories: [narrowStory],
      };
      // The steps of the glue's validate, timed apart. Returns the result text.
      const options = encoder.encode(optionsJson);
      const instrumented = (bytes, times) => {
        const t0 = now();
        const ptr0 = wasm.__wbindgen_malloc(bytes.length, 1) >>> 0;
        new Uint8Array(wasm.memory.buffer).set(bytes, ptr0);
        const ptr1 = wasm.__wbindgen_malloc(options.length, 1) >>> 0;
        new Uint8Array(wasm.memory.buffer).set(options, ptr1);
        const t1 = now();
        const ret = wasm.validate(ptr0, bytes.length, ptr1, options.length);
        const t2 = now();
        if (ret[3]) throw new Error('validate threw');
        const text = decoder.decode(new Uint8Array(wasm.memory.buffer).subarray(ret[0] >>> 0, (ret[0] >>> 0) + ret[1]));
        const t3 = now();
        wasm.__wbindgen_free(ret[0], ret[1], 1);
        const t4 = now();
        times.copy = t1 - t0;
        times.module = t2 - t1;
        times.decode = t3 - t2;
        times.free = t4 - t3;
        times.resultBytes = ret[1];
        return text;
      };
      const phases = {};
      const check = (text) => {
        if (!text.startsWith('{"valid":true')) throw new Error(`refused: ${text.slice(0, 300)}`);
      };
      const keystroke = (target, index) => {
        target.text = base + 'x'.repeat((index % 40) + 1);
      };

      // whole
      let rows = [];
      for (let index = 0; index < calls; index++) {
        keystroke(story, index);
        await tick();
        const times = {};
        const t0 = now();
        const json = JSON.stringify(document);
        const t1 = now();
        const bytes = encoder.encode(json);
        const t2 = now();
        const text = instrumented(bytes, times);
        const t3 = now();
        check(text);
        rows.push({ stringify: t1 - t0, encode: t2 - t1, ...times, call: t3 - t0, bytes: bytes.length });
      }
      phases.whole = rows;

      // glue
      rows = [];
      for (let index = 0; index < calls; index++) {
        keystroke(story, index);
        await tick();
        const t0 = now();
        const json = JSON.stringify(document);
        const t1 = now();
        const bytes = encoder.encode(json);
        const t2 = now();
        const text = studio.validate(bytes, optionsJson);
        const t3 = now();
        check(text);
        rows.push({ stringify: t1 - t0, encode: t2 - t1, validate: t3 - t2, call: t3 - t0 });
      }
      phases.glue = rows;

      // str: passStringToWasm0 as the glue writes a &str argument.
      rows = [];
      for (let index = 0; index < calls; index++) {
        keystroke(story, index);
        await tick();
        const t0 = now();
        const json = JSON.stringify(document);
        const t1 = now();
        let len = json.length;
        let ptr = wasm.__wbindgen_malloc(len, 1) >>> 0;
        let mem = new Uint8Array(wasm.memory.buffer);
        let offset = 0;
        for (; offset < len; offset++) {
          const code = json.charCodeAt(offset);
          if (code > 0x7f) break;
          mem[ptr + offset] = code;
        }
        if (offset !== len) {
          const rest = offset === 0 ? json : json.slice(offset);
          ptr = wasm.__wbindgen_realloc(ptr, len, (len = offset + rest.length * 3), 1) >>> 0;
          const view = new Uint8Array(wasm.memory.buffer).subarray(ptr + offset, ptr + len);
          offset += encoder.encodeInto(rest, view).written;
          ptr = wasm.__wbindgen_realloc(ptr, len, offset, 1) >>> 0;
        }
        const t2 = now();
        wasm.__wbindgen_free(ptr, offset, 1);
        rows.push({ stringify: t1 - t0, write: t2 - t1, call: t2 - t0, bytes: offset });
      }
      phases.str = rows;

      // narrow
      rows = [];
      for (let index = 0; index < calls; index++) {
        keystroke(narrowStory, index);
        await tick();
        const times = {};
        const t0 = now();
        const json = JSON.stringify(narrow);
        const t1 = now();
        const bytes = encoder.encode(json);
        const t2 = now();
        const text = instrumented(bytes, times);
        const t3 = now();
        check(text);
        rows.push({ stringify: t1 - t0, encode: t2 - t1, ...times, call: t3 - t0, bytes: bytes.length });
      }
      phases.narrow = rows;
      return { phases, memory: wasm.memory.buffer.byteLength };
    },
    { documentText, calls, container },
  );
  const after = load();
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await browserContext.close();
  const summary = {};
  for (const [phase, rows] of Object.entries(result.phases)) {
    summary[phase] = { first: {}, median: {}, p95: {}, max: {} };
    for (const key of Object.keys(rows[0])) {
      const values = rows.map((row) => row[key]);
      summary[phase].first[key] = round(values[0]);
      summary[phase].median[key] = round(median(values));
      summary[phase].p95[key] = round(quantile(values, 0.95));
      summary[phase].max[key] = round(Math.max(...values));
    }
  }
  return { rate, calls, container, load: { before, after }, setup, memory: result.memory, summary };
}

const results = [];
for (let index = 0; index < runs; index++) {
  const result = await run();
  results.push(result);
  console.log(JSON.stringify({ run: index + 1, ...result }));
}
await browser.close();
// Across runs: the median of each run's median and p95, with the range.
const across = {};
for (const phase of Object.keys(results[0].summary)) {
  across[phase] = {};
  for (const stat of ['median', 'p95', 'first']) {
    across[phase][stat] = {};
    for (const key of Object.keys(results[0].summary[phase][stat])) {
      const values = results.map((result) => result.summary[phase][stat][key]);
      across[phase][stat][key] = [round(median(values)), round(Math.min(...values)), round(Math.max(...values))];
    }
  }
}
console.log(
  JSON.stringify({
    summary: true,
    rate,
    calls,
    runs,
    container,
    load: results.map((result) => [result.load.before, result.load.after]),
    across,
  }),
);
