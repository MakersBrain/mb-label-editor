// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { libraryDrive } from './library-drive.js';
import { openPanel } from './panels.js';

test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'Use the local Drive mock.');
const logo = '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8"><rect width="8" height="5"/></svg>';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const chooser = (page: Page) => page.locator('#sidebar-panel-assets .asset-chooser');
const storage = (page: Page) => page.getByRole('dialog', { name: 'Storage and sync' });
/** Storage and sync holds the Drive library setup; the Assets chooser opens it. */
async function openStorage(page: Page) {
  if (page.viewportSize()!.width < 600 && !(await chooser(page).isVisible())) await button(page, 'Panels').click();
  await openPanel(page, 'Assets');
  await chooser(page).getByRole('button', { name: 'Storage and sync' }).click();
  await expect(storage(page)).toBeVisible();
}
const closeStorage = (page: Page) => button(page, 'Close Storage and sync').click();
async function start(page: Page) {
  page.on('dialog', (dialog) => dialog.accept());
  await page.goto('/');
  await openStorage(page);
  await button(page, 'Set up My Drive').click();
}
/** Inserts a My Drive item through the Assets chooser. */
async function insertFromDrive(page: Page, name: string) {
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('drive');
  await chooser(page)
    .getByRole('button', { name: new RegExp(`^${name.replace('.', '\\.')}, `) })
    .click();
  await chooser(page).getByRole('group', { name: 'Chosen asset' }).getByRole('button', { name: 'Insert' }).click();
}
async function propose(page: Page, mode: 'assets' | 'root' | 'create') {
  await page.getByLabel('Folder layout').selectOption(mode);
  await button(page, mode === 'create' ? 'Choose parent folder' : 'Choose folder').click();
  await expect(button(page, 'Confirm destination')).toBeVisible();
}
async function accept(page: Page) {
  await button(page, 'Confirm destination').click();
  await expect(button(page, 'Change folder')).toBeEnabled();
}
async function stage(page: Page, content = logo) {
  await page
    .getByLabel('Upload from device')
    .setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(content) });
}
test('creates only under the selected parent and rediscovers renamed artwork on a clean device', async ({
  page,
  browser,
}) => {
  const store = await libraryDrive(page.context());
  await start(page);
  await propose(page, 'create');
  expect(store.writes).toEqual([]);
  await accept(page);
  expect(store.writes).toEqual(['POST folder', 'POST item-1']);
  expect(store.files.get('folder')?.appProperties).toEqual({});
  await stage(page);
  store.lost = true;
  await page.getByRole('button', { name: /Upload to Drive/ }).click();
  await expect(button(page, 'logo.svg')).toBeEnabled();
  expect(store.writes.at(-1)).toBe('POST item-2');
  expect(store.contents.get('item-3')?.toString()).toBe(logo);
  store.files.get('item-1')!.name = 'Moved workshop';
  const other = await browser.newContext({ baseURL: new URL(page.url()).origin });
  try {
    await libraryDrive(other, store);
    const device = await other.newPage();
    await start(device);
    await expect(device.getByText('Moved workshop/Assets')).toBeVisible();
    await closeStorage(device);
    // The connected library is searched by the Assets chooser.
    await insertFromDrive(device, 'logo.svg');
    await expect(device.locator('.element.svg')).toHaveCount(1);
    await device.keyboard.press('Control+z');
    await expect(device.locator('.element.svg')).toHaveCount(0);
    await chooser(device).getByRole('group', { name: 'Chosen asset' }).getByRole('button', { name: 'Insert' }).click();
    await expect(device.locator('.element.svg')).toHaveCount(1);
    await expect(device.locator('.save-state')).toHaveText('Local · Saved');
    await device.evaluate(() => navigator.serviceWorker.ready);
    await device.reload();
    await expect(device.locator('.element.svg')).toHaveCount(1);
    await other.setOffline(true);
    await expect(device.locator('footer')).toContainText('Offline');
    // Chromium can reset navigator.onLine on reload despite offline emulation.
    // Check both the service worker response and an uncached network request.
    const reloaded = await device.reload();
    expect(reloaded?.fromServiceWorker()).toBe(true);
    await expect(device.evaluate(() => fetch('/v1/network-probe'))).rejects.toThrow('Failed to fetch');
    await expect(device.locator('.element.svg')).toHaveCount(1);
    expect(store.writes).toHaveLength(3);
  } finally {
    await other.close();
  }
});

