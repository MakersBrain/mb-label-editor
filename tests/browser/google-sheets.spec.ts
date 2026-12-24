// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePdf } from '@makersbrain/studio-sdk/pdf/node';
import { expect, type BrowserContext, type Page } from '@playwright/test';
import { test } from './engine-fixture.js';
import jsQR from 'jsqr';
import { PDFDocument } from 'pdf-lib';
import { mockDrive, testToken } from './mock-drive.js';
import { panelButton } from './panels.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Only the local Playwright server approves this synthetic origin.
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The hosted origin must never trust the test dialog.');
const dialogOrigin = 'https://dialog.example.test';
const dialog = readFileSync(resolve(import.meta.dirname, '../../integrations/google-sheets/Dialog.html'), 'utf8');
const snapshot = {
  version: 1,
  type: 'inventory.preview',
  scope: 'sheet',
  tab: 'Synthetic inventory',
  rows: [5, 5, 1, 1, 2, 2, 2, 1, 1].map((quantityOnHand, i) => ({
    row: i + 4,
    name: i === 1 ? 'Café {{sku}} </div><img src=x>' : 'Tasse ' + i,
    sku: String(i + 7).padStart(4, '0'),
    salesPrice: 30.5,
    quantityOnHand,
    labelQuantity: i === 0 ? 0 : quantityOnHand,
  })),
};
const template = {
  name: 'example-label.json',
  mimeType: 'application/json',
  buffer: readFileSync(resolve(import.meta.dirname, '../../integrations/google-sheets/example-label.json')),
};

async function loadDialog(
  page: Page,
  baseURL: string,
  input: unknown = snapshot,
  origin = dialogOrigin,
  language?: 'en' | 'fr',
) {
  const transfer = JSON.stringify({ origin: baseURL, snapshot: input, language })
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;');
  await page.route(origin + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: dialog.replace('<?= transfer ?>', () => transfer) }),
  );
  await page.route('https://sheet.example.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<iframe sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" src="${origin}/"></iframe>`,
    }),
  );
  await page.goto('https://sheet.example.test/');
  return page.frameLocator('iframe');
}

test('add-on sidebar maps four unique headers without interpreting sheet text as HTML', async ({ page }) => {
  const sidebar = readFileSync(
    resolve(import.meta.dirname, '../../integrations/google-sheets/addon/Columns.html'),
    'utf8',
  );
  const settings = {
    key: 'tab-id',
    language: 'fr',
    tab: '<img src=x>',
    headers: ['Produit', 'Réf', 'Prix', 'Copies', 'Note', 'Note', ''],
    fields: {},
  };
  await page.setContent(sidebar.replace('<?= settings ?>', JSON.stringify(settings).replaceAll('<', '&lt;')));
  await page.evaluate(() => {
    let done: (saved: boolean | string) => void;
    Object.assign(window, {
      google: {
        script: {
          run: {
            withSuccessHandler(fn: typeof done) {
              done = fn;
              return this;
            },
            withFailureHandler() {
              return this;
            },
            saveColumns(key: string, fields: unknown) {
              Object.assign(window, { saved: { key, fields } });
              done(true);
            },
          },
        },
      },
    });
  });
  await expect(page.locator('img')).toHaveCount(0);
  await expect(page.locator('form select')).toHaveCount(4);
  await expect(page.locator('#language, #origin, #reset')).toHaveCount(0);
  await expect(page.locator('option[value=Note]')).toHaveCount(0);
  await page.getByLabel('Nom du produit').selectOption('Produit');
  await page.getByLabel('Référence').selectOption('Réf');
  await page.getByLabel('Prix en euros').selectOption('Prix');
  await page.getByLabel('Nombre d’étiquettes').selectOption('Prix');
  await page.getByText('Enregistrer les colonnes').click();
  await expect(page.locator('#columns-status')).toContainText('différentes');
  await page.getByLabel('Nombre d’étiquettes').selectOption('Copies');
  await page.getByText('Enregistrer les colonnes').click();
  await expect(page.locator('#columns-status')).toContainText('enregistrées');
  expect(await page.evaluate(() => Reflect.get(window, 'saved'))).toEqual({
    key: 'tab-id',
    fields: { name: 'Produit', sku: 'Réf', salesPrice: 'Prix', labelQuantity: 'Copies' },
  });
});

test('Atelier Products maps bilingual headings without confusing the price and its date', async ({ page }) => {
  const folder = resolve(import.meta.dirname, '../../integrations/google-sheets');
  const sidebar = readFileSync(resolve(folder, 'addon/Columns.html'), 'utf8');
  const product = JSON.parse(readFileSync(resolve(folder, 'atelier-products.mbs.json'), 'utf8'));
  const fields = product.fields.map((field: { key: string }) => field.key);
  const template = { source: 'library', id: 'products', title: product.name, fields };
  const headers = [
    'Référence\nReference',
    'Désignation\nDescription',
    'Catégorie\nCategory',
    'Prix unitaire\nUnit price',
    'Date du prix\nPrice date',
  ];
  const render = async () => {
    const settings = {
      key: 'tab-id',
      language: 'en',
      origin: 'https://labels.example.test',
      tab: 'Products',
      headers,
      fields: {},
      mappings: [{ template, columns: [], quantity: '', active: true }],
    };
    await page.setContent(sidebar.replace('<?= settings ?>', JSON.stringify(settings)));
  };
  await render();
  await expect(page.getByLabel('{{reference}}')).toHaveValue(headers[0]);
  await expect(page.getByLabel('{{description}}')).toHaveValue(headers[1]);
  await expect(page.getByLabel('{{unit_price}}')).toHaveValue(headers[3]);
  await expect(page.locator('#quantity')).toHaveValue('');
  headers.push('Prix de vente\nSales price');
  await page.goto('about:blank');
  await render();
  await expect(page.getByLabel('{{unit_price}}')).toHaveValue('');
});

test('saved templates keep independent mappings and a missing count needs an explicit choice', async ({ page }) => {
  const sidebar = readFileSync(
    resolve(import.meta.dirname, '../../integrations/google-sheets/addon/Columns.html'),
    'utf8',
  );
  const first = { source: 'drive', id: 'one', title: 'Address', fields: ['city', 'state'] };
  const second = { source: 'library', id: 'two', title: 'Entry', fields: ['ticket', 'qr'] };
  const settings = {
    key: 'tab-id',
    tab: 'Staff',
    language: 'en',
    origin: 'https://labels.example.test',
    headers: ['Place', 'Zone', 'Tag', 'Other', 'Copies'],
    fields: {},
    active: true,
    hasPreset: false,
    mappings: [
      { template: first, columns: ['Place', 'Zone'], quantity: 'Copies', active: false },
      { template: second, columns: ['Tag', 'Tag'], quantity: 'Old count', active: true },
    ],
  };
  await page.setContent(sidebar.replace('<?= settings ?>', JSON.stringify(settings)));
  await expect(page.getByLabel('{{ticket}}')).toHaveValue('Tag');
  await expect(page.getByLabel('{{qr}}')).toHaveValue('Tag');
  await page.getByText('Save columns').click();
  await expect(page.locator('#columns-status')).toContainText('Choose the number');
  await page.getByLabel('Label template').selectOption({ label: 'Address · Drive' });
  await expect(page.getByLabel('{{city}}')).toHaveValue('Place');
  await expect(page.getByLabel('{{state}}')).toHaveValue('Zone');
  await expect(page.getByLabel('Number of labels')).toHaveValue('Copies');
});

