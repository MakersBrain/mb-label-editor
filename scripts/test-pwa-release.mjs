// SPDX-License-Identifier: AGPL-3.0-or-later
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import { chromium } from 'playwright';
import initSqlJs from 'sql.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const dist = join(root, 'apps/pwa/dist');
const prefix = '/mb-studio/';
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
};

const localRequests = [];
const localServer = createServer((request, response) => {
  let body = '';
  request.setEncoding('utf8');
  request.on('data', (chunk) => {
    body += chunk;
  });
  request.on('end', () => {
    localRequests.push({
      method: request.method ?? '',
      url: request.url ?? '',
      authorization: request.headers.authorization ?? '',
      accept: request.headers.accept ?? '',
      body,
    });
    response.setHeader('access-control-allow-origin', '*');
    response.setHeader('access-control-allow-methods', 'GET,POST,OPTIONS');
    response.setHeader('access-control-allow-headers', 'authorization,content-type');
    response.setHeader('cache-control', 'no-store');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
    } else if (request.url === '/v1/pair') {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ token: 'release-pair-grant' }));
    } else if (request.url === '/v1/jobs/release/events') {
      response.setHeader('content-type', 'text/event-stream');
      response.end('event: progress\ndata: {"terminal":true}\n\n');
    } else {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ status: 'ready' }));
    }
  });
});
await new Promise((resolve) => localServer.listen(0, '127.0.0.1', resolve));
const localAddress = localServer.address();
if (!localAddress || typeof localAddress === 'string') throw new Error('local test server did not bind');

/** Requests the release server answered, by path, so a test can tell whether the browser fetched a file again. */
const served = new Map();
/**
 * The same, counting only the service worker's own requests. Its install fetches carry sw.js as their referrer;
 * a page request the worker passes on keeps the page's.
 */
const servedToWorker = new Map();
/** Bumped to simulate a rebuild of the same sources: the service worker's cache key changes. */
let release = 1;
/** A built file the simulated rebuild renames, as a changed file would be: the worker lists `to`, served from `from`. */
let renamed;
let catalogRequests = 0;
let catalogAuthorization = '';
let shellVersion = 1;
/**
 * Set for the offline phase. context.setOffline does not reach the service worker's own fetches,
 * which would still load an uncached reader from this server, so the server drops every request too.
 */
