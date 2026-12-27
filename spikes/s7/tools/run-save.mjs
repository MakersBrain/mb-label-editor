// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Saving after an edit (a new `document.json`, every resource unchanged) and autosave, per browser. Each save mode
 * runs in a fresh context; Chromium also at CPU throttling rates. The saved package is then read back in full by the
 * reader (`verifySaved`). Autosave: the structure into IndexedDB, a new 4 MB image Blob, all resources as Blobs, and
 * today's flat document with base64 resources, for comparison.
 *
 *   node tools/run-save.mjs <browsers> <rates> <runs>
 */
import { resolve } from 'node:path';
import { benchPage, launch, load, root, startServers, summary, versions } from './lib.mjs';

const [browsers = 'chromium', rates = '1', runs = '5'] = process.argv.slice(2);
const P20 = resolve(root, 'out/package-20p.mbs');
const MODES = ['blob', 'blob-crc', 'fflate-sync', 'fflate-stream', 'zip-crate'];
const stop = await startServers();
try {
  for (const name of browsers.split(',')) {
    const browser = await launch(name);
    const engine = versions(browser, name);
    const probe = await benchPage(browser, name, { packagePath: P20 });
    const opfs = await probe.page.evaluate(() => typeof navigator.storage?.getDirectory === 'function');
    await probe.context.close();
    for (const rate of rates.split(',').map(Number)) {
      if (name !== 'chromium' && rate !== 1) continue;
      for (const mode of MODES) {
        const results = [];
        for (let run = 0; run < Number(runs); run++) {
          const { context, page } = await benchPage(browser, name, { packagePath: P20, rate });
          try {
            const before = load();
            const result = await page.evaluate(([m, t]) => window.s7.save(m, t), [mode, opfs ? 'opfs' : 'none']);
            let verified;
            if (run === 0 && opfs)
              verified = await page
                .evaluate((m) => window.s7.verifySaved(m), mode)
                .catch((error) => ({ ok: false, error: String(error).split('\n')[0].slice(0, 200) }));
            const line = { engine, rate, run, load: `${before}-${load()}`, ...result, verified };
            results.push(line);
            console.log(JSON.stringify(line));
          } catch (error) {
            console.log(JSON.stringify({ engine, rate, mode, run, error: String(error).slice(0, 400) }));
          } finally {
            await context.close();
          }
        }
        console.log(
          JSON.stringify({
            engine,
            rate,
            mode,
            summary: true,
            target: opfs ? 'opfs' : 'none',
            buildMs: summary(results.map((r) => r.buildMs)),
            writeMs: summary(results.map((r) => r.writeMs)),
            totalMs: summary(results.map((r) => r.totalMs)),
            bytes: results[0]?.bytes,
            wasmMemoryGrowth: results[0]?.wasmMemoryGrowth,
          }),
        );
      }
      const autosaves = [];
      for (let run = 0; run < 3; run++) {
        const { context, page } = await benchPage(browser, name, { packagePath: P20, rate });
        try {
          const result = await page.evaluate(() => window.s7.autosave(7));
          autosaves.push(result);
          console.log(JSON.stringify({ engine, rate, variant: 'autosave', run, load: load(), ...result }));
        } catch (error) {
          console.log(JSON.stringify({ engine, rate, variant: 'autosave', run, error: String(error).slice(0, 400) }));
        } finally {
          await context.close();
        }
      }
      const keys = ['structureMs', 'textMs', 'newBlob4MBMs', 'allBlobsMs', 'todayFlatMs'];
      const sum = { engine, rate, variant: 'autosave', summary: true };
      for (const key of keys) sum[key] = summary(autosaves.map((r) => r[key]));
      console.log(JSON.stringify(sum));
    }
    await browser.close();
  }
} finally {
  stop();
}
