// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Per browser: the reader against the contract's fixture tables (each inflater, each header mode), whether
 * DecompressionStream refuses bytes after the final block, what happens to a File read lazily when its file is
 * written again, CRC-32 and SHA-256 speed over 50 MB, and the Studio module's putResource fed from the package
 * (Chromium also at 4x and 6x).
 *
 *   node tools/run-probes.mjs chromium,firefox,webkit
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { benchPage, launch, root, startServers, versions } from './lib.mjs';

const browsers = (process.argv[2] ?? 'chromium,firefox,webkit').split(',');
const table = JSON.parse(readFileSync(resolve(root, 'out/contract-table.json'), 'utf8'));
const fixtures = resolve(root, '../../../mb-studio-sdk/fixtures/package');
const rows = [
  ...table.valid.map((row) => ({ ...row, dir: 'valid' })),
  ...table.invalid.map((row) => ({ ...row, dir: 'invalid' })),
].map((row) => ({ ...row, base64: readFileSync(resolve(fixtures, row.dir, row.file)).toString('base64') }));
const stop = await startServers();
try {
  for (const name of browsers) {
    const browser = await launch(name);
    const engine = versions(browser, name);
    const { context, page } = await benchPage(browser, name, { packagePath: resolve(root, 'out/package-20p.mbs') });
    const run = async (probe, script, arg) => {
      try {
        const result = await page.evaluate(script, arg);
        console.log(JSON.stringify({ engine, probe, result }));
      } catch (error) {
        console.log(JSON.stringify({ engine, probe, error: String(error).slice(0, 400) }));
      }
    };
    await run('userAgent', () => window.s7.userAgent());
    await run('trailingBytes', () => window.s7.trailingBytes());
    await run('conformance', (r) => window.s7.conformance(r), rows);
    await run('staleFile', () => window.s7.staleFile());
    await run('crcSpeed', () => window.s7.crcSpeed());
    await run('putResources', () => window.s7.putResources());
    if (name === 'chromium')
      for (const rate of [4, 6]) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setCPUThrottlingRate', { rate });
        await run(`putResources@${rate}x`, () => window.s7.putResources());
        await run(`crcSpeed@${rate}x`, () => window.s7.crcSpeed());
        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      }
    await context.close();
    await browser.close();
  }
} finally {
  stop();
}
