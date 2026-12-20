// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { openPanel, panelButton } from './panels.js';

// Stand-in sources from apps/pwa/src/testing/fake-asset-sources.ts: This browser, the MakersBrain library
// (with a short delay and 27 graphics), a disconnected My Drive and an external catalog that always fails.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('mb-studio:test-asset-sources', '1'));
});

const chooser = (page: Page) => page.locator('#sidebar-panel-assets .asset-chooser');
const card = (page: Page, key: string) => page.locator(`.asset-chooser [data-key="${key}"]`);
const summary = (page: Page) => page.locator('.asset-chooser .summary');

async function openAssets(page: Page) {
  await page.goto('/');
  await openPanel(page, 'Assets');
  await expect(chooser(page).getByRole('tablist', { name: 'Asset kind' })).toBeVisible();
  await expect(card(page, 'library::logo')).toBeVisible();
}

test('the Assets page searches connected sources, keeps identical ids apart and names skipped ones', async ({
  page,
}) => {
  await openAssets(page);
  await expect(card(page, 'browser::logo')).toBeVisible();
  await expect(card(page, 'browser::logo')).toHaveAccessibleName('Workshop logo, This browser, available offline');
  await expect(card(page, 'library::logo')).toHaveAccessibleName('MakersBrain logo, MakersBrain library');
  await expect(summary(page)).toContainText('Skipped: My Drive (sam@example.test).');
  // A failing source is one quiet line, not an alert.
  await expect(chooser(page).locator('.unreachable')).toContainText(
    'Not reachable: Open icon set (The catalog did not answer.).',
  );
  await expect(chooser(page).getByRole('alert')).toHaveCount(0);

  // Connect is offered only for the skipped source that can connect, and connecting searches it.
  await chooser(page).getByRole('button', { name: 'Connect My Drive (sam@example.test)' }).click();
  await expect(card(page, 'drive:sam@example.test:logo')).toBeVisible();
  await expect(summary(page)).not.toContainText('Skipped');
  await expect(chooser(page).getByRole('button', { name: /^Connect / })).toHaveCount(0);

  // Picking one logo shows its own source and key; the others with the same item id stay unpicked.
  await card(page, 'drive:sam@example.test:logo').click();
  await expect(card(page, 'drive:sam@example.test:logo')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'browser::logo')).toHaveAttribute('aria-pressed', 'false');
  await expect(card(page, 'library::logo')).toHaveAttribute('aria-pressed', 'false');
  const picked = chooser(page).getByRole('group', { name: 'Chosen asset' });
  await expect(picked).toContainText('Drive logo');
  await expect(picked).toContainText('My Drive (sam@example.test)');
  // Drive offers Save offline but not Remove; a local item offers Remove but not Save offline.
  await expect(picked.getByRole('button', { name: 'Save offline' })).toBeVisible();
  await expect(picked.getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await card(page, 'browser::logo').click();
  await expect(picked.getByRole('button', { name: 'Remove' })).toBeVisible();
  await expect(picked.getByRole('button', { name: 'Save offline' })).toHaveCount(0);
});

