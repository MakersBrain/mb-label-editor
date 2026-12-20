// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { libraryDrive } from './library-drive.js';
import { openPanel } from './panels.js';

test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'Use the local Drive mock.');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function settings(page: Page) {
  if (!(await button(page, 'Drive settings backup').isVisible())) await page.getByText('File', { exact: true }).click();
  await button(page, 'Drive settings backup').click();
  const panel = page.getByRole('dialog', { name: 'Drive settings backup' });
  await button(page, 'Connect settings backup').click();
  return panel;
}
test('app data is opt-in and restores only selected preferences with local rollback', async ({ page }) => {
  const store = await libraryDrive(page.context());
  await page.goto('/');
  await expect(page.locator('footer')).toBeVisible();
  expect(store.calls).toEqual([]);
  const panel = await settings(page);
  await button(page, 'Back up settings').click();
  await expect(panel).toContainText('Backup verified.');
  expect(store.writes).toEqual(['POST appDataFolder']);
  const data = JSON.parse(store.contents.get('item-1')!.toString());
  expect(Object.keys(data).sort()).toEqual(['createdAt', 'preferences', 'version']);
  expect(data.preferences.theme).toBe('system');
  expect(JSON.stringify(data)).not.toMatch(/printer|token|document|records|account-one/i);
  await page.keyboard.press('Escape');
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press('Escape');
  await settings(page);
  const preview = panel.getByRole('button', { name: /Preview/ });
  await preview.click();
  await panel.getByLabel(/Theme/).uncheck();
  await button(page, 'Apply selected settings').click();
  await expect(panel).toContainText('Settings restored.');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await preview.click();
  await button(page, 'Apply selected settings').click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');
  await button(page, 'Undo preference changes').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(store.writes).toEqual(['POST appDataFolder']);
});
test('refusing app data or choosing a different account leaves the file grant alone', async ({ page }) => {
  const store = await libraryDrive(page.context());
  await page.goto('/');
  await page.getByText('File', { exact: true }).click();
  await button(page, 'Connecter Google Drive').click();
  await expect(page.locator('footer')).toContainText('Drive connecté');
  await page.evaluate(() => Object.assign(window, { denySettings: true }));
  const panel = await settings(page);
  await expect(panel.getByRole('alert')).toBeVisible();
  store.settingsAccount = 'someone-else';
  await page.evaluate(() => Object.assign(window, { denySettings: false }));
  await button(page, 'Connect settings backup').click();
  await expect(panel.getByRole('alert')).toContainText('same Google account');
  await page.keyboard.press('Escape');
  await openPanel(page, 'Assets');
  await page.locator('#sidebar-panel-assets').getByRole('button', { name: 'Storage and sync' }).click();
  await button(page, 'Set up My Drive').click();
  await expect(page.getByLabel('Folder layout')).toBeVisible();
  expect(store.writes).toEqual([]);
});
test('requires a verified replacement and explicit selection before deleting any old backup', async ({ page }) => {
  const store = await libraryDrive(page.context());
  for (let i = 0; i < 10; i++)
    store.add('old-' + i, 'old.json', 'appDataFolder', { mbKind: 'settings' }, 'application/json', Buffer.from('{}'));
  page.on('dialog', (d) => d.accept());
  await page.goto('/');
  const panel = await settings(page);
  store.corrupt = true;
  await button(page, 'Back up settings').click();
  await expect(panel.getByRole('alert')).toBeVisible();
  await expect(button(page, 'Delete selected backups')).toHaveCount(0);
  expect(store.writes).toEqual(['POST appDataFolder']);
  store.corrupt = false;
  store.lost = true;
  await button(page, 'Back up settings').click();
  await expect(panel).toContainText('Backup verified.');
  await expect(button(page, 'Delete selected backups')).toBeDisabled();
  const old = panel.getByRole('checkbox', { name: /old-/ }).last();
  const id = (await old.locator('..').innerText()).split(' · ').pop()!;
  await old.check();
  await button(page, 'Delete selected backups').click();
  await expect(panel).toContainText('Selected backups deleted.');
  expect(store.writes).toEqual(['POST appDataFolder', 'POST appDataFolder', 'DELETE ' + id]);
  expect(store.files.has('item-2')).toBe(true);
});

test('quota and failed cleanup preserve existing backups and the verified replacement', async ({ page }) => {
  const store = await libraryDrive(page.context());
  for (let i = 0; i < 10; i++)
    store.add('old-' + i, 'old.json', 'appDataFolder', { mbKind: 'settings' }, 'application/json', Buffer.from('{}'));
  page.on('dialog', (d) => d.accept());
  await page.goto('/');
  const panel = await settings(page);
  store.quota = true;
  await button(page, 'Back up settings').click();
  await expect(panel.getByRole('alert')).toContainText(/Drive (is full|est plein)/);
  expect(store.writes).toEqual([]);
  store.quota = false;
  await button(page, 'Back up settings').click();
  await expect(panel).toContainText('Backup verified.');
  store.denyDelete = true;
  await panel.getByRole('checkbox', { name: /old-/ }).check();
  await button(page, 'Delete selected backups').click();
  await expect(panel.getByRole('alert')).toBeVisible();
  expect(store.writes).toEqual(['POST appDataFolder']);
  await panel
    .getByRole('button', { name: /Preview/ })
    .first()
    .click();
  await expect(button(page, 'Apply selected settings')).toBeEnabled();
});
