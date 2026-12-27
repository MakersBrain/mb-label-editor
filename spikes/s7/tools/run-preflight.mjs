// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Does the browser reuse a cached CORS preflight for the Drive-like origin? Three sequential ranged GETs of one URL
 * with Authorization, then the server's count of OPTIONS requests. Run with the mock over TLS (self-signed, accepted
 * with ignoreHTTPSErrors) and with DRIVE_TLS=0 (plain HTTP/1.1), for each fetch cache mode.
 *   PORT=47111 DRIVE_PORT=47112 [DRIVE_TLS=0] node tools/run-preflight.mjs chromium,firefox,webkit
 */
import { DRIVE, PORT, TOKEN, control, controlLog, launch, startServers, versions } from './lib.mjs';

const stop = await startServers();
try {
  for (const name of (process.argv[2] ?? 'chromium').split(',')) {
    const browser = await launch(name);
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    for (const cache of ['no-store', 'no-cache', 'reload', 'default']) {
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${PORT}/bench/`);
      await control({ rttMs: 50 });
      const times = await page.evaluate(
        async ([url, token, cache]) => {
          const out = [];
          for (let i = 0; i < 3; i++) {
            const start = performance.now();
            const response = await fetch(url, {
              headers: { Authorization: 'Bearer ' + token, Range: `bytes=${i * 100}-${i * 100 + 99}` },
              cache,
              credentials: 'omit',
            });
            await response.arrayBuffer();
            out.push({ status: response.status, ms: Math.round(performance.now() - start) });
          }
          return out;
        },
        [`${DRIVE}/drive/v3/files/pkg${cache === 'default' ? '20' : '20'}?alt=media&c=${cache}`, TOKEN, cache],
      );
      const { log } = await controlLog();
      await page.close();
      console.log(
        JSON.stringify({
          engine: versions(browser, name),
          drive: DRIVE,
          cache,
          rttMs: 50,
          fetches: times,
          preflights: log.filter((r) => r.method === 'OPTIONS').length,
          gets: log.filter((r) => r.method === 'GET').length,
          protocols: [...new Set(log.map((r) => r.protocol))],
        }),
      );
    }
    await browser.close();
  }
} finally {
  stop();
}
