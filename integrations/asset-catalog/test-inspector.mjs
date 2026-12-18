// Exercise the built prototype with a temporary browser profile and no network.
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
    errors.push('Unexpected request to ' + new URL(route.request().url()).origin);
    return route.abort();
  });
  const button = (id) => page.locator('[data-do="' + id + '"]:visible').first();
  const click = (id) => button(id).click();
  const key = (name) => page.keyboard.press(name);
  await page.goto(file.href + '#layers');
  await page.locator('[data-change=group][value="6"]').check();
  await click('group');
  await click('lock-7');
  assert.equal(await page.locator('[data-layer]').count(), 5);
  await click('undo');
  await click('ungroup');
  await key('Shift+?');
  await button('keyback').waitFor();
  await key('Escape');
  await click('data');
  await page.locator('#mb-csv').setInputFiles({
    name: 'drawers.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('headline,code\n"Blue, M4",AB1\nRed,invalid\nGreen,AB3'),
  });
  await page.getByText('drawers.csv', { exact: true }).waitFor();
  assert.equal(await button('pick-7').textContent(), 'Blue, M4');
  await key('Shift+p');
  assert.ok(await button('simulate').isDisabled());
  await page.locator('[data-batch="1"]').uncheck();
  await click('plus');
  assert.equal(await button('simulate').textContent(), 'Simulate 4 labels');
  await click('simulate');
  await page.getByText('4 labels simulated').waitFor();
  assert.deepEqual(await page.locator('[data-proof]').evaluateAll((cs) => cs.map((c) => c.dataset.proof)), ['0', '2']);
  await click('edit');
  await key('Control+o');
  await page.locator('[data-field=name]').fill('Drawers');
  await click('savedoc');
  await page.goto(file.href + '#documents');
  await page.reload();
  await click('opendoc-0');
  await click('data');
  await page.getByText('drawers.csv', { exact: true }).waitFor();
  await page.goto(file.href + '#import');
  await click('saveasset');
  await page.getByText(/Upload simulated/).waitFor();
  assert.deepEqual(errors, []);
  console.log('Verified layers, shortcuts, CSV records, batch validation, local saves and simulated imports.');
} finally {
  await browser.close();
}
