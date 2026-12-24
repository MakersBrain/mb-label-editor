// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { drawShape } from './draw-shape.js';
import { expect, type Page } from '@playwright/test';
import { test } from './engine-fixture.js';
import { PDFDocument } from 'pdf-lib';
import { labelFileTypes } from '../../packages/studio-editor/src/formats/files.js';
import { openPanel, panelButton } from './panels.js';

/** Opens a menu-bar dialog, e.g. Label > Assets…. */
async function openMenu(page: Page, menu: string) {
  await page.getByLabel('Editor menus').getByText(menu, { exact: true }).click();
}
async function openDialog(page: Page, menu: string, item: string) {
  await page.getByLabel('Editor menus').getByText(menu, { exact: true }).click();
  await page.getByRole('button', { name: item }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

test('open, edit, save, and reload the installed shell offline', async ({ page, context }) => {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(error.stack ?? error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(message.text());
  });
  const fixture = await readFile(
    new URL('../../packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json', import.meta.url),
  );
  await page.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined }));
  await page.goto('/');
  await expect(page).toHaveTitle('MakersBrain Studio');
  const input = page.locator('input[type=file][accept*=".mbs.json"]');
  await expect(input, `browser errors: ${problems.join(' | ')}`).toBeAttached({ timeout: 5000 });
  await input.setInputFiles({ name: 'fixture.mbs.json', mimeType: 'application/json', buffer: fixture });
  await expect(page.locator('footer')).toContainText('Opened SDK compatibility');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await download).suggestedFilename()).toContain('.mbs.json');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect(page.locator('footer')).toContainText('Online');
  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveTitle('MakersBrain Studio');
  await expect(page.locator('footer')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Text', exact: true })).toBeVisible();
});

test('vector tools expose contextual geometry settings', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Spiral', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: 'spiral settings' })).toBeVisible();
  await expect(page.getByLabel('Turns')).toHaveValue('3');
  await page.getByRole('button', { name: '3D Box', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: 'box3d settings' })).toBeVisible();
  await page.getByLabel('Perspective').selectOption('two-point');
  await expect(page.getByLabel('Second X')).toBeVisible();
  await page.getByRole('button', { name: 'Pencil', exact: true }).click();
  await expect(page.getByRole('toolbar', { name: 'pencil settings' })).toBeVisible();
  await page.getByLabel('Pressure').check();
  await expect(page.getByLabel('Min width')).toBeVisible();
});

test('exports the current label as canonical JSON from the File menu', async ({ page }) => {
  await page.goto('/');
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const exported = await download;
  expect(exported.suggestedFilename()).toBe('Untitled label.mbs.json');
  const path = await exported.path();
  expect(path).not.toBeNull();
  const json = JSON.parse(await readFile(path!, 'utf8')) as { version: number; media: { unit: string } };
  expect(json).toMatchObject({ version: 5, media: { unit: 'micrometre' } });
  await expect(page.locator('footer')).toContainText('Exported JSON.');
});

test('fit-content continuous labels preview and export a finite resolved cut length', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const media = (await page.locator('.media').boundingBox())!;
  await page.mouse.move(media.x + 20, media.y + 20);
  await page.mouse.down();
  await page.mouse.move(media.x + 96, media.y + 58, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.element.rectangle')).toBeVisible();
  await openDialog(page, 'Label', 'Media & zones…');
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await dialog.getByLabel('Shape').selectOption('continuous');
  await expect(dialog.getByLabel('Length mode')).toBeEnabled();
  await dialog.getByLabel('Length mode').selectOption('fit-content');
  await expect(dialog.getByText('Calculated length (mm)')).not.toContainText('Calculating…', { timeout: 10000 });
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  await expect(page.locator('.media.continuous .cut-line')).toBeVisible();
  const cutLength = async () => Number((await page.locator('.cut-line').textContent())?.match(/[\d.]+/)?.[0]);
  // The canvas preview is debounced behind the dialog's own calculation; wait for the fitted length to replace the authored 30 mm.
  await expect.poll(cutLength).toBeLessThan(30);
  const initialCut = await cutLength();
  await page.getByLabel('Y (mm)').fill('40');
  await page.getByLabel('Y (mm)').press('Tab');
  await expect
    .poll(async () => Number((await page.locator('.cut-line').textContent())?.match(/[\d.]+/)?.[0]))
    .toBeGreaterThan(initialCut + 30);
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const path = await (await download).path();
  const canonical = JSON.parse(await readFile(path!, 'utf8')) as {
    media: { height: number; continuous: boolean };
    elements: Array<{ transform: { y: number } }>;
    extensions: Record<string, { continuousSettings?: { lengthMode?: string } }>;
  };
  expect(canonical.media.continuous).toBe(true);
  expect(canonical.media.height).toBeGreaterThan(0);
  expect(canonical.elements[0].transform.y).toBe(40_000);
  expect(canonical.extensions['makersbrain.editor:state'].continuousSettings?.lengthMode).toBe('fit-content');
  await openDialog(page, 'Label', 'Media & zones…');
  await page.getByRole('dialog', { name: 'Media & zones' }).getByLabel('Shape').selectOption('rectangle');
  await page.getByRole('button', { name: 'Close Media & zones' }).click();
  await page.getByText('File', { exact: true }).click();
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles(path!);
  await expect(page.locator('.media.continuous .cut-line')).toBeVisible();
  await openPanel(page, 'Layers');
  await page.getByRole('listitem').getByRole('button', { name: 'Rectangle', exact: true }).click();
  await openPanel(page, 'Properties');
  await expect(page.getByLabel('Y (mm)')).toHaveValue('40');
  await openDialog(page, 'Label', 'Media & zones…');
  const reopened = page.getByRole('dialog', { name: 'Media & zones' });
  await expect(reopened.getByLabel('Length mode')).toHaveValue('fit-content');
  await reopened.getByLabel('Length mode').selectOption('fixed');
  await reopened.getByLabel('Cut length (mm)').fill('20');
  await reopened.getByLabel('Cut length (mm)').press('Tab');
  await expect(reopened.getByRole('status')).toContainText('extends past the fixed cut line');
  await reopened.getByRole('button', { name: 'Close Media & zones' }).click();
});

test('continuous PNG and PDF exports use the resolved physical dimensions', async ({ page }) => {
  await page.goto('/');
  await openDialog(page, 'Label', 'Media & zones…');
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await dialog.getByLabel('Shape').selectOption('continuous');
  await dialog.getByLabel('Cut length (mm)').fill('30');
  await dialog.getByLabel('Cut length (mm)').press('Tab');
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  const pngDownload = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export PNG', exact: true }).click();
  const pngPath = await (await pngDownload).path();
  const png = await readFile(pngPath!);
  expect(png.readUInt32BE(16)).toBe(400);
  expect(png.readUInt32BE(20)).toBe(240);
  const pdfDownload = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export PDF', exact: true }).click();
  const pdfPath = await (await pdfDownload).path();
  const box = (await readFile(pdfPath!, 'latin1')).match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/);
  expect(box).not.toBeNull();
  expect(Number(box![1])).toBeCloseTo((50 * 72) / 25.4, 2);
  expect(Number(box![2])).toBeCloseTo((30 * 72) / 25.4, 2);
});

test('invalid continuous settings disable output until printer limits make them valid', async ({ page }) => {
  await page.goto('/');
  await openDialog(page, 'Label', 'Media & zones…');
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await dialog.getByLabel('Shape').selectOption('continuous');
  await dialog.getByLabel('Cut length (mm)').fill('2000');
  await dialog.getByLabel('Cut length (mm)').press('Tab');
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  await page.getByText('File', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export JSON', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Export PNG', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Export PDF', exact: true })).toBeDisabled();
  await page.getByText('File', { exact: true }).click();
  await page.getByLabel('Printer model').selectOption('ql-1110nwb');
  await page.getByText('File', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export JSON', exact: true })).toBeEnabled();
});

test('an unqualified printer cannot send a continuous label', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Printer');
  await openDialog(page, 'Label', 'Media & zones…');
  const media = page.getByRole('dialog', { name: 'Media & zones' });
  await media.getByLabel('Shape').selectOption('continuous');
  await media.getByRole('button', { name: 'Close Media & zones' }).click();
  await page.getByLabel('Printer model').selectOption('m200');
  await expect(page.getByRole('button', { name: 'Print label' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Print label' })).toHaveAttribute(
    'title',
    'The selected printer is not qualified for continuous media.',
  );
});

test('continuous CSV records resolve to variable lengths and gate batch cutting', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await page.getByRole('textbox', { name: 'Text', exact: true }).fill('{{name}}');
  await page.getByLabel('Overflow').selectOption('auto-height');
  await page.getByLabel('Width').fill('20');
  await page.getByLabel('Width').press('Tab');
  await page.getByLabel('Printer model').selectOption('ql-1110nwb');
  await openDialog(page, 'Label', 'Media & zones…');
  const media = page.getByRole('dialog', { name: 'Media & zones' });
  await media.getByLabel('Shape').selectOption('continuous');
  await media.getByLabel('Length mode').selectOption('fit-content');
  await media.getByRole('button', { name: 'Close Media & zones' }).click();
  await openPanel(page, 'Records');
  const data = page.locator('#sidebar-panel-data');
  await data.locator('input[type=file]').setInputFiles({
    name: 'records.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`name\nShort\n${'A very long shipping description '.repeat(4)}\n`),
  });
  await expect(data.getByText('2 records · 1 column')).toBeVisible();
  await page.getByLabel('Editor menus').getByText('Print', { exact: true }).click();
  await page.getByRole('button', { name: 'Batch printing…' }).click();
  const batch = page.getByRole('tabpanel', { name: 'Print labels' });
  const cutting = batch.getByLabel('Batch cutting');
  await expect(cutting).toBeVisible();
  expect(await cutting.locator('option').allTextContents()).toEqual(['After each label', 'Do not cut']);
  await batch.getByRole('button', { name: 'Calculate roll lengths' }).click();
  await expect(batch.getByText('Calculated 2 batch label length(s).')).toBeVisible({ timeout: 10_000 });
  const lengths = await batch.locator('tbody tr td:nth-child(2)').allTextContents();
  expect(lengths).toHaveLength(2);
  expect(Number.parseFloat(lengths[1])).toBeGreaterThan(Number.parseFloat(lengths[0]));
  await batch.getByLabel('Copies per record').fill('60');
  const pending = page.waitForEvent('download');
  await batch.getByRole('button', { name: 'Export batch PDF' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('label-batch.pdf');
  const pdf = await PDFDocument.load(await readFile(await download.path()));
  expect(pdf.getPageCount()).toBe(120);
  expect(pdf.getPage(59).getHeight()).toBeLessThan(pdf.getPage(60).getHeight());
});

test('selected elements follow the pointer before their move is committed', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  const element = page.locator('.element.selected');
  const before = await element.boundingBox();
  expect(before).not.toBeNull();
  const initialX = Number(await page.getByLabel('X (mm)').inputValue());
  const initialY = Number(await page.getByLabel('Y (mm)').inputValue());
  const center = { x: before!.x + before!.width / 2, y: before!.y + before!.height / 2 };
  await page.keyboard.down('Alt');
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 38, center.y + 19, { steps: 3 });
  // Drag previews are applied on the next animation frame.
  await expect.poll(async () => (await element.boundingBox())!.x).toBeCloseTo(before!.x + 38, 0);
  await expect.poll(async () => (await element.boundingBox())!.y).toBeCloseTo(before!.y + 19, 0);
  expect(Number(await page.getByLabel('X (mm)').inputValue())).toBe(initialX);
  expect(Number(await page.getByLabel('Y (mm)').inputValue())).toBe(initialY);
  await page.mouse.up();
  await page.keyboard.up('Alt');
  expect(Number(await page.getByLabel('X (mm)').inputValue())).toBeGreaterThan(initialX);
  expect(Number(await page.getByLabel('Y (mm)').inputValue())).toBeGreaterThan(initialY);
});

test('resizing shows the new size live before the pointer is released', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  const element = page.locator('.element.selected');
  const before = await element.boundingBox();
  expect(before).not.toBeNull();
  const initialWidth = await page.getByLabel('Width').inputValue();
  const handle = page.locator('.selection-box .handle.resize.se');
  const grip = await handle.boundingBox();
  expect(grip).not.toBeNull();
  const start = { x: grip!.x + grip!.width / 2, y: grip!.y + grip!.height / 2 };
  await page.keyboard.down('Alt');
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y + 24, { steps: 4 });
  await expect.poll(async () => (await element.boundingBox())!.width).toBeCloseTo(before!.width + 40, 0);
  await expect.poll(async () => (await element.boundingBox())!.height).toBeCloseTo(before!.height + 24, 0);
  const box = await page.locator('.selection-box').boundingBox();
  expect(box!.width).toBeCloseTo(before!.width + 40, 0);
  expect(await page.getByLabel('Width').inputValue()).toBe(initialWidth);
  await page.mouse.up();
  await page.keyboard.up('Alt');
  expect(Number(await page.getByLabel('Width').inputValue())).toBeGreaterThan(Number(initialWidth));
  const after = await element.boundingBox();
  expect(after!.width).toBeCloseTo(before!.width + 40, 0);
});

test('undo and redo shortcuts work and the shortcut viewer lists them', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await expect(page.locator('.element.rectangle')).toHaveCount(1);
  await page.locator('.viewport').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+z');
  await expect(page.locator('.element.rectangle')).toHaveCount(0);
  await page.keyboard.press('Control+Shift+z');
  await expect(page.locator('.element.rectangle')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+y');
  await expect(page.locator('.element.rectangle')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Undo/ }).first()).toHaveAttribute('title', /Undo \((Ctrl|Cmd)\+Z\)/);
  await page.keyboard.press('Shift+?');
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Undo', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Toggle keeping the aspect ratio')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await page
    .getByRole('button', { name: 'Help' })
    .or(page.locator('summary', { hasText: 'Help' }))
    .first()
    .click();
  await page.getByRole('button', { name: 'Keyboard shortcuts…' }).click();
  await expect(dialog).toBeVisible();
});

test('layers can hold an empty group, nest elements by drag and drop, and fold', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await drawShape(page, 'Ellipse');
  await openPanel(page, 'Layers');
  await page.getByRole('button', { name: '+ Group' }).click();
  const layers = page.locator('aside ol > li');
  await expect(layers).toHaveCount(3);
  const groupRow = layers.filter({ hasText: 'Group' });
  const rectangleRow = layers.filter({ hasText: 'Rectangle' });
  await expect(groupRow.locator('.count')).toHaveText('0');
  await rectangleRow.dragTo(groupRow);
  await expect(groupRow.locator('.count')).toHaveText('1');
  await expect(layers).toHaveCount(3);
  const nested = layers.filter({ hasText: 'Rectangle' });
  expect(await nested.evaluate((node) => parseFloat(getComputedStyle(node).paddingLeft))).toBeGreaterThan(8);
  expect(await groupRow.evaluate((node) => parseFloat(getComputedStyle(node).paddingLeft))).toBe(0);
  await groupRow.getByRole('button', { name: 'Collapse Group' }).click();
  await expect(layers).toHaveCount(2);
  await groupRow.getByRole('button', { name: 'Expand Group' }).click();
  await expect(layers).toHaveCount(3);
  await nested.dragTo(layers.filter({ hasText: 'Ellipse' }));
  await expect(groupRow.locator('.count')).toHaveText('0');
  expect(
    await layers.filter({ hasText: 'Rectangle' }).evaluate((node) => parseFloat(getComputedStyle(node).paddingLeft)),
  ).toBe(0);
});

