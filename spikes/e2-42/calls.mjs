// SPDX-License-Identifier: AGPL-3.0-or-later
// Story E2-42, scratch: at 4x CPU throttling on the page, the small printer calls the page would keep, and the
// page keeps when plan moves to the worker.
//   node calls.mjs <origin> <runs>
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const studioRoot = process.env.MB_STUDIO;
const require = createRequire(`${studioRoot}/package.json`);
const { chromium } = require('@playwright/test');
const [origin, runsText] = process.argv.slice(2);
const load = () => readFileSync('/proc/loadavg', 'utf8').split(' ').slice(0, 3).join(' ');
const fixture = JSON.parse(readFileSync(`${studioRoot}/tests/fixtures/product-label.mbs.json`, 'utf8'));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
console.log(JSON.stringify({ mode: 'calls', load: load() }));
for (let run = 0; run < Number(runsText); run++) {
  const loadBefore = load();
  const context = await browser.newContext({
    serviceWorkers: 'block',
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'mb-studio:view', value: 'editor' }] }] },
  });
  const page = await context.newPage();
  await page.goto(origin);
  await page.locator('footer').filter({ hasText: /sdk-[0-9]/ }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const result = await page.evaluate(
    async ({ base, source }) => {
      const urls = performance.getEntriesByType('resource').map((entry) => entry.name);
      const printerUrl = urls.find((name) => new URL(name).pathname.endsWith('/mb_printer_wasm.js'));
      const appModule = urls.find((name) => new URL(name).pathname === '/src/app/printer-sdk.ts');
      const engine = await import(`${base}packages/studio-editor/dist/engine/index.js`);
      const { loadPrinterSdk } = await import(appModule);
      await loadPrinterSdk();
      const printers = await import(printerUrl);
      await printers.default();
      const time = (call) => {
        const start = performance.now();
        try {
          call();
        } catch {}
        return Math.round((performance.now() - start) * 100) / 100;
      };
      const frame = new Uint8Array(32);
      frame.set([0x80, 0x20, 0x42, 0x34, 0x38, 0x30, 0x00, 0x00, 0x00, 0x00, 0x3e]);
      const calls = {
        printerCapabilities: time(() => printers.printerCapabilities()),
        mediaPresets: time(() => printers.mediaPresets('ql-1110nwb')),
        statusPlan: time(() => printers.statusPlan('ql-1110nwb')),
        parseStatus: time(() => printers.parseStatus('ql-1110nwb', [frame])),
      };
      return { calls };
    },
    { base: `/@fs${studioRoot}/`, source: fixture },
  );
  await context.close();
  console.log(JSON.stringify({ run, loadBefore, loadAfter: load(), ...result }));
}
await browser.close();
