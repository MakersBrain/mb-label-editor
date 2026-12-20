// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { openPanel } from './panels.js';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}
async function load(page: Page, name: string, text: string) {
  await page
    .locator('input[aria-label="Data file"]')
    .setInputFiles({ name, buffer: Buffer.from(text), mimeType: 'application/octet-stream' });
}
async function pdf(page: Page) {
  const download = page.waitForEvent('download');
  await button(page, 'Export batch PDF').click();
  return PDFDocument.load(await readFile(await (await download).path()));
}
async function open(page: Page) {
  await page.goto('/');
  // The workspace switch stays in the document bar on phones too.
  await page.getByRole('group', { name: 'Workspace' }).getByRole('button', { name: 'Data', exact: true }).click();
}
test('filter 2,400 products, select across results, edit counts and export a label per page without overwriting the original', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await open(page);
  const lines = Array.from({ length: 2400 }, (_, i) => `${i},Other,Blue,0`);
  lines[16] = '0018,"Mug, large",Blue,4';
  lines[70] = '0072,"Mug, small",Blue,2';
  lines[209] = '0211,"Mug, sample",Blue,1';
  lines[215] = '0217,Spare mug,Blue,0';
  await load(page, 'inventory.csv', ['SKU,Product,Colour,Stock', ...lines].join('\n'));
  await page.getByLabel('Search rows').fill('mug');
  await button(page, 'Filters').click();
  await button(page, '+ Add filter').click();
  await page.getByLabel('Filter column').selectOption({ label: 'Stock' });
  await page.getByLabel('Operator').selectOption('gt');
  await page.getByLabel('Filter value').fill('0');
  await button(page, 'Apply filters').click();
  await button(page, 'Select all 3 matches').click();
  await page.getByLabel('Select row 211', { exact: true }).uncheck();
  await button(page, 'Choose template').click();
  await page.getByLabel('Quantity column').selectOption('Stock');
  await expect(page.getByText('6 labels', { exact: true })).toBeVisible();
  await button(page, 'Use 2 rows').click();
  await expect(page.getByLabel('SKU, row 1')).toHaveValue('0018');
  await expect(page.getByLabel('Copies, row 2')).toHaveValue('2');
  await button(page, 'Review 6 labels').click();
  await page.getByLabel('Copies for record 1').fill('101');
  await expect(button(page, 'Export batch PDF')).toBeDisabled();
  await page.getByLabel('Copies for record 1').fill('4');
  const result = await pdf(page);
  expect(result.getPageCount()).toBe(6);
  for (const sheet of result.getPages()) {
    expect((sheet.getWidth() * 25.4) / 72).toBeCloseTo(50, 0);
    expect((sheet.getHeight() * 25.4) / 72).toBeCloseTo(30, 0);
  }
  // Export disables its button while it runs, which can drop focus out of Review on slow machines.
  await expect(button(page, 'Export batch PDF')).toBeEnabled();
  await button(page, 'Export batch PDF').focus();
  await page.keyboard.press('Escape');
  // Review and the editor each draw the workspace switch; wait until Review has closed.
  await expect(page.getByRole('button', { name: 'Data', exact: true })).toHaveCount(1);
  await button(page, 'Data').click();
  await expect(page.getByLabel('Select row 18', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Select row 211', { exact: true })).not.toBeChecked();
  await button(page, 'Back to Design').click();
  await expect(page.getByLabel('Product, row 1')).toHaveValue('Mug, large');
  await page.waitForTimeout(1700);
  await page.reload();
  await openPanel(page, 'Records');
  await expect(page.getByLabel('Product, row 1')).toHaveCount(0);
  await expect(page.getByText('Load sample CSV')).toBeVisible();
  expect(errors).toEqual([]);
});

test('phone JSON selection preserves distinct rows while sorting and remembers only the requested settings', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const data = Array.from({ length: 30 }, (_, i) => ({ Ref: 'test-private-ref', Name: `Item ${i}` }));
  await load(page, 'sample.json', JSON.stringify(data));
  await page.getByRole('checkbox', { name: 'Select page' }).check();
  await button(page, 'Next').click();
  await page.getByRole('checkbox', { name: 'Select page' }).check();
  await button(page, 'Name').click();
  await page.getByLabel('Search rows').fill('Item 2');
  page.once('dialog', (d) => d.dismiss());
  await button(page, 'Search').click();
  await expect(button(page, 'Select all 30 matches')).toBeVisible();
  await page.getByLabel('Search rows').fill('Item 2');
  page.once('dialog', (d) => d.accept());
  await button(page, 'Search').click();
  await expect(button(page, 'Select all 11 matches')).toBeVisible();
  await button(page, 'Choose template').click();
  await page.getByLabel('Remember source on this device').check();
  await button(page, 'Use 11 rows').click();
  await expect(button(page, 'Review 11 labels')).toBeVisible();
  const saved = await page.evaluate(() => localStorage.getItem('mb-studio:data-source-v1'));
  expect(saved).toContain('Item 2');
  expect(saved).not.toContain('test-private-ref');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('navigation', { name: 'Label workflow' }).getByText('Return to original').click();
  await button(page, 'Data').click();
  await button(page, 'Forget').click();
  await expect(page.getByText('Saved on this device')).toHaveCount(0);
});