test('a group can be dragged by its selection box and clicking a child selects the group', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await drawShape(page, 'Ellipse');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+g');
  await expect(page.getByLabel('Name')).toHaveValue('Group');
  const rectangle = page.locator('.element.rectangle');
  const ellipse = page.locator('.element.ellipse');
  const pan = page.locator('.pan');
  const panBefore = await pan.getAttribute('style');
  const rectBefore = await rectangle.boundingBox();
  const ellipseBefore = await ellipse.boundingBox();
  const grip = page.locator('.selection-move');
  await grip.hover();
  const box = (await grip.boundingBox())!;
  const grab = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.keyboard.down('Alt');
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 40, grab.y + 20, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  expect(await pan.getAttribute('style')).toBe(panBefore);
  const rectAfter = await rectangle.boundingBox();
  const ellipseAfter = await ellipse.boundingBox();
  expect(rectAfter!.x).toBeCloseTo(rectBefore!.x + 40, 0);
  expect(ellipseAfter!.y).toBeCloseTo(ellipseBefore!.y + 20, 0);
  await expect(page.getByLabel('Name')).toHaveValue('Group');
  await page.locator('.viewport').click({ position: { x: 5, y: 5 } });
  await rectangle.click({ force: true });
  await expect(page.getByLabel('Name')).toHaveValue('Group');
  await ellipse.dblclick({ force: true });
  await expect(page.getByLabel('Name')).toHaveValue('Ellipse');
});

test('hiding or locking a group applies to the elements inside it', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await drawShape(page, 'Ellipse');
  await page.keyboard.press('Control+a');
  await page.keyboard.press('Control+g');
  await openPanel(page, 'Layers');
  const groupRow = page.locator('aside ol > li').filter({ hasText: 'Group' });
  await groupRow.getByRole('button', { name: 'Hide' }).click();
  await expect(page.locator('.element.rectangle')).toHaveCount(0);
  await expect(page.locator('.element.ellipse')).toHaveCount(0);
  await groupRow.getByRole('button', { name: 'Show' }).click();
  await expect(page.locator('.element.rectangle')).toHaveCount(1);
  await groupRow.getByRole('button', { name: 'Lock' }).click();
  const ellipse = page.locator('.element.ellipse');
  const before = await ellipse.boundingBox();
  const center = { x: before!.x + before!.width / 2, y: before!.y + before!.height / 2 };
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  await page.mouse.move(center.x + 40, center.y + 20, { steps: 3 });
  await page.mouse.up();
  const after = await ellipse.boundingBox();
  expect(after!.x).toBeCloseTo(before!.x, 0);
  expect(after!.y).toBeCloseTo(before!.y, 0);
  await expect(
    page.locator('aside ol > li').filter({ hasText: 'Ellipse' }).getByRole('button', { name: 'Lock' }),
  ).toHaveAttribute('title', 'Locked by its group');
});

test('the template syntax reference explains transforms and evaluates expressions live', async ({ page }) => {
  await page.goto('/');
  await page.locator('summary', { hasText: 'Help' }).click();
  await page.getByRole('button', { name: 'Template syntax…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Template syntax' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Fixed decimals with half-up rounding', { exact: false })).toBeVisible();
  await expect(dialog.locator('output')).toHaveText('EUR 4.50');
  await dialog.getByLabel('Expression').fill('{{best_before | date:%d.%m.%Y | prefix:"Use by "}}');
  await expect(dialog.locator('output')).toHaveText('Use by 31.12.2026');
  await dialog.getByLabel('Expression').fill('{{missing}}');
  await expect(dialog.locator('.error')).toContainText('unknown field');
  await page.keyboard.press('Escape');
  await openPanel(page, 'Records');
  await page.getByRole('button', { name: 'Template syntax reference' }).click();
  await expect(dialog).toBeVisible();
});

test('the inspector switches between its tabs and rail pages and remembers the choice', async ({ page }) => {
  await page.goto('/');
  const propertiesTab = page.getByRole('tab', { name: 'Properties' });
  const layersTab = page.getByRole('tab', { name: 'Layers' });
  const printer = panelButton(page, 'Printer');
  await expect(propertiesTab).toHaveAttribute('aria-selected', 'true');
  await layersTab.click();
  await expect(page.getByRole('button', { name: '+ Group' })).toBeVisible();
  await expect(page.getByLabel('Connection')).toBeHidden();
  await printer.click();
  await expect(printer).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Connection')).toBeVisible();
  await expect(page.getByRole('button', { name: '+ Group' })).toBeHidden();
  await page.reload();
  await expect(printer).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Connection')).toBeVisible();
  await page.getByRole('button', { name: 'Back to Properties' }).click();
  await expect(propertiesTab).toHaveAttribute('aria-selected', 'true');
  await propertiesTab.focus();
  await page.keyboard.press('ArrowRight');
  await expect(layersTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: '+ Group' })).toBeVisible();
  await panelButton(page, 'Records').click();
  await page.getByRole('button', { name: 'Back to Layers' }).click();
  await expect(layersTab).toHaveAttribute('aria-selected', 'true');
  await expect(layersTab).toBeFocused();
  await panelButton(page, 'Records').click();
  await page.getByRole('complementary', { name: 'Inspector' }).getByRole('button', { name: 'Load sample CSV' }).focus();
  await page.keyboard.press('Escape');
  await expect(layersTab).toBeFocused();
  await panelButton(page, 'Printer').click();
  await panelButton(page, 'Printer').click();
  await expect(panelButton(page, 'Printer')).toHaveAttribute('aria-pressed', 'false');
  await expect(layersTab).toHaveAttribute('aria-selected', 'true');
  await openMenu(page, 'Label');
  await page.getByRole('button', { name: 'Assets…' }).click();
  await expect(panelButton(page, 'Assets')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('input[type=file][accept*="image"]')).toBeAttached();
  await expect(page.getByRole('button', { name: '+ Group' })).toBeHidden();
});

const assetChooser = (page: Page) => page.locator('#sidebar-panel-assets .asset-chooser');
/** Opens the Assets page on This browser, where the shipped artwork and bundled fonts live. */
async function browserAssets(page: Page) {
  await openPanel(page, 'Assets');
  await assetChooser(page).getByLabel('Asset source', { exact: true }).selectOption('browser');
  return assetChooser(page);
}

test('the Assets chooser searches This browser, picks a tile and inserts it from the chosen strip', async ({
  page,
}) => {
  await page.goto('/');
  const chooser = await browserAssets(page);
  const results = chooser.getByRole('list', { name: 'Graphics results' });
  const tile = results.getByRole('button', { name: /^Synthetic plus,/ });
  await expect(tile).toBeVisible();
  const unfiltered = await results.getByRole('button').count();
  expect(unfiltered).toBeGreaterThan(1);
  // Categories are part of what a search matches.
  const search = chooser.getByRole('searchbox', { name: 'Search graphics' });
  await search.fill('interface');
  await expect(tile).toBeVisible();
  await expect.poll(() => results.getByRole('button').count()).toBeLessThan(unfiltered);
  await tile.click();
  const picked = chooser.getByRole('group', { name: 'Chosen asset' });
  await expect(picked.locator('strong')).toHaveText('Synthetic plus');
  await picked.getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(page.locator('.element.svg')).toHaveCount(1);
  await search.fill('zzz-nothing');
  await expect(chooser.getByText('No matches', { exact: true })).toBeVisible();
});

test('an asset dragged from the chooser lands where it is dropped on the label', async ({ page }) => {
  await page.goto('/');
  const chooser = await browserAssets(page);
  const tile = chooser.getByRole('button', { name: /^Synthetic plus,/ });
  const media = page.locator('.media');
  const box = (await media.boundingBox())!;
  await tile.dragTo(media, { targetPosition: { x: box.width * 0.7, y: box.height * 0.6 } });
  const placed = page.locator('.element.svg');
  await expect(placed).toHaveCount(1);
  // The inserted graphic is selected, and the selection bar may shift the label, so measure from the label.
  const after = (await media.boundingBox())!;
  const bounds = (await placed.boundingBox())!;
  expect(bounds.x + bounds.width / 2 - after.x).toBeCloseTo(box.width * 0.7, -1);
  expect(bounds.y + bounds.height / 2 - after.y).toBeCloseTo(box.height * 0.6, -1);
  await openPanel(page, 'Layers');
  await expect(page.locator('aside ol > li').filter({ hasText: 'Synthetic plus' })).toHaveCount(1);
});

test('assets can be starred in the chooser and stay starred after a reload', async ({ page }) => {
  await page.goto('/');
  let chooser = await browserAssets(page);
  const picked = chooser.getByRole('group', { name: 'Chosen asset' });
  await chooser.getByRole('button', { name: /^Synthetic plus,/ }).click();
  await picked.getByRole('button', { name: 'Add to favourites' }).click();
  await expect(picked.getByRole('button', { name: 'Favourite', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  chooser = await browserAssets(page);
  await chooser.getByRole('button', { name: /^Synthetic plus,/ }).click();
  const star = chooser
    .getByRole('group', { name: 'Chosen asset' })
    .getByRole('button', { name: 'Favourite', exact: true });
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await star.click();
  await expect(
    chooser.getByRole('group', { name: 'Chosen asset' }).getByRole('button', { name: 'Add to favourites' }),
  ).toHaveAttribute('aria-pressed', 'false');
});

test('the side panel can be widened by dragging its edge and remembers the width', async ({ page }) => {
  await page.goto('/');
  const aside = page.locator('aside');
  const before = (await aside.boundingBox())!;
  const handle = page.getByRole('separator', { name: 'Resize side panel' });
  const grip = (await handle.boundingBox())!;
  await page.mouse.move(grip.x + grip.width / 2, grip.y + 200);
  await page.mouse.down();
  await page.mouse.move(grip.x + grip.width / 2 - 160, grip.y + 200, { steps: 5 });
  await page.mouse.up();
  const after = (await aside.boundingBox())!;
  expect(after.width).toBeCloseTo(before.width + 160, -1);
  await page.reload();
  expect((await page.locator('aside').boundingBox())!.width).toBeCloseTo(after.width, -1);
  await page.getByRole('separator', { name: 'Resize side panel' }).focus();
  await page.keyboard.press('ArrowRight');
  expect((await page.locator('aside').boundingBox())!.width).toBeCloseTo(after.width - 16, -1);
});

test('the data tab shows an editable sheet of imported records', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await expect(panel.getByRole('button', { name: 'Choose data' })).toBeEnabled();
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nJam,4.5\nTea,3\n') });
  const sheet = panel.getByRole('table', { name: 'Data records' });
  await expect(sheet.getByRole('textbox', { name: 'name, row 2' })).toHaveValue('Tea');
  await expect(panel.getByText('2 records · 2 columns')).toBeVisible();
  const cell = sheet.getByRole('textbox', { name: 'price, row 2' });
  await cell.fill('3.75');
  await cell.press('Enter');
  await expect(panel.locator('dd').nth(1)).toHaveText('3.75');
  await panel.getByRole('button', { name: 'Add row' }).click();
  await expect(panel.getByText('3 records · 2 columns')).toBeVisible();
  await sheet.getByRole('textbox', { name: 'name, row 3' }).fill('Honey');
  await sheet.getByRole('textbox', { name: 'name, row 3' }).press('Tab');
  await expect(panel.locator('dd').first()).toHaveText('Honey');
  await panel.getByLabel('New column name').fill('sku');
  await panel.getByRole('button', { name: 'Add column' }).click();
  await expect(sheet.getByRole('columnheader', { name: /sku/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Delete row 1' }).click();
  await expect(panel.getByText('2 records · 3 columns')).toBeVisible();
  await expect(sheet.getByRole('textbox', { name: 'name, row 1' })).toHaveValue('Tea');
  await page.keyboard.press('Control+z');
  await expect(panel.getByText('3 records · 3 columns')).toBeVisible();
});

test('selecting a row previews that record on the canvas', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const textField = page.locator('#sidebar-panel-properties').getByLabel('Text', { exact: true });
  await textField.fill('{{name | upper}} {{price | number:2}}');
  await textField.press('Tab');
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'items.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nJam,4.5\nTea,3\n') });
  const text = page.locator('.element.text span.text-body');
  await expect(text).toHaveText('JAM 4.50');
  await expect(page.locator('.record-badge')).toHaveText('Record 1 of 2');
  await panel.getByRole('button', { name: 'Preview record 2' }).click();
  await expect(text).toHaveText('TEA 3.00');
  await expect(page.locator('.record-badge')).toHaveText('Record 2 of 2');
  await panel.getByRole('table', { name: 'Data records' }).getByRole('textbox', { name: 'name, row 1' }).focus();
  await expect(text).toHaveText('JAM 4.50');
});

test('selection resize and label alignment controls are available on the canvas', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await expect(page.locator('.selection-box .resize')).toHaveCount(8);
  await page.getByLabel('Height').fill('6');
  await page.getByLabel('Height').press('Tab');
  let handle = await page.locator('.selection-box .resize.se').boundingBox();
  expect(handle).not.toBeNull();
  await page.keyboard.down('Shift');
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle!.x + handle!.width / 2 + 38, handle!.y + handle!.height / 2);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const proportionalWidth = Number(await page.getByLabel('Width').inputValue());
  const proportionalHeight = Number(await page.getByLabel('Height').inputValue());
  // The fields round to 0.01 mm, so a 6 mm height can move the shown ratio by up to about 0.002.
  expect(proportionalWidth / proportionalHeight).toBeCloseTo(2, 2);
  handle = await page.locator('.selection-box .resize.se').boundingBox();
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle!.x + handle!.width / 2 + 19, handle!.y + handle!.height / 2);
  await page.mouse.up();
  expect(Number(await page.getByLabel('Height').inputValue())).toBeCloseTo(proportionalHeight, 4);
  // Use the unscaled layout values. Inspector fields round each measurement to 0.01 mm.
  const edges = () =>
    page.locator('.selection-box').evaluate((box) => {
      const { left, top, width, height } = (box as HTMLElement).style;
      return { right: parseFloat(left) + parseFloat(width), bottom: parseFloat(top) + parseFloat(height) };
    });
  const anchored = await edges();
  handle = await page.locator('.selection-box .resize.nw').boundingBox();
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y + handle!.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle!.x + handle!.width / 2 + 12, handle!.y + handle!.height / 2 + 8);
  await page.mouse.up();
  const resized = await edges();
  expect(resized.right).toBeCloseTo(anchored.right, 3);
  expect(resized.bottom).toBeCloseTo(anchored.bottom, 3);
  await page.getByRole('button', { name: 'Align right', exact: true }).click();
  expect(Number(await page.getByLabel('X (mm)').inputValue())).toBeCloseTo(
    50 - Number(await page.getByLabel('Width').inputValue()),
    4,
  );
});

test('grouping selects the new group for immediate alignment', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await drawShape(page, 'Rectangle');
  await openPanel(page, 'Layers');
  await page
    .locator('#sidebar-panel-layers')
    .locator('button.name')
    .last()
    .click({ modifiers: ['Shift'] });
  await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Group', exact: true }).click();
  await expect(page.locator('li.selected')).toContainText('Group');
  await openPanel(page, 'Properties');
  await expect(page.getByText('2 child elements', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Align right', exact: true }).click();
  const width = Number(await page.getByLabel('Width').inputValue());
  expect(Number(await page.getByLabel('X (mm)').inputValue())).toBeCloseTo(50 - width, 4);
});

test('assigned elements align and snap in zone root coordinates', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await openDialog(page, 'Label', 'Media & zones…');
  const media = page.getByRole('dialog', { name: 'Media & zones' });
  await media.getByRole('button', { name: 'Add independent zone' }).click();
  const zone = media.getByRole('group', { name: 'Zone 1' });
  for (const [name, value] of [
    ['x', '20'],
    ['y', '5'],
    ['width', '20'],
    ['height', '15'],
  ] as const) {
    await zone.getByLabel(name, { exact: true }).fill(value);
    await zone.getByLabel(name, { exact: true }).press('Tab');
  }
  await media.getByRole('button', { name: 'Close Media & zones' }).click();
  const assigned = page.getByLabel('Assigned zone');
  await assigned.selectOption({ label: 'Zone 1' });
  expect(await assigned.inputValue()).not.toBe('');
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const saved = JSON.parse(await readFile((await (await download).path())!, 'utf8')) as {
    elements: Array<{ constraints?: { zone?: string } }>;
  };
  expect(saved.elements[0].constraints?.zone).toBe(await assigned.inputValue());
  await page.locator('.align-tools select').selectOption({ label: 'Zone 1' });
  await page.getByRole('button', { name: 'Align right', exact: true }).click();

  const width = Number(await page.getByLabel('Width').inputValue());
  expect(Number(await page.getByLabel('X (mm)').inputValue())).toBeCloseTo(20 - width, 4);
  const left = Number.parseFloat(
    await page.locator('.element.rectangle').evaluate((element) => (element as HTMLElement).style.left),
  );
  expect(left).toBeCloseTo((40 - width) * 3.7795275591, 3);
});