test('direct assets destination, cancellation, change before upload and no fallback when access is lost', async ({
  page,
}) => {
  const store = await libraryDrive(page.context());
  await start(page);
  await propose(page, 'assets');
  await accept(page);
  expect(store.writes).toEqual(['PATCH folder']);
  await stage(page);
  await button(page, 'Change folder').click();
  await page.evaluate(() => Object.assign(window, { driveFolder: 'other' }));
  await propose(page, 'assets');
  await button(page, 'Cancel').click();
  expect(store.writes).toEqual(['PATCH folder']);
  await button(page, 'Change folder').click();
  await propose(page, 'assets');
  await accept(page);
  await page.getByRole('button', { name: /Upload to Drive/ }).click();
  await expect(button(page, 'logo.svg')).toBeEnabled();
  expect(store.writes).toEqual(['PATCH folder', 'PATCH other', 'POST other']);
  await stage(page);
  store.files.get('other')!.capabilities!.canAddChildren = false;
  await page.getByRole('button', { name: /Upload to Drive/ }).click();
  await expect(storage(page).getByRole('alert')).toContainText('writable');
  expect(store.writes).toHaveLength(3);
});

test('uses a chosen existing Assets child and inserts an editable link without uploading unsafe SVG', async ({
  page,
}) => {
  const store = await libraryDrive(page.context());
  await start(page);
  await propose(page, 'root');
  await page.evaluate(() => Object.assign(window, { driveFolder: 'child' }));
  await button(page, 'Choose existing Assets subfolder').click();
  await expect(page.getByText('Workshop/Artwork/')).toBeVisible();
  await accept(page);
  expect(store.writes).toEqual(['PATCH folder', 'PATCH child']);
  await stage(page, logo.replace('<rect', '<rect onclick="alert(1)"'));
  await expect(storage(page).getByRole('alert')).toContainText('invalid');
  await button(page, 'New link').click();
  const panel = page.getByRole('region', { name: 'Personal Drive library' });
  await panel.getByLabel('Title').fill('Shop');
  await panel.getByLabel('URL').fill('https://example.test/?one=1&two=2');
  await button(page, 'Review link').click();
  await page.getByRole('button', { name: /Upload to Drive/ }).click();
  await button(page, 'Shop.mb-link.json').click();
  await button(page, 'Insert QR').click();
  await expect(page.locator('.element.qr')).toHaveCount(1);
  expect(store.writes).toEqual(['PATCH folder', 'PATCH child', 'POST child']);
});

test('only Picker-authorized files appear and one-time use leaves the original alone', async ({ page }) => {
  const store = await libraryDrive(page.context());
  store.add('photo', 'hidden.svg', 'folder', {}, 'image/svg+xml', Buffer.from(logo));
  store.add('elsewhere', 'remote.svg', 'other', {}, 'image/svg+xml', Buffer.from(logo));
  store.unauthorized.add('photo');
  await start(page);
  await propose(page, 'assets');
  await accept(page);
  await expect(button(page, 'hidden.svg')).toHaveCount(0);
  await page.evaluate(() => Object.assign(window, { driveAssets: ['photo', 'elsewhere'] }));
  store.unauthorized.clear();
  await button(page, 'Add from Drive').click();
  await expect(button(page, 'hidden.svg')).toBeVisible();
  await button(page, 'Use once').click();
  await expect(page.locator('.element.svg')).toHaveCount(1);
  await expect(
    page.getByRole('group', { name: 'Drive assets' }).getByRole('button', { name: 'remote.svg' }),
  ).toHaveCount(0);
  await button(page, 'hidden.svg').click();
  await button(page, 'Favorite').click();
  await expect(button(page, 'Favorites · 1')).toBeVisible();
  await button(page, 'Disconnect Drive').click();
  store.account = 'account-two';
  store.unauthorized.add('folder');
  await button(page, 'Set up My Drive').click();
  await expect(page.getByLabel('Folder layout')).toBeVisible();
  await expect(button(page, 'hidden.svg')).toHaveCount(0);
  expect(store.writes).toEqual(['PATCH folder']);
  await expect(page.locator('.element.svg')).toHaveCount(1);
});

