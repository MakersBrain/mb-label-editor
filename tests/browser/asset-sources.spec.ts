// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { libraryDrive, libraryStore } from './library-drive.js';
import { openPanel } from './panels.js';

// The production asset sources behind the Assets chooser: This browser, My Drive and the MakersBrain library.
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'Use the local Drive mock.');

const chooser = (page: Page) => page.locator('#sidebar-panel-assets .asset-chooser');
const picked = (page: Page) => chooser(page).getByRole('group', { name: 'Chosen asset' });
const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8"><rect width="8" height="5"/></svg>';

/** A Drive that already holds a standalone Assets library with one logo. */
function driveWithLibrary() {
  const store = libraryStore();
  store.add('library-assets', 'Assets', 'folder', {
    mbLibraryId: 'library-one',
    mbRole: 'assets',
    mbStandalone: 'true',
  });
  store.add('drive-logo', 'drive-logo.svg', 'library-assets', { mbKind: 'logos' }, 'image/svg+xml', Buffer.from(logo));
  return store;
}

async function exportedJson(page: Page) {
  const download = page.waitForEvent('download');
  await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'Export JSON' }).click();
  return readFile(await (await download).path(), 'utf8');
}

test('a graphic from This browser is inserted and records its origin key', async ({ page }) => {
  await page.route('http://127.0.0.1:8766/**', (route) => route.abort());
  await page.goto('/');
  await openPanel(page, 'Assets');
  await chooser(page).getByRole('searchbox', { name: 'Search graphics' }).fill('synthetic plus');
  const card = chooser(page).getByRole('button', { name: 'Synthetic plus, This browser, available offline' });
  await card.click();
  const key = await card.getAttribute('data-key');
  expect(key).toMatch(/^browser::catalogue\//);
  await picked(page).getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(page.locator('.element.svg')).toHaveCount(1);
  await expect(chooser(page).getByRole('status').last()).toHaveText('Inserted Synthetic plus from This browser.');
  const json = await exportedJson(page);
  expect(json).toMatch(new RegExp(`"key":\\s*"${key!.replace(/[/.]/g, '\\$&')}"`));
  expect(json).toMatch(/"source":\s*"browser"/);
});

test('My Drive is listed but skipped until connected, and local inserts still work', async ({ page }) => {
  const store = await libraryDrive(page.context(), driveWithLibrary());
  await page.route('http://127.0.0.1:8766/**', (route) => route.abort());
  await page.goto('/');
  await openPanel(page, 'Assets');
  await expect(chooser(page).locator('.summary')).toContainText('Skipped: My Drive.');
  await expect(chooser(page).getByRole('button', { name: 'Connect My Drive' })).toBeVisible();
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('browser');
  await chooser(page)
    .getByRole('button', { name: /^Synthetic plus,/ })
    .dblclick();
  await expect(page.locator('.element.svg')).toHaveCount(1);
  // Nothing reached Google: Drive connects only on request.
  expect(store.calls).toEqual([]);
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('drive');
  await expect(chooser(page).getByText('Connect a source to browse it.')).toBeVisible();
  expect(store.calls).toEqual([]);
});

test('a Drive graphic is inserted after connecting, with Save offline from the adapter', async ({ page }) => {
  const store = await libraryDrive(page.context(), driveWithLibrary());
  await page.route('http://127.0.0.1:8766/**', (route) => route.abort());
  await page.goto('/');
  await openPanel(page, 'Assets');
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('drive');
  await chooser(page).getByRole('button', { name: 'Connect My Drive' }).click();
  const card = chooser(page).getByRole('button', { name: 'drive-logo.svg, account-one@example.test' });
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute('data-key', 'drive:account-one:drive-logo');
  await card.click();
  await picked(page).getByRole('button', { name: 'Save offline' }).click();
  await expect(chooser(page).getByText('drive-logo.svg is saved in this browser.')).toBeVisible();
  expect(store.calls).toContain('GET drive-logo');
  await card.click();
  await picked(page).getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(page.locator('.element.svg')).toHaveCount(1);
  // The file keeps the artwork and its origin, without the Drive account.
  const json = await exportedJson(page);
  expect(json).toMatch(/"key":\s*"drive::drive-logo"/);
  expect(json).not.toContain('account-one');
  expect(store.writes).toEqual([]);
});