test('MB UI branding and semantic light/dark themes apply without inversion', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[title="MakersBrain Studio"]')).toBeVisible();
  const colors = await page.evaluate(() => {
    const editor = document.querySelector<HTMLElement>('.mb-studio');
    if (!editor) throw new Error('editor theme root is missing');
    document.documentElement.dataset.theme = 'light';
    const light = getComputedStyle(editor).backgroundColor;
    document.documentElement.dataset.theme = 'dark';
    const dark = getComputedStyle(editor).backgroundColor;
    return {
      light,
      dark,
      filter: getComputedStyle(document.documentElement).filter,
      shadcnPrimary: getComputedStyle(document.documentElement).getPropertyValue('--primary').trim(),
      mbAccent: getComputedStyle(document.documentElement).getPropertyValue('--mb-accent').trim(),
    };
  });
  expect(colors.light).not.toBe(colors.dark);
  expect(colors.filter).toBe('none');
  expect(colors.shadcnPrimary).toBe(colors.mbAccent);
});

test.describe('local printer persistence', () => {
  test.use({ serviceWorkers: 'block' });
  test('a saved IPP connection waits for an explicit refresh before probing localhost', async ({ page }) => {
    const connection = {
      id: 'brother-network',
      model: 'ql-1110nwb',
      status: 'idle',
      transport: { kind: 'ipp', uri: 'ipp://10.83.30.114:631/ipp/print' },
      media: { widthMm: 29, lengthMm: 62, keyword: 'om_brother-label-29x62mm_29x62mm' },
    };
    let applicationRequests = 0;
    await page.addInitScript(() => {
      localStorage.setItem('mb-local-api-token', 'test-token');
      localStorage.setItem('mb-local-api-connection', 'brother-network');
    });
    await page.route('http://127.0.0.1:9847/v1/**', async (route) => {
      const headers = {
        'access-control-allow-origin': route.request().headers()['origin'] ?? 'http://127.0.0.1:4173',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type,idempotency-key',
        'access-control-allow-private-network': 'true',
        'content-type': 'application/json',
      };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      applicationRequests++;
      const selected = new URL(route.request().url()).searchParams.has('connection');
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify(
          selected
            ? { connection, connected: true, status: 'idle', media: connection.media }
            : { connections: [connection], connected: false, status: 'not-connected', media: null },
        ),
      });
    });
    await page.goto('/');
    await openPanel(page, 'Printer');
    await expect(page.getByLabel('Printer model')).toBeVisible();
    expect(applicationRequests).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('mb-local-api-connection'))).toBe('brother-network');
    await openDialog(page, 'Print', 'Local service…');
    expect(applicationRequests).toBe(0);
    await page.getByRole('dialog', { name: 'Local service' }).getByRole('button', { name: 'Refresh' }).click();
    // The explicit refresh negotiates features before listing connections.
    await expect.poll(() => applicationRequests).toBe(2);
    await page.getByRole('button', { name: 'Close Local service' }).click();
    const selector = page.getByLabel('Connection');
    await expect(selector).toHaveValue('local');
    await expect(selector.locator('option:checked')).toHaveText('IPP · brother-network');
    await expect(page.getByLabel('Printer model')).toHaveValue('ql-1110nwb');
    await expect(page.getByText(/Saved by the local service as brother-network/)).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Printer model')).toBeVisible();
    expect(applicationRequests).toBe(2);
    expect(await page.evaluate(() => localStorage.getItem('mb-local-api-connection'))).toBe('brother-network');
  });
});

test.describe('local printer discovery and diagnostics', () => {
  test.use({ serviceWorkers: 'block' });
  test('runs discovery and capability-gated Brother diagnostics only after explicit actions', async ({ page }) => {
    const brother = {
      id: 'brother-network',
      model: 'ql-1110nwb',
      status: 'idle',
      transport: { kind: 'ipp', uri: 'ipp://brother.local:631/ipp/print' },
      operations: ['status', 'wifi-status', 'wifi-scan', 'system-report'],
    };
    const generic = {
      id: 'generic-network',
      model: 'pm241',
      status: 'ready',
      transport: { kind: 'tcp', address: 'printer.local:9100' },
      operations: ['status'],
    };
    const calls: string[] = [];
    let wifiStatusAttempts = 0;
    await page.addInitScript(() => {
      localStorage.setItem('mb-local-api-token', 'paired-token');
      localStorage.setItem('mb-local-api-connection', 'brother-network');
    });
    await page.route('http://127.0.0.1:9847/v1/**', async (route) => {
      const request = route.request();
      const headers = {
        'access-control-allow-origin': request.headers()['origin'] ?? 'http://127.0.0.1:4173',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type,idempotency-key',
        'access-control-allow-private-network': 'true',
        'content-type': 'application/json',
        'cache-control': 'no-store',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      calls.push(`${request.method()} ${request.url()}`);
      if (request.url().endsWith('/discovery'))
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            devices: [
              {
                transport: 'usb',
                address: 'usb:04f9:209b',
                name: 'Brother QL-1110NWB',
                matchedModel: 'ql-1110nwb',
                operations: brother.operations,
              },
            ],
            supportedTransports: ['usb', 'ipp'],
          }),
        });
      if (request.url().endsWith('/brother/wifi/status')) {
        wifiStatusAttempts++;
        if (wifiStatusAttempts === 1)
          return route.fulfill({ status: 503, headers, body: 'printer temporarily unavailable' });
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            connectionId: brother.id,
            status: {
              connected: true,
              ipAddress: '192.0.2.4',
              ssid: 'Workshop',
              encryption: 'aes',
              authentication: 'wpa2-psk',
              infrastructure: true,
              wirelessDirect: false,
            },
          }),
        });
      }
      if (request.url().endsWith('/brother/wifi/scan'))
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            connectionId: brother.id,
            accessPoints: [{ ssid: 'Workshop', channel: 6, power: -42, encrypted: true, enterprise: false }],
          }),
        });
      if (request.url().endsWith('/brother/report'))
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            connectionId: brother.id,
            redacted: true,
            sections: { General: { Model: 'QL-1110NWB' } },
          }),
        });
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({
          connections: [brother, generic],
          connected: false,
          status: 'not-connected',
          media: null,
        }),
      });
    });
    await page.goto('/');
    await openPanel(page, 'Printer');
    await expect(page.getByLabel('Printer model')).toBeVisible();
    await openDialog(page, 'Print', 'Local service…');
    const dialog = page.getByRole('dialog', { name: 'Local service' });
    expect(calls).toEqual([]);
    await dialog.getByRole('button', { name: 'Discover', exact: true }).click();
    await expect(dialog.getByText('Brother QL-1110NWB', { exact: true })).toBeVisible();
    expect(calls).toHaveLength(1);
    await dialog.getByRole('button', { name: 'Refresh' }).click();
    await expect(dialog.getByRole('button', { name: 'Wi-Fi status' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Scan Wi-Fi' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Redacted report' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: /configure wi-fi/i })).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Wi-Fi status' }).click();
    await expect(dialog.getByText(/503 Service Unavailable: printer temporarily unavailable/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Wi-Fi status' }).click();
    await expect(dialog.getByLabel('Brother Wi-Fi status')).toContainText('Workshop');
    await dialog.getByRole('button', { name: 'Scan Wi-Fi' }).click();
    await expect(dialog.getByRole('list', { name: 'Brother Wi-Fi networks' })).toContainText('channel 6');
    await dialog.getByRole('button', { name: 'Redacted report' }).click();
    await expect(dialog.getByLabel('Redacted Brother system report')).toContainText('QL-1110NWB');

    await dialog.getByLabel('Printer connection').selectOption('generic-network');
    await expect(dialog.getByRole('button', { name: 'Wi-Fi status' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Scan Wi-Fi' })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Redacted report' })).toHaveCount(0);
  });

  test('configures Brother Wi-Fi only through an explicit admin review and does not persist secrets', async ({
    page,
  }) => {
    const brother = {
      id: 'brother-usb',
      model: 'ql-1110nwb',
      status: 'idle',
      transport: { kind: 'usb', device: 'usb:04f9:209b:serial=E123' },
      operations: ['wifi-configure'],
    };
    const requests: { url: string; body: Record<string, unknown>; authorization: string | undefined }[] = [];
    await page.addInitScript(() => {
      localStorage.setItem('mb-local-api-token', 'print-token');
      localStorage.setItem('mb-local-api-connection', 'brother-usb');
    });
    await page.route('http://127.0.0.1:9847/v1/**', async (route) => {
      const request = route.request();
      const headers = {
        'access-control-allow-origin': request.headers().origin ?? 'http://127.0.0.1:4173',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type,idempotency-key',
        'access-control-allow-private-network': 'true',
        'content-type': 'application/json',
        'cache-control': 'no-store',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (request.url().endsWith('/admin/pair')) {
        expect(request.postDataJSON()).toEqual({ secret: 'admin-once' });
        expect(request.headers().authorization).toBeUndefined();
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ token: 'admin-token', expiresAt: '2030-01-01T00:10:00Z' }),
        });
      }
      if (
        request.url().includes('/brother/wifi/') &&
        (request.url().endsWith('/prepare') || request.url().endsWith('/configure'))
      ) {
        requests.push({
          url: request.url(),
          body: request.postDataJSON() as Record<string, unknown>,
          authorization: request.headers().authorization,
        });
        if (request.url().endsWith('/prepare'))
          return route.fulfill({
            status: 200,
            headers,
            body: JSON.stringify({
              approvalId: 'approval-1',
              expiresAt: 1893456000,
              connection: brother.id,
              device: brother.transport.device,
              ssid: 'Workshop',
              encryption: 'aes',
              authentication: 'wpa2-psk',
              infrastructure: true,
              wirelessDirect: false,
              reboot: true,
              recovery: 'Keep USB connected.',
            }),
          });
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({
            connection: brother.id,
            device: brother.transport.device,
            applied: true,
            reboot: true,
          }),
        });
      }
      return route.fulfill({
        status: 200,
        headers,
        body: JSON.stringify({ connections: [brother], connected: true, status: 'idle', media: null }),
      });
    });
    await page.goto('/');
    await openDialog(page, 'Print', 'Local service…');
    const dialog = page.getByRole('dialog', { name: 'Local service' });
    await dialog.getByRole('button', { name: 'Refresh' }).click();
    await expect(dialog.getByRole('button', { name: 'Review Wi-Fi configuration' })).toBeVisible();
    await expect(dialog.getByText('Review before applying')).toHaveCount(0);
    await dialog.getByLabel('One-time administrator pairing secret').fill('admin-once');
    await dialog.getByRole('button', { name: 'Authorize Wi-Fi administration' }).click();
    await expect(dialog.getByText(/Wi-Fi administration authorized until/)).toBeVisible();
    await dialog.getByLabel('Wi-Fi network name').fill('Workshop');
    await dialog.getByLabel('Wi-Fi password').fill('password-that-must-not-persist');
    await dialog.getByRole('button', { name: 'Review Wi-Fi configuration' }).click();
    await expect(dialog.getByLabel('Wi-Fi configuration review')).toContainText('Workshop');
    expect(requests).toHaveLength(1);
    expect(requests[0].authorization).toBe('Bearer admin-token');
    expect(requests[0].body.password).toBe('password-that-must-not-persist');
    await dialog.getByRole('button', { name: 'Apply Wi-Fi configuration' }).click();
    await expect(dialog.getByText(/Wi-Fi configuration sent; printer reboot requested/)).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(requests[1].body.approvalId).toBe('approval-1');
    expect(requests[1].authorization).toBe('Bearer admin-token');
    await expect(dialog.getByLabel('One-time administrator pairing secret')).toHaveValue('');
    await expect(dialog.getByLabel('Wi-Fi password')).toHaveValue('');
    await dialog.getByLabel('One-time administrator pairing secret').fill('secret-cleared-on-close');
    await dialog.getByLabel('Wi-Fi password').fill('password-cleared-on-close');
    await dialog.getByRole('button', { name: 'Close Local service' }).click();
    await openDialog(page, 'Print', 'Local service…');
    const reopened = page.getByRole('dialog', { name: 'Local service' });
    await reopened.getByRole('button', { name: 'Refresh' }).click();
    await expect(reopened.getByLabel('One-time administrator pairing secret')).toHaveValue('');
    await expect(reopened.getByLabel('Wi-Fi password')).toHaveValue('');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('admin-token');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('password-that-must-not-persist');
  });
});

test.describe('local printer pairing', () => {
  test.use({ serviceWorkers: 'allow' });
  test('pairing is user initiated and replaces the origin-bound browser grant', async ({ page }) => {
    let applicationRequests = 0;
    await page.addInitScript(() => localStorage.setItem('mb-local-api-token', 'old-token'));
    await page.route('http://127.0.0.1:9847/v1/**', async (route) => {
      const request = route.request();
      const headers = {
        'access-control-allow-origin': request.headers()['origin'] ?? 'http://127.0.0.1:4173',
        'access-control-allow-methods': 'GET,POST,OPTIONS',
        'access-control-allow-headers': 'authorization,content-type,idempotency-key',
        'access-control-allow-private-network': 'true',
        'content-type': 'application/json',
      };
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      applicationRequests++;
      if (request.url().endsWith('/pair')) {
        expect(JSON.parse(request.postData() ?? '{}')).toEqual({ secret: 'one-time' });
        return route.fulfill({
          status: 200,
          headers,
          body: JSON.stringify({ grantId: 'hosted', token: 'new-token', expiresAt: '2026-09-30T00:00:00Z' }),
        });
      }
      return route.fulfill({ status: 200, headers, body: JSON.stringify({ connections: [] }) });
    });
    await page.goto('/');
    await openDialog(page, 'Print', 'Local service…');
    expect(applicationRequests).toBe(0);
    await page.getByLabel('One-time pairing secret').fill('one-time');
    await page.getByRole('button', { name: 'Pair on localhost' }).dispatchEvent('click');
    // Pairing is followed by explicit feature negotiation and connection refresh.
    await expect.poll(() => applicationRequests).toBe(3);
    expect(await page.evaluate(() => localStorage.getItem('mb-local-api-token'))).toBe('new-token');
  });

  test('an unreachable daemon or denied Local Network Access has actionable recovery text', async ({ page }) => {
    await page.route('http://127.0.0.1:9847/v1/**', (route) => route.abort('connectionrefused'));
    await page.goto('/');
    await openDialog(page, 'Print', 'Local service…');
    await expect(
      page.getByRole('dialog', { name: 'Local service' }).getByRole('button', { name: 'Discover', exact: true }),
    ).toBeDisabled();
    await page.getByLabel('One-time pairing secret').fill('one-time');
    await page.getByRole('button', { name: 'Pair on localhost' }).dispatchEvent('click');
    await expect(page.getByText(/Local service unavailable or Local Network Access was denied/)).toBeVisible();
    await expect(page.getByText(/start mb-printer api, then retry/)).toBeVisible();
  });

  test('origin rejection and an expired pairing secret have distinct recovery text', async ({ page }) => {
    let status = 403;
    await page.route('http://127.0.0.1:9847/v1/**', async (route) => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({
          status: 204,
          headers: {
            'access-control-allow-origin': route.request().headers()['origin'] ?? 'http://127.0.0.1:4173',
            'access-control-allow-methods': 'GET,POST,OPTIONS',
            'access-control-allow-headers': 'authorization,content-type,idempotency-key',
            'access-control-allow-private-network': 'true',
          },
        });
      }
      return route.fulfill({ status, contentType: 'application/json', body: '{}' });
    });
    await page.goto('/');
    await openDialog(page, 'Print', 'Local service…');
    const secret = page.getByLabel('One-time pairing secret');
    await secret.fill('wrong-origin');
    await page.getByRole('button', { name: 'Pair on localhost' }).dispatchEvent('click');
    await expect(page.getByText(/exact editor origin.*STUDIO_ORIGINS/i)).toBeVisible();

    status = 401;
    await secret.fill('expired');
    await page.getByRole('button', { name: 'Pair on localhost' }).dispatchEvent('click');
    await expect(page.getByText(/secret expired.*fresh one-time secret/i)).toBeVisible();
  });
});

