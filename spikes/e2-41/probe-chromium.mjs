// SPDX-License-Identifier: AGPL-3.0-or-later
// Story E2-41 review: times the probe's exports in headless Chromium at a CPU throttling rate, one fresh page per run.
//   node probe-chromium.mjs <mb-studio checkout> <probe.wasm> <document.json> <runs> <rate> <calls>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const [studio, wasmPath, docPath, runsText, rateText, callsText] = process.argv.slice(2);
const { chromium } = createRequire(`${studio}/package.json`)('@playwright/test');
const wasm = readFileSync(wasmPath).toString('base64');
const doc = readFileSync(docPath).toString('base64');
const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' ');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
for (let run = 1; run <= Number(runsText); run++) {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto('about:blank');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: Number(rateText) });
  const before = load();
  const result = await page.evaluate(
    async ({ wasm, doc, calls }) => {
      const b64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
      const { instance } = await WebAssembly.instantiate(b64(wasm), {});
      const x = instance.exports;
      const bytes = b64(doc);
      const ptr = x.alloc(bytes.length) >>> 0;
      new Uint8Array(x.memory.buffer).set(bytes, ptr);
      const tick = () => new Promise((r) => setTimeout(r, 0));
      const stat = (v) => {
        const s = [...v].sort((a, b) => a - b);
        return { median: +s[s.length >> 1].toFixed(2), p95: +s[Math.ceil(0.95 * s.length) - 1].toFixed(2) };
      };
      const out = {};
      for (const name of ['typed', 'ijson', 'full']) {
        if (!x[name](ptr, bytes.length)) throw new Error(name);
        const t = [];
        for (let i = 0; i < calls; i++) {
          await tick();
          const t0 = performance.now();
          x[name](ptr, bytes.length);
          t.push(performance.now() - t0);
        }
        out[name] = stat(t);
      }
      return out;
    },
    { wasm, doc, calls: Number(callsText) },
  );
  console.log(JSON.stringify({ run, rate: Number(rateText), load: [before, load()], ...result }));
  await context.close();
}
await browser.close();