test('tabs, search, source filter and paging', async ({ page }) => {
  await openAssets(page);
  await expect(summary(page)).toContainText('26 of 29 items.');
  await chooser(page).getByRole('button', { name: 'Load more' }).click();
  await expect(chooser(page).locator('.card')).toHaveCount(29);
  await expect(chooser(page).getByRole('button', { name: 'Load more' })).toHaveCount(0);

  await chooser(page).getByRole('searchbox', { name: 'Search graphics' }).fill('logo');
  await expect(summary(page)).toContainText('2 matches in all available sources.');
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('browser');
  await expect(chooser(page).locator('.card')).toHaveCount(1);
  await expect(summary(page)).toContainText('1 match in This browser.');
  // Filtering to one source leaves the failing catalog out of the search.
  await expect(chooser(page).locator('.unreachable')).toHaveCount(0);
  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('drive');
  await expect(chooser(page).getByRole('button', { name: 'Connect My Drive (sam@example.test)' })).toBeVisible();
  await expect(chooser(page).locator('.card')).toHaveCount(0);
  // Team assets appear only when a team source exists.
  await expect(chooser(page).getByLabel('Asset source', { exact: true }).locator('option')).toHaveText([
    'All sources',
    'This browser',
    'My Drive (Not connected)',
    'MakersBrain library',
    'External sources',
  ]);

  await chooser(page).getByLabel('Asset source', { exact: true }).selectOption('all');
  await chooser(page).getByRole('tab', { name: 'Fonts', exact: true }).click();
  await expect(chooser(page).getByRole('tab', { name: 'Fonts', exact: true })).toHaveAttribute('aria-selected', 'true');
  await chooser(page).getByRole('searchbox', { name: 'Search fonts' }).fill('lat');
  await expect(chooser(page).locator('.card')).toHaveCount(1);
  await expect(card(page, 'library::lato')).toBeVisible();

  await chooser(page).getByRole('tab', { name: 'Templates', exact: true }).click();
  await chooser(page).getByRole('searchbox', { name: 'Search templates' }).fill('');
  await expect(card(page, 'browser::price-tag')).toBeVisible();
  await expect(card(page, 'library::shipping')).toBeVisible();
  // The template manager stays reachable for saving, starring and folders.
  await chooser(page).getByRole('button', { name: 'Manage templates' }).click();
  await expect(page.getByRole('dialog', { name: 'Library' })).toBeVisible();
});

test('inserting a graphic, a font and a template', async ({ page }) => {
  await openAssets(page);
  await card(page, 'library::logo').click();
  await chooser(page).getByRole('button', { name: 'Insert', exact: true }).click();
  await expect(page.locator('.element.svg')).toHaveCount(1);
  await expect(chooser(page).locator('.status')).toHaveText('Inserted MakersBrain logo from MakersBrain library.');

  await chooser(page).getByRole('tab', { name: 'Fonts', exact: true }).click();
  await card(page, 'library::lato').click();
  await chooser(page).getByRole('button', { name: 'Add text', exact: true }).click();
  await expect(chooser(page).locator('.status')).toHaveText('Added a text box in Lato.');
  await expect(page.locator('.element.text')).toHaveCount(1);
  await expect(page.locator('.element.text')).toContainText('Lato');
  // With the new text selected, the same choice applies the font instead of adding text.
  await expect(chooser(page).getByRole('button', { name: 'Apply font', exact: true })).toBeVisible();

  await chooser(page).getByRole('tab', { name: 'Templates', exact: true }).click();
  await card(page, 'library::shipping').click();
  await chooser(page).getByRole('button', { name: 'Use template', exact: true }).click();
  await expect(page.getByLabel('Document title')).toHaveValue('Shipping label');
  await expect(page.locator('.statusbar .label-info')).toContainText('100 × 150 mm');
  await expect(page.locator('.element.svg')).toHaveCount(0);
});