test('pasting CLI values sets a blank batch and a QR expression, and reopening keeps both editable', async ({
  page,
}) => {
  const sidebar = readFileSync(
    resolve(import.meta.dirname, '../../integrations/google-sheets/addon/Columns.html'),
    'utf8',
  );
  const expression = 'https://instagram.com/c_marteau_ceramics/#{{sku}}[[/{{batch}}]]';
  const template = { source: 'drive', id: 'one', title: 'Price', fields: ['ref', 'qr', 'batch'] };
  const settings = {
    key: 'tab-id',
    tab: 'Test',
    language: 'en',
    origin: 'https://labels.example.test',
    headers: ['Référence', 'Code QR', 'Lot', 'Copies'],
    fields: {},
    mappings: [{ template, columns: ['Référence', 'Code QR', 'Lot'], quantity: 'Copies', active: true }],
  };
  await page.setContent(sidebar.replace('<?= settings ?>', JSON.stringify(settings)));
  await page.evaluate(() => {
    let done: (saved: boolean) => void;
    Object.assign(window, {
      google: {
        script: {
          run: {
            withSuccessHandler(fn: typeof done) {
              done = fn;
              return this;
            },
            withFailureHandler() {
              return this;
            },
            saveColumns(_key: string, mapping: unknown) {
              Object.assign(window, { saved: mapping });
              done(true);
            },
          },
        },
      },
    });
  });
  await page.getByText('Paste --data values').click();
  await page.locator('#assignments').fill('--data batch="" --data unknown="xx"');
  await page.getByText('Apply values').click();
  await expect(page.locator('#import-status')).toContainText('Use one');
  await expect(page.getByLabel('{{batch}}')).toHaveValue('Lot');
  await page.locator('#assignments').fill('--data batch="" --data qr="' + expression + '"');
  await page.getByText('Apply values').click();
  await expect(page.getByLabel('Custom value for qr')).toHaveValue(expression);
  await expect(page.getByLabel('Custom value for batch')).toHaveValue('');
  await page.getByText('Save columns').click();
  const saved = await page.evaluate(() => Reflect.get(window, 'saved'));
  expect(saved).toEqual({ template, columns: ['Référence', { expression }, { expression: '' }], quantity: 'Copies' });
  await page.goto('about:blank');
  await page.setContent(
    sidebar.replace('<?= settings ?>', JSON.stringify({ ...settings, mappings: [{ ...saved, active: true }] })),
  );
  await expect(page.getByLabel('Custom value for qr')).toHaveValue(expression);
  await page.getByLabel('{{batch}}').selectOption({ label: 'Lot' });
  await expect(page.getByLabel('Custom value for batch')).toBeHidden();
  await expect(page.getByLabel('Custom value for qr')).toHaveValue(expression);
});

const addonOrigin = 'https://addon.example.test';
const example = () => JSON.parse(template.buffer.toString());
/** The example label at another size, in millimetres. */
const sized = <T extends { media: { width: number; height: number } }>(label: T, width: number, height: number): T => ({
  ...label,
  media: {
    ...label.media,
    width: width * 1000,
    height: height * 1000,
    printableBounds: { x: 0, y: 0, width: width * 1000, height: height * 1000 },
  },
});
const badge = {
  ...example(),
  name: 'Ticket',
  fields: ['qr', 'color', 'department'].map((key) => ({ key, label: key })),
  elements: [
    { ...example().elements[0], data: '{{qr}}' },
    { ...example().elements[1], text: '{{color}}' },
    { ...example().elements[2], text: '{{department}}' },
    { ...example().elements[3], text: '€' },
  ],
};
async function chooseTemplate(page: Page, baseURL: string, fromDrive = false, layout = badge) {
  const sidebar = readFileSync(
    resolve(import.meta.dirname, '../../integrations/google-sheets/addon/Columns.html'),
    'utf8',
  );
  const settings = {
    key: 'tab-id',
    tab: 'Staff',
    language: 'en',
    origin: baseURL,
    hasPreset: false,
    headers: ['Dept', 'Couleur', 'Code QR', 'Tag', 'Other', 'Other', 'Copies'],
    fields: {},
  };
  await page.route(addonOrigin + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: sidebar.replace('<?= settings ?>', JSON.stringify(settings)) }),
  );
  await page.route('https://sheet.example.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<iframe sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-popups-to-escape-sandbox" src="${addonOrigin}/"></iframe>`,
    }),
  );
  await page.goto('https://sheet.example.test/');
  const frame = page.frameLocator('iframe');
  await expect(frame.locator('form')).toBeHidden();
  const pending = page.context().waitForEvent('page');
  await frame.getByRole('button', { name: 'Choose template' }).click();
  const picker = await pending;
  await expect(picker).toHaveURL(baseURL + '/#google-sheets/template/en');
  if (fromDrive) await picker.getByRole('button', { name: 'Open template from Drive' }).click();
  else
    await picker
      .locator('input[type=file]')
      .setInputFiles({ ...template, buffer: Buffer.from(JSON.stringify(layout)) });
  if (!fromDrive)
    await expect(
      picker.getByText(`${layout.media.width / 1000} × ${layout.media.height / 1000} mm · 203 dpi`),
    ).toBeVisible();
  await expect(picker.getByText('qr · color · department')).toBeVisible();
  await picker.getByRole('button', { name: 'Use this template' }).click();
  await expect(frame.getByLabel('{{color}}')).toHaveValue('Couleur');
  await expect(frame.locator('#quantity')).toHaveValue('');
  await expect(frame.locator('option[value=Other]')).toHaveCount(0);
  await expect(frame.getByLabel('{{qr}}')).toHaveValue('Code QR');
  await frame.getByLabel('{{qr}}').selectOption('Tag');
  await frame.getByText('Get help from Gemini').click();
  expect(await frame.locator('#prompt').inputValue()).toContain('["Dept","Couleur","Code QR","Tag","Copies"]');
  await frame.locator('#reply').fill('["Copies","Dept","private"]');
  await frame.getByText('Fill unmatched fields').click();
  await expect(frame.locator('#suggestions')).toContainText('Expected');
  await expect(frame.getByLabel('{{department}}')).toHaveValue('');
  await frame.locator('#reply').fill('[null,"Dept","Dept"]');
  await frame.getByText('Fill unmatched fields').click();
  await expect(frame.locator('#suggestions')).toContainText('Fields filled · 1');
  const host = page.frames().find((f) => f.url() === addonOrigin + '/')!;
  await host.evaluate(() => {
    let finish: (ok: boolean) => void;
    Object.assign(window, {
      google: {
        script: {
          run: {
            withSuccessHandler(done: typeof finish) {
              finish = done;
              return this;
            },
            withFailureHandler() {
              return this;
            },
            saveColumns(key: string, mapping: unknown, origin: string) {
              Object.assign(window, { saved: { key, mapping, origin } });
              finish(true);
            },
          },
        },
      },
    });
  });
  await frame.getByText('Save columns').click();
  await expect(frame.locator('#columns-status')).toContainText('Columns saved');
  const { key, mapping, origin } = await host.evaluate(() => Reflect.get(window, 'saved'));
  expect(key).toBe('tab-id');
  expect(origin).toBe(baseURL);
  expect(mapping).toEqual({
    template: {
      source: fromDrive ? 'drive' : 'library',
      id: fromDrive ? 'label' : expect.any(String),
      fields: ['qr', 'color', 'department'],
      title: 'Ticket',
    },
    columns: ['Tag', 'Couleur', 'Dept'],
    quantity: '',
  });
  return {
    version: 2,
    type: 'labels.print',
    scope: 'selection',
    tab: 'Staff',
    template: mapping.template,
    rows: [{ row: 2, values: ['007', 'Red', 'R&D'], labelQuantity: 1 }],
  };
}

test('choose rows from the received Sheets snapshot and keep the mapped counts when editing', async ({
  page,
  context,
  baseURL,
}) => {
  const input = await chooseTemplate(page, baseURL!);
  const rows = [...input.rows, { row: 8, values: ['0008', 'Blue', 'Private team'], labelQuantity: 2 }];
  const frame = await loadDialog(page, baseURL!, { ...input, rows }, addonOrigin, 'en');
  const pending = context.waitForEvent('page');
  await frame.getByText('Prepare labels').click();
  const review = await pending;
  await review.getByRole('button', { name: 'Choose rows' }).click();
  await review.getByLabel('Select row 2', { exact: true }).uncheck();
  await review.getByRole('button', { name: 'Use 1 row' }).click();
  await expect(review.getByRole('heading', { name: '2 labels' })).toBeVisible();
  await review.getByRole('button', { name: 'Edit in Studio' }).click();
  await expect(review.getByLabel('qr, row 1')).toHaveValue('0008');
  await expect(review.getByLabel('Copies, row 1')).toHaveValue('2');
  await expect(review.getByLabel('qr, row 2')).toHaveCount(0);
});

