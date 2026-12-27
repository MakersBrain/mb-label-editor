// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Lazy open from a Drive-like media endpoint (tools/serve.mjs: another origin, HTTP/2 over TLS, CORS as Drive answered
 * on 2026-12-26), at each simulated round trip and download bandwidth. Per setting, in a fresh browser context:
 *
 * - `cold`: files.get metadata (size, headRevisionId), then the lazy open of the pinned revision, preflights included;
 * - `warm-*`: the lazy open again in the same context (preflight cached, connection open), with variants;
 * - `whole`: one GET of the whole file, then the same reads in memory (what Studio does today), at some settings.
 *
 * Each line carries the client's read log summary (reads, waves of overlapping reads) and the server's request log
 * (preflights, GETs). Prints JSON lines; tee into evidence/.
 *
 *   node tools/run-drive.mjs <browsers> <runs> [whole]
 */
import { resolve } from 'node:path';
import { DRIVE, TOKEN, benchPage, control, controlLog, launch, load, root, startServers, versions } from './lib.mjs';

const [browsers = 'chromium', runs = '3', whole = ''] = process.argv.slice(2);
const SETTINGS = [
  { rttMs: 0, downBps: 0 },
  { rttMs: 80, downBps: 20e6 },
  { rttMs: 80, downBps: 5e6 },
  { rttMs: 300, downBps: 20e6 },
  { rttMs: 300, downBps: 5e6 },
];
const HEAD = 128 * 1024;
const url = (id, pinned = true) =>
  pinned ? `${DRIVE}/drive/v3/files/${id}/revisions/rev1?alt=media` : `${DRIVE}/drive/v3/files/${id}?alt=media`;
const sizes = { pkg20: 50188116, pkg1004: 51451012 };
// The fetch cache mode of the range reads (evidence/parallel-ranges.jsonl): Chromium sends ranged GETs of one URL in
// parallel only with `no-store` or `reload` (and then preflights each), Firefox keeps its preflight cache with
// `default` or `no-cache`, WebKit does both with any mode. `other` is the opposite choice, for comparison.
const CACHE = { chromium: 'no-store', firefox: 'no-cache', webkit: 'default' };
const OTHER = { chromium: 'default', firefox: 'no-store', webkit: 'no-store' };
const WARM = {
  'warm-open-head128k': (id, c) => [url(id), sizes[id], TOKEN, { localHeaders: 'open', head: HEAD }, c],
  'warm-parallel-head128k': (id, c) => [url(id), sizes[id], TOKEN, { localHeaders: 'parallel', head: HEAD }, c],
  'warm-parallel-head128k-merge64k': (id, c) => [
    url(id),
    sizes[id],
    TOKEN,
    { localHeaders: 'parallel', head: HEAD, mergeGap: 65536 },
    c,
  ],
  'warm-open-tail-only': (id, c) => [url(id), sizes[id], TOKEN, { localHeaders: 'open' }, c],
  'warm-on-read-head128k': (id, c) => [url(id), sizes[id], TOKEN, { localHeaders: 'on-read', head: HEAD }, c],
  'warm-open-head128k-other-cache': (id, c, other) => [
    url(id),
    sizes[id],
    TOKEN,
    { localHeaders: 'open', head: HEAD },
    other,
  ],
};

function server(log) {
  const requests = log.filter((r) => r.method !== 'OPTIONS');
  return {
    preflights: log.filter((r) => r.method === 'OPTIONS').length,
    requests: requests.length,
    statuses: [...new Set(requests.map((r) => r.status))].join(','),
    protocols: [...new Set(log.map((r) => r.protocol))].join(','),
  };
}
const compact = (result) => {
  const { log, ...rest } = result;
  return rest;
};

const stop = await startServers();
try {
  for (const name of browsers.split(',')) {
    const browser = await launch(name);
    const engine = versions(browser, name);
    for (const setting of SETTINGS) {
      for (const id of ['pkg20', 'pkg1004']) {
        if (id === 'pkg1004' && setting.downBps !== 20e6) continue;
        for (let run = 0; run < Number(runs); run++) {
          const { context, page } = await benchPage(browser, name, {
            packagePath: resolve(root, 'out/package-20p.mbs'),
          });
          try {
            await control(setting);
            const before = load();
            const cold = await page.evaluate(
              ([base, fileId, token, c]) =>
                window.s7.openHttpCold(base, fileId, token, { localHeaders: 'parallel', head: 131072 }, true, c),
              [DRIVE, id, TOKEN, CACHE[name]],
            );
            console.log(
              JSON.stringify({
                engine,
                ...setting,
                id,
                cache: CACHE[name],
                variant: 'cold-parallel-head128k',
                run,
                load: before,
                ...compact(cold),
                server: server((await controlLog()).log),
              }),
            );
            for (const [variant, args] of Object.entries(WARM)) {
              // Chromium with `default` queues the 967 header reads of pkg1004 one round trip each (81 s at 80 ms in
              // evidence/drive-chromium-cache-default-partial.jsonl); not repeated.
              if (id === 'pkg1004' && variant.endsWith('other-cache')) continue;
              await control(setting);
              const a = args(id, CACHE[name], OTHER[name]);
              const warm = await page.evaluate((x) => window.s7.openHttp(...x), a);
              console.log(
                JSON.stringify({
                  engine,
                  ...setting,
                  id,
                  cache: a[4],
                  variant,
                  run,
                  load: load(),
                  ...compact(warm),
                  server: server((await controlLog()).log),
                }),
              );
            }
          } catch (error) {
            console.log(JSON.stringify({ engine, ...setting, id, run, error: String(error).slice(0, 400) }));
          } finally {
            await context.close();
          }
        }
      }
      if (whole && setting.rttMs === 80 && id20(setting)) {
        const { context, page } = await benchPage(browser, name, {});
        await control(setting);
        const result = await page.evaluate(([u, token]) => window.s7.openHttpWhole(u, token), [url('pkg20'), TOKEN]);
        console.log(
          JSON.stringify({
            engine,
            ...setting,
            id: 'pkg20',
            variant: 'whole-download',
            run: 0,
            ...result,
            server: server((await controlLog()).log),
          }),
        );
        await context.close();
      }
    }
    // Save to Drive: resumable upload of the 50 MB package at 80 ms and 20 Mbit/s up.
    if (whole) {
      for (const chunk of [0, 8 * 1024 * 1024]) {
        const { context, page } = await benchPage(browser, name, { packagePath: resolve(root, 'out/package-20p.mbs') });
        await control({ rttMs: 80, downBps: 20e6, upBps: 20e6 });
        const result = await page.evaluate(
          ([base, token, c]) => window.s7.uploadResumable(base, token, c),
          [DRIVE, TOKEN, chunk],
        );
        console.log(
          JSON.stringify({
            engine,
            rttMs: 80,
            upBps: 20e6,
            variant: 'upload-resumable',
            ...result,
            server: server((await controlLog()).log),
          }),
        );
        await context.close();
      }
    }
    await control({ rttMs: 0, downBps: 0, upBps: 0 });
    await browser.close();
  }
} finally {
  stop();
}

function id20(setting) {
  return setting.downBps === 20e6 || setting.downBps === 5e6;
}
