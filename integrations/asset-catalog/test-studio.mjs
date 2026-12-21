// Exercise the proposed Studio Home, Design/Data/Review modes and Assets chooser offline.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const file = pathToFileURL(resolve('dist/concepts', process.argv[2] || 'single-inspector.html'));
const browser = await chromium.launch({
  executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route(/^https?:/, (route) => {
    // The existing font panel refreshes the Google Fonts list once a day. Answer it with an empty list.
    if (route.request().url() === 'https://api.fontsource.org/v1/fonts?type=google')
      return route.fulfill({ contentType: 'application/json', body: '[]' });
    errors.push('Unexpected request to ' + new URL(route.request().url()).origin);
    return route.abort();
  });
  const button = (id) => page.locator('[data-do="' + id + '"]:visible').first();
  const click = (id) => button(id).click();
  const cards = () => page.locator('.asset-card strong').allTextContents();
  const status = () => page.locator('.chooser-status').textContent();
  const pick = (name, source) =>
    page.locator('.asset-choose', { hasText: name }).filter({ hasText: source }).first().click();
  const focused = () => page.evaluate(() => document.activeElement?.dataset?.do || '');

  // Home is the landing page. A blank design uses design wording and exports instead of printing.
  await page.goto(file.href);
  await page.getByRole('heading', { name: 'What are you making?' }).waitFor();
  await click('utype-card');
  await click('usize-square');
  assert.match(await button('media').textContent(), /100 × 100 mm/);
  assert.equal(await page.locator('[data-do=print]:visible').count(), 0);
  assert.equal(await page.locator('[data-do=preview]:visible').count(), 0);
  await button('uexport').waitFor();
  assert.equal(await page.locator('.panel .heading').first().textContent(), 'Page');

  // Search skips Drive until it is connected. Connecting asks only on an explicit press.
  await click('chooser');
  await page.locator('[data-studio=search]').fill('logo');
  assert.match(await status(), /Skipped: My Drive is not connected/);
  assert.deepEqual(await cards(), ['Fern & Kiln logo']);
  await click('asrc-drive');
  assert.equal(await page.locator('.asset-card').count(), 0);
  await click('drive-on');
  await click('asrc-all');
  await page.locator('[data-studio=search]').fill('logo');
  assert.deepEqual(await cards(), ['Fern & Kiln logo', 'Fern & Kiln logo', 'Shop stamp']);
  assert.doesNotMatch(await status(), /Skipped/);

  // The same item ID from two sources stays distinct through insertion.
  await pick('Fern & Kiln logo', 'My Drive');
  assert.equal(await page.locator('.asset-key').textContent(), 'drive:sample:logo');
  await pick('Fern & Kiln logo', 'This browser');
  assert.equal(await page.locator('.asset-key').textContent(), 'browser:device:logo');
  await pick('Fern & Kiln logo', 'My Drive');
  await click('ainsert');
  assert.equal(await page.locator('[data-origin]').getAttribute('data-origin'), 'drive:sample:logo');
  assert.match(await page.locator('.asset-origin').textContent(), /From My Drive/);

  // Opening from Design and leaving restores the inspector, zoom and focus.
  await page.goto(file.href + '#edit');
  await page.reload();
  await click('in');
  assert.equal(await button('zoom').textContent(), '125%');
  await click('assets');
  await click('chooser');
  await page.locator('[data-studio=search]').waitFor();
  assert.match(await page.locator('.chooser-for').textContent(), /Fasteners/);
  await page.keyboard.press('Escape');
  assert.equal(await button('zoom').textContent(), '125%');
  assert.equal(await page.locator('.quick').count(), 1);
  assert.equal(await focused(), 'chooser');

  // Disconnecting Drive and working offline leave local artwork usable.
  await click('chooser');
  await click('asrc-drive');
  await click('drive-on');
  await click('drive-off');
  await click('asrc-all');
  await page.locator('[data-change=studio-offline]').check();
  await page.locator('[data-studio=search]').fill('logo');
  assert.deepEqual(await cards(), ['Fern & Kiln logo']);
  assert.match(await status(), /My Drive is not connected, remote sources are offline/);
  await page.locator('[data-studio=search]').fill('mountain range');
  assert.equal(await page.locator('.asset-card').count(), 0);
  await page.locator('[data-change=studio-offline]').uncheck();
  assert.deepEqual(await cards(), ['Mountain range']);
  await page.locator('[data-change=studio-offline]').check();
  await page.locator('[data-studio=search]').fill('logo');
  await pick('Fern & Kiln logo', 'This browser');
  await click('ainsert');
  assert.equal(await button('zoom').textContent(), '125%');
  assert.equal(await page.locator('[data-origin]').getAttribute('data-origin'), 'browser:device:logo');
  assert.equal(await focused(), 'assets');

  // Team assets appear only when configured.
  await click('assets');
  await click('chooser');
  assert.equal(await button('asrc-team').count(), 0);
  assert.equal(await page.locator('[data-do=asrc-team]').count(), 0);
  await page.locator('[data-change=studio-offline]').uncheck();
  await page.locator('[data-change=studio-team]').check();
  await click('asrc-team');
  await pick('Fern & Kiln lockup', 'Team assets');
  assert.equal(await page.locator('.asset-key').textContent(), 'team:workshop:logo');
  assert.equal(await page.locator('[data-do=akeep]:visible, [data-do=aremove]:visible').count(), 0);

  // Templates and fonts use the same chooser and sources.
  await page.goto(file.href + '#home');
  await page.reload();
  await click('hometemplate');
  assert.equal(await page.locator('[data-do=akind-templates]').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.asset-card').count(), 9);
  await page.locator('[data-studio=search]').fill('garden');
  assert.ok((await cards()).includes('Kitchen garden'));
  await page.locator('[data-studio=search]').fill('');
  await click('asrc-drive');
  await click('drive-on');
  assert.equal(await page.locator('.asset-key').textContent(), 'drive:sample:price-tag');
  assert.equal(await page.locator('[data-do=ainsert]').textContent(), 'Use template');
  await click('ainsert');
  assert.match(await page.locator('.bar .doc').textContent(), /Fern & Kiln price tag/);
  await page.locator('[data-layer], .paper').first().waitFor();
  await page.goto(file.href + '#edit');
  await page.reload();
  await click('fonts');
  await click('chooser');
  assert.equal(await page.locator('[data-do=akind-fonts]').getAttribute('aria-pressed'), 'true');
  await page.locator('[data-studio=search]').fill('lora');
  await pick('Lora', 'MakersBrain library');
  assert.equal(await page.locator('[data-do=ainsert]').textContent(), 'Apply font');
  await click('ainsert');
  assert.equal(await page.locator('[data-do=fonts]').first().innerText(), 'Lora');
  await click('fonts');
  await click('chooser');
  await click('asrc-drive');
  await click('drive-on');
  await click('ainsert');
  assert.equal(await page.locator('[data-do=fonts]').first().innerText(), 'Fern & Kiln Display');
  await click('fonts');
  await click('chooser');
  await click('asrc-external');
  await click('libopen');
  await page.locator('.library [data-library-search]').waitFor();
  await page.goto(file.href + '#rows');
  await page.reload();

  // Data chooses rows, Review shows them and Design keeps the document and selection.
  await page.goto(file.href + '#rows');
  assert.equal(await page.locator('[data-do=review].primary').textContent(), 'Review 2 labels');
  await page.locator('[data-studio=row][value="1"]').check();
  assert.equal(await page.locator('[data-do=review].primary').textContent(), 'Review 3 labels');
  await page.locator('[data-studio=row][value="1"]').uncheck();
  await page.locator('[data-studio=rowsearch]').fill('M5');
  assert.equal(await page.locator('.rows-table tbody tr').count(), 1);
  await page.locator('[data-studio=rowsearch]').fill('');
  await click('review');
  assert.deepEqual(
    await page.locator('[data-batch]').evaluateAll((cs) => cs.filter((c) => c.checked).map((c) => c.dataset.batch)),
    ['0', '2'],
  );
  await click('rows');
  assert.match(await page.locator('.rows-count').textContent(), /2 selected/);
  await click('edit');
  assert.match(await page.locator('.bar .doc').textContent(), /Fasteners/);
  await click('review');
  assert.match(await button('simulate').textContent(), /2 labels/);

  // Data first: choose rows, then a template. Matching columns map and the rows stay selected.
  await page.goto(file.href + '#home');
  await click('homedata');
  assert.ok(await page.locator('[data-do=templates].primary').isDisabled());
  await page.locator('[data-studio=rowsearch]').fill('hex nut');
  await click('rowsall');
  await page.locator('[data-studio=rowsearch]').fill('');
  assert.match(await page.locator('.rows-count').textContent(), /12 matches3 selected/);
  await click('templates');
  await click('create');
  assert.match(await page.locator('.source-row').textContent(), /workshop-inventory\.csv.*12 records/);
  await click('review');
  assert.match(await button('simulate').textContent(), /3 labels/);
  assert.deepEqual(errors, []);
  console.log('Verified Studio Home, blank designs, graphics, fonts and templates across sources, and Data to Review.');
} finally {
  await browser.close();
}