let serverDown = false;
const server = createServer(async (request, response) => {
  if (serverDown) {
    request.socket.destroy();
    return;
  }
  try {
    const url = new URL(request.url ?? '/', `http://${request.headers.host}`);
    if (url.pathname === `${prefix}v1/catalog`) {
      catalogRequests++;
      catalogAuthorization = request.headers.authorization ?? '';
      response.setHeader('content-type', 'application/json');
      response.setHeader('cache-control', 'no-store');
      response.end(JSON.stringify({ private: true }));
      return;
    }
    if (url.pathname === `${prefix}access-expired`) {
      response.writeHead(302, { location: '/cdn-cgi/access/login' }).end();
      return;
    }
    if (url.pathname === '/cdn-cgi/access/login') {
      response.setHeader('content-type', 'text/html');
      response.end('<!doctype html><title>Cloudflare Access login</title>');
      return;
    }
    if (!url.pathname.startsWith(prefix)) {
      response.writeHead(404).end();
      return;
    }
    let relative = url.pathname.slice(prefix.length) || 'index.html';
    if (renamed && relative === renamed.to) relative = renamed.from;
    let path = join(dist, normalize(relative));
    if (!(await stat(path)).isFile()) path = join(dist, 'index.html');
    served.set(url.pathname, (served.get(url.pathname) ?? 0) + 1);
    if (request.headers.referer && new URL(request.headers.referer).pathname === `${prefix}sw.js`) {
      servedToWorker.set(url.pathname, (servedToWorker.get(url.pathname) ?? 0) + 1);
    }
    response.setHeader('content-type', types[extname(path)] ?? 'application/octet-stream');
    if (path === join(dist, 'index.html')) {
      // Simulate a browser still holding fresh HTML from the previous release.
      response.setHeader('cache-control', 'private, max-age=3600');
      response.setHeader('x-test-version', String(shellVersion));
    } else {
      // Keep built files out of the HTTP cache, so only the service worker can spare a download.
      response.setHeader('cache-control', 'no-store');
    }
    if (path === join(dist, 'sw.js')) {
      let source = await readFile(path, 'utf8');
      if (release > 1) source = source.replace(/const CACHE = '([^']+)';/, `const CACHE = '$1-r${release}';`);
      if (renamed) source = source.replace(JSON.stringify(renamed.from), JSON.stringify(renamed.to));
      response.end(source);
      return;
    }
    response.end(await readFile(path));
  } catch {
    response.writeHead(404).end();
  }
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('release PWA server did not bind');

const browser = await chromium.launch({
  headless: true,
  ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
  args: ['--no-sandbox'],
});

/** Every cache's request URLs, by cache name. */
const cacheContents = (page) =>
  page.evaluate(async () =>
    Object.fromEntries(
      await Promise.all(
        (await caches.keys()).map(async (name) => [
          name,
          (await (await caches.open(name)).keys()).map((request) => request.url),
        ]),
      ),
    ),
  );

/**
 * Turns on the thermal preview, which the engine renders, from Home or from the editor a reload went back to. The
 * button stays disabled until the engine has started.
 */
async function renderThermalPreview(page, phase) {
  const home = page.getByRole('main', { name: 'What are you making?' });
  const thermal = page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Thermal preview' });
  await home.or(thermal).first().waitFor({ timeout: 20000 });
  if (await home.isVisible()) {
    await home.getByRole('group', { name: 'Blank design size' }).getByRole('button', { name: /A5/ }).click();
  }
  try {
    await thermal.click({ timeout: 30000 });
    await page.locator('canvas[aria-label="Exact thermal SDK preview"]').waitFor({ state: 'attached', timeout: 30000 });
  } catch (error) {
    const footer = await page
      .locator('footer')
      .innerText()
      .catch(() => '');
    throw new Error(`${phase}: the engine did not render a thermal preview (${footer}): ${error.message}`);
  }
  console.log(`${phase}: the engine rendered a thermal preview`);
}

/**
 * Imports a file that is no PDF in the La Poste panel, which only the PDF module can refuse with its own message: the
 * engine worker loads that module for the import (E2-38). Returns to the Design workspace after.
 */
async function importInLaPoste(page, phase) {
  const workspace = page.getByRole('group', { name: 'Workspace' });
  await workspace.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('tablist', { name: 'Output' }).getByRole('tab', { name: 'La Poste sheets' }).click();
  const laposte = page.getByRole('tabpanel', { name: 'La Poste sheets' });
  await laposte
    .locator('input[type=file]')
    .setInputFiles({ name: 'broken.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a PDF') });
  try {
    await laposte.getByText('The PDF is malformed or not supported.').waitFor({ timeout: 30000 });
  } catch (error) {
    const shown = await laposte.innerText().catch(() => '');
    throw new Error(`${phase}: the PDF module did not read the La Poste import (${shown}): ${error.message}`);
  }
  await page.keyboard.press('Escape');
  console.log(`${phase}: the PDF module read the La Poste import`);
}

/**
 * The service worker precaches the engine at install (E2-27). A first visit that opens no document installs it;
 * with the server stopped the engine starts and renders. A rebuild that keeps the module and changes one other file
 * downloads that file alone and carries the unchanged ones into the new cache.
 *
 * The PDF module is not precached (E2-38, question 11): install leaves it out, the first import fetches and caches
 * it, and the rebuild keeps it without a new download, so the import works offline after.
 */
