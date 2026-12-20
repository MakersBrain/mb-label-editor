// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { drawShape } from './draw-shape.js';

// A first visit: nothing remembers the editor, so Studio Home is the landing page.
test.use({ storageState: { cookies: [], origins: [] } });

const home = (page: Page) => page.getByRole('main', { name: 'What are you making?' });
const editorMenus = (page: Page) => page.getByLabel('Editor menus');

test('Home is the landing page and a blank design opens the editor at its size', async ({ page }) => {
  await page.goto('/');
  await expect(home(page)).toBeVisible();
  await expect(editorMenus(page)).toHaveCount(0);
  await home(page).getByRole('group', { name: 'Blank design size' }).getByRole('button', { name: /A5/ }).click();
  await expect(editorMenus(page)).toBeVisible();
  await expect(page.getByLabel('Document title')).toHaveValue('A5');
  await expect(page.locator('.statusbar .label-info')).toContainText('148 × 210 mm');
  // A reload keeps the user in the editor they left.
  await page.reload();
  await expect(editorMenus(page)).toBeVisible();
});

test('a custom blank size and a label with stock settings', async ({ page }) => {
  await page.goto('/');
  await home(page)
    .getByRole('button', { name: /Custom size/ })
    .click();
  await home(page).getByLabel('Width (mm)').fill('80');
  await home(page).getByLabel('Height (mm)').fill('50');
  await home(page).getByRole('button', { name: 'Create design' }).click();
  await expect(page.locator('.statusbar .label-info')).toContainText('80 × 50 mm');

  await editorMenus(page).getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await home(page).getByRole('button', { name: 'Set label stock' }).click();
  await expect(home(page).getByRole('button', { name: 'Set label stock' })).toHaveAttribute('aria-expanded', 'true');
  await home(page).getByLabel('Width (mm)').fill('62');
  await home(page).getByLabel('Height (mm)').fill('29');
  await home(page).getByLabel('Bleed (mm)').fill('1');
  await home(page).getByRole('button', { name: 'Create label' }).click();
  await expect(page.getByLabel('Document title')).toHaveValue('Label');
  await expect(page.locator('.statusbar .label-info')).toContainText('62 × 29 mm');
});

test('Home offers the design in progress and opens the Assets chooser', async ({ page }) => {
  await page.goto('/');
  await home(page)
    .getByRole('button', { name: /Business Card/ })
    .click();
  await drawShape(page, 'Rectangle');
  await editorMenus(page).getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await home(page)
    .getByRole('button', { name: /Continue Business Card/ })
    .click();
  await expect(page.locator('.element.rectangle')).toHaveCount(1);

  await editorMenus(page).getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByRole('banner').getByRole('button', { name: 'Assets' }).click();
  const assets = page.getByRole('main', { name: 'Assets' });
  await expect(assets.getByRole('searchbox', { name: 'Search graphics' })).toBeFocused();
  // Storage and sync is one step from the chooser.
  await assets.getByRole('button', { name: 'Storage and sync' }).click();
  await expect(page.getByRole('dialog', { name: 'Storage and sync' }).getByLabel('Server URL')).toBeVisible();
  await page.getByRole('button', { name: 'Close Storage and sync' }).click();
  await assets.getByRole('button', { name: 'Back to Home' }).click();
  await expect(home(page).getByRole('button', { name: /Continue Business Card/ })).toBeVisible();
  await expect(page.getByRole('banner').getByRole('button', { name: 'Storage and sync' })).toBeVisible();
});