test('touch gestures, rulers, local SVG import, and autosave recovery work', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await expect(page.locator('.ruler.horizontal')).toBeVisible();
  await expect(page.locator('.ruler.vertical')).toBeVisible();
  const viewport = page.getByRole('application', { name: 'Label canvas' });
  await viewport.dispatchEvent('pointerdown', { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 });
  await viewport.dispatchEvent('pointerdown', { pointerId: 2, pointerType: 'touch', clientX: 200, clientY: 100 });
  await viewport.dispatchEvent('pointermove', { pointerId: 2, pointerType: 'touch', clientX: 260, clientY: 100 });
  await viewport.dispatchEvent('pointerup', { pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 100 });
  await viewport.dispatchEvent('pointerup', { pointerId: 2, pointerType: 'touch', clientX: 260, clientY: 100 });
  await expect(page.locator('input.zoom')).toBeVisible();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0C2 0 8 10 10 10z"/></svg>';
  await openPanel(page, 'Assets');
  await page
    .locator('input[type=file][accept*="image"]')
    .setInputFiles({ name: 'local.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await expect(page.locator('aside ol > li').filter({ hasText: 'local.svg' })).toHaveCount(1);
  await expect(page.locator('.element.path')).toHaveCount(1);
  await openPanel(page, 'Printer');
  await page.locator('.element.path').click();
  await expect(page.locator('.element.path')).toHaveClass(/selected/);
  await page.getByRole('button', { name: 'Nodes', exact: true }).click();
  await expect(page.getByLabel('Path nodes')).toBeVisible();
  await openPanel(page, 'Properties');
  const pathData = page.getByLabel('Path data');
  const originalPathData = await pathData.inputValue();
  const control = page.locator('.path-editor circle.control').first();
  await expect(page.locator('.path-editor circle.control')).toHaveCount(2);
  const controlBox = await control.boundingBox();
  expect(controlBox).not.toBeNull();
  const controlCenter = { x: controlBox!.x + controlBox!.width / 2, y: controlBox!.y + controlBox!.height / 2 };
  await page.mouse.move(controlCenter.x, controlCenter.y);
  await page.mouse.down();
  await page.mouse.move(controlCenter.x + 18, controlCenter.y + 12, { steps: 2 });
  await page.mouse.up();
  await expect(pathData).not.toHaveValue(originalPathData);
  await expect(pathData).toBeVisible();
  await pathData.fill('M0 0 L1 0 L1 1 L0 1 Z');
  await pathData.press('Tab');
  await expect(pathData).toHaveValue('M0 0 L1 0 L1 1 L0 1 Z');
  await page.waitForTimeout(1700);
  const autosaves = await page.evaluate(
    async () =>
      await new Promise<number>((resolve, reject) => {
        const request = indexedDB.open('makersbrain-studio');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const count = request.result.transaction('autosaves').objectStore('autosaves').count();
          count.onsuccess = () => resolve(count.result);
          count.onerror = () => reject(count.error);
        };
      }),
  );
  expect(autosaves).toBeGreaterThan(0);
  await page.reload();
  await expect(page.locator('footer')).toContainText('Recovered autosave');
  await openPanel(page, 'Assets');
  await expect(page.locator('aside ol > li').filter({ hasText: 'local.svg' })).toHaveCount(1);
});

test('wheel navigation and selection keyboard nudging work on the canvas', async ({ page }) => {
  await page.goto('/');
  const viewport = page.getByRole('application', { name: 'Label canvas' });
  const pan = page.locator('.pan');
  const initial = await pan.getAttribute('style');
  const initialZoom = await page.locator('input.zoom').inputValue();
  await viewport.dispatchEvent('wheel', { deltaY: 120, clientX: 300, clientY: 200 });
  await expect(page.locator('input.zoom')).not.toHaveValue(initialZoom);
  const zoomed = await pan.getAttribute('style');
  expect(zoomed).not.toBe(initial);
  await viewport.dispatchEvent('wheel', { deltaY: 40, shiftKey: true });
  const horizontal = await pan.getAttribute('style');
  expect(horizontal).not.toBe(zoomed);
  await viewport.dispatchEvent('wheel', { deltaY: 40, ctrlKey: true });
  expect(await pan.getAttribute('style')).not.toBe(horizontal);
  await drawShape(page, 'Rectangle');
  const element = page.locator('.element.rectangle');
  await element.click();
  await expect(element).toHaveClass(/selected/);
  const before = await element.getAttribute('style');
  await page.keyboard.press('ArrowRight');
  expect(await element.getAttribute('style')).not.toBe(before);
});

test('compiled SDK rejects an unknown canonical field before replacing the document', async ({ page }) => {
  const fixture = JSON.parse(
    await readFile(
      new URL('../../packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json', import.meta.url),
      'utf8',
    ),
  ) as Record<string, unknown>;
  fixture.unknownField = true;
  await page.goto('/');
  await page.locator('input[type=file][accept*=".mbs.json"]').setInputFiles({
    name: 'invalid.mbs.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(fixture)),
  });
  await expect(page.locator('footer')).toContainText('Document validation failed');
  await expect(page.locator('footer')).not.toContainText('Opened SDK compatibility');
});

test('authoritative SDK renders a zone-local element with one non-origin translation', async ({ page }) => {
  await page.goto('/');
  const bounds = await page.evaluate(async () => {
    const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
    const sdk = await loadPrinterSdk();
    const now = '2026-01-01T00:00:00Z';
    const document = {
      version: 4 as const,
      id: 'zone-render',
      title: 'Zone render',
      media: {
        width: 60,
        height: 30,
        unit: 'mm' as const,
        dpi: 203,
        orientation: 'portrait' as const,
        printableBounds: { x: 0, y: 0, width: 60, height: 30 },
        shape: 'die-cut' as const,
        zones: [{ id: 'right', name: 'Right', x: 25, y: 0, width: 20, height: 20 }],
      },
      coordinateSystem: { unit: 'mm' as const, origin: 'top-left' as const },
      elements: [
        {
          id: 'box',
          name: 'Box',
          type: 'rectangle' as const,
          strokeWidth: 0.2,
          filled: true,
          transform: { x: 1, y: 2, width: 2, height: 2, rotation: 0 },
          zIndex: 0,
          visible: true,
          locked: false,
          constraints: [{ kind: 'zone' as const, value: 'right' }],
        },
      ],
      resources: [],
      fonts: [],
      createdAt: now,
      modifiedAt: now,
    };
    const raster = await sdk.render(document);
    let minX = raster.width,
      maxX = -1;
    for (let offset = 0; offset < raster.rgba.length; offset += 4) {
      if (raster.rgba[offset] < 128) {
        const x = (offset / 4) % raster.width;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x);
      }
    }
    return { minX, maxX, width: raster.width };
  });
  expect(bounds.minX).toBeGreaterThan(200);
  expect(bounds.minX).toBeLessThan(215);
  expect(bounds.maxX).toBeLessThan(235);
});

test('browser document library saves and reopens a label', async ({ page }) => {
  await page.goto('/');
  await openDialog(page, 'Label', 'Library…');
  await page.getByRole('button', { name: 'Save to browser' }).click();
  await expect(page.getByText(/Saved Untitled label to this browser/)).toBeVisible();
  await page.getByRole('button', { name: 'New label' }).click();
  await page.getByRole('button', { name: 'Untitled label', exact: true }).click();
  await expect(page.getByText(/Opened Untitled label from this browser/)).toBeVisible();
});

test('offline WASM exports PNG/PDF and imports the first PDF page', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
    const sdk = await loadPrinterSdk();
    const now = '2026-01-01T00:00:00Z';
    const document = {
      version: 4 as const,
      id: 'pdf-roundtrip',
      title: 'PDF',
      media: {
        width: 50,
        height: 30,
        unit: 'mm' as const,
        dpi: 203,
        orientation: 'portrait' as const,
        printableBounds: { x: 0, y: 0, width: 50, height: 30 },
        shape: 'die-cut' as const,
      },
      coordinateSystem: { unit: 'mm' as const, origin: 'top-left' as const },
      elements: [],
      resources: [],
      fonts: [],
      createdAt: now,
      modifiedAt: now,
    };
    const png = await sdk.exportPng(document);
    const pdf = await sdk.exportPdf([document]);
    const imported = await sdk.importFirstPdfPage(pdf, 203);
    return { png: [...png.slice(0, 8)], pdf: [...pdf.slice(0, 4)], width: imported.widthMm, height: imported.heightMm };
  });
  expect(result.png).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
  expect(result.pdf).toEqual([37, 80, 68, 70]);
  expect(result.width).toBeCloseTo(50, 1);
  expect(result.height).toBeCloseTo(30, 1);
});

test('classic sheet preview and PDF export use the compiled Rust planner', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Printer model').focus();
  await page.locator('.menubar').getByText('Print', { exact: true }).click();
  await page.getByRole('button', { name: 'Label sheet…' }).click();
  const dialog = page.getByRole('tabpanel', { name: 'Label sheet' });
  await dialog.getByRole('combobox', { name: 'Label sheet' }).selectOption({ label: 'Custom grid…' });
  await expect(dialog.getByLabel('First unused label')).toBeVisible();
  await expect(dialog.getByText(/1 page · 24 labels per full sheet/)).toBeVisible();
  const pending = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export sheet PDF' }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('label-sheet.pdf');
  const path = await download.path();
  expect(path).toBeTruthy();
  expect((await readFile(path!)).subarray(0, 4).toString()).toBe('%PDF');
  await expect(page.locator('footer')).toContainText('Sheet PDF ready: 1 page.');
});

test('File System Access open picker validates and opens v4', async ({ page }) => {
  const fixture = await readFile(
    new URL('../../packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json', import.meta.url),
    'utf8',
  );
  await page.addInitScript(
    (source) =>
      Object.defineProperty(window, 'showOpenFilePicker', {
        value: async () => [
          { getFile: async () => new File([source], 'picker.mbs.json', { type: 'application/json' }) },
        ],
      }),
    fixture,
  );
  await page.goto('/');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Open picker' }).click();
  await expect(page.locator('footer')).toContainText('Opened SDK compatibility');
});

test('canvas elements stay unfilled on hover and the grid survives the thermal preview', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const element = page.locator('.element').first();
  await element.hover();
  expect(await element.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgba(0, 0, 0, 0)');
  await page.getByRole('button', { name: 'Thermal preview', exact: true }).click();
  const raster = page.locator('.media canvas');
  await expect(raster).toBeAttached({ timeout: 20000 });
  expect(await raster.evaluate((node) => getComputedStyle(node).mixBlendMode)).toBe('multiply');
  expect(await page.locator('.media').evaluate((node) => getComputedStyle(node).backgroundImage)).toContain(
    'linear-gradient',
  );
});

test('editable vector shapes render in the thermal preview', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Star');
  await page.getByRole('button', { name: 'Thermal preview', exact: true }).click();
  await expect(page.locator('canvas[aria-label="Exact thermal SDK preview"]')).toBeAttached({ timeout: 20000 });
});

test('boolean toolbar unions two selected vector shapes', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await drawShape(page, 'Rectangle');
  await page.keyboard.press('Control+a');
  const union = page.getByRole('button', { name: 'Union', exact: true });
  await expect(union).toBeEnabled();
  await union.click();
  await expect(page.locator('.element.path')).toHaveCount(1);
  await expect(page.locator('.element.rectangle')).toHaveCount(0);
});

test('File menu exports generated QR and barcode vectors as SVG', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  await page.locator('button.tool[aria-label="QR"]').click();
  await page.getByRole('combobox', { name: 'QR size' }).selectOption('full');
  await expect(page.getByLabel('Quiet zone (modules)')).toHaveValue('0');
  await page.locator('button.tool[aria-label="Barcode"]').click();
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export SVG', exact: true }).click();
  const path = await (await download).path();
  const svg = await readFile(path!, 'utf8');
  expect(svg).toContain('data-mb="qr"');
  expect(svg).toContain('data-mb-quiet-zone="0"');
  expect(svg).toContain('data-mb-fit-to-box="true"');
  expect(svg).toContain('data-mb="barcode"');
  expect(svg).toContain('data-mb-symbology="code128"');
  expect(svg).toContain('<path');
});

test('the thermal preview resamples the printer raster to the size it is shown at', async ({ page }) => {
  await page.goto('/');
  // Hairline strokes vanish under nearest-neighbour downscaling, which is exactly what the preview must avoid.
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none" stroke="#000" stroke-width="0.4">' +
    Array.from({ length: 20 }, (_, i) => `<circle cx="50" cy="50" r="${2 + i * 2.3}"/>`).join('') +
    '</svg>';
  await openPanel(page, 'Assets');
  await page
    .locator('input[type=file][accept*="image"]')
    .setInputFiles({ name: 'rings.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  await expect(page.locator('aside ol > li').filter({ hasText: 'rings.svg' })).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Downsampling only happens when the label is shown smaller than the printer raster, so leave fit-to-view for 100%.
  await page.getByTitle('Zoom presets').click();
  await page.getByRole('button', { name: /^100%/ }).click();
  await page.getByLabel('Printer model').focus();
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Thermal preview' }).click();
  const raster = page.locator('canvas[aria-label="Exact thermal SDK preview"]');
  await expect(raster).toBeAttached({ timeout: 10000 });
  await expect
    .poll(async () => raster.evaluate((node) => (node as HTMLCanvasElement).width), { timeout: 10000 })
    .toBeGreaterThan(0);
  await page.locator('.media').screenshot({ path: process.env.MB_PREVIEW_SHOT ?? 'test-results/thermal-preview.png' });
  const sizes = await raster.evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const shown = canvas.getBoundingClientRect();
    return {
      backing: canvas.width,
      shown: shown.width * devicePixelRatio,
      dpiWidth: Math.round(((canvas.clientWidth / 3.7795275591) * 300) / 25.4),
      rendering: getComputedStyle(canvas).imageRendering,
    };
  });
  expect(sizes.backing).toBeLessThan(sizes.dpiWidth);
  expect(Math.abs(sizes.backing - sizes.shown)).toBeLessThanOrEqual(2);
  expect(sizes.rendering).not.toBe('pixelated');
  const ink = await raster.evaluate((node) => {
    const canvas = node as HTMLCanvasElement;
    const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i] < 200) dark++;
    return dark / (data.length / 4);
  });
  expect(ink).toBeGreaterThan(0.02);
});
test('webp imports transcode to a printable halftone png', async ({ page }) => {
  await page.goto('/');
  const webp = await page.evaluate(async () => {
    const canvas = new OffscreenCanvas(48, 48);
    const context = canvas.getContext('2d')!;
    const gradient = context.createLinearGradient(0, 0, 48, 48);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(1, '#fff');
    context.fillStyle = gradient;
    context.fillRect(0, 0, 48, 48);
    return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/webp' })).arrayBuffer())];
  });
  await openPanel(page, 'Assets');
  const imageInput = page.locator('input[type=file][accept*="webp"]');
  await imageInput.setInputFiles({ name: 'photo.webp', mimeType: 'image/webp', buffer: Buffer.from(webp) });
  // Placing the same cached bytes again must keep the second resource ID valid.
  await imageInput.setInputFiles({ name: 'photo.webp', mimeType: 'image/webp', buffer: Buffer.from(webp) });
  await expect(page.getByText('Imported and placed photo.webp')).toBeVisible();
  await openPanel(page, 'Layers');
  await expect(page.locator('img.asset')).toHaveCount(2);
  const asset = page.locator('img.asset').first();
  await expect(asset).toBeAttached();
  expect(await asset.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
  const tones = await asset.evaluate(async (node: HTMLImageElement) => {
    await node.decode();
    const canvas = document.createElement('canvas');
    canvas.width = node.naturalWidth;
    canvas.height = node.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(node, 0, 0);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let black = 0,
      white = 0;
    for (let index = 0; index < data.length; index += 4) data[index] < 128 ? black++ : white++;
    return { black, white };
  });
  expect(tones.black).toBeGreaterThan(0);
  expect(tones.white).toBeGreaterThan(0);
  await page.getByLabel('Printer model').focus();
  await page.getByRole('group', { name: 'Rendering mode' }).getByRole('button', { name: 'Thermal preview' }).click();
  await expect(page.locator('.media canvas')).toBeAttached({ timeout: 10000 });
  await expect(page.locator('.media ~ .error, .error')).toHaveCount(0);
});

test(
  'the compiled SDK builds a Brother status plan and decodes the reply',
  { tag: '@direct-print' },
  async ({ page }) => {
    await page.goto('/');
    const probe = await page.evaluate(async () => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const sdk = await loadPrinterSdk();
      const printers = await sdk.printerDefinitions();
      const brother = printers.find((item) => item.id === 'ql-1110nwb')!;
      const plan = await sdk.statusPlan!(brother);
      const reply = new Uint8Array(32);
      reply.set([0x80, 0x20, 0x42]);
      reply[10] = 62;
      reply[11] = 0x0b;
      reply[17] = 29;
      reply[8] = 1;
      const parsed = await sdk.parseStatus!(brother, [reply]);
      let unsupported = {};
      try {
        await sdk.statusPlan!(printers.find((item) => item.id === 'pm241')!);
      } catch (error) {
        // The printer module's wire error, with its code's fixed message (story E2-37).
        const { name, code, message } = error as Error & { code: string };
        unsupported = { name, code, message };
      }
      return {
        request: [...(plan.actions.filter((action) => action.type === 'write').at(-1) as { data: Uint8Array }).data],
        last: plan.actions.at(-1)?.type,
        validate: (plan.actions.at(-1) as { validate?: string }).validate,
        raster: plan.actions.some((action) => action.type === 'write' && action.chunkable),
        status: {
          width: parsed.mediaWidthMm,
          length: parsed.mediaLengthMm,
          type: parsed.mediaType,
          errors: parsed.errors,
        },
        unsupported,
      };
    });
    expect(probe.request).toEqual([0x1b, 0x69, 0x53]);
    expect(probe.last).toBe('wait-response');
    expect(probe.validate).toBe('brother-status32');
    expect(probe.raster).toBe(false);
    expect(probe.status).toEqual({ width: 62, length: 29, type: 'die-cut', errors: ['no media'] });
    expect(probe.unsupported).toEqual({
      name: 'PrinterModuleError',
      code: 'printer.status_unsupported',
      message: 'This printer cannot report its status.',
    });
  },
);

