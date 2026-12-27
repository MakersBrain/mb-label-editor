// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Time to first page from disk, in each browser and at each CPU throttling rate (Chromium only: CDP
 * Emulation.setCPUThrottlingRate, which slows the page's main thread, as S2 and S3 used it). Each run is a fresh
 * context. Prints one JSON line per run and a summary line per variant; tee it into evidence/.
 *
 *   node tools/run-open.mjs <browsers> <rates> <runs> [variants]
 *   node tools/run-open.mjs chromium,firefox,webkit 1,4,6 5
 */
import { resolve } from 'node:path';
import { benchPage, launch, load, root, startServers, summary, versions } from './lib.mjs';

const [browsers = 'chromium', rates = '1', runs = '5', only] = process.argv.slice(2);
const P20 = resolve(root, 'out/package-20p.mbs');
const P1004 = resolve(root, 'out/package-1004.mbs');
const VARIANTS = {
  'lazy-file': { call: (s) => s.open('file', { localHeaders: 'open' }) },
  'lazy-file-parallel': { call: (s) => s.open('file', { localHeaders: 'parallel' }) },
  'lazy-file-decode': { call: (s) => s.open('file', { localHeaders: 'open' }, true) },
  'lazy-file-fflate': { call: (s) => s.open('file', { localHeaders: 'open', inflate: 'fflate' }) },
  'lazy-opfs': { setup: (s) => s.toOpfs(), call: (s) => s.open('opfs', { localHeaders: 'open' }) },
  'whole-then-lazy': { call: (s) => s.open('whole', { localHeaders: 'open' }) },
  worker: { call: (s) => s.openInWorker({ localHeaders: 'open' }) },
  'fflate-unzipSync': { call: (s) => s.openFflateUnzip() },
  'zip-crate': { call: (s) => s.openZipCrate() },
  'rc-zip-open': { call: (s) => s.openRcZip() },
  'reference-wasm': { call: (s) => s.openReference() },
  'lazy-1004': { pkg: P1004, call: (s) => s.open('file', { localHeaders: 'open' }) },
  'lazy-1004-parallel': { pkg: P1004, call: (s) => s.open('file', { localHeaders: 'parallel' }) },
  'lazy-1004-merge64k': { pkg: P1004, call: (s) => s.open('file', { localHeaders: 'open', mergeGap: 65536 }) },
};
const names = only ? only.split(',') : Object.keys(VARIANTS);
const stop = await startServers();
try {
  for (const name of browsers.split(',')) {
    const browser = await launch(name);
    const engine = versions(browser, name);
    for (const rate of rates.split(',').map(Number)) {
      if (name !== 'chromium' && rate !== 1) continue;
      for (const variant of names) {
        const spec = VARIANTS[variant];
        const results = [];
        for (let run = 0; run < Number(runs); run++) {
          const { context, page } = await benchPage(browser, name, { packagePath: spec.pkg ?? P20, rate: 1 });
          try {
            if (spec.setup) await page.evaluate(`(${spec.setup})(window.s7)`);
            if (name === 'chromium' && rate !== 1) {
              const cdp = await context.newCDPSession(page);
              await cdp.send('Emulation.setCPUThrottlingRate', { rate });
            }
            const before = load();
            const result = await page.evaluate(`(${spec.call})(window.s7)`);
            const line = { engine, rate, variant, run, load: `${before}-${load()}`, ...result };
            results.push(line);
            console.log(JSON.stringify(line));
          } catch (error) {
            console.log(JSON.stringify({ engine, rate, variant, run, error: String(error).slice(0, 300) }));
          } finally {
            await context.close();
          }
        }
        const keys = [
          'totalMs',
          'directoryMs',
          'documentMs',
          'validateMs',
          'resourcesMs',
          'decodeMs',
          'beforeMs',
          'readMs',
          'openMs',
          'unzipMs',
          'pageTotalMs',
          'wasmMemoryGrowth',
        ];
        const sum = { engine, rate, variant, summary: true };
        for (const key of keys) {
          const s = summary(results.map((r) => r[key]));
          if (s) sum[key] = s;
        }
        for (const key of ['reads', 'roundTrips', 'bytesRead', 'firstPageBytes', 'firstPageResources', 'entries'])
          if (results[0]?.[key] !== undefined) sum[key] = results[0][key];
        console.log(JSON.stringify(sum));
      }
    }
    await browser.close();
  }
} finally {
  stop();
}
