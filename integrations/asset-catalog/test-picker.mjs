// Run from the root with a built Single Inspector. The network is stubbed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const path = resolve('dist/concepts');
const { fonts } = JSON.parse(readFileSync(path + '/font-catalog/fonts.json'));
const google = fonts.flatMap((r) => r.sources).filter((s) => s.provider === 'google');
const snapshot = google.map(({ name }, i) => ({
  id: 'local-' + i,
  family: name,
  category: 'sans-serif',
  defSubset: 'latin',
  weights: [400],
  lastModified: '2026-01-02',
  type: 'google',
}));
snapshot.push({ ...snapshot[0], id: 'sample-family', family: 'Daily Test Family' });
const redHat = fonts.find((f) => f.name === 'Red Hat Display');
const browser = await chromium.launch({
  executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(7500);
  let queries = 0,
    downloads = 0,
    upstream = 'ok';
  await page.route(/^https:/, async (route) => {
    const url = route.request().url();
    if (url === 'https://api.fontsource.org/v1/fonts?type=google') {
      queries++;
      return upstream === 'ok'
        ? route.fulfill({ json: snapshot })
        : route.fulfill({ status: 503, body: 'Unavailable' });
    }
    if (url === 'https://cdn.jsdelivr.net/fontsource/fonts/sample-family@latest/latin-400-normal.woff2') {
      downloads++;
      return route.fulfill({
        body: readFileSync('packages/studio-editor/assets/fonts/inter-400.ttf'),
        contentType: 'font/ttf',
      });
    }
    errors.push(url);
    await route.abort();
  });
  const click = (id) =>
    page
      .locator('[data-do="' + id + '"]')
      .first()
      .click();
  const search = page.locator('[data-library-search]');
  const start = async () => {
    await page.goto(pathToFileURL(path + '/' + (process.argv[2] || 'single-inspector.html')).href + '#new');
    await page.reload();
    await page.waitForFunction(() => typeof mbFontPicker !== 'undefined');
    await click('create');
    await click('add-text');
    await click('fonts');
    await page.waitForFunction(() => mbFontPicker.status().includes('Updated'));
  };
  await start();
  await search.fill('RedHatDisplay');
  assert.match(await page.locator('.quick-name').first().textContent(), /Red Hat Display/);
  await click('libopen');
  await click('libsource-google');
  for (const term of ['red hat display', 'RHD', 'RedHatDisplay', 'Red Hta Display', 'redhat disply']) {
    await search.fill(term);
    assert.equal(
      await page.locator('.entry-name').evaluateAll((nodes) => nodes[0].firstChild.nodeValue),
      'Red Hat Display',
    );
  }
  await page.locator('[data-change=category]').selectOption({ label: 'Display' });
  await click('liballstyles');
  assert.equal(await search.inputValue(), 'redhat disply');
  await page.locator('[data-font-preview][data-loaded=yes]').first().waitFor();
  await click('libuse');
  const label = page.locator('[data-do=fonts]');
  await label.waitFor();
  assert.equal(await label.innerText(), 'Red Hat Display');
  assert.ok(
    await page.evaluate(
      (sha) => Array.from(document.fonts).some((f) => f.family === 'MB' + sha && f.status === 'loaded'),
      redHat.sha256,
    ),
  );
  await click('fonts');
  await click('libopen');
  for (const [provider, count] of [
    ['printmaster', 550],
    ['nerd', 72],
    ['cli', 58],
    ['editor', 26],
  ]) {
    await click('libsource-' + provider);
    assert.equal(await page.locator('.lib-section .caption').first().textContent(), String(count));
  }
  await click('libsource-google');
  await search.fill('Daily Test Family');
  assert.equal(downloads, 0);
  await click('libsave');
  await page.getByText('Saved for offline use.', { exact: true }).waitFor();
  assert.equal(downloads, 1);
  assert.equal(queries, 1);
  await start();
  await search.fill('DailyTestFamily');
  await page.locator('[data-do^=libquick-]').first().click();
  await label.waitFor();
  assert.equal(await label.innerText(), 'Daily Test Family');
  assert.equal(downloads, 1);
  assert.equal(queries, 1);
  // Expire the cached list and verify the last good copy survives a failure.
  await page.evaluate(async () => {
    const db = await new Promise((ok) => {
      const req = indexedDB.open('mb.single-inspector.google');
      req.onsuccess = () => ok(req.result);
    });
    const tx = db.transaction('cache', 'readwrite');
    const store = tx.objectStore('cache');
    const get = store.get('google');
    get.onsuccess = () => store.put({ ...get.result, updated: Date.now() - 25 * 3600000 }, 'google');
    await new Promise((ok) => (tx.oncomplete = ok));
    db.close();
  });
  upstream = 'down';
  await start();
  await page.waitForFunction(() => mbFontPicker.status().includes('Refresh unavailable'));
  await search.fill('DailyTestFamily');
  assert.match(await page.locator('.quick-name').first().innerText(), /Daily Test Family/);
  assert.equal(queries, 2);
  upstream = 'ok';
  snapshot.push({ ...snapshot[0], id: 'sample-next', family: 'Fresh Test Family' });
  await start();
  await page.waitForFunction(() => mbFontPicker.status().startsWith('1,964 '));
  await search.fill('FreshTestFamily');
  assert.match(await page.locator('.quick-name').first().innerText(), /Fresh Test Family/);
  assert.equal(queries, 3);
  assert.deepEqual(errors, []);
  console.log('Verified fuzzy search, label rendering, collections, offline saves, daily expiry and recovery.');
} finally {
  await browser.close();
}