test('data chosen from Home opens a working copy that returns to the editor, not Home', async ({ page }) => {
  await page.goto('/');
  await home(page)
    .getByRole('button', { name: /Business Card/ })
    .click();
  await editorMenus(page).getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await expect(home(page).getByRole('heading', { name: 'What are you making?' })).toBeFocused();
  await home(page).getByRole('button', { name: 'Choose data' }).click();
  await expect(home(page)).toHaveCount(0);
  const rows = Array.from({ length: 3 }, (_, i) => ({ Name: `Item ${i}` }));
  await page
    .locator('input[aria-label="Data file"]')
    .setInputFiles({ name: 'rows.json', buffer: Buffer.from(JSON.stringify(rows)), mimeType: 'application/json' });
  await page.getByRole('checkbox', { name: 'Select page' }).check();
  await page.getByRole('button', { name: 'Choose template', exact: true }).click();
  await page.getByRole('button', { name: 'Use 3 rows', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Review 3 labels', exact: true })).toBeVisible();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('navigation', { name: 'Label workflow' }).getByText('Return to original').click();
  await expect(editorMenus(page)).toBeVisible();
  await expect(home(page)).toHaveCount(0);
  // The remounted editor keeps its own inspector page.
  await expect(
    page.getByRole('group', { name: 'Editor panels' }).getByRole('button', { name: 'Assets', exact: true }),
  ).toHaveAttribute('aria-pressed', 'false');
});

test('the label stock starts at the printer resolution and keeps the chosen bleed', async ({ page }) => {
  await page.goto('/');
  await home(page).getByRole('button', { name: 'Set label stock' }).click();
  await expect(home(page).getByLabel('DPI')).toHaveValue('300');
  await home(page).getByLabel('DPI').fill('');
  await home(page).getByLabel('DPI').fill('600');
  await expect(home(page).getByLabel('DPI')).toHaveValue('600');
  await home(page).getByLabel('Bleed (mm)').fill('1.5');
  await home(page).getByRole('button', { name: 'Create label' }).click();
  await editorMenus(page).getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  await expect(page.getByRole('dialog', { name: 'Media & zones' }).getByLabel('Bleed (mm)')).toHaveValue('1.5');
});

test('label stock is looked up by printer and selects that printer', async ({ page }) => {
  await page.goto('/');
  await home(page).getByRole('button', { name: 'Set label stock' }).click();
  const stock = home(page).getByLabel('Label stock');
  await expect(stock.locator('optgroup')).not.toHaveCount(0);
  await stock.selectOption('m110s/40x60:rectangle');
  await expect(home(page).getByLabel('Width (mm)')).toHaveValue('40');
  await expect(home(page).getByLabel('Height (mm)')).toHaveValue('60');
  // Editing the size by hand leaves the stock list.
  await home(page).getByLabel('Height (mm)').fill('61');
  await expect(stock).toHaveValue('');
  await stock.selectOption('m110s/40x60:rectangle');
  await home(page).getByRole('button', { name: 'Create label' }).click();
  await expect(page.locator('.statusbar .label-info')).toContainText('40 × 60 mm');
  await expect(page.getByLabel('Printer model')).toHaveValue('m110s');
});

test('resizing without a printer looks up any printer stock and selects its printer', async ({ page }) => {
  await page.goto('/');
  await home(page).getByRole('group', { name: 'Blank design size' }).getByRole('button', { name: /A5/ }).click();
  await expect(page.getByLabel('Printer model')).toHaveValue('');
  await page.getByLabel('Printer model').focus();
  await editorMenus(page).getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await dialog.getByLabel('Label stock').selectOption('m110s/40x30:rectangle');
  await expect(page.getByLabel('Printer model')).toHaveValue('m110s');
  await expect(dialog.getByLabel('Media for this printer')).toHaveValue('40x30:rectangle');
  await expect(page.locator('.statusbar .label-info')).toContainText('40 × 30 mm');
});

test('stock lists only what each printer prints and keeps exact sizes', async ({ page }) => {
  await page.goto('/');
  await home(page).getByRole('button', { name: 'Set label stock' }).click();
  const stock = home(page).getByLabel('Label stock');
  // Phomemo lists 30x15 as a roll and as die-cut labels; it has no continuous mode, so only the labels remain.
  await expect(stock.locator('option[value="a30/30x15:rectangle"]')).toHaveCount(1);
  await expect(stock.locator('option[value="a30/30x15:continuous"]')).toHaveCount(0);
  await expect(stock.locator('option[value="ql-1110nwb/62:continuous"]')).toHaveCount(1);
  await home(page).getByRole('button', { name: 'Set label stock' }).click();
  await home(page).getByRole('group', { name: 'Blank design size' }).getByRole('button', { name: /A5/ }).click();
  await editorMenus(page).getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  // A 12 mm round label stays 12 mm tall although free sizes on this printer start at 25.4 mm.
  await dialog.getByLabel('Label stock').selectOption('ql-1110nwb/d12:round');
  await expect(dialog.getByLabel('Media for this printer')).toHaveValue('d12:round');
  await expect(page.locator('.statusbar .label-info')).toContainText('12 × 12 mm');
});