test(
  'the compiled SDK queries Phomemo status and decodes notification frames',
  { tag: '@direct-print' },
  async ({ page }) => {
    await page.goto('/');
    const probe = await page.evaluate(async () => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const sdk = await loadPrinterSdk();
      const printers = await sdk.printerDefinitions();
      const phomemo = printers.find((item) => item.id === 'm110')!;
      const plan = await sdk.statusPlan!(phomemo);
      const parsed = await sdk.parseStatus!(phomemo, [
        Uint8Array.from([0x1a, 0x04, 0xa2]),
        Uint8Array.from([0x1a, 0x05, 0x98]),
        Uint8Array.from([0x1a, 0x06, 0x88]),
        Uint8Array.from([0x1a, 0x08, 0x4d, 0x42, 0x31]),
      ]);
      return {
        subscribes: plan.actions[0]?.type,
        queries: plan.actions
          .filter((action) => action.type === 'write')
          .map((action) => [...(action as { data: Uint8Array }).data]),
        status: {
          battery: parsed.battery,
          cover: parsed.cover,
          paper: parsed.paper,
          serial: parsed.serial,
          errors: parsed.errors,
        },
      };
    });
    expect(probe.subscribes).toBe('subscribe');
    expect(probe.queries[0]).toEqual([0x1f, 0x11, 0x08]);
    expect(probe.queries).toHaveLength(6);
    expect(probe.status).toEqual({ battery: 5, cover: 'closed', paper: 'out', serial: 'MB1', errors: ['no media'] });
  },
);

test(
  'the SDK lists the media a model can carry and names what it reported',
  { tag: '@direct-print' },
  async ({ page }) => {
    await page.goto('/');
    const probe = await page.evaluate(async () => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const sdk = await loadPrinterSdk();
      const printers = await sdk.printerDefinitions();
      const find = (id: string) => printers.find((item) => item.id === id)!;
      const list = async (id: string) => (await sdk.mediaPresets!(find(id))).map((item) => item.id);
      const brother = await sdk.mediaPresets!(find('ql-1110nwb'));
      const reply = new Uint8Array(32);
      reply.set([0x80, 0x20, 0x42]);
      reply[10] = 62;
      reply[11] = 0x0b;
      reply[17] = 29;
      const status = await sdk.parseStatus!(find('ql-1110nwb'), [reply]);
      return {
        brother: brother.map((item) => item.id),
        narrow: await list('m110'),
        wide: await list('m200'),
        tape: await list('p12'),
        media: status.media?.name,
      };
    });
    expect(probe.brother).toContain('62x29');
    expect(probe.brother).toContain('102x152');
    expect(probe.narrow).toContain('40x30');
    expect(probe.narrow).not.toContain('60x40');
    expect(probe.wide).toContain('60x40');
    expect(probe.tape.every((id) => ['30x6', '50x12', '40x12', '30x12'].includes(id))).toBe(true);
    expect(probe.media).toBe('62mm x 29mm');
  },
);

test('the label takes its size from the media the printer reports', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Printer');
  await page.getByLabel('Printer model').focus();
  await page.getByLabel('Printer model').selectOption('ql-1110nwb');
  // Answer the status query from a stub transport instead of real hardware.
  await page.evaluate(() => {
    const reply = new Uint8Array(32);
    reply.set([0x80, 0x20, 0x42]);
    reply[10] = 62;
    reply[11] = 0x0b;
    reply[17] = 29;
    const device = {
      opened: true,
      configuration: {
        interfaces: [
          {
            interfaceNumber: 0,
            alternates: [
              {
                alternateSetting: 0,
                endpoints: [
                  { direction: 'out', type: 'bulk', endpointNumber: 1, packetSize: 64 },
                  { direction: 'in', type: 'bulk', endpointNumber: 2, packetSize: 64 },
                ],
              },
            ],
          },
        ],
      },
      open: async () => {},
      close: async () => {},
      selectConfiguration: async () => {},
      claimInterface: async () => {},
      selectAlternateInterface: async () => {},
      transferOut: async (_endpoint: number, data: ArrayBuffer) => ({ status: 'ok', bytesWritten: data.byteLength }),
      transferIn: async () => ({ status: 'ok', data: new DataView(reply.buffer) }),
    };
    // navigator.usb is a prototype accessor, so it has to be replaced outright.
    Object.defineProperty(navigator, 'usb', { configurable: true, value: { requestDevice: async () => device } });
  });
  await page.getByLabel('Connection').selectOption('usb');
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.locator('.media-summary')).toContainText('62mm x 29mm');
  await expect(page.locator('footer')).toContainText('Label media set to 62 × 29 mm');
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('width')).toHaveValue('62');
  await expect(dialog.getByLabel('height')).toHaveValue('29');
});

test('the safe area follows the label edges through new label creation and stock changes', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Printer model').selectOption('m110s');
  await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  const home = page.getByRole('main', { name: 'What are you making?' });
  await home.getByRole('button', { name: 'Set label stock' }).click();
  await home.getByLabel('Width (mm)').fill('60');
  await home.getByLabel('Height (mm)').fill('40');
  await home.getByRole('button', { name: 'Create label' }).click();
  const dialog = page.getByRole('dialog');
  await openDialog(page, 'Label', 'Media & zones…');
  await dialog.getByLabel('Media for this printer').selectOption('40x30:rectangle');
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  const label = page.locator('.media');
  const guide = page.getByLabel('Safe area', { exact: true });
  await expect(page.locator('.statusbar .label-info')).toContainText('40 × 30 mm');
  await expect
    .poll(async () => (await label.boundingBox())!.width / (await label.boundingBox())!.height)
    .toBeCloseTo(4 / 3);
  expect(await guide.boundingBox()).toEqual(await label.boundingBox());

  await openDialog(page, 'Label', 'Media & zones…');
  await dialog.getByLabel('Safe inset (mm)').fill('2');
  await dialog.getByLabel('Media for this printer').selectOption('40x60:rectangle');
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  await expect(async () => {
    const paper = (await label.boundingBox())!;
    const safe = (await guide.boundingBox())!;
    const pixelsPerMm = paper.width / 40;
    expect((safe.x - paper.x) / pixelsPerMm).toBeCloseTo(2, 1);
    expect((safe.y - paper.y) / pixelsPerMm).toBeCloseTo(2, 1);
    expect(safe.width / pixelsPerMm).toBeCloseTo(36, 1);
    expect(safe.height / pixelsPerMm).toBeCloseTo(56, 1);
  }).toPass({ timeout: 5000 });
});

test('a rectangular label only matches continuous stock after changing the shape', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Printer model').selectOption('ql-1110nwb');
  await openDialog(page, 'Label', 'Media & zones…');
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  const stock = dialog.getByLabel('Media for this printer');
  await stock.selectOption('62x29:rectangle');
  await dialog.getByLabel('Height (mm)').fill('40');
  await dialog.getByLabel('Height (mm)').press('Tab');
  await expect(stock).toHaveValue('');
  await dialog.getByLabel('Shape').selectOption('continuous');
  await expect(stock).toHaveValue('62:continuous');
});

test('printer-reported continuous stock sets roll width without discarding authored length', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Printer');
  await page.getByLabel('Printer model').selectOption('ql-1110nwb');
  const authoredLength = 30;
  await page.evaluate(() => {
    const reply = new Uint8Array(32);
    reply.set([0x80, 0x20, 0x42]);
    reply[10] = 62;
    reply[11] = 0x0a;
    reply[17] = 0;
    const device = {
      opened: true,
      configuration: {
        interfaces: [
          {
            interfaceNumber: 0,
            alternates: [
              {
                alternateSetting: 0,
                endpoints: [
                  { direction: 'out', type: 'bulk', endpointNumber: 1, packetSize: 64 },
                  { direction: 'in', type: 'bulk', endpointNumber: 2, packetSize: 64 },
                ],
              },
            ],
          },
        ],
      },
      open: async () => {},
      close: async () => {},
      selectConfiguration: async () => {},
      claimInterface: async () => {},
      selectAlternateInterface: async () => {},
      transferOut: async (_endpoint: number, data: ArrayBuffer) => ({ status: 'ok', bytesWritten: data.byteLength }),
      transferIn: async () => ({ status: 'ok', data: new DataView(reply.buffer) }),
    };
    Object.defineProperty(navigator, 'usb', { configurable: true, value: { requestDevice: async () => device } });
  });
  await page.getByLabel('Connection').selectOption('usb');
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.locator('footer')).toContainText(`Label media set to 62 × ${authoredLength} mm`);
  await openDialog(page, 'Label', 'Media & zones…');
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await expect(dialog.getByLabel('Shape')).toHaveValue('continuous');
  await expect(dialog.getByLabel('Roll width (mm)')).toHaveValue('62');
  await expect(dialog.getByLabel('Cut length (mm)')).toHaveValue(String(authoredLength));
});

test(
  'a printer without a roll stops the print, and prints once the roll is in',
  { tag: '@direct-print' },
  async ({ page }) => {
    await page.goto('/');
    await openPanel(page, 'Printer');
    await page.getByLabel('Printer model').selectOption('ql-1110nwb');
    await page.evaluate(() => {
      const state = Object.assign(window, { rollLoaded: false, printCommands: 0 });
      // The endpoints of a QL-1110NWB: it answers each status request and reports each label it prints.
      const replies: Uint8Array<ArrayBuffer>[] = [];
      const report = (type: number) => {
        const reply = new Uint8Array(32);
        reply.set([0x80, 0x20, 0x42]);
        reply[8] = state.rollLoaded ? 0 : 1;
        reply[10] = state.rollLoaded ? 62 : 0;
        reply[11] = state.rollLoaded ? 0x0b : 0;
        reply[17] = state.rollLoaded ? 29 : 0;
        reply[18] = type;
        replies.push(reply);
      };
      const device = {
        opened: true,
        configuration: {
          interfaces: [
            {
              interfaceNumber: 0,
              alternates: [
                {
                  alternateSetting: 0,
                  endpoints: [
                    { endpointNumber: 2, direction: 'out', type: 'bulk', packetSize: 64 },
                    { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: 64 },
                  ],
                },
              ],
            },
          ],
        },
        open: async () => {},
        close: async () => {},
        selectConfiguration: async () => {},
        claimInterface: async () => {},
        selectAlternateInterface: async () => {},
        transferOut: async (_endpoint: number, data: ArrayBuffer) => {
          const bytes = new Uint8Array(data);
          if (bytes.length === 3 && bytes[0] === 0x1b && bytes[1] === 0x69 && bytes[2] === 0x53) report(0);
          if (bytes.length === 1 && bytes[0] === 0x1a) {
            state.printCommands += 1;
            for (const type of [6, 1, 6]) report(type);
          }
          return { status: 'ok', bytesWritten: bytes.length };
        },
        transferIn: async () => {
          while (!replies.length) await new Promise((done) => setTimeout(done, 5));
          return { status: 'ok', data: new DataView(replies.shift()!.buffer) };
        },
      };
      Object.defineProperty(navigator, 'usb', { configurable: true, value: { requestDevice: async () => device } });
    });
    const printed = () => page.evaluate(() => (window as unknown as { printCommands: number }).printCommands);
    await page.getByLabel('Connection').selectOption('usb');
    await page.getByRole('button', { name: 'Connect' }).click();
    // The label keeps its size: the printer has no roll to take one from.
    await expect(page.locator('.message')).toContainText('Connected · no media');
    await expect(page.locator('.statusbar .label-info')).toContainText('50 × 30 mm');
    const print = page.getByRole('button', { name: 'Print label' });
    await print.click();
    const problem = page.getByRole('dialog', { name: 'Print problem' });
    await expect(problem).toContainText('The printer reports: no media. This job was not printed.');
    await problem.getByRole('button', { name: 'Close Print problem' }).click();
    expect(await printed()).toBe(0);
    // Still connected: no second trip through the browser's device prompt.
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible();
    await page.evaluate(() => Object.assign(window, { rollLoaded: true }));
    await print.click();
    await expect(page.locator('.message')).toContainText(/Sent \d+ bytes\. Connected · printer ready/);
    expect(await printed()).toBe(1);
  },
);

test('the print route follows the selected printer and stays where it is put', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Printer');
  await page.getByLabel('Printer model').focus();
  const route = page.getByLabel('Connection');
  await page.getByLabel('Printer model').selectOption('m110');
  await expect(route).toHaveValue('bluetooth');
  await page.getByLabel('Printer model').selectOption('ql-1110nwb');
  await expect(route).toHaveValue('usb');
  // A choice of its own outranks the printer.
  await route.selectOption('bluetooth');
  await page.getByLabel('Printer model').selectOption('m110');
  await expect(route).toHaveValue('bluetooth');
});

