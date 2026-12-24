// SPDX-License-Identifier: AGPL-3.0-or-later
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../../apps/pwa/dist/', import.meta.url));
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

export interface ReleaseServer {
  /** The app's URL, at the root of an origin of its own. */
  readonly url: string;
  /** While set, every request is dropped, as by a stopped server. */
  down: boolean;
  close(): Promise<void>;
}

/**
 * Serves the production build of the app (apps/pwa/dist, written by `npm run build`, which must be current), with its service worker and
 * engine precache (story E2-27), as `npm run test:pwa-release` does, for the tests that need the release build in
 * every Playwright engine (story E2-33). Every response carries `headers` and `cache-control: no-store`, so only the
 * service worker can spare a download. `down` drops each request instead of answering it: `context.setOffline` does
 * not reach a service worker's own fetches in Chromium, so a file the worker failed to cache would still load.
 */
export async function serveRelease(headers: Record<string, string> = {}): Promise<ReleaseServer> {
  const worker = await readFile(join(dist, 'sw.js'), 'utf8').catch(() => '');
  if (!/const PRECACHE = \["/.test(worker))
    throw new Error(
      'apps/pwa/dist holds no release build with its engine precache: run npm run build first, and again after a change.',
    );
  const server = createServer((request, response) => {
    if (state.down) {
      request.socket.destroy();
      return;
    }
    const { pathname } = new URL(request.url ?? '/', 'http://localhost');
    let relative: string;
    try {
      relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname);
    } catch {
      // A malformed escape (URIError).
      response.writeHead(400, headers).end();
      return;
    }
    const path = join(dist, normalize(relative));
    readFile(path).then(
      (body) => {
        response.writeHead(200, {
          ...headers,
          'content-type': types[extname(path)] ?? 'application/octet-stream',
          'cache-control': 'no-store',
        });
        response.end(body);
      },
      () => response.writeHead(404, headers).end(),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('the release server did not bind');
  const state: ReleaseServer = {
    url: `http://127.0.0.1:${address.port}/`,
    down: false,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return state;
}
