// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Are ranged GETs of one URL with Authorization sent in parallel? Eight at once, at 80 ms simulated round trip, for
 * each fetch cache mode, then the server's count of preflights and the time. Chromium's HTTP cache lets one
 * transaction at a time use an entry, so with a cache mode that uses the cache the eight can queue behind each
 * other. Run with MEDIA_CACHE_CONTROL unset, `private, max-age=0` and `no-store`.
 *   PORT=47115 DRIVE_PORT=47116 [MEDIA_CACHE_CONTROL=...] node tools/run-parallel.mjs chromium,firefox,webkit
 */
import { DRIVE, PORT, TOKEN, control, controlLog, launch, startServers, versions } from './lib.mjs';

const stop = await startServers();
try {
  for (const name of (process.argv[2] ?? 'chromium').split(',')) {
    const browser = await launch(name);
    for (const cache of ['no-store', 'default', 'no-cache', 'reload']) {
      const context = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await context.newPage();
      await page.goto(`http://127.0.0.1:${PORT}/bench/`);
      await control({ rttMs: 80 });
      const result = await page.evaluate(
        async ([url, token, cache]) => {
          const get = (i) =>
            fetch(url, {
              headers: { Authorization: 'Bearer ' + token, Range: `bytes=${i * 4096}-${i * 4096 + 1023}` },
              cache,
              credentials: 'omit',
            }).then((r) => r.arrayBuffer());
          await get(99); // warms the connection and the preflight cache
          const start = performance.now();
          await Promise.all(Array.from({ length: 8 }, (_, i) => get(i)));
          return Math.round(performance.now() - start);
        },
        [`${DRIVE}/drive/v3/files/pkg20?alt=media`, TOKEN, cache],
      );
      const { log } = await controlLog();
      console.log(
        JSON.stringify({
          engine: versions(browser, name),
          mediaCacheControl: process.env.MEDIA_CACHE_CONTROL ?? null,
          cache,
          rttMs: 80,
          parallel8Ms: result,
          preflights: log.filter((r) => r.method === 'OPTIONS').length,
          gets: log.filter((r) => r.method === 'GET').length,
        }),
      );
      await context.close();
    }
    await browser.close();
  }
} finally {
  stop();
}