test('edit a Sheets print selection in Studio and recheck the local batch without storing records', async ({
  page,
  context,
  baseURL,
}) => {
  const input = await chooseTemplate(page, baseURL!);
  const rows = [...input.rows, { row: 8, values: ['0008', 'Blue', 'Private team'], labelQuantity: 2 }];
  const frame = await loadDialog(page, baseURL!, { ...input, rows }, addonOrigin, 'en');
  await mockUsb(context);
  const pending = context.waitForEvent('page');
  await frame.getByText('Prepare labels').click();
  const review = await pending;
  const edit = review.getByRole('button', { name: 'Edit in Studio' });
  const exportPdf = review.getByRole('button', { name: 'Export PDF' });
  await expect(exportPdf).toBeEnabled();
  const before = await storedLayouts(review);
  await edit.click();
  await expect(review.getByLabel('Document title')).toHaveValue('Ticket');
  await expect(panelButton(review, 'Records')).toHaveAttribute('aria-pressed', 'true');
  await expect(review.getByLabel('qr, row 1')).toHaveValue('007');
  await expect(review.getByLabel('qr, row 2')).toHaveValue('0008');
  await expect(review.getByLabel('Copies, row 2')).toHaveValue('2');
  await review.getByLabel('Document title').fill('Edited ticket');
  await review.getByLabel('qr, row 1').fill('00123');
  await review.getByLabel('Copies, row 1').fill('3');
  await review.getByRole('button', { name: 'Review changes' }).click();
  await expect(review.getByText('Edited ticket')).toBeVisible();
  await expect(review.getByRole('heading', { name: '5 labels' })).toBeVisible();
  await expect(exportPdf).toBeEnabled();
  expect(await decodeFirst(review)).toBe('00123');
  expect(await review.evaluate(() => Reflect.get(window, 'mockPrinter').writes)).toBe(0);
  await expect(review.getByRole('button', { name: 'Connect printer' })).toBeEnabled();
  const download = review.waitForEvent('download');
  await exportPdf.click();
  const pdf = await PDFDocument.load(readFileSync(await (await download).path()));
  expect(pdf.getPageCount()).toBe(5);
  await edit.click();
  await expect(review.getByLabel('qr, row 1')).toHaveValue('00123');
  await review.getByLabel('qr, row 1').fill('discard');
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(exportPdf).toBeEnabled();
  expect(await decodeFirst(review)).toBe('00123');
  await review.getByRole('button', { name: 'Restore original batch' }).click();
  await expect(review.getByRole('heading', { name: '3 labels' })).toBeVisible();
  await expect(exportPdf).toBeEnabled();
  expect(await decodeFirst(review)).toBe('007');
  const after = await storedLayouts(review);
  expect(after.count).toBe(before.count);
  expect(after.data).not.toMatch(/Private team|00123|Edited ticket|discard/);
  await edit.click();
  await review.getByLabel('Document title').fill('Ticket copy');
  await review.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await review.getByRole('button', { name: 'Library…' }).click();
  await review.getByRole('button', { name: 'Save template without data' }).click();
  await expect(review.getByText('Saved Ticket copy to this browser.')).toBeVisible();
  const saved = await storedLayouts(review);
  expect(saved.data).toContain('Ticket copy');
  expect(saved.data).toContain('{{qr}}');
  expect(saved.data).not.toContain('Private team');
  await review.evaluate(() => (location.hash = 'closed'));
  await expect(review.getByText(/Preview closed/)).toBeVisible();
  await expect(review.getByLabel('Document title')).toHaveCount(0);
});

async function editLabelMedia(review: Page) {
  await review.getByRole('button', { name: 'Edit in Studio' }).click();
  await review.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await review.getByRole('button', { name: 'Media & zones…' }).click();
  return review.getByRole('dialog', { name: 'Media & zones' });
}

async function exportSinglePage(review: Page) {
  const download = review.waitForEvent('download');
  await review.getByRole('button', { name: 'Export PDF' }).click();
  const pdf = await PDFDocument.load(readFileSync(await (await download).path()));
  expect(pdf.getPageCount()).toBe(1);
  const { width, height } = pdf.getPage(0).getSize();
  return { width: (width * 25.4) / 72, height: (height * 25.4) / 72 };
}

test('Sheets keeps a custom label size through editing and PDF export beyond the printer width', async ({
  page,
  context,
  baseURL,
}) => {
  const input = await chooseTemplate(page, baseURL!, false, sized(badge, 40, 25));
  const frame = await loadDialog(page, baseURL!, input, addonOrigin, 'en');
  await mockUsb(context);
  const pending = context.waitForEvent('page');
  await frame.getByText('Prepare labels').click();
  const review = await pending;
  const connect = review.getByRole('button', { name: 'Connect printer' });
  await expect(review.getByText('40 × 25 mm · 203 dpi')).toBeVisible();
  await expect(review.locator('canvas')).toHaveAttribute('width', '320');
  await expect(connect).toBeEnabled();
  const media = await editLabelMedia(review);
  await media.getByLabel('Width (mm)').fill('80');
  await media.getByLabel('Height (mm)').fill('40');
  await media.getByRole('button', { name: 'Close Media & zones' }).click();
  await review.getByRole('button', { name: 'Review changes' }).click();
  await expect(review.getByText('80 × 40 mm · 203 dpi')).toBeVisible();
  await expect(review.locator('canvas')).toHaveAttribute('width', '639');
  await expect(review.getByText(/does not fit the selected/)).toBeVisible();
  await expect(connect).toBeDisabled();
  await review.setViewportSize({ width: 360, height: 800 });
  expect(await review.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  const size = await exportSinglePage(review);
  expect(size.width).toBeCloseTo(80, 3);
  expect(size.height).toBeCloseTo(40, 3);
});

test('Sheets preview resolves continuous stock and exports its cut length at 300 dpi', async ({
  page,
  context,
  baseURL,
}) => {
  const input = await chooseTemplate(page, baseURL!);
  const frame = await loadDialog(page, baseURL!, { ...input, type: 'labels.preview' }, addonOrigin, 'en');
  const pending = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Open preview' }).click();
  const review = await pending;
  const media = await editLabelMedia(review);
  await media.getByLabel('DPI').fill('300');
  await media.getByLabel('Shape').selectOption('continuous');
  await media.getByLabel('Cut length (mm)').fill('45.5');
  await media.getByLabel('Cut length (mm)').press('Tab');
  await media.getByRole('button', { name: 'Close Media & zones' }).click();
  await review.getByRole('button', { name: 'Review changes' }).click();
  await expect(review.getByText('30 × 45.5 mm · 300 dpi')).toBeVisible();
  await expect(review.locator('canvas')).toHaveAttribute('height', '537');
  const size = await exportSinglePage(review);
  expect(size.height).toBeCloseTo(45.5, 3);
  const roll = await editLabelMedia(review);
  await roll.getByLabel('Length mode').selectOption('fit-content');
  await roll.getByRole('button', { name: 'Close Media & zones' }).click();
  await review.getByRole('button', { name: 'Review changes' }).click();
  await expect(review.getByText('30 mm × fit content · 300 dpi')).toBeVisible();
  const fitted = await exportSinglePage(review);
  expect(fitted.height).toBeLessThan(size.height);
  expect(fitted.width).toBeCloseTo(30, 3);
  await expect(review.locator('canvas')).toHaveAttribute('height', String(Math.round((fitted.height * 300) / 25.4)));
});

test('Labels from Sheets exports 1,000 physical pages from reviewed previews without a printer', async ({
  page,
  context,
  baseURL,
}) => {
  const input = await chooseTemplate(page, baseURL!);
  const rows = [100, 0, '', 1, 99, ...Array(8).fill(100)].map((labelQuantity, i) => ({
    row: i + 2,
    values: [String(i).padStart(3, '0'), 'Red', 'R&D'],
    labelQuantity,
  }));
  const frame = await loadDialog(page, baseURL!, { ...input, type: 'labels.preview', rows }, addonOrigin, 'en');
  const pending = context.waitForEvent('page');
  await frame.getByText('Open preview').click();
  const review = await pending;
  await expect(review.getByText('Connect printer')).toHaveCount(0);
  await expect(review.getByText('1000 labels', { exact: true })).toBeVisible();
  const button = review.getByRole('button', { name: 'Export PDF' });
  await expect(button).toBeEnabled();
  await context.setOffline(true);
  const pendingDownload = review.waitForEvent('download');
  await button.click();
  const download = await pendingDownload;
  expect(download.suggestedFilename()).toBe('labels.pdf');
  const pdf = await PDFDocument.load(readFileSync(await download.path()));
  expect(pdf.getPageCount()).toBe(1000);
  // The SDK imports at most 100 pages. Check both sides of the first copy boundary and the last page.
  const sample = await PDFDocument.create();
  for (const p of await sample.copyPages(pdf, [0, 99, 100, 101, 999])) sample.addPage(p);
  const pages = normalizePdf(await sample.save(), 203, false);
  const expected = [2, 2, 5, 6, 14];
  expect(pages).toHaveLength(expected.length);
  for (const [index, row] of expected.entries()) {
    const preview = await review.getByLabel(`Preview of row ${row}`, { exact: true }).evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      return Array.from(pixels.filter((_, i) => i % 4 === 0));
    });
    expect(pages[index]).toMatchObject({ widthUm: 30000, heightUm: 20000, rasterWidth: 240, rasterHeight: 160 });
    expect(Buffer.from(pages[index].pixels).equals(Buffer.from(preview))).toBe(true);
  }
  await expect(button).toBeEnabled();
  expect(await review.evaluate(() => localStorage.getItem('makersbrain.sheets.interrupted.v1'))).toBeNull();
});

