// Exercise the built prototype with a temporary browser profile and no network.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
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

  await page.goto(file.href + '#calibration');
  await page.reload();
  await click('artproof');
  await page.evaluate(() => document.fonts.ready);
  const unshifted = await image();
  await click('offset-right');
  await click('offset-up');
  const shifted = await image();
  assert.ok(shifted !== unshifted);
  await click('applycal');
  assert.ok((await image()) === shifted);
  await click('export');
  assert.ok((await image()) === unshifted);
  await click('back');
  await click('printers');
  await click('model-2');
  await click('calibrate');
  const horizontal = page.locator('.cal-axis output').first();
  assert.equal(await horizontal.innerText(), '0 mm');
  await click('back');
  await click('printers');
  await click('model-0');
  await page.reload();
  assert.equal(await horizontal.innerText(), '+0.13 mm');
  await click('zero');
  await click('applycal');

  await page.goto(file.href + '#templates');
  await click('favorite-base0');
  await click('galleryscope-Starred');
  assert.equal(await page.locator('.design-card').count(), 1);
  await click('galleryscope-All');
  await choose('categoryfilter', 'Inventory');
  await page.locator('[data-find-design]').fill('Fasteners');
  assert.equal(await page.locator('.design-card').count(), 1);
  await click('newpattern');
  await field('designname').fill('Bolt bins');
  await field('foldername').fill('Workshop');
  await click('savepattern');
  await page.reload();
  await click('galleryscope-Mine');
  assert.match(await page.locator('.design-info').innerText(), /Workshop/);
  await page.locator('.design-open').click();
  await click('data');
  await page.locator('#mb-csv').setInputFiles({
    name: 'parts.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('headline,code\nPrivate inventory,AB1'),
  });
  await page.getByText('parts.csv', { exact: true }).waitFor();
  assert.equal(await button('pick-7').textContent(), 'Private inventory');
  await click('file');
  await click('recovery');
  assert.match(await page.locator('.draft-choice').first().innerText(), /Session/);
  assert.ok(!(await page.evaluate(() => JSON.stringify(localStorage).includes('Private inventory'))));

  await page.goto(file.href + '#text');
  await field('content').fill('New blend');
  await click('file');
  await field('name').fill('Draft roast');
  // Reload immediately, before the idle autosave timer fires.
  await page.reload();
  await page.goto(file.href + '#recovery');
  await page.getByText('Draft roast', { exact: true }).first().waitFor();
  await click('restoredraft');
  await click('file');
  assert.equal(await field('name').inputValue(), 'Draft roast copy');
  await click('recovery');
  await page.locator('[data-change=autosave]').uncheck();
  await click('askdraft');
  await click('discarddraft');
  await page.reload();
  assert.ok(!(await page.locator('[data-change=autosave]').isChecked()));
  assert.equal(await page.getByText('Draft roast', { exact: true }).count(), 0);

  await page.goto(file.href + '#sheets');
  const impose = (name) => page.locator('[data-impose="' + name + '"]');
  const sheetRows = () =>
    page.locator('[data-sheet-row]').evaluateAll((cells) => cells.map((cell) => Number(cell.dataset.sheetRow)));
  await impose('copies').fill('1');
  assert.deepEqual(await sheetRows(), [0, 1, 2, 3, 4, 5]);
  await click('slot-2');
  assert.deepEqual(await sheetRows(), [0, 1, 2, 3]);
  await click('turnsheet-next');
  assert.deepEqual(await sheetRows(), [4, 5]);
  await page.locator('[data-change=cutlines]').check();
  const [sheetFile] = await Promise.all([page.waitForEvent('download'), click('sheetpdf')]);
  const sheets = await PDFDocument.load(await readFile(await sheetFile.path()));
  assert.equal(sheets.getPageCount(), 2);
  const firstSheet = sheets.getPage(0);
  const mm = (points) => Math.round((points * 25.4) / 72);
  assert.deepEqual([mm(firstSheet.getWidth()), mm(firstSheet.getHeight())], [148, 105]);
  const pageCommands = (sheet) => {
    const streams = sheet.node.Contents();
    return Array.from({ length: streams.size() }, (_, i) => inflateSync(streams.lookup(i).contents).toString()).join(
      '',
    );
  };
  const firstPage = pageCommands(firstSheet);
  assert.equal(firstPage.match(/ Do/g)?.length, 4);
  assert.equal(pageCommands(sheets.getPage(1)).match(/ Do/g)?.length, 2);
  // The third slot starts 99 mm from the left and 54 mm above the bottom.
  const position = firstPage.match(/1 0 0 1 ([\d.]+) ([\d.]+) cm/);
  assert.deepEqual(position.slice(1).map(mm), [99, 54]);
  await impose('margin').fill('60');
  assert.ok(await button('sheetpdf').isDisabled());
  await impose('margin').fill('5');
  await click('output-printer');
  await click('batch');
  while (await button('minus').isEnabled()) await click('minus');
  await click('plus');
  await page.locator('[data-batch="1"]').uncheck();
  await click('output-sheets');
  assert.deepEqual(await sheetRows(), [0, 0, 2, 2, 3, 3]);
  await click('output-printer');
  await click('connect');
  await choose('fault', 'Out of labels');
  await click('back');
  assert.equal(await button('simulate').count(), 0);
  await click('connect');
  await click('retry');
  await page.getByText('Ready to simulate', { exact: true }).waitFor();
  await click('back');
  assert.equal(await button('simulate').textContent(), 'Simulate 10 labels');
  await click('simulate');
  await click('output-jobs');
  const originalJob = () => page.locator('.job-stage canvas').evaluate((c) => c.toDataURL());
  const firstRow = await originalJob();
  await click('jobrow-next');
  const thirdRow = await originalJob();
  assert.ok(firstRow !== thirdRow);
  await choose('repeatscope', 'This row');
  await click('jobplus');
  await click('reprint');
  assert.ok((await originalJob()) === thirdRow);
  assert.equal(await button('reprint').textContent(), 'Simulate 3 labels');
  await click('edit');
  await page.locator('[data-layer="6"]').click();
  await field('content').fill('Edited after printing');
  await click('print');
  await click('output-jobs');
  await click('job-1');
  assert.ok((await originalJob()) === firstRow);
  await click('clearjobs');
  await click('dropjobs');
  assert.equal(await page.locator('.job-link').count(), 0);
  assert.deepEqual(errors, []);
  console.log(
    'Verified editor tools, CSV batches, saves, exports, calibration, templates, recovery, sheet PDFs, connection failures and reprints.',
  );
} finally {
  await browser.close();
}
