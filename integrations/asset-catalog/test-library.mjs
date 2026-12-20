// Check the generated snapshot and the offline user workflow in a fresh profile.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const gallery = resolve('dist/concepts/font-catalog');
const { fonts, vocabulary } = JSON.parse(readFileSync(gallery + '/fonts.json', 'utf8'));
const sources = fonts.flatMap((r) => r.sources);
const ids = sources.flatMap((s) => s.ids);
assert.equal(new Set(ids).size, ids.length);
assert.equal(new Set(fonts.map((row) => row.sha256)).size, fonts.length);
assert.equal(fonts.length, 2648);
assert.equal(ids.length, 2682);
assert.equal(sources.flatMap((s) => s.google_tags ?? []).length, 35230);
assert.equal(sources.filter((s) => s.google_tags?.length === 0).length, 11);
assert.equal(fonts.filter((r) => r.origin === 'metadata').length, 2);
assert.equal(fonts.filter((r) => r.chromium === 'loaded').length, 2644);
assert.ok(vocabulary.traits.guidelines && vocabulary.traits.barcode);
assert.equal(
  fonts.filter((r) => r.sources.some((s) => s.name === 'Anton' && s.provider === 'google'))[0].sources.length,
  2,
);

const browser = await chromium.launch({
  executablePath: execFileSync('which', ['chromium'], { encoding: 'utf8' }).trim(),
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push(req.url());
  });
  page.setDefaultTimeout(10000);
  const el = (id) => page.locator('#' + id);
  await page.goto(pathToFileURL(gallery + '/index.html').href);
  await el('import:enabled').waitFor();
  assert.equal(await page.locator('.face').count(), 48);
  await el('more').click();
  assert.equal(await page.locator('.face').count(), 96);
  for (const [provider, count] of Object.entries({ google: 1962, nerd: 72, cli: 58, editor: 26, printmaster: 550 })) {
    await el('provider').selectOption(provider);
    assert.ok((await el('count').innerText()).startsWith(count.toLocaleString('en-US') + ' '));
  }
  await el('clear').click();
  for (const q of ['RedHatDisplay', 'red hat disply', 'RHD', 'Red Hta Display']) {
    await el('query').fill(q);
    assert.equal(await page.locator('.face strong').first().textContent(), 'Red Hat Display');
  }
  await el('clear').click();
  await el('query').fill('xmas');
  assert.match(await el('results').innerText(), /Mountains of Christmas/);
  await el('clear').click();
  await el('moreFilters').click();
  await el('google').selectOption('/Seasonal/Christmas');
  await el('minimum').selectOption('80');
  await page.locator('.face').first().click();
  assert.equal(await el('name').textContent(), 'Mountains of Christmas');
  assert.match(await el('description').innerText(), /Seasonal \/ Christmas\s+100/);
  await page.keyboard.press('Escape');
  await el('clear').click();
  for (const width of [360, 820, 1440]) {
    await page.setViewportSize({ width, height: 880 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }

  // A trailing padding byte changes the file hash but leaves the glyphs intact.
  const font = readFileSync('packages/studio-editor/assets/fonts/inter-400.ttf');
  const file = (name, buffer) => ({ name, mimeType: 'font/ttf', buffer });
  await el('files').setInputFiles([
    file('known.ttf', font),
    file('renamed.ttf', font),
    file('unseen.ttf', Buffer.concat([font, Buffer.alloc(1)])),
    file('invalid.ttf', Buffer.from('bad file')),
  ]);
  await page.waitForFunction(() => document.querySelector('#notice').textContent.includes('already indexed'));
  assert.match(await el('notice').textContent(), /1 new .* 2 already indexed .* Could not load invalid.ttf/);
  assert.equal(await page.locator('.face').count(), 2);
  await page.locator('.face').filter({ hasText: 'Suggested' }).click();
  assert.match(await el('description').innerText(), /Closest reviewed font is Inter/);
  await page.locator('#description summary').click();
  await page.locator('.edit input').nth(1).fill('unique tester');
  await page.locator('.edit button').click();
  await el('details').waitFor({ state: 'hidden' });
  await page.reload();
  await el('import:enabled').waitFor();
  await el('query').fill('unique tester');
  assert.equal(await page.locator('.face').count(), 1);
  await page.locator('.face').click();
  await page.locator('#description .reset').click();
  await el('details').waitFor({ state: 'hidden' });
  await el('clear').click();
  await el('provider').selectOption('local');
  assert.equal(await page.locator('.face').count(), 1);
  await page.locator('.face').click();
  assert.match(await el('description').innerText(), /renamed.ttf/);
  await page.locator('#description .reset').click();
  await el('details').waitFor({ state: 'hidden' });
  await el('clear').click();
  await el('provider').selectOption('editor');
  assert.equal(await page.locator('.face').count(), 26);
  assert.deepEqual(errors, []);
  console.log('Verified sources, deduplication, filters, layouts, offline imports and persistence.');
} finally {
  await browser.close();
}