test('choose a local template, review suggested mappings, and reopen it in a generic print job', async ({
  page,
  context,
  baseURL,
}) => {
  const input = await chooseTemplate(page, baseURL!);
  const sidebar = page.frameLocator('iframe');
  const opened = context.waitForEvent('page');
  await sidebar.getByRole('button', { name: 'Choose template' }).click();
  const picker = await opened;
  await picker.getByLabel('Browser library').selectOption({ label: 'Ticket' });
  await picker.getByRole('button', { name: 'Use this template' }).click();
  await expect(sidebar.locator('#picker-status')).toContainText('Check the mapping');
  await expect(sidebar.getByLabel('{{qr}}')).toHaveValue('Tag');
  await expect(sidebar.locator('#templates option')).toHaveCount(3);
  const frame = await loadDialog(page, baseURL!, input, addonOrigin, 'en');
  await expect(frame.locator('#sharing')).toContainText('Ticket');
  const pending = context.waitForEvent('page');
  await frame.getByText('Prepare labels').click();
  const review = await pending;
  await expect(review.locator('canvas')).toHaveCount(1);
  expect(await decodeFirst(review)).toBe('007');
  // Only the euro sign is in this box. The SDK's default bitmap font silently drops it.
  const euro = await review.locator('canvas').evaluate((canvas) =>
    canvas
      .getContext('2d')!
      .getImageData(140, 96, 96, 20)
      .data.some((value, i) => i % 4 === 0 && value === 0),
  );
  expect(euro).toBe(true);
  const size = review.getByLabel('QR size');
  await expect(size).toHaveValue('template');
  // The ticket has a 132-dot box. 21 modules don't divide it evenly.
  for (const [mode, width] of [
    ['full', 132],
    ['fit', 120],
    ['template', 84],
  ] as const) {
    await size.selectOption(mode);
    await expect
      .poll(() =>
        review
          .locator('canvas')
          .first()
          .evaluate((canvas) => {
            const { data } = canvas.getContext('2d')!.getImageData(0, 0, 139, 138);
            const columns = new Set<number>();
            for (let i = 0; i < data.length; i += 4) {
              if (data[i] === 0) columns.add((i / 4) % 139);
            }
            return Math.max(...columns) - Math.min(...columns) + 1;
          }),
      )
      .toBe(width);
    expect(await decodeFirst(review)).toBe('007');
  }
  await expect(review.getByText('1 label', { exact: true })).toBeVisible();
  await expect(review.getByLabel('Batch')).toHaveCount(0);
  await expect(review.locator('li')).toContainText('R&D');
  await expect(review.getByText('Connect printer')).toBeVisible();
  await expect(review.getByRole('button', { name: 'Export PDF' })).toBeEnabled();
  await review.close();
  const missing = await loadDialog(
    page,
    baseURL!,
    { ...input, template: { ...input.template, id: 'missing' } },
    addonOrigin,
    'en',
  );
  const pendingMissing = context.waitForEvent('page');
  await missing.getByText('Prepare labels').click();
  const failed = await pendingMissing;
  await expect(failed.getByText(/Template unavailable in this browser/)).toBeVisible();
  await expect(failed.locator('canvas')).toHaveCount(0);
  await expect(failed.getByText('Connect printer')).toBeDisabled();
  await expect(failed.getByRole('button', { name: 'Export PDF' })).toBeDisabled();
});

test('saved Drive ID reloads with consent, validates fields and blocks a changed schema', async ({
  page,
  context,
  baseURL,
}) => {
  const mock = await mockDrive(context);
  mock.data = JSON.stringify(badge);
  const input = await chooseTemplate(page, baseURL!, true);
  for (const changed of [false, true]) {
    const frame = await loadDialog(page, baseURL!, input, addonOrigin, 'en');
    const pending = context.waitForEvent('page');
    await frame.getByText('Prepare labels').click();
    const review = await pending;
    if (changed) {
      mock.version++;
      mock.data = template.buffer.toString();
    }
    const before = mock.requests.length;
    await review.getByRole('button', { name: 'Load saved Drive template' }).click();
    if (changed) {
      await expect(review.getByText(/Template fields changed/)).toBeVisible();
      await expect(review.locator('canvas')).toHaveCount(0);
      await expect(review.getByText('Connect printer')).toBeDisabled();
    } else {
      await expect(review.locator('canvas')).toHaveCount(1);
      expect(await decodeFirst(review)).toBe('007');
    }
    expect(mock.requests.length).toBeGreaterThan(before);
    await review.close();
  }
  expect(mock.unsafe).toBe(false);
  expect(mock.writes).toEqual([]);
});

async function loadSettings(page: Page) {
  const html = readFileSync(
    resolve(import.meta.dirname, '../../integrations/google-sheets/addon/Settings.html'),
    'utf8',
  );
  const settings = {
    preference: 'fr',
    googleLanguage: 'en',
    origin: 'https://custom.example.test:8443',
    defaultOrigin: 'https://labels.example.test',
  };
  await page.setViewportSize({ width: 480, height: 395 });
  await page.setContent(html.replace('<?= settings ?>', JSON.stringify(settings)));
  await page.evaluate(() => {
    let done: (saved: boolean) => void;
    let failed: () => void;
    const calls: unknown[] = [];
    Object.assign(window, {
      calls,
      google: {
        script: {
          host: { close: () => calls.push('close') },
          run: {
            withSuccessHandler(fn: typeof done) {
              done = fn;
              return this;
            },
            withFailureHandler(fn: typeof failed) {
              failed = fn;
              return this;
            },
            saveSettings(changes: { origin?: string }) {
              calls.push(changes);
              if (changes.origin === 'https://offline.test') failed();
              else done(changes.origin !== 'http://invalid.test');
            },
          },
        },
      },
    });
  });
  return () => page.evaluate(() => Reflect.get(window, 'calls'));
}

test('Settings previews language and default destination without saving on cancel', async ({ page }) => {
  const calls = await loadSettings(page);
  await expect(page.locator('select')).toHaveCount(1);
  await expect(page.getByLabel('Destination de l’éditeur')).toHaveValue('https://custom.example.test:8443');
  await page.getByLabel('Language / Langue').selectOption('auto');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByText('Restore default address').click();
  await expect(page.getByLabel('Editor destination')).toHaveValue('https://labels.example.test');
  await page.getByText('Cancel').click();
  expect(await calls()).toEqual(['close']);
});

