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
  // A copy already in this browser is listed as offline, so Save offline is no longer offered.
  await chooser(page).getByRole('searchbox', { name: 'Search graphics' }).fill('drive');
  await expect(card).toHaveAccessibleName('drive-logo.svg, account-one@example.test, available offline');
  await card.click();
  await expect(picked(page).getByRole('button', { name: 'Save offline' })).toHaveCount(0);
  await picked(page).getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(page.locator('.element.svg')).toHaveCount(1);
  // The file keeps the artwork and its origin, without the Drive account.
  const json = await exportedJson(page);
  expect(json).toMatch(/"key":\s*"drive::drive-logo"/);
  expect(json).not.toContain('account-one');
  expect(store.writes).toEqual([]);
});

test('removing a saved graphic asks first, and saved designs cannot be removed from the chooser', async ({ page }) => {
  await page.route('http://127.0.0.1:8766/**', (route) => route.abort());
  await page.goto('/');
  await openPanel(page, 'Assets');
  // Importing a file saves it in This browser.
  await chooser(page).getByText('Import files', { exact: true }).click();
  await page
    .locator('#sidebar-panel-assets input[type=file][accept*="image"]')
    .setInputFiles({ name: 'stamp-mark.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(logo) });
  await chooser(page).getByRole('searchbox', { name: 'Search graphics' }).fill('stamp-mark');
  const card = chooser(page).getByRole('button', { name: /^stamp-mark\.svg, This browser/ });
  await card.click();
  const messages: string[] = [];
  page.once('dialog', (dialog) => {
    messages.push(dialog.message());
    return dialog.dismiss();
  });
  await picked(page).getByRole('button', { name: 'Remove' }).click();
  expect(messages[0]).toContain('Remove stamp-mark.svg from This browser?');
  await expect(card).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await picked(page).getByRole('button', { name: 'Remove' }).click();
  await expect(card).toHaveCount(0);

  // A design saved in this browser is a template the chooser opens but never deletes.
  await page.getByLabel('Document title').fill('Kept design');
  await chooser(page).getByRole('tab', { name: 'Templates' }).click();
  await chooser(page).getByRole('button', { name: 'Manage templates' }).click();
  await page.getByRole('button', { name: /^(Save to browser|Save template without data)$/ }).click();
  await expect(page.getByText('Saved Kept design to this browser.')).toBeVisible();
  await page.keyboard.press('Escape');
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('browser');
  await chooser(page).getByRole('searchbox', { name: 'Search templates' }).fill('Kept');
  await chooser(page).getByRole('button', { name: 'Kept design, This browser, available offline' }).click();
  await expect(picked(page).getByRole('button', { name: 'Use template' })).toBeVisible();
  await expect(picked(page).getByRole('button', { name: 'Remove' })).toHaveCount(0);
});

test('favourites only and the rendering choice for inserted graphics', async ({ page }) => {
  await page.route('http://127.0.0.1:8766/**', (route) => route.abort());
  await page.goto('/');
  await openPanel(page, 'Assets');
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('browser');
  const card = chooser(page).getByRole('button', { name: /^Synthetic plus,/ });
  await card.click();
  await picked(page).getByRole('button', { name: 'Add to favourites' }).click();
  await chooser(page).getByRole('button', { name: 'Favourites only' }).click();
  await expect(chooser(page).locator('.card')).toHaveCount(1);
  await expect(card).toBeVisible();
  await card.click();
  // Artwork defaults to the logo rendering; the choice can be changed before inserting.
  const rendering = picked(page).getByLabel('Image rendering');
  await expect(rendering).toHaveValue('logo');
  await rendering.selectOption('line-art');
  await expect(rendering).toHaveValue('line-art');
  await picked(page).getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(page.locator('.element.svg')).toHaveCount(1);
  await chooser(page).getByRole('button', { name: 'Favourites only' }).click();
  await expect.poll(() => chooser(page).locator('.card').count()).toBeGreaterThan(1);
});

test.describe('from Home', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('Storage and sync opened from Home cannot insert into the design hidden behind it', async ({ page }) => {
    await libraryDrive(page.context(), driveWithLibrary());
    await page.route('http://127.0.0.1:8766/**', (route) => route.abort());
    await page.goto('/');
    await page.getByRole('banner').getByRole('button', { name: 'Storage and sync' }).click();
    const dialog = page.getByRole('dialog', { name: 'Storage and sync' });
    await dialog.getByRole('button', { name: 'Set up My Drive' }).click();
    await dialog.getByRole('button', { name: 'drive-logo.svg', exact: true }).click();
    await expect(dialog.getByText('Open a design to insert from My Drive, or use Assets.')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Insert', exact: true })).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Use once' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close Storage and sync' }).click();
    await page
      .getByRole('main', { name: 'What are you making?' })
      .getByRole('button', { name: /Business Card/ })
      .click();
    await expect(page.locator('.element')).toHaveCount(0);
  });
});