async function testEnginePrecache(url) {
  const worker = await readFile(join(dist, 'sw.js'), 'utf8');
  const cacheKey = /const CACHE = '([^']+)';/.exec(worker)?.[1];
  const precache = JSON.parse(/const PRECACHE = (\[[^\]]*\]);/.exec(worker)?.[1] ?? '[]');
  const lazy = JSON.parse(/const LAZY = (\[[^\]]*\]);/.exec(worker)?.[1] ?? '[]');
  const pdfModule = (file) => /(?:^|\/)mb_studio_pdf_bg-[\w-]+\.wasm$/.test(file);
  if (precache.some(pdfModule)) throw new Error(`the build precaches the PDF module: ${JSON.stringify(precache)}`);
  if (lazy.length !== 1 || !lazy.every(pdfModule)) {
    throw new Error(`the build did not list the PDF module alone as fetched on first use: ${JSON.stringify(lazy)}`);
  }
  const entry = /<script type="module"[^>]* src="\.\/([^"]+)"/.exec(
    await readFile(join(dist, 'index.html'), 'utf8'),
  )?.[1];
  // Both SDKs' modules: the engine worker loads the Studio module and the printer module (E2-18).
  const modules = precache.filter((file) => /^assets\/mb_(?:studio|printer)_wasm_bg-[^/]+\.wasm$/.test(file));
  const module = modules.length === 2 && modules.join(' and ');
  // The engine worker runs every document call (E2-28): without it the thermal preview cannot render offline.
  const engineWorker = precache.find((file) => /^assets\/engine-worker-[^/]+\.js$/.test(file));
  if (!cacheKey || !module || !engineWorker || !entry || !precache.includes(entry)) {
    throw new Error(`the build did not list the engine for precaching: ${JSON.stringify(precache)}`);
  }
  const toUrl = (file) => new URL(file, url).href;
  const missing = (urls, files = precache) => files.map(toUrl).filter((item) => !urls?.includes(item));

  const context = await browser.newContext();
  const page = await context.newPage();
  const failed = [];
  page.on('requestfailed', (request) => failed.push(request.url()));
  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.getByRole('main', { name: 'What are you making?' }).waitFor();
  const installed = await cacheContents(page);
  if (missing(installed[cacheKey]).length) {
    throw new Error(`install did not precache ${missing(installed[cacheKey]).join(', ')}`);
  }
  // The page loaded the module itself before the worker controlled it; install must have fetched every file too.
  const notInstalled = precache.filter((file) => !servedToWorker.get(prefix + file));
  if (notInstalled.length) throw new Error(`the worker's install did not fetch ${notInstalled.join(', ')}`);
  if (lazy.some((file) => served.has(prefix + file))) throw new Error('the first visit fetched the PDF module');

  serverDown = true;
  await context.setOffline(true);
  await page.reload();
  if ((await page.title()) !== 'MakersBrain Studio') throw new Error('the installed PWA failed to reload offline');
  await renderThermalPreview(page, 'offline after install, no document opened before');
  if (failed.length) throw new Error(`requests failed offline after install: ${failed.join(', ')}`);

  serverDown = false;
  await context.setOffline(false);
  // The first import fetches the PDF module once, and the service worker caches it.
  await importInLaPoste(page, 'online, the first PDF import');
  if (lazy.some((file) => served.get(prefix + file) !== 1)) {
    throw new Error(`the first import did not fetch ${lazy.join(', ')} once`);
  }
  const imported = await cacheContents(page);
  if (missing(imported[cacheKey], lazy).length) {
    throw new Error(`the first import did not cache ${missing(imported[cacheKey], lazy).join(', ')}`);
  }
  const downloads = precache.map((file) => served.get(prefix + file) ?? 0);
  // A Latin Extended font, which an English page does not load, so the stale page below still renders offline.
  const from = precache.find((file) => /latinext-[^/]+\.woff2$/.test(file));
  if (!from) throw new Error(`no interface font to rename in ${JSON.stringify(precache)}`);
  renamed = { from, to: from.replace(/\.woff2$/, '-rebuilt.woff2') };
  const next = precache.map((file) => (file === from ? renamed.to : file));
  release++;
  const nextKey = `${cacheKey}-r${release}`;
  await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update());
  const deadline = Date.now() + 30000;
  // Wait on the cache names alone: cacheContents opens each cache it lists, and opening one that activate has just
  // deleted creates it again, so polling it could keep the old cache alive.
  const cacheNames = () => page.evaluate(() => caches.keys());
  let names = await cacheNames();
  while (names.join() !== nextKey) {
    if (Date.now() > deadline) throw new Error(`the rebuilt worker did not replace the cache: ${names}`);
    await page.waitForTimeout(100);
    names = await cacheNames();
  }
  const rebuilt = await cacheContents(page);
  if (missing(rebuilt[nextKey], next).length) {
    throw new Error(`the rebuild dropped precached files: ${missing(rebuilt[nextKey], next).join(', ')}`);
  }
  if (rebuilt[nextKey].includes(toUrl(from))) throw new Error(`the rebuild kept the replaced file ${from}`);
  if (missing(rebuilt[nextKey], lazy).length) {
    throw new Error(`the rebuild dropped the cached PDF module: ${missing(rebuilt[nextKey], lazy).join(', ')}`);
  }
  const fetchedAgain = precache.filter(
    (file, index) => file !== from && (served.get(prefix + file) ?? 0) !== downloads[index],
  );
  if (fetchedAgain.length) throw new Error(`the rebuild downloaded unchanged files again: ${fetchedAgain.join(', ')}`);
  if (served.get(prefix + renamed.to) !== 1 || servedToWorker.get(prefix + renamed.to) !== 1) {
    throw new Error(`the rebuilt worker's install did not fetch the changed file ${renamed.to} once`);
  }

  serverDown = true;
  await context.setOffline(true);
  failed.length = 0;
  await page.reload();
  await renderThermalPreview(page, 'offline after a rebuild');
  await importInLaPoste(page, 'offline after a rebuild');
  if (lazy.some((file) => served.get(prefix + file) !== 1)) throw new Error('the PDF module was downloaded again');
  // The served stylesheet still names the font by its old name; a real rebuild would rename it there too.
  const failedAfterRebuild = failed.filter((item) => item !== toUrl(from));
  if (failedAfterRebuild.length) {
    throw new Error(`requests failed offline after the rebuild: ${failedAfterRebuild.join(', ')}`);
  }
  serverDown = false;
  renamed = undefined;
  await context.close();
  console.log(
    `engine precache passed: ${module} survived the rebuild without a new download; only ${next[precache.indexOf(from)]} was fetched; ` +
      'the PDF module, fetched on the first import, survived it too',
  );
}