test('Settings handles invalid destinations and retries, then saves changes together', async ({ page }) => {
  const calls = await loadSettings(page);
  const address = page.locator('#origin');
  await address.fill('http://invalid.test');
  await page.getByText('Enregistrer').click();
  await expect(page.getByRole('alert')).toContainText('adresse HTTPS');
  await expect(address).toBeFocused();
  await expect(page.getByText('Enregistrer')).toBeInViewport({ ratio: 1 });
  await page.getByLabel('Language / Langue').selectOption('en');
  await expect(address).toHaveValue('http://invalid.test');
  await address.fill('https://offline.test');
  await page.getByText('Save').click();
  await expect(page.getByRole('alert')).toContainText('Try again');
  await page.getByText('Restore default address').click();
  await page.getByText('Save').click();
  expect(await calls()).toEqual([
    { origin: 'http://invalid.test' },
    { preference: 'en', origin: 'https://offline.test' },
    { preference: 'en', origin: 'https://labels.example.test' },
    'close',
  ]);
});

test('changing only the language leaves the saved destination alone', async ({ page }) => {
  const calls = await loadSettings(page);
  await page.getByLabel('Language / Langue').selectOption('auto');
  await page.getByText('Save').click();
  expect(await calls()).toEqual([{ preference: 'auto' }, 'close']);
});

test('only the approved add-on can prepare arbitrary tabs and QR codes default to the SKU', async ({
  page,
  context,
  baseURL,
}) => {
  const input = {
    ...snapshot,
    type: 'labels.print',
    tab: 'Marché',
    scope: 'selection',
    rows: [{ ...snapshot.rows[2], quantityOnHand: null }],
  };
  for (const origin of [dialogOrigin, 'https://addon.example.test']) {
    const frame = await loadDialog(page, baseURL!, input, origin);
    const popup = context.waitForEvent('page');
    await frame.getByRole('button', { name: 'Préparer les étiquettes' }).click();
    const editor = await popup;
    if (origin === dialogOrigin) {
      await expect(editor.getByText(/Données de stock invalides/)).toBeVisible();
    } else {
      await expect(editor.getByText('Marché', { exact: true })).toBeVisible();
      await expect(editor.getByRole('button', { name: 'Connecter l’imprimante' })).toBeVisible();
      await expect(editor.locator('canvas')).toHaveCount(1);
      await expect(editor.getByRole('button', { name: 'Exporter en PDF' })).toBeEnabled();
      expect(await decodeFirst(editor)).toBe('0009');
      await expect(editor.getByLabel('Quantité à utiliser')).toHaveCount(0);
    }
    await editor.close();
  }
});

async function mockUsb(context: BrowserContext) {
  await context.addInitScript(() => {
    // In-memory USB device. Count transfers without a physical printer.
    const state = { writes: 0, fail: false };
    Object.assign(window, { mockPrinter: state });
    Object.defineProperty(navigator, 'usb', {
      value: {
        requestDevice: async () => ({
          open: async () => {},
          configuration: {
            interfaces: [
              {
                interfaceNumber: 0,
                alternates: [{ endpoints: [{ direction: 'out', type: 'bulk', endpointNumber: 1, packetSize: 64 }] }],
              },
            ],
          },
          claimInterface: async () => {},
          releaseInterface: async () => {},
          close: async () => {},
          transferOut: async (_endpoint: number, data: Uint8Array) => {
            state.writes++;
            if (state.fail) throw new Error('unknown reason');
            return { status: 'ok', bytesWritten: data.byteLength };
          },
        }),
      },
    });
  });
}

test('English add-on localizes consent, review and USB recovery without changing label data', async ({
  page,
  context,
  baseURL,
}) => {
  const frame = await loadDialog(
    page,
    baseURL!,
    {
      ...snapshot,
      type: 'labels.requested',
      tab: 'Marché',
      rows: [{ ...snapshot.rows[2], quantityOnHand: null }],
    },
    'https://addon.example.test',
    'en',
  );
  await expect(frame.locator('html')).toHaveAttribute('lang', 'en');
  await expect(frame.locator('#summary')).toHaveText('Marché · 1 filled row');
  await expect(frame.locator('#scope')).toContainText('including hidden and filtered rows');
  await expect(frame.locator('#sharing')).toContainText('Share names');
  await mockUsb(context);
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Prepare labels' }).click();
  const editor = await popup;
  await expect(editor).toHaveURL(baseURL + '/#google-sheets/en');
  await expect(editor.locator('html')).toHaveAttribute('lang', 'en');
  await expect(frame.locator('#status')).toContainText('Rows received');
  await expect(editor.getByRole('heading', { name: '1 label' })).toBeVisible();
  await expect(editor.getByLabel('Preview of row 6')).toBeVisible();
  expect(await decodeFirst(editor)).toBe('0009');
  await expect(editor.getByText('Tasse 2')).toBeVisible();
  await editor.getByRole('combobox', { name: 'Connection' }).selectOption('usb');
  await editor.getByRole('button', { name: 'Connect printer' }).click();
  const print = editor.getByRole('button', { name: 'Print 1 label' });
  await print.click();
  await expect(editor.getByText(/Sent 1 label/)).toBeVisible({ timeout: 15000 });
  await editor.evaluate(() => (Reflect.get(window, 'mockPrinter').fail = true));
  await editor.getByRole('button', { name: 'Connect printer' }).click();
  await print.click();
  await expect(editor.getByText(/Stopped at row 6/)).toBeVisible();
  await expect(editor.getByText('Row 6 · 1 copy · check output')).toBeVisible();
  await editor.getByRole('button', { name: 'I checked the printed labels' }).click();
  await editor.getByRole('button', { name: 'Close preview' }).click();
  await expect(editor.getByRole('status')).toContainText('Preview closed');
});

test('English validation explains invalid quantities and keeps printing disabled', async ({
  page,
  context,
  baseURL,
}) => {
  const frame = await loadDialog(
    page,
    baseURL!,
    {
      ...snapshot,
      type: 'labels.print',
      scope: 'selection',
      rows: [{ ...snapshot.rows[1], quantityOnHand: null, labelQuantity: -1 }],
    },
    'https://addon.example.test',
    'en',
  );
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Prepare labels' }).click();
  const editor = await popup;
  await expect(editor.getByText(/Enter a whole number/)).toBeVisible();
  await expect(editor.getByText('No labels to preview.')).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Connect printer' })).toBeDisabled();
  await expect(editor.getByRole('button', { name: 'Export PDF' })).toBeDisabled();
});

test(
  'Sheets reuses large artwork and preserves preview pixels and printer commands',
  { tag: '@direct-print' },
  async ({ page }) => {
    await page.goto('/#google-sheets');
    const result = await page.evaluate(async (root) => {
      const { loadPrinterSdk } = await import('/src/app/printer-sdk.js');
      // The /engine entry the app loads from dist, so the page holds one copy of the adapter.
      const { imageDocument } = await import(`${root}packages/studio-editor/dist/engine/index.js`);
      const { sheetRenderer } = await import('/src/integrations/google-sheets/thermal.js');
      const sdk = await loadPrinterSdk();
      const canvas = new OffscreenCanvas(768, 513);
      const ctx = canvas.getContext('2d')!;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.clearRect(51, 40, 260, 120);
      ctx.fillStyle = '#888';
      ctx.fillRect(260, 110, 460, 360);
      const png = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer());
      const label = await imageDocument(png, 'Logo', { width: 30, height: 20, dpi: 203 });
      const logo = label.elements[0];
      logo.fit = 'contain';
      logo.dither = { algorithm: 'threshold', threshold: 128 };
      logo.transform = { x: 2, y: 1, width: 12.75, height: 7.25, rotation: 0 };
      const printer = (await sdk.printerDefinitions()).find((p: { id: string }) => p.id === 'm110s');
      let renders = 0;
      const render = sheetRenderer(
        {
          exportPng(doc: typeof label) {
            renders++;
            return sdk.exportPng(doc);
          },
        },
        2,
      );
      const matches = [];
      for (const copies of [1, 2]) {
        const source = structuredClone(label);
        source.elements.push({
          id: 'qr',
          name: 'Code',
          type: 'qr',
          value: '00' + copies,
          errorCorrection: 'M',
          fitToBox: true,
          quietZone: 0,
          visible: true,
          locked: false,
          zIndex: 1,
          transform: { x: 16, y: 1, width: 12, height: 12, rotation: 0 },
        });
        const original = await sdk.render(source);
        const { raster, document } = await render(source);
        matches.push(
          original.rgba.length === raster.rgba.length &&
            original.rgba.every((v: number, i: number) => raster.rgba[i] === v),
        );
        for (const streaming of [false, true]) {
          const options = { copies, streaming };
          const before = await sdk.plan(source, printer, options);
          const after = await sdk.plan(document, printer, options);
          matches.push(before.totalBytes > 0 && JSON.stringify(before.actions) === JSON.stringify(after.actions));
        }
      }
      return { matches, renders };
    }, `/@fs${root}`);
    expect(result.renders).toBe(3);
    expect(result.matches).toEqual([true, true, true, true, true, true]);
  },
);

