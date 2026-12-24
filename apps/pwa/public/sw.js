// SPDX-License-Identifier: AGPL-3.0-or-later
const CACHE = 'mb-studio-dev';
const ROOT = new URL('./', self.location.href);
const API_PATH = new URL('v1/', ROOT).pathname;
const SHELL = [ROOT.href, new URL('manifest.webmanifest', ROOT).href, new URL('icons/icon.svg', ROOT).href];
// Hashed files the editor needs to start its engine offline, written by the build (vite.config.ts and
// precache.ts): the entry chunk, its CSS and fonts, the engine glue and its WebAssembly module. A hashed name
// changes only with its content, so install and activate keep a file an earlier release already cached.
const PRECACHE = [];
const PRECACHE_URLS = PRECACHE.map(path => new URL(path, ROOT).href);
// Hashed files the engine loads on first use and this worker caches then, also written by the build: the PDF module
// and its glue, which the engine worker fetches on the first PDF import (story E2-38, question 11). Activate keeps
// each one an earlier release cached, so PDF import stays offline across a release that leaves it unchanged.
const LAZY = [];
const LAZY_URLS = LAZY.map(path => new URL(path, ROOT).href);

function applicationRequest(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  // Drive's one-time launch URL can contain a resource key and a Google user ID.
  if (url.pathname.endsWith('/drive-open') || url.searchParams.has('state')) return false;
  return url.origin === self.location.origin
    && !url.pathname.startsWith(API_PATH)
    && !url.pathname.startsWith('/cdn-cgi/');
}

function cacheable(request, response) {
  return response.ok
    && !response.redirected
    && response.type === 'basic'
    && response.url === request.url;
}

async function fetchAndCache(request) {
  const response = await fetch(request);
  if (cacheable(request, response)) {
    const copy = response.clone();
    void caches.open(CACHE).then(cache => cache.put(request, copy));
  }
  return response;
}

self.addEventListener('install', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  for (const url of SHELL) {
    const request = new Request(url, { credentials: 'same-origin', cache: 'no-cache' });
    const response = await fetch(request);
    if (!cacheable(request, response)) throw new Error(`Refusing to cache redirected PWA shell response for ${url}`);
    await cache.put(request, response);
  }
  for (const url of PRECACHE_URLS) {
    const request = new Request(url, { credentials: 'same-origin' });
    // An earlier release holds this unchanged file; activate copies it instead of downloading it again.
    if (await caches.match(request)) continue;
    const response = await fetch(request);
    if (!cacheable(request, response)) throw new Error(`Refusing to precache redirected response for ${url}`);
    await cache.put(request, response);
  }
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  const previous = (await caches.keys()).filter(key => key !== CACHE);
  for (const url of PRECACHE_URLS) {
    if (await cache.match(url)) continue;
    let kept;
    for (const key of previous) {
      kept = await (await caches.open(key)).match(url);
      if (kept) break;
    }
    if (kept) {
      await cache.put(url, kept);
      continue;
    }
    // Only a cache cleared between install and activate leaves nothing to copy. Wait for the write, so activation
    // ends with the file cached; offline, the fetch handler caches it on first use instead.
    try {
      const request = new Request(url, { credentials: 'same-origin' });
      const response = await fetch(request);
      if (cacheable(request, response)) await cache.put(request, response);
    } catch {
      // Keep activating: a failed download must not keep the old caches alive.
    }
  }
  // Fetched on first use, so never downloaded here: only kept where an earlier release cached it.
  for (const url of LAZY_URLS) {
    if (await cache.match(url)) continue;
    for (const key of previous) {
      const kept = await (await caches.open(key)).match(url);
      if (kept) {
        await cache.put(url, kept);
        break;
      }
    }
  }
  await Promise.all(previous.map(key => caches.delete(key)));
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  // Let the active document perform loopback Local Network Access requests.
  // Also keep authenticated /v1/ and Cloudflare Access traffic out of Cache API.
  if (!applicationRequest(event.request)) return;
  event.respondWith(event.request.mode === 'navigate'
    ? fetchAndCache(new Request(event.request, { cache: 'no-cache' })).catch(() => caches.match(ROOT.href))
    : caches.match(event.request).then(hit => hit ?? fetchAndCache(event.request)));
});

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});