try {
  const url = `http://127.0.0.1:${address.port}${prefix}`;
  await testEnginePrecache(url);
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(url);
  if ((await page.title()) !== 'MakersBrain Studio') throw new Error('non-root PWA failed to load');

  const manifest = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifestResponse = await context.request.get(new URL(manifest ?? '', url).href);
  if (!manifestResponse.ok()) throw new Error('non-root manifest failed');
  const wasmResponse = await context.request
    .get(new URL((await page.locator('script[type=module]').getAttribute('src')) ?? '', url).href)
    .catch(() => undefined);
  if (wasmResponse && !wasmResponse.ok()) throw new Error('non-root module failed');

  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    throw new Error('service worker did not control the release page');
  }
  shellVersion++;
  const popup = await context.newPage();
  const opened = await popup.goto(url + '#google-sheets');
  if ((await opened?.headerValue('x-test-version')) !== String(shellVersion))
    throw new Error('Sheets opened a stale editor after deployment');
  await popup.close();
  if (localRequests.length !== 0) {
    throw new Error('PWA startup probed the local service before a user action');
  }

  const localOrigin = `http://127.0.0.1:${localAddress.port}`;
  await page.evaluate(
    async ({ localOrigin }) => {
      const catalogUrl = new URL('v1/catalog', location.href);
      const api = await fetch(catalogUrl, {
        headers: { authorization: 'Bearer release-test' },
      });
      if (!api.ok) throw new Error('same-origin API fixture failed');
      const repeatedApi = await fetch(catalogUrl, {
        headers: { authorization: 'Bearer release-test' },
      });
      if (!repeatedApi.ok) throw new Error('same-origin API repeat failed');
      const local = await fetch(`${localOrigin}/v1/status`);
      if (!local.ok) throw new Error('cross-origin local fixture failed');
      const pair = await fetch(`${localOrigin}/v1/pair`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ secret: 'release-pair-secret' }),
      });
      if (!pair.ok) throw new Error('cross-origin pairing fixture failed');
      const events = await fetch(`${localOrigin}/v1/jobs/release/events`, {
        headers: { authorization: 'Bearer release-pair-grant', accept: 'text/event-stream' },
      });
      if (!events.ok || !(await events.text()).includes('"terminal":true')) {
        throw new Error('cross-origin event stream fixture failed');
      }
      const access = await fetch(new URL('access-expired', location.href));
      if (!access.redirected || !access.url.includes('/cdn-cgi/access/login')) {
        throw new Error('Access redirect fixture failed');
      }
    },
    { localOrigin },
  );

  const cacheEvidence = await page.evaluate(async () => {
    const urls = [];
    const bodies = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        urls.push(request.url);
        const response = await cache.match(request);
        bodies.push(await response?.clone().text());
      }
    }
    const rootResponse = await caches.match(new URL('./', location.href).href);
    return { urls, bodies, root: await rootResponse?.text() };
  });
  if (
    cacheEvidence.urls.some(
      (item) => item.includes('/v1/') || item.includes('/cdn-cgi/') || item.includes('access-expired'),
    )
  ) {
    throw new Error(`private or Access response entered Cache API: ${cacheEvidence.urls.join(', ')}`);
  }
  if (!cacheEvidence.root?.includes('<title>MakersBrain Studio</title>')) {
    throw new Error('Access redirect replaced the cached application shell');
  }
  if (
    cacheEvidence.bodies.some((item) => item?.includes('release-pair-secret') || item?.includes('release-pair-grant'))
  ) {
    throw new Error('pairing material entered a Cache API response');
  }
  if (catalogRequests !== 2 || catalogAuthorization !== 'Bearer release-test') {
    throw new Error(`asset API was cached or lost Authorization: requests=${catalogRequests}`);
  }
  const applicationRequests = localRequests.filter((item) => item.method !== 'OPTIONS');
  if (applicationRequests.length !== 3) {
    throw new Error(`expected status, pair, and event-stream requests, received ${applicationRequests.length}`);
  }
  if (!applicationRequests.some((item) => item.url === '/v1/pair' && item.body.includes('release-pair-secret'))) {
    throw new Error('pairing request did not reach the active document boundary');
  }
  if (
    !applicationRequests.some(
      (item) => item.url.endsWith('/events') && item.authorization === 'Bearer release-pair-grant',
    )
  ) {
    throw new Error('event stream did not reach the active document boundary');
  }

  // One small file per data reader, opened in this order. Each shows a value the file before it does
  // not, so the grid of the previous file cannot pass for the next one.
  const tables = JSON.parse(await readFile(join(root, 'tests/fixtures/data-tables.json'), 'utf8'));
  const sql = await initSqlJs();
  const database = new sql.Database();
  database.run(
    "CREATE TABLE products (sku TEXT, product TEXT); INSERT INTO products VALUES ('0031', 'SQLite fixture');",
  );
  const sqliteBytes = Buffer.from(database.export());
  database.close();
  const dataFiles = [
    {
      reader: 'text',
      name: 'products.csv',
      buffer: Buffer.from('SKU,Product\n0018,Offline fixture\n'),
      shows: 'Offline fixture',
    },
    // DuckDB 1.5.2 fixtures shared with tests/browser/data-files.spec.ts: rows 0018 Sample 4 and 0072 Mug 2.
    {
      reader: 'Parquet',
      name: 'inventory.parquet',
      buffer: gunzipSync(Buffer.from(tables.parquet, 'base64')),
      shows: 'Sample',
    },
    {
      reader: 'Excel',
      name: 'products.xlsx',
      buffer: Buffer.from(
        zipSync({
          'xl/workbook.xml': strToU8('<workbook><sheets><sheet name="Products" r:id="one"/></sheets></workbook>'),
          'xl/_rels/workbook.xml.rels': strToU8(
            '<Relationships><Relationship Id="one" Target="worksheets/sheet1.xml"/></Relationships>',
          ),
          'xl/worksheets/sheet1.xml': strToU8(
            '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>SKU</t></is></c><c r="B1" t="inlineStr"><is><t>Product</t></is></c></row><row r="2"><c r="A2" t="inlineStr"><is><t>0042</t></is></c><c r="B2" t="inlineStr"><is><t>Excel fixture</t></is></c></row></sheetData></worksheet>',
          ),
        }),
      ),
      shows: 'Excel fixture',
      // A worksheet always asks for its range and header row before its rows load.
      asksScope: true,
    },
    {
      reader: 'DuckDB',
      name: 'inventory.duckdb',
      buffer: gunzipSync(Buffer.from(tables.duckdb, 'base64')),
      shows: 'Sample',
    },
    { reader: 'SQLite', name: 'products.sqlite', buffer: sqliteBytes, shows: 'SQLite fixture' },
  ];
  const workspace = page.getByRole('group', { name: 'Workspace' });
  /** Opens Data the way a user does: Choose data on Home, or the Data workspace button in the editor. */
  async function openData() {
    const chooseData = page.getByRole('button', { name: 'Choose data', exact: true });
    const dataButton = workspace.getByRole('button', { name: 'Data', exact: true });
    const importButton = page.getByRole('button', { name: 'Import from device', exact: true });
    await chooseData.or(dataButton).or(importButton).first().waitFor({ timeout: 20000 });
    if (await chooseData.isVisible()) await chooseData.click();
    else if (await dataButton.isVisible()) await dataButton.click();
    await importButton.waitFor({ timeout: 10000 });
  }
  /** Imports every file from the device through the file chooser and waits for its rows in the grid. */
  async function importDataFiles(phase) {
    await openData();
    for (const file of dataFiles) {
      const changeSource = page.getByRole('button', { name: 'Change source', exact: true });
      if (await changeSource.isVisible()) await changeSource.click();
      const chooser = page.waitForEvent('filechooser');
      await page.getByRole('button', { name: 'Import from device', exact: true }).click();
      await (await chooser).setFiles({ name: file.name, mimeType: 'application/octet-stream', buffer: file.buffer });
      const cell = page.locator('.grid-stage').getByText(file.shows, { exact: true }).first();
      const alert = page.getByRole('alert');
      try {
        if (file.asksScope) {
          const loadRows = page.getByRole('button', { name: 'Load rows', exact: true });
          await loadRows.or(alert).first().waitFor({ timeout: 30000 });
          if (await loadRows.isVisible()) await loadRows.click();
        }
        await cell.or(alert).first().waitFor({ timeout: 30000 });
        if (await alert.isVisible()) throw new Error(await alert.innerText());
      } catch (error) {
        throw new Error(`${phase}: the ${file.reader} reader did not open ${file.name}: ${error.message}`);
      }
      console.log(`${phase}: ${file.reader} reader opened ${file.name}`);
    }
  }
  // Readers are fetched on first use and the service worker caches them. Read each file online,
  // then reload with no network and read each again: every reader must work from the cache
  // under a non-root base URL.
  const failedOffline = [];
  page.on('requestfailed', (request) => failedOffline.push(request.url()));
  await importDataFiles('online');
  await context.setOffline(true);
  serverDown = true;
  failedOffline.length = 0;
  await page.reload();
  if ((await page.title()) !== 'MakersBrain Studio') throw new Error('installed non-root PWA failed offline reload');
  await importDataFiles('offline');
  if (failedOffline.length) throw new Error(`requests failed offline: ${failedOffline.join(', ')}`);
  await context.close();
  console.log(
    'non-root PWA, API/pairing/SSE cache boundaries, Access redirect, and offline acceptance of all five data readers passed',
  );
} finally {
  await browser.close();
  server.close();
  localServer.close();
}