test(
  'Gestion confirms reviewed copies, sends ordered jobs and never repeats a failed write',
  { tag: '@direct-print' },
  async ({ page, context, baseURL }) => {
    const frame = await loadDialog(page, baseURL!, {
      ...snapshot,
      type: 'inventory.print',
      tab: 'INVENTAIRE',
      scope: 'selection',
      rows: [snapshot.rows[0], { ...snapshot.rows[2], labelQuantity: 2 }, snapshot.rows[3]],
    });
    await context.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelectorAll('li canvas').length === 1) {
          const connect = document.querySelector<HTMLButtonElement>('.actions button');
          Reflect.set(window, 'blockedWhilePartial', connect?.disabled);
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await mockUsb(context);
    const popup = context.waitForEvent('page');
    await frame.getByRole('button', { name: 'Préparer les étiquettes' }).click();
    const editor = await popup;
    await expect(editor.getByText('3 étiquettes', { exact: true })).toBeVisible();
    await expect(editor.locator('canvas')).toHaveCount(2);
    expect(await editor.evaluate(() => Reflect.get(window, 'blockedWhilePartial'))).toBe(true);
    const writes = () => editor.evaluate(() => Reflect.get(window, 'mockPrinter').writes);
    await editor.getByRole('combobox', { name: 'Connexion' }).selectOption('usb', { timeout: 3500 });
    const connect = editor.getByRole('button', { name: 'Connecter l’imprimante' });
    const send = editor.getByRole('button', { name: 'Imprimer 3 étiquettes' });
    await connect.click();
    await expect(send).toBeVisible();
    expect(await writes()).toBe(0);
    await send.click();
    await expect(editor.getByText(/Envoi terminé/)).toBeVisible({ timeout: 15000 });
    const sent = await writes();
    expect(sent).toBeGreaterThan(1);
    await editor.evaluate(() => (Reflect.get(window, 'mockPrinter').fail = true));
    await connect.click();
    await send.click();
    await expect(editor.getByText(/Arrêt à la ligne 6/)).toBeVisible();
    expect(await writes()).toBe(sent + 1);
    await expect(editor.getByText('Ligne 7 · 1 ex. · non envoyée')).toBeVisible();
    expect((await storedLayouts(editor)).data).not.toMatch(/Tasse|Café|INVENTAIRE/);
  },
);

test(
  'Gestion Bluetooth holds the print lock and cancellation leaves later rows unsent',
  { tag: '@direct-print' },
  async ({ page, context, baseURL }) => {
    const frame = await loadDialog(page, baseURL!, {
      ...snapshot,
      type: 'inventory.requested',
      tab: 'INVENTAIRE',
      rows: snapshot.rows.slice(2, 4),
    });
    await context.addInitScript(() => {
      const state = { writes: 0, max: 0 };
      Object.assign(window, { mockPrinter: state });
      const channel = Object.assign(new EventTarget(), {
        async startNotifications() {
          return channel;
        },
        async writeValueWithoutResponse(data: ArrayBuffer) {
          state.writes++;
          state.max = Math.max(state.max, data.byteLength);
          await new Promise((resolve) => setTimeout(resolve, 80));
        },
      });
      const server = { getPrimaryService: async () => ({ getCharacteristic: async () => channel }) };
      const gatt = { connected: true, connect: async () => server, disconnect() {} };
      Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => ({ gatt }) } });
    });
    const popup = context.waitForEvent('page');
    await frame.getByRole('button', { name: 'Préparer les étiquettes' }).click();
    const editor = await popup;
    await expect(editor.locator('canvas')).toHaveCount(2);
    await expect(editor.getByLabel('Quantité à utiliser')).toBeDisabled();
    await editor.getByRole('button', { name: 'Connecter l’imprimante' }).click();
    const stats = () => editor.evaluate(() => Reflect.get(window, 'mockPrinter'));
    expect((await stats()).writes).toBe(0);
    await editor.getByRole('button', { name: 'Imprimer 2 étiquettes' }).click();
    await expect.poll(async () => (await stats()).writes).toBeGreaterThan(0);
    expect(
      await editor.evaluate(() =>
        navigator.locks.request('makersbrain.device-output.v1', { ifAvailable: true }, (lock) => !!lock),
      ),
    ).toBe(false);
    await editor.getByRole('button', { name: 'Annuler l’envoi' }).click();
    await expect(editor.getByText('Ligne 6 · 1 ex. · à vérifier')).toBeVisible();
    await expect(editor.getByText('Ligne 7 · 1 ex. · non envoyée')).toBeVisible();
    expect((await stats()).max).toBeLessThanOrEqual(20);
  },
);

async function decodeFirst(page: Page) {
  const image = await page
    .locator('canvas')
    .first()
    .evaluate((canvas) => {
      const { width, height } = canvas;
      return { width, height, rgba: Array.from(canvas.getContext('2d')!.getImageData(0, 0, width, height).data) };
    });
  return jsQR(new Uint8ClampedArray(image.rgba), image.width, image.height)?.data;
}

test('sandboxed dialog hands off nine rows once and the WASM preview stays private', async ({
  page,
  context,
  baseURL,
}) => {
  const writes: string[] = [];
  context.on('request', (request) => {
    if (request.method() !== 'GET' || request.url().includes('/v1/')) writes.push(request.url());
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'bluetooth', { value: undefined });
  });
  const frame = await loadDialog(page, baseURL!);
  await expect(frame.locator('#destination')).toHaveText(baseURL!);
  await expect(frame.locator('#scope')).toContainText('y compris les lignes masquées et filtrées');
  await expect(frame.locator('img')).toHaveCount(0);
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  const editor = await popup;
  await expect(editor).toHaveURL(baseURL + '/#google-sheets');
  await expect(frame.getByRole('status')).toContainText('Lignes reçues', { timeout: 15000 });
  await expect(frame.getByRole('button', { name: 'Ouvrir l’aperçu' })).toBeDisabled();
  await expect(editor.getByText('20 étiquettes', { exact: true })).toBeVisible();
  await expect(editor.getByText(snapshot.rows[1].name)).toBeVisible();
  await expect(editor.locator('img')).toHaveCount(0);
  await expect(editor.getByText(/Quantités différentes/)).toContainText('En stock 5');
  await expect(editor.getByRole('button', { name: /print|connect|imprimer|connexion/i })).toHaveCount(0);
  await editor.locator('input[type=file]').setInputFiles(template);
  await expect(editor.locator('canvas')).toHaveCount(9, { timeout: 15000 });
  expect(await decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0007');
  await editor.getByRole('button', { name: 'Enregistrer dans la bibliothèque' }).click();
  await expect(editor.getByText(/Modèle enregistré/)).toBeVisible();
  await editor.getByLabel('Lot').fill('TEST-BATCH');
  await expect.poll(() => decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0007/TEST-BATCH');
  await editor.getByLabel('Quantité à utiliser').selectOption('labelQuantity');
  await expect(editor.getByText('15 étiquettes', { exact: true })).toBeVisible();
  await expect(editor.locator('canvas')).toHaveCount(8);
  await editor.setViewportSize({ width: 360, height: 800 });
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(editor.getByText('Ignoré', { exact: true })).toBeVisible();
  expect(await decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0008/TEST-BATCH');
  const templates = editor.getByRole('combobox', { name: 'Modèle' });
  await templates.selectOption('');
  await expect(editor.locator('canvas')).toHaveCount(0);
  await templates.selectOption({ label: 'Workshop template' });
  await expect(editor.locator('canvas')).toHaveCount(8);

  const storage = await storedLayouts(editor);
  expect(storage.count).toBe(1);
  expect(storage.data).toContain('{{qr}}');
  expect(storage.data).not.toMatch(/Tasse|Café|TEST-BATCH|Synthetic inventory/);
  expect(writes).toEqual([]);
  await editor.getByRole('button', { name: 'Fermer l’aperçu' }).click();
  await expect(editor.getByText(/Aperçu fermé/)).toBeVisible();
  await expect(editor.locator('canvas')).toHaveCount(0);
});

async function storedLayouts(editor: Page) {
  return editor.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => resolve(request.result);
    });
    const records = await Promise.all(
      [...db.objectStoreNames].map(
        (store) =>
          new Promise<unknown[]>((resolve) => {
            const request = db.transaction(store).objectStore(store).getAll();
            request.onsuccess = () => resolve(request.result);
          }),
      ),
    );
    db.close();
    return { count: records.flat().length, data: JSON.stringify([localStorage, sessionStorage, records]) };
  });
}

