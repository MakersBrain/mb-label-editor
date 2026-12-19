// Exercise the built prototype with a temporary browser profile and no network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import jsQR from 'jsqr';
import { PDFDocument } from 'pdf-lib';
import { PNG } from 'pngjs';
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

  const field = (name) => page.locator('[data-field="' + name + '"]:visible');
  await page.goto(file.href + '#text');
  await field('bend').press('ArrowRight');
  assert.equal(await page.locator('.curve-control output').textContent(), '77°');
  await click('layout-straight');
  await field('content').fill('Freshly roasted\nHighland coffee');
  assert.match(await page.locator('.type-feedback').textContent(), /2 lines/);
  await click('layout-arc');
  await page.locator('.curve-guide').waitFor();
  await click('preview');
  assert.equal(await page.locator('.curve-guide').count(), 0);

  const drag = async (target, dx, dy) => {
    const box = await target.boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 5 });
    await page.mouse.up();
  };
  await page.goto(file.href + '#path');
  const nodes = page.locator('[data-node]');
  const originalX = Number(await field('nodex').inputValue());
  await drag(nodes.nth(3), 18, 8);
  assert.ok(Number(await field('nodex').inputValue()) > originalX);
  await click('smooth');
  await click('insertnode');
  assert.equal(await nodes.count(), 8);
  await click('dropnode');
  assert.equal(await nodes.count(), 7);
  await key('Control+z');
  assert.equal(await nodes.count(), 8);
  await click('preview');
  assert.equal(await nodes.count(), 0);

  await page.goto(file.href + '#guides');
  await page.locator('.snap-x').waitFor();
  await page.locator('[data-change=snapobjects]').uncheck();
  const title = page.locator('[data-layer="8"]');
  const left = async () => (await title.boundingBox()).x;
  const centered = await left();
  await drag(title, 4, 8);
  assert.equal(await left(), centered);
  await page.keyboard.down('Alt');
  await drag(title, 4, 8);
  await page.keyboard.up('Alt');
  assert.ok((await left()) > centered);
  await click('place-center');
  assert.equal(await left(), centered);
  await click('preview');
  assert.equal(await page.locator('.snap-lines').count(), 0);
  await page.goto(file.href + '#text');
  assert.equal(await field('content').inputValue(), 'Freshly roasted\nHighland coffee');

  await page.goto(file.href + '#image');
  const choose = (key, value) => page.locator('[data-change="' + key + '"]').selectOption(value);
  const canvas = page.locator('.paper canvas');
  await page.locator('.cropping').waitFor();
  await page.evaluate(() => document.fonts.ready);
  const image = () => canvas.evaluate((c) => c.toDataURL());
  const original = await image();
  await drag(page.locator('.cropping'), 12, 6);
  assert.ok((await image()) !== original);
  await click('undo');
  assert.ok((await image()) === original);
  await click('artturn-left');
  await click('artflip');
  await choose('tone', 'Threshold');
  assert.ok((await image()) !== original);
  await click('resetimage');
  assert.equal(await field('magnify').inputValue(), '100');

  await page.goto(file.href + '#barcode');
  await choose('sym', 'EAN-13');
  const feedback = page.locator('.code-error');
  await field('content').fill('400638133393');
  assert.match(await feedback.textContent(), /4006381333931/);
  await field('content').fill('4006381333934');
  assert.match(await feedback.textContent(), /check digit/);
  await click('preview');
  await click('export');
  assert.ok(await button('download').isDisabled());
  await click('back');
  await click('edit');
  await choose('sym', 'UPC-A');
  await field('content').fill('03600029145');
  assert.match(await feedback.textContent(), /036000291452/);
  await choose('sym', 'Code 128');
  await field('content').fill('pr05');
  assert.equal(await field('content').inputValue(), 'pr05');

  await page.goto(file.href + '#qr');
  await field('content').fill('WOOD-04');
  await choose('correction', 'H');
  await choose('quiet', '6');
  await key('Shift+e');
  await field('filename').fill('Label proof');
  const download = async (format) => {
    await click('format-' + format);
    const [result] = await Promise.all([page.waitForEvent('download'), click('download')]);
    assert.equal(result.suggestedFilename(), 'Label proof.' + format.toLowerCase());
    return readFile(await result.path());
  };
  await choose('filedpi', '300 dpi');
  const png = await download('PNG');
  const pixels = PNG.sync.read(png);
  assert.deepEqual([pixels.width, pixels.height], [567, 472]);
  assert.equal(png.readUInt32BE(png.indexOf('pHYs') + 4), Math.round(300 / 0.0254));
  assert.equal(jsQR(new Uint8ClampedArray(pixels.data), pixels.width, pixels.height)?.data, 'WOOD-04');
  const pdf = await PDFDocument.load(await download('PDF'));
  assert.equal(pdf.getPageCount(), 1);
  const { width, height } = pdf.getPage(0).getSize();
  assert.deepEqual(
    [width, height].map((pt) => Math.round((pt * 25.4) / 72)),
    [48, 40],
  );
  const svg = (await download('SVG')).toString();
  assert.match(svg, /width="48mm" height="40mm" viewBox="0 0 567 472"/);
  assert.match(svg, /<path d="M/);
  await click('edit');
  await click('preview');
  assert.equal(await canvas.evaluate((c) => c.width), 384);
  assert.deepEqual(errors, []);
  console.log(
    'Verified layers, shortcuts, CSV batches, local saves, simulated imports, text layout, paths, snapping, image adjustments, codes and exports.',
  );
} finally {
  await browser.close();
}