test('keyboard: the kind tabs follow the arrow keys and only the open tab is in the tab order', async ({ page }) => {
  await openAssets(page);
  const tabs = chooser(page).getByRole('tablist', { name: 'Asset kind' });
  const graphics = tabs.getByRole('tab', { name: 'Graphics' });
  await graphics.focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Fonts' })).toBeFocused();
  await expect(tabs.getByRole('tab', { name: 'Fonts' })).toHaveAttribute('aria-selected', 'true');
  await expect(chooser(page).getByRole('tabpanel')).toHaveAccessibleName('Fonts');
  await page.keyboard.press('End');
  await expect(tabs.getByRole('tab', { name: 'Templates' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowRight');
  await expect(graphics).toBeFocused();
  await expect(graphics).toHaveAttribute('tabindex', '0');
  await expect(tabs.getByRole('tab', { name: 'Fonts' })).toHaveAttribute('tabindex', '-1');
});

test('keyboard: arrows move between cards, Enter picks then inserts, Escape steps back', async ({ page }) => {
  await openAssets(page);
  // Reopening the page puts focus in the search field.
  await openPanel(page, 'Properties');
  await panelButton(page, 'Assets').focus();
  await page.keyboard.press('Enter');
  const search = chooser(page).getByRole('searchbox', { name: 'Search graphics' });
  await expect(search).toBeFocused();
  await page.keyboard.type('logo');
  await expect(chooser(page).locator('.card')).toHaveCount(2);
  // Escape in a search with text clears it and keeps the page open.
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await expect(panelButton(page, 'Assets')).toHaveAttribute('aria-pressed', 'true');
  await expect(card(page, 'browser::stamp')).toBeVisible();

  await card(page, 'browser::logo').focus();
  await page.keyboard.press('ArrowRight');
  await expect(card(page, 'browser::stamp')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(card(page, 'browser::logo')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card(page, 'browser::logo')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Enter');
  await expect(page.locator('.element.svg')).toHaveCount(1);
  // Escape first drops the pick, then leaves the page for the tab it replaced.
  await card(page, 'browser::logo').focus();
  await page.keyboard.press('Escape');
  await expect(card(page, 'browser::logo')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Escape');
  await expect(panelButton(page, 'Assets')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('tab', { name: 'Properties' })).toBeFocused();
});

test.describe('from Home', () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  const home = (page: Page) => page.getByRole('main', { name: 'What are you making?' });
  const assetsPage = (page: Page) => page.getByRole('main', { name: 'Assets' });

  test('the Assets button and the Template card open the chooser on the matching tab', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('banner').getByRole('button', { name: 'Assets' }).click();
    await expect(assetsPage(page).getByRole('tab', { name: 'Graphics', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(assetsPage(page).getByRole('searchbox', { name: 'Search graphics' })).toBeFocused();
    // Wide pages list the sources beside the results.
    await expect(assetsPage(page).getByRole('navigation', { name: 'Asset sources' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(home(page)).toBeVisible();
    // Closing the chooser returns focus to the button that opened it.
    await expect(page.getByRole('banner').getByRole('button', { name: 'Assets' })).toBeFocused();

    await home(page).getByRole('button', { name: 'Choose template' }).click();
    await assetsPage(page).getByRole('button', { name: 'Back to Home' }).click();
    await expect(home(page).getByRole('button', { name: 'Choose template' })).toBeFocused();
    await home(page).getByRole('button', { name: 'Choose template' }).click();
    await expect(assetsPage(page).getByRole('tab', { name: 'Templates', exact: true })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await card(page, 'browser::price-tag').click();
    await assetsPage(page).getByRole('button', { name: 'Use template' }).click();
    await expect(page.getByLabel('Document title')).toHaveValue('Price tag');
    await expect(page.locator('.element.text')).toContainText('Price tag');
  });

  test('a graphic starts a design with it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('banner').getByRole('button', { name: 'Assets' }).click();
    await card(page, 'browser::stamp').click();
    await assetsPage(page).getByRole('button', { name: 'Start a design' }).click();
    await expect(page.getByLabel('Editor menus')).toBeVisible();
    await expect(page.locator('.statusbar .label-info')).toContainText('148 × 105 mm');
    await expect(page.locator('.element.svg')).toHaveCount(1);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('the chooser fits 390 px with 44 px targets', async ({ page }) => {
    await page.goto('/');
    await openPanel(page, 'Assets');
    await expect(card(page, 'library::logo')).toBeVisible();
    const fits = await chooser(page).evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
    expect(fits).toBe(true);
    // Narrow hosts use the source menu instead of the source list.
    await expect(chooser(page).getByRole('navigation', { name: 'Asset sources' })).toBeHidden();
    await expect(chooser(page).getByLabel('Asset source', { exact: true })).toBeVisible();
    for (const target of [
      chooser(page).getByRole('tab', { name: 'Fonts', exact: true }),
      chooser(page).getByLabel('Asset source', { exact: true }),
      chooser(page).getByRole('searchbox', { name: 'Search graphics' }),
    ]) {
      const box = await target.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
    const columns = await chooser(page)
      .locator('.grid')
      .evaluate((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length);
    expect(columns).toBeGreaterThanOrEqual(2);
    await card(page, 'browser::logo').tap();
    await chooser(page).getByRole('button', { name: 'Insert', exact: true }).tap();
    await expect(page.locator('.element.svg')).toHaveCount(1);
  });
});