async function preview(page: Page, baseURL: string) {
  const frame = await loadDialog(page, baseURL);
  const popup = page.context().waitForEvent('page');
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  const review = await popup;
  await expect(review.getByText('20 étiquettes', { exact: true })).toBeVisible();
  return review;
}

test('with no Drive configuration the editor and Sheets work without Google libraries', async ({ page, context }) => {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: resolve(import.meta.dirname, '../../apps/pwa'),
    mode: 'test',
    envFile: false,
    cacheDir: '../../node_modules/.vite/without-drive',
    server: { host: '127.0.0.1', port: 0 },
    define: { 'import.meta.env.VITE_GOOGLE_SHEETS_ORIGINS': JSON.stringify(dialogOrigin) },
  });
  try {
    await server.listen();
    const url = server.resolvedUrls!.local[0].replace(/\/$/, '');
    const mock = await mockDrive(context);
    // This server has its own origin, so the configured start-in-editor preference does not reach it.
    await page.addInitScript(() => localStorage.setItem('mb-studio:view', 'editor'));
    await page.goto(url);
    await expect(page.locator('.save-state')).toBeVisible();
    await page.getByText('File', { exact: true }).click();
    await expect(page.getByText('Connecter Google Drive')).toHaveCount(0);
    const review = await preview(page, url);
    await expect(review.getByText('Ouvrir un modèle Drive')).toHaveCount(0);
    await review.locator('input[type=file]').setInputFiles(template);
    await expect(review.locator('canvas')).toHaveCount(9);
    expect(mock.scripts).toBe(0);
    expect(mock.requests).toEqual([]);
  } finally {
    await server.close();
  }
});

test('a Drive layout populates only the isolated review and the library keeps no records', async ({
  page,
  context,
  baseURL,
}) => {
  const mock = await mockDrive(context);
  const review = await preview(page, baseURL!);
  expect(mock.scripts).toBe(0);
  const saved = JSON.parse(readFileSync(resolve(import.meta.dirname, '../fixtures/product-label.mbs.json'), 'utf8'));
  saved.extensions['makersbrain.editor:state'] = {
    id: 'remote-template-id',
    template: { fields: ['name'], records: [{ name: 'Private row' }, { name: 'Second row' }], currentRecord: 1 },
  };
  mock.data = JSON.stringify(saved);
  await review.getByRole('button', { name: 'Ouvrir un modèle Drive' }).click();
  await expect(review.locator('canvas')).toHaveCount(9);
  expect(await decodeFirst(review)).toBe('https://instagram.com/c_marteau_ceramics/#0007');
  await expect(review.getByText('30,50 €').first()).toBeVisible();
  await review.getByLabel('Lot').fill('DRIVE-BATCH');
  await review.getByLabel('Quantité à utiliser').selectOption('labelQuantity');
  await expect(review.getByText('15 étiquettes', { exact: true })).toBeVisible();
  await expect(review.locator('canvas')).toHaveCount(8);
  await expect.poll(() => decodeFirst(review)).toBe('https://instagram.com/c_marteau_ceramics/#0008/DRIVE-BATCH');
  await review.getByRole('button', { name: 'Enregistrer dans la bibliothèque' }).click();
  await expect(review.getByText(/Modèle enregistré/)).toBeVisible();
  const storage = await storedLayouts(review);
  expect(storage.count).toBe(1);
  expect(storage.data).not.toMatch(
    /Tasse|Café|DRIVE-BATCH|Synthetic inventory|remote-template-id|Private row|Second row/,
  );
  expect(storage.data).toContain('"currentRecord":0');
  expect(storage.data).toContain('"records":[]');
  expect(storage.data).not.toContain(testToken);
  expect(mock.requests).toHaveLength(3);
  expect(mock.requests.join(' ')).not.toMatch(/Tasse|Café|DRIVE-BATCH|Synthetic inventory/);
  expect(mock.unsafe).toBe(false);
  expect(mock.writes).toEqual([]);
});

test('Drive accepts a new label width and keeps the review on denial, cancellation, expiry or oversized imports', async ({
  page,
  context,
  baseURL,
}) => {
  const mock = await mockDrive(context);
  const review = await preview(page, baseURL!);
  await review.locator('input[type=file]').setInputFiles(template);
  await expect(review.locator('canvas')).toHaveCount(9);
  const drive = review.getByRole('button', { name: 'Ouvrir un modèle Drive' });
  await review.evaluate(() => {
    Object.assign(window, { denyDrive: true });
  });
  await drive.click();
  await expect(review.getByText(/Accès à Drive refusé/)).toBeVisible();
  await review.evaluate(() => {
    Object.assign(window, { denyDrive: false, cancelDrive: true });
  });
  await drive.click();
  await expect(review.getByText(/Sélection annulée/)).toBeVisible();
  await review.evaluate(() => {
    Object.assign(window, { cancelDrive: false });
  });
  mock.status = 401;
  await drive.click();
  await expect(review.getByText(/Reconnectez-vous/)).toBeVisible();
  mock.status = 200;
  mock.data = JSON.stringify(sized(JSON.parse(mock.data), 40, 20));
  await drive.click();
  await expect(review.getByText('40 × 20 mm · 203 dpi')).toBeVisible();
  await expect(review.locator('canvas').first()).toHaveAttribute('width', '320');
  mock.data = 'X'.repeat(8 * 1024 * 1024 + 1);
  await drive.click();
  await expect(review.getByText(/fichier plus petit/)).toBeVisible();
  await expect(review.locator('canvas')).toHaveCount(9);
  expect(mock.writes).toEqual([]);
});

test('a later local selection and discard invalidate pending Drive downloads', async ({ page, context, baseURL }) => {
  const mock = await mockDrive(context);
  const review = await preview(page, baseURL!);
  let release!: () => void;
  mock.hold = new Promise((resolve) => {
    release = resolve;
  });
  const drive = review.getByRole('button', { name: 'Ouvrir un modèle Drive' });
  await drive.click();
  await expect.poll(() => mock.requests.length).toBe(2);
  await review.locator('input[type=file]').setInputFiles({
    ...template,
    buffer: Buffer.from(JSON.stringify({ ...JSON.parse(mock.data), name: 'Modèle local' })),
  });
  release();
  await expect(review.locator('canvas')).toHaveCount(9);
  await expect(review.locator('option:checked').first()).toContainText('Modèle local');
  mock.hold = new Promise((resolve) => {
    release = resolve;
  });
  await drive.click();
  await expect.poll(() => mock.requests.length).toBe(4);
  await review.getByRole('button', { name: 'Fermer l’aperçu' }).click();
  release();
  await expect(review.getByText(/Aperçu fermé/)).toBeVisible();
  await expect(review.locator('canvas')).toHaveCount(0);
  expect((await storedLayouts(review)).count).toBe(0);
});

test('closing the popup stops the dialog before sharing', async ({ page, baseURL }) => {
  const frame = await loadDialog(page, baseURL!);
  await frame.locator('body').evaluate(() => {
    window.open = () => ({ closed: true }) as Window;
  });
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  await expect(frame.getByRole('status')).toContainText('n’a pas confirmé');
});