test(
  'the compiled SDK drops the pacing when the transport streams and rejects unqualified LZO compression',
  { tag: '@direct-print' },
  async ({ page }) => {
    await page.goto('/');
    const probe = await page.evaluate(async () => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      const sdk = await loadPrinterSdk();
      const printer = (await sdk.printerDefinitions()).find((item) => item.id === 'm110')!;
      const document = {
        version: 4 as const,
        id: 'pace',
        title: 'Pace',
        media: {
          width: 40,
          height: 30,
          unit: 'mm' as const,
          dpi: 203,
          orientation: 'portrait' as const,
          printableBounds: { x: 0, y: 0, width: 40, height: 30 },
          shape: 'rectangle' as const,
        },
        coordinateSystem: { unit: 'mm' as const, origin: 'top-left' as const },
        elements: [],
        resources: [],
        fonts: [],
        createdAt: '2026-01-01T00:00:00Z',
        modifiedAt: '2026-01-01T00:00:00Z',
      };
      const bytes = async (options: Record<string, unknown>) => {
        const plan = await sdk.plan(document as never, printer, { copies: 1, ...options });
        const raster = plan.actions.find((action) => action.type === 'write' && action.chunkable) as {
          data: Uint8Array;
          delayAfterMs: number;
        };
        return { delay: raster.delayAfterMs, length: raster.data.length };
      };
      return {
        paced: await bytes({}),
        streamed: await bytes({ streaming: true }),
        compression: await bytes({ streaming: true, lzo: true }).catch(
          (error: Error & { code: string }) => `${error.code}: ${error.message}`,
        ),
      };
    });
    expect(probe.paced.delay).toBe(20);
    expect(probe.streamed.delay).toBe(0);
    expect(probe.streamed.length).toBe(probe.paced.length);
    expect(probe.compression).toBe('plan.unsupported: The printer does not support this print setting.');
  },
);

test('a dialog the app mounts outside the editor still carries its styling', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Printer model').focus();
  await page.locator('.menubar').getByText('Print', { exact: true }).click();
  await page.getByRole('button', { name: 'Local service…' }).click();
  const styling = await page.evaluate(() => {
    const dialog = document.querySelector('[role=dialog]') as HTMLElement;
    const label = dialog.querySelector('label') as HTMLElement;
    const button = dialog.querySelector('button') as HTMLElement;
    return {
      scoped: dialog.classList.contains('mb-studio'),
      label: getComputedStyle(label).fontSize,
      button: getComputedStyle(button).fontSize,
      body: getComputedStyle(document.body).fontSize,
    };
  });
  expect(styling.scoped).toBe(true);
  // The host's own body type is larger; the dialog must not inherit it.
  expect(styling.button).toBe('13px');
  expect(styling.body).not.toBe('13px');
});

test('WebUSB offers every attached printer without an identity', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Printer');
  await page.getByLabel('Printer model').selectOption('m200');
  await page.getByLabel('Connection').selectOption('usb');
  await expect(page.getByLabel('Vendor ID')).toBeHidden();
  const filters = await page.evaluate(async () => {
    let captured: unknown;
    Object.defineProperty(navigator, 'usb', {
      configurable: true,
      value: {
        requestDevice: async (options: { filters: unknown }) => {
          captured = options.filters;
          throw new DOMException('cancelled', 'NotFoundError');
        },
      },
    });
    document.querySelectorAll('button').forEach((button) => {
      if (button.textContent?.trim() === 'Connect') button.click();
    });
    await new Promise((resolve) => setTimeout(resolve, 400));
    return captured;
  });
  expect(filters).toEqual([{ classCode: 7 }]);
});

test('continuous cutter preferences are isolated by printer model', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Printer');
  await openDialog(page, 'Label', 'Media & zones…');
  const media = page.getByRole('dialog', { name: 'Media & zones' });
  await media.getByLabel('Shape').selectOption('continuous');
  await media.getByRole('button', { name: 'Close Media & zones' }).click();
  const printer = page.getByLabel('Printer model');
  const cut = page.locator('fieldset').filter({ hasText: 'Continuous roll' }).locator('select');
  await printer.selectOption('ql-1110nwb');
  await cut.selectOption('none');
  await printer.selectOption('ql-1115nwb');
  await expect(cut).toHaveValue('after-each');
  await printer.selectOption('ql-1110nwb');
  await expect(cut).toHaveValue('none');
  await page.waitForTimeout(100);
  await page.reload();
  await expect(printer).toHaveValue('ql-1110nwb');
  await openDialog(page, 'Label', 'Media & zones…');
  const restoredMedia = page.getByRole('dialog', { name: 'Media & zones' });
  await restoredMedia.getByLabel('Shape').selectOption('continuous');
  await restoredMedia.getByRole('button', { name: 'Close Media & zones' }).click();
  await expect(cut).toHaveValue('none');
});

test('the file pickers use extensions the File System Access API accepts', async ({ page }) => {
  await page.goto('/');
  // Chromium rejects an extension containing a hyphen, so the picker options must survive validation.
  // Without a real dialog the call still fails, but a TypeError specifically means the options were rejected.
  const errors = await page.evaluate(async (types) => {
    const call = async (name: 'showOpenFilePicker' | 'showSaveFilePicker', options: unknown) => {
      try {
        await (window as unknown as Record<string, (value: unknown) => Promise<unknown>>)[name](options);
        return 'opened';
      } catch (error) {
        return (error as Error).name;
      }
    };
    return {
      open: await call('showOpenFilePicker', { types, multiple: false }),
      save: await call('showSaveFilePicker', { suggestedName: 'Label.mbs.json', types }),
    };
  }, labelFileTypes);
  expect(errors.open).not.toBe('TypeError');
  expect(errors.save).not.toBe('TypeError');
});

test('the canvas honours each text overflow mode instead of always wrapping', async ({ page }) => {
  const fixture = await readFile(
    new URL('../../packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json', import.meta.url),
  );
  await page.goto('/');
  const input = page.locator('input[type=file][accept*=".mbs.json"]');
  await expect(input).toBeAttached({ timeout: 5000 });
  await input.setInputFiles({ name: 'fixture.mbs.json', mimeType: 'application/json', buffer: fixture });
  await expect(page.locator('footer')).toContainText('Opened SDK compatibility');
  const element = page.locator('.element.text[data-id="text-1"]');
  await element.click({ force: true });
  const body = element.locator('span.text-body');
  const styles = async () =>
    body.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        fontSize: style.fontSize,
        whiteSpace: style.whiteSpace,
        overflow: getComputedStyle(node.parentElement!).overflow,
      };
    });
  // 3.5 mm of text must be ~13 CSS px, not the 3.5 px a raw millimetre value would give.
  expect(Number.parseFloat((await styles()).fontSize)).toBeGreaterThan(10);
  const overflow = page.getByRole('combobox', { name: 'Overflow' });
  await overflow.selectOption('no-wrap');
  expect(await styles()).toMatchObject({ whiteSpace: 'pre', overflow: 'hidden' });
  await overflow.selectOption('word-wrap');
  expect(await styles()).toMatchObject({ whiteSpace: 'pre-wrap', overflow: 'hidden' });
  await overflow.selectOption('auto-height');
  expect(await styles()).toMatchObject({ whiteSpace: 'pre-wrap', overflow: 'visible' });
  await overflow.selectOption('shrink-to-fit');
  await expect(async () => expect(Number.parseFloat((await styles()).fontSize)).toBeLessThan(13.3)).toPass();
});

test('the editing canvas keeps imported font descenders below the line inside the text box', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Assets');
  const font = await readFile(
    new URL('../../packages/studio-editor/assets/fonts/merriweather-400.ttf', import.meta.url),
  );
  await page.locator('input[type=file][accept*=".ttf"]').setInputFiles({
    name: 'Merriweather.ttf',
    mimeType: 'font/ttf',
    buffer: font,
  });
  await openPanel(page, 'Properties');
  await page
    .getByRole('navigation', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  await page.getByRole('textbox', { name: 'Text', exact: true }).fill('Jennifer');
  await page.getByRole('combobox', { name: 'Font', exact: true }).selectOption({ label: 'Merriweather 400' });
  await page.getByLabel('Size (pt)', { exact: true }).fill('12');
  const spacing = page.getByLabel('Line height', { exact: true });
  await spacing.fill('0.9');
  await spacing.press('Tab');
  await page.locator('.media').click({ position: { x: 8, y: 8 } });
  const box = page.locator('.element.text');
  const body = box.locator('.text-body');
  await expect(body).toHaveText('Jennifer');
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.fonts].some((face) => face.family === 'Merriweather' && face.status === 'loaded'),
      ),
    )
    .toBe(true);

  // Compare pixels in this browser so font rasterization differences between platforms don't matter.
  const actual = await box.screenshot();
  await body.evaluate((line) => (line.style.overflow = 'visible'));
  const full = await box.screenshot();
  await body.evaluate((line) => (line.style.overflow = 'hidden'));
  const clipped = await box.screenshot();
  expect(full.equals(clipped), 'The J must extend below the line for this test').toBe(false);
  expect(actual.equals(full), 'The full lower stroke should be visible').toBe(true);
});

test('an imported face is bound to the element and painted on the canvas', async ({ page }) => {
  const fixture = await readFile(
    new URL('../../packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json', import.meta.url),
  );
  const face = await readFile(new URL('../../node_modules/@makersbrain/ui/fonts/plex-latin.woff2', import.meta.url));
  await page.goto('/');
  const input = page.locator('input[type=file][accept*=".mbs.json"]');
  await expect(input).toBeAttached({ timeout: 5000 });
  await input.setInputFiles({ name: 'fixture.mbs.json', mimeType: 'application/json', buffer: fixture });
  await expect(page.locator('footer')).toContainText('Opened SDK compatibility');
  await openPanel(page, 'Assets');
  // Served the way a catalogue serves it: real font bytes under an opaque media type.
  await page
    .locator('input[type=file][accept*=".ttf"]')
    .setInputFiles({ name: 'plex-latin.woff2', mimeType: 'application/octet-stream', buffer: face });
  await openPanel(page, 'Properties');
  const element = page.locator('.element.text[data-id="text-1"]');
  await element.click({ force: true });
  const font = page.getByRole('combobox', { name: 'Font' });
  await expect(font.locator('optgroup[label="In this label"] option')).toHaveText(['plex-latin 400']);
  await font.selectOption({ index: 1 });
  await expect(element.locator('span.text-body')).toHaveCSS('font-family', 'plex-latin, sans-serif');
  await expect(async () =>
    expect(
      await page.evaluate(() =>
        [...document.fonts].some((loaded) => loaded.family === 'plex-latin' && loaded.status === 'loaded'),
      ),
    ).toBe(true),
  ).toPass();
});

test('a bundled face embeds into the label and prints', async ({ page }) => {
  const fixture = await readFile(
    new URL('../../packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json', import.meta.url),
  );
  await page.goto('/');
  const input = page.locator('input[type=file][accept*=".mbs.json"]');
  await expect(input).toBeAttached({ timeout: 5000 });
  await input.setInputFiles({ name: 'fixture.mbs.json', mimeType: 'application/json', buffer: fixture });
  await expect(page.locator('footer')).toContainText('Opened SDK compatibility');
  const chooser = await browserAssets(page);
  await chooser.getByRole('tab', { name: 'Fonts', exact: true }).click();
  await chooser.getByRole('searchbox', { name: 'Search fonts' }).fill('IBM Plex Sans Bold');
  await chooser.getByRole('button', { name: /^IBM Plex Sans Bold,/ }).click();
  await chooser.getByRole('group', { name: 'Chosen asset' }).getByRole('button', { name: 'Add text' }).click();
  await expect(chooser.getByText('Added a text box in IBM Plex Sans.')).toBeVisible();
  await openPanel(page, 'Properties');
  await page.locator('.element.text[data-id="text-1"]').click({ force: true });
  const font = page.getByRole('combobox', { name: 'Font' });
  await expect(font.locator('optgroup[label="In this label"] option')).toHaveText(['IBM Plex Sans 700']);
  await font.selectOption({ index: 1 });
  // The SDK, not the browser, rasterises the export: a face it cannot parse fails here.
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export PNG' }).click();
  expect((await download).suggestedFilename()).toBe('label.png');
  await expect(page.locator('footer')).toContainText('Exported PNG');
});

test('the label fits the window on open and stops fitting once the user zooms', async ({ page }) => {
  await page.goto('/');
  const viewport = page.getByRole('application', { name: 'Label canvas' });
  const media = page.locator('.media');
  const inside = async () => {
    const outer = (await viewport.boundingBox())!;
    const inner = (await media.boundingBox())!;
    return (
      inner.x >= outer.x + 40 &&
      inner.y >= outer.y + 40 &&
      inner.x + inner.width <= outer.x + outer.width - 40 &&
      inner.y + inner.height <= outer.y + outer.height - 40
    );
  };
  await expect.poll(inside).toBe(true);
  await expect(page.locator('.zoom-control .fit')).toBeVisible();
  const fitted = await page.locator('input.zoom').inputValue();
  expect(Number(fitted)).toBeGreaterThan(1);
  await viewport.dispatchEvent('wheel', { deltaY: 200, clientX: 400, clientY: 300 });
  await expect(page.locator('input.zoom')).not.toHaveValue(fitted);
  await expect(page.locator('.zoom-control .fit')).toHaveCount(0);
  const manual = await page.locator('input.zoom').inputValue();
  await page.setViewportSize({ width: 900, height: 600 });
  await expect(page.locator('input.zoom')).toHaveValue(manual);
  await page.getByTitle('Zoom presets').click();
  await page.getByRole('button', { name: 'Fit to window' }).click();
  await expect(page.locator('.zoom-control .fit')).toBeVisible();
  await expect.poll(inside).toBe(true);
  await viewport.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+0');
  await expect(page.locator('input.zoom')).toHaveValue('1');
  await expect(page.locator('.ruler.horizontal text').first()).toBeVisible();
  await page.keyboard.press('Shift+1');
  await expect(page.locator('.zoom-control .fit')).toBeVisible();
});

test('inserting the same kind twice cascades the second element by one grid step', async ({ page }) => {
  await page.goto('/');
  const tools = page.getByRole('navigation', { name: 'Drawing tools' });
  await tools.getByRole('button', { name: 'QR', exact: true }).click();
  const firstX = Number(await page.getByLabel('X (mm)').inputValue());
  const firstY = Number(await page.getByLabel('Y (mm)').inputValue());
  await tools.getByRole('button', { name: 'QR', exact: true }).click();
  await expect(page.locator('.element.qr')).toHaveCount(2);
  expect(Number(await page.getByLabel('X (mm)').inputValue())).toBeCloseTo(firstX + 1, 6);
  expect(Number(await page.getByLabel('Y (mm)').inputValue())).toBeCloseTo(firstY + 1, 6);
  await tools.getByRole('button', { name: 'Barcode', exact: true }).click();
  expect(Number(await page.getByLabel('X (mm)').inputValue())).toBeCloseTo(firstX, 6);
  const media = (await page.locator('.media').boundingBox())!;
  for (const element of await page.locator('.element').all()) {
    const box = (await element.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(media.x - 1);
    expect(box.y).toBeGreaterThanOrEqual(media.y - 1);
  }
});

test('layers can be renamed inline, reordered from the keyboard and duplicated from their menu', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await drawShape(page, 'Ellipse');
  await openPanel(page, 'Layers');
  const rows = page.locator('aside ol > li');
  await expect(rows).toHaveCount(2);
  await expect(page.locator('aside .layer-count')).toHaveText('2 layers');
  await expect(rows.first().locator('.meta')).toHaveText('12 × 12 mm');
  await rows.first().getByRole('button', { name: 'Ellipse', exact: true }).dblclick();
  const rename = page.getByLabel('Rename layer');
  await expect(rename).toBeFocused();
  await rename.fill('Logo');
  await rename.press('Enter');
  await expect(page.getByLabel('Name')).toHaveValue('Logo');
  await expect(rows.first().getByRole('button', { name: 'Logo', exact: true })).toBeVisible();
  const layerField = page.getByLabel('Layer', { exact: true });
  const before = Number(await layerField.inputValue());
  await rows.first().getByRole('button', { name: 'Logo', exact: true }).focus();
  await page.keyboard.press('Alt+ArrowDown');
  expect(Number(await layerField.inputValue())).toBeLessThan(before);
  await rows.first().getByRole('button', { name: 'Lower' }).click();
  await page.getByTitle('More actions').first().click();
  await rows.first().getByRole('button', { name: 'Duplicate' }).click();
  await expect(rows).toHaveCount(3);
  await expect(page.locator('aside .layer-count')).toHaveText('3 layers');
});

