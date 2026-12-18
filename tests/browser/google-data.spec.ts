// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { mockDrive, testToken } from './mock-drive.js';

test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The fake OAuth application only runs on the local test server.');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function openData(page: Page) {
  const mock = await mockDrive(page.context());
  await page.goto('/');
  if ((page.viewportSize()?.width ?? 1024) < 640) await page.getByLabel('Menu', { exact: true }).click();
  await button(page, 'Data').click();
  await expect(button(page, 'Open Google Sheets')).toBeVisible();
  expect(mock.scripts).toBe(0);
  return mock;
}

test('direct Sheets access loads formatted rows from a chosen range and refreshes without the add-on', async ({
  page,
}) => {
  const mock = await openData(page);
  let sku = '0018';
  const reads: string[] = [];
  await page.route('https://sheets.googleapis.com/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (
      request.method() !== 'GET' ||
      request.headers().authorization !== 'Bearer ' + testToken ||
      url.searchParams.has('key')
    )
      return route.abort();
    reads.push(decodeURIComponent(url.pathname));
    if (url.pathname === '/v4/spreadsheets/sheet' && url.searchParams.has('fields'))
      return route.fulfill({
        json: { sheets: [{ properties: { title: 'Summary' } }, { properties: { title: 'Store stock' } }] },
      });
    if (url.searchParams.get('valueRenderOption') !== 'FORMATTED_VALUE') return route.abort();
    return route.fulfill({ json: { values: [['Current products'], ['SKU', 'Product'], [sku, 'Sample mug']] } });
  });
  await button(page, 'Open Google Sheets').click();
  await page.getByRole('combobox', { name: 'Worksheet', exact: true }).selectOption({ label: 'Store stock' });
  await page.getByLabel('Range', { exact: true }).fill('B8:C20');
  await page.getByLabel('Header row', { exact: true }).fill('2');
  expect(reads).toEqual(['/v4/spreadsheets/sheet']);
  await button(page, 'Load rows').click();
  await expect(page.getByText('0018', { exact: true })).toBeVisible();
  const row = page.getByRole('checkbox', { name: 'Select row 10', exact: true });
  await row.check();
  expect(reads.at(-1)).toBe("/v4/spreadsheets/sheet/values/'Store stock'!B8:C20");
  mock.version++;
  sku = '0019';
  page.once('dialog', (dialog) => dialog.accept());
  await button(page, 'Refresh').click();
  await expect(page.getByText('0019', { exact: true })).toBeVisible();
  await expect(row).not.toBeChecked();
  expect(mock.requests.join(' ')).not.toContain('alt=media');
  await row.check();
  await page.getByRole('button', { name: /^(Choose template|Map 1 row)$/ }).click();
  await button(page, 'Template from Drive').click();
  await expect(page.getByRole('heading', { name: 'Workshop template' })).toBeVisible();
  expect(mock.writes).toEqual([]);
  expect(mock.unsafe).toBe(false);
  expect(mock.scripts).toBe(2);
});

test('Drive picker loads a CSV on a phone and preserves it when another read fails', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const mock = await openData(page);
  await button(page, 'Load from Google Drive').click();
  await expect(page.getByText('0018', { exact: true })).toBeVisible();
  expect(mock.requests.some((request) => request.includes('/files/data?alt=media'))).toBe(true);
  const row = page.getByRole('checkbox', { name: 'Select row 3', exact: true });
  await row.check();
  mock.status = 401;
  await button(page, 'Refresh').click();
  await expect(page.getByText(/Reconnectez-vous|Sign in again/)).toBeVisible();
  await expect(row).toBeChecked();
  expect(mock.writes).toEqual([]);
  expect(mock.unsafe).toBe(false);
});