async function openReceiver(page: Page, baseURL: string) {
  await page.route(dialogOrigin + '/', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Dialog</p>' }));
  await page.goto(dialogOrigin);
  const popup = page.waitForEvent('popup');
  await page.evaluate((url) => {
    window.open(url, '_blank');
  }, baseURL + '/#google-sheets');
  const editor = await popup;
  await expect(editor.getByText(/En attente de Google Sheets/)).toBeVisible({ timeout: 15000 });
  return editor;
}

test('only accepts a matching hello and snapshot from the approved opener, once', async ({ page, baseURL }) => {
  const editor = await openReceiver(page, baseURL!);
  await editor.evaluate(
    ({ snapshot, dialogOrigin }) => {
      const requestId = 'a'.repeat(32);
      const hello = { version: 1, type: 'inventory.hello', requestId, expiresAt: Date.now() + 30000 };
      const payload = { ...snapshot, requestId, tab: 'Untrusted tab' };
      const send = (data: unknown, origin = dialogOrigin, source = window.opener) =>
        window.dispatchEvent(new MessageEvent('message', { source, origin, data }));
      send(payload);
      send({ ...hello, version: 2 });
      send({ ...hello, expiresAt: Date.now() - 1 });
      send(hello, dialogOrigin + '.invalid');
      send(hello, dialogOrigin, window);
      send(payload);
      send(hello);
      send(payload, dialogOrigin + '.invalid');
      send(payload, dialogOrigin, window);
      send({ ...payload, requestId: 'b'.repeat(32) });
      send({ ...snapshot, requestId });
      send(payload);
    },
    { snapshot, dialogOrigin },
  );
  await expect(editor.getByText('Synthetic inventory')).toBeVisible();
  await expect(editor.getByText('Untrusted tab')).toHaveCount(0);
});

test('the receiver rejects commands and cannot be reopened by resending the snapshot', async ({ page, baseURL }) => {
  const editor = await openReceiver(page, baseURL!);
  await editor.evaluate(
    ({ snapshot, dialogOrigin }) => {
      const requestId = 'a'.repeat(32);
      for (const data of [
        { version: 1, type: 'inventory.hello', requestId, expiresAt: Date.now() + 30000 },
        { ...snapshot, requestId, printer: 'm110' },
        { ...snapshot, requestId },
      ])
        window.dispatchEvent(new MessageEvent('message', { source: window.opener, origin: dialogOrigin, data }));
    },
    { snapshot, dialogOrigin },
  );
  await expect(editor.getByText(/invalides ou trop volumineuses/)).toBeVisible();
  await expect(editor.getByText(snapshot.tab)).toHaveCount(0);
});

test('direct navigation, blocked popups and missing replies explain how to recover', async ({ page, baseURL }) => {
  await page.goto('/#google-sheets');
  await expect(page.getByText(/depuis la boîte de dialogue/)).toBeVisible();
  await page.clock.install();
  await page.addInitScript(() => {
    window.open = () => null;
  });
  const frame = await loadDialog(page, baseURL!);
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  await expect(frame.getByRole('status')).toContainText('bloquée');
  await frame.locator('body').evaluate(() => {
    window.open = () => window;
  });
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  await page.clock.fastForward(46000);
  await expect(frame.getByRole('status')).toContainText('import CSV');
});

test('the dialog retries only hello, ignores forged replies and sends the snapshot once', async ({
  page,
  context,
  baseURL,
}) => {
  const frame = await loadDialog(page, baseURL!);
  // Hold the real popup at a minimal same-origin page while the dialog retries.
  await context.route(baseURL + '/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<script>window.messages = []; onmessage = (event) => messages.push(event.data)</script>',
    }),
  );
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).dblclick();
  const editor = await popup;
  await editor.waitForFunction('window.messages.length >= 2');
  expect(context.pages().length).toBe(2);
  const hello = await editor.evaluate('window.messages[0]');
  expect(hello).toEqual({
    version: 1,
    type: 'inventory.hello',
    requestId: expect.stringMatching(/^[a-f0-9]{32}$/),
    expiresAt: expect.any(Number),
  });
  const ready = { version: 1, type: 'inventory.ready', requestId: hello.requestId };
  await frame.locator('body').evaluate(
    (_, { ready, origin }) => {
      window.dispatchEvent(new MessageEvent('message', { source: window, origin, data: ready }));
    },
    { ready, origin: baseURL! },
  );
  await editor.evaluate(
    ({ ready, dialogOrigin }) => {
      window.opener.postMessage({ ...ready, requestId: 'stale' }, dialogOrigin);
      window.opener.postMessage({ ...ready, version: 0 }, dialogOrigin);
    },
    { ready, dialogOrigin },
  );
  await editor.waitForFunction('window.messages.length >= 3');
  expect(await editor.evaluate('window.messages.every(m => m.type === "inventory.hello" && !m.rows)')).toBe(true);
  await editor.evaluate(
    ({ ready, dialogOrigin }) => {
      window.opener.postMessage(ready, dialogOrigin);
      window.opener.postMessage(ready, dialogOrigin);
    },
    { ready, dialogOrigin },
  );
  await editor.waitForFunction('window.messages.some(m => m.type === "inventory.preview")');
  await expect(frame.getByRole('status')).toContainText('En attente de confirmation');
  await editor.evaluate(
    ({ ready, dialogOrigin }) => {
      window.opener.postMessage({ ...ready, type: 'inventory.received' }, dialogOrigin);
    },
    { ready, dialogOrigin },
  );
  await expect(frame.getByRole('status')).toContainText('Lignes reçues');
  expect(await editor.evaluate('window.messages.filter(m => m.type === "inventory.preview")')).toEqual([
    { ...snapshot, requestId: hello.requestId },
  ]);
});

test('an import leaves an open editor and its autosave unchanged', async ({ page, context, baseURL }) => {
  const ordinary = await context.newPage();
  await ordinary.goto('/');
  await ordinary.getByRole('button', { name: 'Text', exact: true }).click();
  const field = ordinary.getByRole('textbox', { name: 'Text', exact: true });
  await field.fill('Existing unsaved label');
  await field.press('Tab');
  await expect(ordinary.locator('.save-state')).toHaveText('Saved', { timeout: 10000 });
  const autosaves = () =>
    ordinary.evaluate(async () => {
      const request = indexedDB.open('makersbrain-studio');
      return new Promise<unknown[]>((resolve) => {
        request.onsuccess = () => {
          const read = request.result.transaction('autosaves').objectStore('autosaves').getAll();
          read.onsuccess = () => {
            resolve(read.result);
            request.result.close();
          };
        };
      });
    });
  const before = await autosaves();
  expect(JSON.stringify(before)).toContain('Existing unsaved label');
  const frame = await loadDialog(page, baseURL!);
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  const editor = await popup;
  await expect(editor.getByText(snapshot.tab)).toBeVisible();
  await editor.locator('input[type=file]').setInputFiles(template);
  await expect(editor.locator('canvas')).toHaveCount(9);
  await editor.close();
  await expect(field).toHaveValue('Existing unsaved label');
  expect(await autosaves()).toEqual(before);
});

test('a sign-in detour can return to the import view without putting rows in the redirect', async ({
  page,
  context,
  baseURL,
}) => {
  const frame = await loadDialog(page, baseURL!);
  // Playwright routes only the first URL in a redirect chain. Serve the
  // cross-origin sign-in page on loopback so Chromium can follow a real 302.
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end(`<a href="${baseURL}/#google-sheets">Continue</a>`);
  });
  await new Promise<void>((ready, fail) => server.once('error', fail).listen(0, '127.0.0.1', ready));
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing local sign-in address');
    const login = `http://127.0.0.1:${address.port}/`;
    await context.route(baseURL + '/', (route) => route.fulfill({ status: 302, headers: { location: login } }), {
      times: 1,
    });
    const popup = context.waitForEvent('page');
    await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
    const editor = await popup;
    await expect(editor).toHaveURL(login + '#google-sheets');
    await expect(frame.getByRole('status')).toContainText('En attente de l’éditeur');
    await editor.getByRole('link', { name: 'Continue' }).click();
    await expect(frame.getByRole('status')).toContainText('Lignes reçues');
    await expect(editor.getByText('20 étiquettes', { exact: true })).toBeVisible();
  } finally {
    server.close();
  }
});
