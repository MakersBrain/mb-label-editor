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

test('Home offers the design in progress and opens Assets in the editor', async ({ page }) => {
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
  await expect(
    page.getByRole('group', { name: 'Editor panels' }).getByRole('button', { name: 'Assets', exact: true }),
  ).toHaveAttribute('aria-pressed', 'true');
});

test('data chosen from Home opens a working copy that returns to the editor, not Home', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('banner').getByRole('button', { name: 'Assets' }).click();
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
  // The Assets hand-off applied once; the remounted editor keeps its own page.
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