test('creates Labels and Templates on first use under the selected root', async ({ page }) => {
  const store = await libraryDrive(page.context());
  await start(page);
  await propose(page, 'root');
  await accept(page);
  expect(store.writes).toEqual(['PATCH folder', 'POST folder']);
  await closeStorage(page);
  await page.getByText('File', { exact: true }).click();
  await button(page, 'Enregistrer dans Drive').click();
  await expect(page.locator('footer')).toContainText('Enregistré dans Drive');
  await page.getByText('File', { exact: true }).click();
  await button(page, 'Créer un modèle Drive sans données').click();
  await expect(page.locator('footer')).toContainText('Modèle sans données');
  expect(store.writes).toEqual([
    'PATCH folder',
    'POST folder',
    'POST folder',
    'POST item-2',
    'POST folder',
    'POST item-4',
  ]);
  expect(store.files.get('item-2')?.appProperties?.mbRole).toBe('labels');
  expect(store.files.get('item-4')?.appProperties?.mbRole).toBe('templates');
  expect(store.files.get('item-3')?.name).toMatch(/\.mbs\.json$/);
  expect(store.files.get('item-5')?.name).toMatch(/ - modèle\.mbs\.json$/);
  expect(store.contents.get('item-5')).not.toEqual(store.contents.get('item-3'));
});

test('rejects a changed destination before marking it and clears the UI on expired access', async ({ page }) => {
  const store = await libraryDrive(page.context());
  await start(page);
  await propose(page, 'assets');
  store.files.get('folder')!.shared = true;
  await button(page, 'Confirm destination').click();
  await expect(storage(page).getByRole('alert')).toBeVisible();
  expect(store.writes).toEqual([]);
  store.forbidden = true;
  await button(page, 'Choose folder').click();
  await expect(button(page, 'Set up My Drive')).toBeEnabled();
  await expect(page.getByText('account-one@example.test')).toHaveCount(0);
  expect(store.writes).toEqual([]);
});

test('the top level is explicit and a phone can cancel Picker without writing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const store = await libraryDrive(page.context());
  await start(page);
  await page.evaluate(() => Object.assign(window, { cancelDrive: true }));
  await button(page, 'Choose parent folder').click();
  await expect(button(page, 'Top of My Drive')).toBeEnabled();
  await expect(button(page, 'Confirm destination')).toHaveCount(0);
  await button(page, 'Top of My Drive').click();
  await expect(page.getByText('My Drive/MakersBrain/Assets/')).toBeVisible();
  expect(store.writes).toEqual([]);
  await accept(page);
  expect(store.writes).toEqual(['POST home', 'POST item-1']);
  const panel = page.getByRole('region', { name: 'Personal Drive library' });
  expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test('a batch keeps a font embedded in the label and only saves a local logo on request', async ({ page }) => {
  const store = await libraryDrive(page.context());
  await start(page);
  await propose(page, 'create');
  await accept(page);
  const font = await readFile(new URL('../../packages/studio-editor/assets/fonts/inter-400.ttf', import.meta.url));
  await page.getByLabel('Upload from device').setInputFiles([
    { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(logo) },
    { name: 'workshop.ttf', mimeType: 'font/ttf', buffer: font },
  ]);
  await page.getByLabel('Font family').fill('Workshop');
  await page.getByLabel('Use category subfolders').check();
  await button(page, 'Upload to Drive · 2').click();
  await button(page, 'workshop.ttf').click();
  await button(page, 'Add font').click();
  await expect(page.getByText('Added to label · workshop.ttf')).toBeVisible();
  expect(store.contents.get('item-6')).toEqual(font);
  expect(store.files.get('item-6')?.appProperties?.mbFamily).toBe('Workshop');
  await button(page, 'logo.svg').click();
  await button(page, 'Keep a local copy').click();
  await expect(page.getByText('Saved in this browser')).toBeVisible();
  await closeStorage(page);
  await page.getByText('File', { exact: true }).click();
  await button(page, 'Enregistrer dans Drive').click();
  await expect(page.locator('footer')).toContainText('Enregistré dans Drive');
  const saved = store.contents.get('item-8')!.toString();
  expect(saved).toContain('Workshop');
  expect(saved).toContain(font.toString('base64'));
  expect(saved).not.toContain('account-one');
  await openStorage(page);
  await button(page, 'Disconnect Drive').click();
  await closeStorage(page);
  // The local copy stays in This browser after Drive disconnects.
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('browser');
  await expect(chooser(page).getByRole('button', { name: /^logo\.svg, This browser/ })).toBeVisible();
});

test('retrying a partial setup reuses the already created root', async ({ page }) => {
  const store = await libraryDrive(page.context());
  await start(page);
  await propose(page, 'create');
  store.failParent = 'item-1';
  await button(page, 'Confirm destination').click();
  await expect(storage(page).getByRole('alert')).toBeVisible();
  expect(store.writes).toEqual(['POST folder']);
  await expect(page.getByText('MakersBrain/Assets/', { exact: true })).toBeVisible();
  store.failParent = '';
  await accept(page);
  expect(store.writes).toEqual(['POST folder', 'POST item-1']);
});