test('the selection bar stays above the canvas and collapses into a More menu when compact', async ({ page }) => {
  await page.goto('/');
  const bar = page.getByRole('toolbar', { name: 'Selection' });
  await expect(bar).toHaveCount(0);
  await drawShape(page, 'Rectangle');
  await expect(bar).toBeVisible();
  const box = (await page.locator('.selection-box').boundingBox())!;
  const barBox = (await bar.boundingBox())!;
  expect(barBox.y + barBox.height).toBeLessThanOrEqual(box.y);
  await expect(bar.getByRole('button', { name: 'Align right', exact: true })).toBeVisible();
  await page.getByRole('application', { name: 'Label canvas' }).click({ position: { x: 30, y: 30 } });
  await expect(bar).toHaveCount(0);
  await page.setViewportSize({ width: 1000, height: 700 });
  await page.locator('.element.rectangle').click();
  await expect(bar).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Align right', exact: true })).toHaveCount(0);
  await bar.getByTitle('More').click();
  await expect(bar.getByRole('button', { name: 'Align right', exact: true })).toBeVisible();
});

test('a wide screen keeps one inspector beside the canvas', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.goto('/');
  const inspector = page.getByRole('complementary', { name: 'Inspector' });
  await expect(inspector).toHaveCount(1);
  await drawShape(page, 'Rectangle');
  await expect(inspector.getByLabel('X (mm)')).toBeVisible();
  await openPanel(page, 'Layers');
  await expect(inspector.locator('ol > li').first()).toContainText('Rectangle');
  await openPanel(page, 'Records');
  await expect(inspector.getByLabel('X (mm)')).toBeHidden();
  await page.getByRole('button', { name: 'Back to Layers' }).click();
  await expect(inspector.locator('ol > li').first()).toContainText('Rectangle');
});

test('the header shows an editable document title and the saved state', async ({ page }) => {
  await page.goto('/');
  const title = page.getByLabel('Document title');
  await expect(title).toHaveValue('Untitled label');
  await expect(page.locator('.save-state')).toHaveText('Saved', { timeout: 10000 });
  await title.fill('Shelf tags');
  await title.press('Enter');
  await expect(page.locator('.save-state')).toHaveText('Unsaved changes');
  await expect(page.locator('.save-state')).toHaveText('Saved', { timeout: 10000 });
  const download = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  expect((await download).suggestedFilename()).toBe('Shelf tags.mbs.json');
  await expect(page.locator('.statusbar .label-info')).toContainText('50 × 30 mm · rectangle · 203 dpi');
});

test('canvas chrome stays unscaled, the empty label shows a hint and text edits inline', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.empty-hint')).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  await expect(page.locator('.empty-hint')).toHaveCount(0);
  const text = page.locator('.element.text');
  await text.dblclick();
  const area = page.getByLabel('Edit text');
  await expect(area).toBeFocused();
  await area.fill('Blueberry jam');
  await area.press('Control+Enter');
  await expect(area).toHaveCount(0);
  await expect(text.locator('span.text-body')).toHaveText('Blueberry jam');
  await expect(page.locator('#inspector').getByLabel('Text', { exact: true })).toHaveValue('Blueberry jam');
  const handle = page.locator('.selection-box .handle.resize.se');
  const before = (await handle.boundingBox())!;
  await page
    .getByRole('application', { name: 'Label canvas' })
    .dispatchEvent('wheel', { deltaY: 240, clientX: 400, clientY: 300 });
  const after = (await handle.boundingBox())!;
  expect(Math.abs(after.width - before.width)).toBeLessThan(1.5);
});

test('selected characters take their own style while the box keeps its own', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  const text = page.locator('.element.text');
  await text.dblclick();
  const area = page.getByLabel('Edit text');
  await area.fill('Blueberry jam');
  // Select "jam" and make it bold from the keyboard, then underline it from the Inspector.
  await area.press('End');
  for (let index = 0; index < 3; index += 1) await area.press('Shift+ArrowLeft');
  await area.press('Control+b');
  const inspector = page.locator('#inspector');
  await expect(inspector.getByText('Character settings apply to the selected text.')).toBeVisible();
  await expect(inspector.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
  await inspector.getByRole('button', { name: 'Underline' }).click();
  await area.press('Control+Enter');
  await expect(area).toHaveCount(0);
  const styled = text.locator('span.text-body span');
  await expect(styled).toHaveText(['Blueberry ', 'jam']);
  await expect(styled.nth(1)).toHaveCSS('font-weight', '700');
  await expect(styled.nth(1)).toHaveCSS('text-decoration-line', 'underline');
  await expect(styled.nth(0)).toHaveCSS('text-decoration-line', 'none');
  // With the box selected the Inspector reports the mix, and a box setting reaches every run.
  await expect(inspector.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'mixed');
  await inspector.getByRole('button', { name: 'Underline' }).click();
  await expect(styled.nth(0)).toHaveCSS('text-decoration-line', 'underline');
  // Typing in the plain text keeps the bold word bold.
  await inspector.getByLabel('Text', { exact: true }).fill('Fresh blueberry jam');
  await inspector.getByLabel('Text', { exact: true }).blur();
  await expect(styled).toHaveText(['Fresh blueberry ', 'jam']);
});

test('Escape drops what was typed, and the open editor follows a change made in the Inspector', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  const text = page.locator('.element.text');
  const field = page.locator('#inspector').getByLabel('Text', { exact: true });
  const before = await field.inputValue();
  await text.dblclick();
  const area = page.getByLabel('Edit text');
  await area.pressSequentially('Typed and dropped');
  await area.press('Escape');
  await expect(area).toHaveCount(0);
  await expect(field).toHaveValue(before);
  // While editing, the Inspector's Text field wins over the draft, and a later style keeps it.
  await text.dblclick();
  await field.fill('From the Inspector');
  await field.blur();
  await page.locator('#inspector').getByLabel('Size (pt)').fill('14');
  await page.locator('#inspector').getByLabel('Size (pt)').press('Tab');
  await expect(field).toHaveValue('From the Inspector');
  await expect(text.locator('span.text-body')).toHaveText('From the Inspector');
});

test('copied characters keep their style when pasted, and arrive plain from elsewhere', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/');
  const tools = page.getByRole('navigation', { name: 'Drawing tools' });
  await tools.getByRole('button', { name: 'Text', exact: true }).click();
  const text = page.locator('.element.text');
  await text.dblclick();
  const area = page.getByLabel('Edit text');
  await area.fill('Blueberry jam');
  await area.press('End');
  for (let index = 0; index < 3; index += 1) await area.press('Shift+ArrowLeft');
  await area.press('Control+b');
  // Copy "y jam", then paste it at the start: the bold word stays bold, the rest stays plain.
  await area.press('End');
  for (let index = 0; index < 5; index += 1) await area.press('Shift+ArrowLeft');
  await area.press('Control+c');
  await area.press('Control+Home');
  await area.press('Control+v');
  await area.press('Control+Enter');
  const spans = text.locator('span.text-body span');
  await expect(spans).toHaveText(['y ', 'jam', 'Blueberry ', 'jam']);
  await expect(spans.nth(1)).toHaveCSS('font-weight', '700');
  await expect(spans.nth(0)).toHaveCSS('font-weight', '400');
  // Text copied from another program has no runs, and takes the style where it lands.
  await page.evaluate(() => navigator.clipboard.writeText('Fresh '));
  await text.dblclick();
  await area.press('Control+Home');
  await area.press('Control+v');
  await area.press('Control+Enter');
  await expect(spans).toHaveText(['Fresh y ', 'jam', 'Blueberry ', 'jam']);
});

test('keyboard resizes and rotates the selection', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  const element = page.locator('.element.rectangle');
  await element.click();
  const width = Number(await page.getByLabel('Width').inputValue());
  await page.keyboard.press('Control+ArrowRight');
  expect(Number(await page.getByLabel('Width').inputValue())).toBeCloseTo(width + 0.1, 6);
  await page.keyboard.press('Control+Shift+ArrowDown');
  expect(Number(await page.getByLabel('Height').inputValue())).toBeCloseTo(13, 6);
  await page.keyboard.press(']');
  await expect(page.getByLabel('Rotation')).toHaveValue('15');
  await page.keyboard.press('Shift+[');
  await expect(page.getByLabel('Rotation')).toHaveValue('14');
});

test('dialogs move focus inside, trap Tab and hand focus back on close', async ({ page }) => {
  await page.goto('/');
  await page.getByText('Help', { exact: true }).click();
  await page.getByRole('button', { name: 'Keyboard shortcuts…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(dialog).toBeVisible();
  await expect.poll(async () => dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  for (let step = 0; step < 12; step++) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await dialog.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test("the data tab can start from the label's fields and dock the sheet beside the label", async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  const textField = page.locator('#inspector').getByLabel('Text', { exact: true });
  await textField.fill('{{name | upper}} {{price | number:2}}');
  await textField.press('Tab');
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await panel.getByRole('button', { name: "Start from this label's fields" }).click();
  const sheet = panel.getByRole('table', { name: 'Data records' });
  await expect(sheet.getByRole('columnheader', { name: /name/ })).toBeVisible();
  await expect(sheet.getByRole('columnheader', { name: /price/ })).toBeVisible();
  await expect(panel.getByText('1 record · 2 columns')).toBeVisible();
  await panel.getByRole('button', { name: 'Expand sheet' }).click();
  const dock = page.getByRole('region', { name: 'Data records' });
  await expect(dock.getByRole('table', { name: 'Data records' })).toBeVisible();
  await expect(panel.getByRole('table', { name: 'Data records' })).toHaveCount(0);
  await dock.getByRole('textbox', { name: 'name, row 1' }).fill('Jam');
  await dock.getByRole('textbox', { name: 'name, row 1' }).press('Tab');
  await dock.getByRole('textbox', { name: 'price, row 1' }).fill('4.5');
  await dock.getByRole('textbox', { name: 'price, row 1' }).press('Tab');
  await expect(page.locator('.element.text span.text-body')).toHaveText('JAM 4.50');
  await dock.getByRole('button', { name: 'Collapse sheet' }).click();
  await expect(dock).toHaveCount(0);
  await expect(panel.getByRole('table', { name: 'Data records' })).toBeVisible();
});

test('the data tab can load a sample CSV', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await expect(panel.getByRole('button', { name: "Start from this label's fields" })).toBeDisabled();
  await panel.getByRole('button', { name: 'Load sample CSV' }).click();
  await expect(panel.getByText('3 records · 3 columns')).toBeVisible();
  await expect(
    panel.getByRole('table', { name: 'Data records' }).getByRole('textbox', { name: 'name, row 1' }),
  ).toHaveValue('Strawberry jam');
});

test('a shape can be drawn by dragging with an armed tool', async ({ page }) => {
  await page.goto('/');
  await page.locator('input.zoom').fill('1');
  const tools = page.getByRole('navigation', { name: 'Drawing tools' });
  const rectangle = tools.getByRole('button', { name: 'Rectangle' });
  await rectangle.click({ modifiers: ['Shift'] });
  await expect(rectangle).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.element.rectangle')).toHaveCount(0);
  const media = (await page.locator('.media').boundingBox())!;
  await page.mouse.move(media.x + 20, media.y + 20);
  await page.mouse.down();
  await page.mouse.move(media.x + 96, media.y + 58, { steps: 6 });
  await expect(page.locator('.draw-preview')).toBeVisible();
  await page.mouse.up();
  const drawn = page.locator('.element.rectangle');
  await expect(drawn).toHaveCount(1);
  const box = (await drawn.boundingBox())!;
  expect(box.width).toBeGreaterThan(70);
  expect(box.width).toBeLessThan(82);
  expect(box.height).toBeGreaterThan(32);
  expect(box.height).toBeLessThan(44);
  await expect(page.locator('.selection-box')).toBeVisible();
  await expect(rectangle).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(rectangle).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('e');
  await expect(tools.getByRole('button', { name: 'Ellipse' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(tools.getByRole('button', { name: 'Ellipse' })).toHaveAttribute('aria-pressed', 'false');
});

test('elements paint in dense rank order so no stored z-index can outrank the canvas chrome', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await drawShape(page, 'Ellipse');
  // The shapes overlap, so pick the rectangle from the layer list.
  await openPanel(page, 'Layers');
  await page.locator('aside ol > li').last().getByRole('button', { name: 'Rectangle', exact: true }).click();
  await expect(page.locator('.element.rectangle.selected')).toHaveCount(1);
  const bar = page.getByRole('toolbar', { name: 'Selection' });
  for (let i = 0; i < 5; i += 1) await bar.getByRole('button', { name: 'Bring forward' }).click();
  await expect(page.locator('.element.rectangle')).toHaveCSS('z-index', '1');
  await expect(page.locator('.element.ellipse')).toHaveCSS('z-index', '0');
  await expect(page.locator('.selection-box')).toHaveCSS('z-index', '10');
  await expect(page.locator('.elements')).toHaveCSS('isolation', 'isolate');
});

test('menus open below the header and their items receive the pointer at laptop width', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  const menubar = page.locator('.menubar');
  for (const name of ['File', 'View', 'Help']) {
    await menubar.getByText(name, { exact: true }).click();
    const item = menubar.locator('details[open] .sheet button').first();
    await expect(item).toBeVisible();
    const box = (await item.boundingBox())!;
    const hit = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.closest('button')?.textContent?.trim() ?? '',
      [box.x + box.width / 2, box.y + box.height / 2],
    );
    expect(hit, `${name} menu item under the pointer`).toBe((await item.textContent())!.trim());
    await page.keyboard.press('Escape');
  }
  // The header stays one row: the Print menu is inside the viewport.
  const print = (await menubar.getByText('Print', { exact: true }).boundingBox())!;
  expect(print.x + print.width).toBeLessThan(1366);
});

test('the status bar shows the label media, the pointer position and the selection', async ({ page }) => {
  await page.goto('/');
  await page.locator('input.zoom').fill('1');
  const bar = page.locator('.statusbar');
  await expect(bar.locator('.label-info')).toHaveText('50 × 30 mm · rectangle · 203 dpi');
  await expect(bar.locator('.zoom')).toHaveText('100%');
  const media = (await page.locator('.media').boundingBox())!;
  const px = 3.7795275591;
  await page.mouse.move(media.x + 10 * px, media.y + 5 * px);
  await expect(bar.locator('.pointer')).toHaveText('X 10.0 mm · Y 5.0 mm');
  await drawShape(page, 'Rectangle');
  await expect(bar.locator('.selection')).toContainText('Selection 12 × 12 mm at');
  await page.mouse.move(media.x - 60, media.y - 60);
  await page.mouse.move(0, 0);
  await expect(bar.locator('.pointer')).toHaveText('X — · Y —');
});

test('derived columns are computed from a formula and flow to the label and the CSV export', async ({ page }) => {
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  const textField = page.locator('#inspector').getByLabel('Text', { exact: true });
  await textField.fill('{{line}}');
  await textField.press('Tab');
  await openPanel(page, 'Records');
  const panel = page.locator('#sidebar-panel-data');
  await panel.getByRole('button', { name: 'Load sample CSV' }).click();
  await panel.getByRole('button', { name: 'Add derived column' }).click();
  const form = panel.getByRole('form', { name: 'Derived column' });
  await form.getByLabel('Column name').fill('price_short');
  await form.getByLabel('Formula').fill('{{price | number:0}} €');
  await expect(form.locator('.preview')).toHaveText('= 5 €');
  await form.getByRole('button', { name: 'Add column' }).click();
  const sheet = panel.getByRole('table', { name: 'Data records' });
  await expect(sheet.getByRole('columnheader', { name: /price_short/ })).toBeVisible();
  await expect(sheet.locator('td.derived').nth(1)).toHaveText('3 €');
  // A second formula may use the first.
  await panel.getByRole('button', { name: 'Add derived column' }).click();
  await form.getByLabel('Column name').fill('line');
  await form.getByLabel('Formula').fill('{{name | upper}} · {{price_short}}');
  await form.getByRole('button', { name: 'Add column' }).click();
  await expect(page.locator('.element.text span.text-body')).toHaveText('STRAWBERRY JAM · 5 €');
  await expect(panel.getByText('3 records · 3 columns · 2 derived')).toBeVisible();
  // The record preview (open by default) knows the derived columns.
  await expect(panel.locator('dt', { hasText: 'line' })).toBeVisible();
  await expect(panel.locator('dd', { hasText: 'STRAWBERRY JAM · 5 €' })).toBeVisible();
  // A data column of the same name is refused.
  await panel.getByRole('button', { name: 'Add derived column' }).click();
  await form.getByLabel('Column name').fill('price');
  await form.getByLabel('Formula').fill('{{price}}');
  await expect(form.getByText('already a data column')).toBeVisible();
  await form.getByRole('button', { name: 'Cancel' }).click();
  // CSV export includes the derived values, and can leave them out.
  const withDerived = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  const csv = await (await (await withDerived).createReadStream()).toArray();
  expect(Buffer.concat(csv).toString()).toContain(
    'name,price,sku,price_short,line\nStrawberry jam,4.50,JAM-001,5 €,STRAWBERRY JAM · 5 €',
  );
  await panel.getByLabel('Include derived columns').uncheck();
  const without = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export CSV' }).click();
  const plain = Buffer.concat(await (await (await without).createReadStream()).toArray()).toString();
  expect(plain.split('\n')[0]).toBe('name,price,sku');
  // Derived definitions survive a save and reopen.
  const saved = page.waitForEvent('download');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export JSON', exact: true }).click();
  const json = JSON.parse(Buffer.concat(await (await (await saved).createReadStream()).toArray()).toString());
  const state = json.extensions['makersbrain.editor:state'];
  expect(state.template.derived).toEqual([
    { name: 'price_short', expression: '{{price | number:0}} €' },
    { name: 'line', expression: '{{name | upper}} · {{price_short}}' },
  ]);
  expect(state.template.records[0].line).toBe('STRAWBERRY JAM · 5 €');
});

test('the font menu offers common families and embeds one from the catalogue when it has it', async ({ page }) => {
  const ttf = await readFile(new URL('../../packages/studio-editor/assets/fonts/plex-sans-400.ttf', import.meta.url));
  await page.route('http://127.0.0.1:8766/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/v1/fonts' && (url.searchParams.get('q') ?? '').toLowerCase() === 'arial') {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              id: 'arial',
              family: 'Arial',
              provider: 'test',
              category: 'sans-serif',
              availability: 'cached',
              license: 'OFL',
              variants: ['regular', '700'],
              faces: [
                {
                  variant: 'regular',
                  familyName: 'Arial',
                  weight: 400,
                  style: 'normal',
                  format: 'truetype',
                  fileUrl: '/v1/files/arial.ttf',
                },
              ],
              previewUrl: '/v1/preview/arial.png',
            },
          ],
          total: 1,
          page: 1,
          pageSize: 10,
          pages: 1,
          revision: 'test',
        }),
      });
    } else if (url.pathname === '/v1/files/arial.ttf') {
      await route.fulfill({ status: 200, contentType: 'font/ttf', body: ttf });
    } else {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, page: 1, pageSize: 24, pages: 1, revision: 'test' }),
      });
    }
  });
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Drawing tools' })
    .getByRole('button', { name: 'Text', exact: true })
    .click();
  const font = page.locator('#inspector').getByRole('combobox', { name: 'Font' });
  await expect(font.locator('optgroup')).toHaveCount(4);
  await expect(font.locator('optgroup[label="Sans-Serif"] option')).toHaveText([
    'Inter',
    'Roboto',
    'Open Sans',
    'Lato',
    'Montserrat',
    'Oswald',
    'Arial',
    'Helvetica',
  ]);
  await expect(font.locator('optgroup[label="Serif"] option')).toHaveText([
    'Playfair Display',
    'Merriweather',
    'Georgia',
    'Times New Roman',
  ]);
  await expect(font.locator('optgroup[label="Monospace"] option')).toHaveText([
    'Roboto Mono',
    'Source Code Pro',
    'Courier New',
  ]);
  await expect(font.locator('optgroup[label="Display"] option')).toHaveText(['Impact', 'Comic Sans MS']);
  // A bundled family embeds from the app's own files, so it prints exactly without a network.
  await font.selectOption('family:Inter');
  await expect(page.locator('.font-status')).toContainText('Inter embedded');
  await expect(font.locator('optgroup[label="In this label"] option')).toHaveText(['Inter 400']);
  await expect(page.locator('.element.text .text-body')).toHaveCSS('font-family', /^(")?Inter/);
  // Bold switches to the family's bold face and embeds it too; sizes are edited in points.
  const bold = page.locator('#inspector').getByRole('button', { name: 'Bold' });
  await bold.click();
  await expect(bold).toHaveAttribute('aria-pressed', 'true');
  await expect(font.locator('optgroup[label="In this label"] option')).toHaveText(['Inter 400', 'Inter 700']);
  await expect(page.locator('.element.text .text-body')).toHaveCSS('font-weight', '700');
  await bold.click();
  await expect(bold).toHaveAttribute('aria-pressed', 'false');
  const size = page.locator('#inspector').getByLabel('Size (pt)');
  await expect(size).toHaveValue('11.3');
  await size.fill('12');
  await size.press('Tab');
  await expect(size).toHaveValue('12');
  await expect(page.locator('.statusbar .selection')).toBeVisible();
  // A family the catalogue has is downloaded and embedded.
  await font.selectOption('family:Arial');
  await expect(page.locator('.font-status')).toContainText('Arial embedded from');
  await expect(font.locator('optgroup[label="In this label"] option')).toHaveText([
    'Inter 400',
    'Inter 700',
    'Arial 400',
  ]);
  // A family the catalogue lacks is named on the element and the person is told the printer falls back.
  await font.selectOption('family:Georgia');
  await expect(page.locator('.font-status')).toContainText('Georgia is not embedded');
  await expect(font).toHaveValue('family:Georgia');
  await expect(page.locator('.element.text .text-body')).toHaveCSS('font-family', /Georgia.*serif/);
});