test.describe('phone controls', () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });
  test('choose visible columns and filter in a touch drawer', async ({ page }) => {
    await open(page);
    await load(page, 'store.csv', 'Reference,Product,Colour,Stock\n0018,Mug,Blue,4\n0072,Mug,Blue,0');
    await page.getByLabel('Visible column 2').selectOption({ label: 'Stock' });
    await expect(button(page, 'Stock')).toBeVisible();
    await button(page, 'Filters').tap();
    const drawer = page.getByRole('dialog', { name: 'Filters' });
    await expect(drawer).toBeVisible();
    await button(page, '+ Add filter').tap();
    await drawer.getByLabel('Filter column').selectOption({ label: 'Stock' });
    await drawer.getByLabel('Operator').selectOption('gt');
    await drawer.getByLabel('Filter value').fill('0');
    await button(page, 'Apply filters').tap();
    await expect(drawer).toBeHidden();
    await button(page, 'Select 1 match').tap();
    await button(page, 'Choose template').tap();
    await expect(button(page, 'Use 1 row')).toBeInViewport();
  });
});

test('a saved layout reopens without records and a saved batch retains its quantity mapping', async ({ page }) => {
  await open(page);
  await load(page, 'list.csv', 'SKU,Product,Count\n0042,Private product,3');
  await button(page, 'Select 1 match').click();
  await button(page, 'Choose template').click();
  await page.getByLabel('Quantity column').selectOption('Count');
  await button(page, 'Use 1 row').click();
  const menu = (name: string) => page.getByLabel('Editor menus').getByText(name, { exact: true }).click();
  const save = async (name: string, action: string) => {
    await page.getByLabel('Document title').fill(name);
    await menu('File');
    await button(page, action).click();
    await expect(page.locator('footer')).toContainText('browser library');
  };
  await save('Shelf layout', 'Save template');
  await save('Saved batch', 'Save with records');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('navigation', { name: 'Label workflow' }).getByText('Return to original').click();
  await expect(page.getByLabel('Document title')).toHaveValue('Untitled label');
  await button(page, 'Data').click();
  await load(page, 'new.csv', 'Ref,Name,Count\n0012,Small mug,3');
  await button(page, 'Select 1 match').click();
  await button(page, 'Choose template').click();
  await page.getByLabel('Label template').selectOption({ label: 'Shelf layout · This device' });
  await expect(button(page, 'Use 1 row')).toBeDisabled();
  await page.getByLabel('Source for SKU').selectOption({ label: 'Ref' });
  await page.getByLabel('Source for Product').selectOption({ label: 'Name' });
  await button(page, 'Back to rows').click();
  await button(page, 'Choose template').click();
  await expect(page.getByLabel('Source for SKU')).toHaveValue('0');
  await button(page, 'Use 1 row').click();
  await expect(page.getByLabel('SKU, row 1')).toHaveValue('0012');
  await expect(page.getByLabel('Product, row 1')).toHaveValue('Small mug');
  const docs = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('makersbrain-studio');
      request.onsuccess = () => resolve(request.result);
    });
    const records = await new Promise<
      { title: string; template: { quantityField: string; records: Record<string, string>[] } }[]
    >((resolve) => {
      const request = db.transaction('documents').objectStore('documents').getAll();
      request.onsuccess = () => resolve(request.result);
    });
    db.close();
    return records;
  });
  expect(docs.find((doc) => doc.title === 'Shelf layout')?.template.records).toEqual([]);
  expect(docs.find((doc) => doc.title === 'Saved batch')?.template).toMatchObject({
    quantityField: 'Copies',
    records: [{ SKU: '0042', Product: 'Private product', Copies: '3' }],
  });
});

test('1,001 labels block import and 1,000 export in order from a TSV', async ({ page }) => {
  await open(page);
  const rows = Array.from({ length: 10 }, (_, i) => `A${i}\t100`);
  await load(page, 'copies.tsv', ['Product\tQuantity', ...rows, 'Extra\t1'].join('\n'));
  await button(page, 'Select all 11 matches').click();
  await button(page, 'Choose template').click();
  await page.getByLabel('Quantity column').selectOption('Quantity');
  await expect(page.getByRole('alert')).toContainText('exceeds 1,000');
  await expect(button(page, 'Use 11 rows')).toBeDisabled();
  await button(page, 'Back to rows').click();
  await page.getByLabel('Select row 12', { exact: true }).uncheck();
  await button(page, 'Choose template').click();
  await button(page, 'Use 10 rows').click();
  await button(page, 'Review 1000 labels').click();
  expect((await pdf(page)).getPageCount()).toBe(1000);
});