test('calibrates physical 100% and restores the scale after reload', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Zoom presets').click();
  await page.getByRole('button', { name: /100%.*Ctrl\+0/ }).click();
  const media = page.locator('.media');
  const before = await media.boundingBox();
  await page.getByLabel('Zoom presets').click();
  await page.getByRole('button', { name: 'Calibrate screen…' }).click();
  await page.getByLabel('Measured length (mm)').fill('40');
  await page.getByRole('button', { name: 'Save calibration' }).click();
  await expect(page.getByLabel('Zoom presets')).toContainText('100%');
  await expect(page.getByLabel('Zoom level')).toHaveValue('1.25');
  const after = await media.boundingBox();
  expect(after!.width / before!.width).toBeCloseTo(1.25, 2);
  await page.reload();
  await page.getByLabel('Zoom presets').click();
  await page.getByRole('button', { name: /100%.*Ctrl\+0/ }).click();
  await expect(page.getByLabel('Zoom level')).toHaveValue('1.25');
  await page.getByLabel('Zoom presets').click();
  await page.getByRole('button', { name: 'Calibrate screen…' }).click();
  await page.getByLabel('Measured length (mm)').fill('0');
  await expect(page.getByRole('button', { name: 'Save calibration' })).toBeDisabled();
  await page.getByRole('button', { name: 'Reset calibration' }).click();
  await expect(page.getByLabel('Zoom level')).toHaveValue('1');
});

for (const [pending, reopen] of [
  [false, false],
  [true, false],
  [false, true],
]) {
  test(`file saves retain their document ownership${pending ? ' while a write is pending' : reopen ? ' when reopening the same document from the library' : ''}`, async ({
    page,
  }) => {
    await page.addInitScript(
      ({ pending }) => {
        const state = window as unknown as {
          writes: string[][];
          releaseWrite?: () => void;
        };
        state.writes = [];
        Object.defineProperty(window, 'showSaveFilePicker', {
          configurable: true,
          value: async () => {
            const writes: string[] = [];
            state.writes.push(writes);
            return {
              createWritable: async () => ({
                write: async (contents: string) => {
                  writes.push(contents);
                  if (pending && state.writes.length === 1)
                    await new Promise<void>((resolve) => {
                      state.releaseWrite = resolve;
                    });
                },
                close: async () => {},
              }),
            };
          },
        });
      },
      { pending },
    );
    await page.goto('/');
    await page.getByLabel('Document title', { exact: true }).fill('Original file');
    await page.getByLabel('Document title', { exact: true }).press('Enter');
    const save = async () => {
      await openMenu(page, 'File');
      await page.getByRole('button', { name: 'Save', exact: true }).click();
    };
    const writes = () => page.evaluate(() => (window as unknown as { writes: string[][] }).writes);
    await save();
    await expect.poll(async () => (await writes())[0]?.length).toBe(1);
    if (!pending) await expect(page.locator('footer')).toContainText('Saved');
    await openDialog(page, 'Label', 'Library…');
    await page.getByRole('button', { name: reopen ? 'Original file' : 'New label', exact: true }).click();
    await page.getByRole('button', { name: 'Close Library', exact: true }).click();
    if (pending) {
      await page.evaluate(() => (window as unknown as { releaseWrite: () => void }).releaseWrite());
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              new Promise<string[]>((resolve, reject) => {
                const request = indexedDB.open('makersbrain-studio', 1);
                request.onerror = () => reject(request.error);
                request.onsuccess = () => {
                  const db = request.result;
                  const query = db.transaction('documents').objectStore('documents').getAll();
                  query.onsuccess = () => {
                    resolve(query.result.map((item: { title: string }) => item.title));
                    db.close();
                  };
                  query.onerror = () => reject(query.error);
                };
              }),
          ),
        )
        .toContain('Original file');
    }
    await save();
    await expect.poll(async () => (await writes()).length).toBe(2);
    await expect.poll(async () => (await writes())[1]?.length).toBe(1);
    const contents = await writes();
    expect(contents[0]).toHaveLength(1);
    expect(JSON.parse(contents[0][0]).name).toBe('Original file');
    expect(JSON.parse(contents[1][0]).name).toBe(reopen ? 'Original file' : 'Untitled label');
  });
}

test('the workspace switch moves between Design, Data and Review and keeps the document', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  const workspace = page.getByRole('group', { name: 'Workspace' });
  await expect(workspace.getByRole('button', { name: 'Design' })).toHaveAttribute('aria-current', 'page');
  await workspace.getByRole('button', { name: 'Review', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Print labels' })).toBeVisible();
  await expect(workspace.getByRole('button', { name: 'Review', exact: true })).toHaveAttribute('aria-current', 'page');
  await page.keyboard.press('Escape');
  await expect(workspace.getByRole('button', { name: 'Design' })).toHaveAttribute('aria-current', 'page');
  await expect(workspace.getByRole('button', { name: 'Review', exact: true })).toBeFocused();
  await workspace.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByRole('main', { name: 'Data' })).toBeVisible();
  await page.getByRole('button', { name: 'Back to Design' }).click();
  await expect(page.locator('.element.rectangle')).toHaveCount(1);
  await expect(workspace.getByRole('button', { name: 'Data', exact: true })).toBeFocused();
  // The rendering toggle sits in the status bar, out of the document bar.
  await expect(page.getByLabel('Status bar').getByRole('group', { name: 'Rendering mode' })).toBeVisible();
  await expect(page.locator('header.appbar').getByRole('group', { name: 'Rendering mode' })).toHaveCount(0);
  // Phones give the switch its own row instead of hiding it in the menu.
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(workspace).toBeVisible();
  await expect(page.getByLabel('Editor menus')).toBeHidden();
});

test('Review is a page with every output and returns to the same selection', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Printer model').selectOption('m110s');
  await drawShape(page, 'Rectangle');
  await expect(page.locator('.element.rectangle.selected')).toHaveCount(1);
  const workspace = page.getByRole('group', { name: 'Workspace' });
  await workspace.getByRole('button', { name: 'Review', exact: true }).click();
  const output = page.getByRole('tablist', { name: 'Output' });
  await expect(output.getByRole('tab')).toHaveText(['Print labels', 'Label sheet', 'La Poste sheets', 'Export']);
  // The hidden editor ignores its shortcuts while Review is open.
  await page.keyboard.press('Delete');
  await output.getByRole('tab', { name: 'Export' }).click();
  const pending = page.waitForEvent('download');
  await page.getByRole('tabpanel', { name: 'Export' }).getByRole('button', { name: 'Export SVG' }).click();
  expect((await pending).suggestedFilename()).toMatch(/\.svg$/);
  await output.getByRole('tab', { name: 'Export' }).press('ArrowLeft');
  await expect(output.getByRole('tab', { name: 'La Poste sheets' })).toBeFocused();
  // A panel keeps its settings when another tab is chosen.
  await output.getByRole('tab', { name: 'Print labels' }).click();
  const copies = page.getByRole('tabpanel', { name: 'Print labels' }).getByLabel('Copies per record');
  await copies.fill('3');
  await output.getByRole('tab', { name: 'Export' }).click();
  await output.getByRole('tab', { name: 'Print labels' }).click();
  await expect(copies).toHaveValue('3');
  // Data from Review returns to Design with focus on the switch.
  await workspace.getByRole('button', { name: 'Data', exact: true }).click();
  await page.getByRole('button', { name: 'Back to Design' }).click();
  await expect(page.getByRole('tablist', { name: 'Output' })).toHaveCount(0);
  await expect(workspace.getByRole('button', { name: 'Data', exact: true })).toBeFocused();
  await workspace.getByRole('button', { name: 'Review', exact: true }).click();
  await page.getByRole('button', { name: 'Back to Design' }).click();
  await expect(page.locator('.element.rectangle.selected')).toHaveCount(1);
  await expect(workspace.getByRole('button', { name: 'Review', exact: true })).toBeFocused();
});

test('rulers add guides by dragging, and Measure shows the gaps to the trim edges', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  const canvas = page.getByRole('application', { name: 'Label canvas' });
  const box = (await canvas.boundingBox())!;
  const guides = page.locator('.guide.y:not(.draft)');
  const before = await guides.count();
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  const dropY = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, dropY, { steps: 4 });
  await page.mouse.up();
  await expect(guides).toHaveCount(before + 1);
  // The guide lands under the pointer, and placing it keeps the selection.
  const line = (await guides.last().boundingBox())!;
  expect(Math.abs(line.y - dropY)).toBeLessThan(3);
  await expect(page.locator('.element.rectangle.selected')).toHaveCount(1);
  // Letting go over the ruler cancels the guide.
  await page.mouse.move(box.x + box.width / 2, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 12);
  await page.mouse.up();
  await expect(guides).toHaveCount(before + 1);

  await expect(page.locator('.element.rectangle.selected')).toHaveCount(1);
  await page.keyboard.press('m');
  const measure = page.getByRole('group', { name: 'Measurements' });
  await expect(measure.locator('.measure-value')).toHaveCount(4);
  // The first gap runs from the left trim edge to the rectangle, so it equals the rectangle's X.
  const x = Number(await page.getByLabel('X (mm)').inputValue());
  await expect(measure.locator('.measure-value').first()).toHaveText(`${x.toFixed(1)} mm`);
  await page.keyboard.press('m');
  await expect(measure).toHaveCount(0);

  await page.keyboard.press('Shift+R');
  await expect(page.locator('.ruler')).toHaveCount(0);
  await page.keyboard.press('Shift+R');
  await expect(page.locator('.ruler.horizontal')).toBeVisible();
});
