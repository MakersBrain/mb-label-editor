// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { mountAssetPanel } from '../../packages/label-editor/tests/helpers/asset-panel.svelte.js';

declare global {
  interface Window {
    assetTest: ReturnType<typeof mountAssetPanel>;
  }
}
const root = fileURLToPath(new URL('../../', import.meta.url));
const requests = (page: Page) => page.evaluate(() => window.assetTest.requests());

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.clock.install();
  await page.evaluate(async (root) => {
    const { mountAssetPanel } = await import(`${root}packages/label-editor/tests/helpers/asset-panel.svelte.ts`);
    const target = document.createElement('div');
    target.id = 'asset-query-test';
    document.body.prepend(target);
    window.assetTest = mountAssetPanel(target);
  }, `/@fs${root}`);
  await expect.poll(async () => (await requests(page)).length).toBe(1);
});

for (const fail of [false, true]) {
  test(`obsolete facet ${fail ? 'failure' : 'success'} cannot overwrite current categories`, async ({ page }) => {
    await page.locator('#asset-query-test input[type=search]').fill('new');
    await expect.poll(async () => (await requests(page)).length).toBe(2);
    await page.evaluate(() => window.assetTest.settle(1, 'Current category'));
    await page.evaluate((fail) => window.assetTest.settle(0, 'Obsolete category', fail), fail);
    const categories = page.locator('#asset-query-test').getByRole('group', { name: 'Categories' });
    await expect(categories).toContainText('Current category');
    await expect(categories).not.toContainText('Obsolete category');
  });
}

for (const change of ['kind', 'provider'] as const) {
  test(`a ${change} change invalidates a search during the debounce window`, async ({ page }) => {
    await page.clock.runFor(300);
    await expect.poll(async () => (await requests(page)).length).toBe(2);
    if (change === 'kind')
      await page.locator('#asset-query-test').getByRole('button', { name: 'Fonts', exact: true }).click();
    else await page.evaluate(() => window.assetTest.setProvider('second'));
    await page.evaluate(() => window.assetTest.settle(1, 'Stale item'));
    expect((await requests(page))[1].reads).toBe(0);
    await page.clock.runFor(300);
    await expect.poll(async () => (await requests(page)).length).toBe(4);
    await page.evaluate(() => window.assetTest.settle(3, 'Current item'));
    await expect(page.locator('#asset-query-test')).toContainText('Current item');
    await expect(page.locator('#asset-query-test')).not.toContainText('Stale item');
  });
}

test('browser searches and categories never reach catalogue search or facets', async ({ page }) => {
  const panel = page.locator('#asset-query-test');
  const search = panel.getByLabel('Search assets');
  await search.fill('public');
  await panel.getByRole('button', { name: 'This browser' }).click();
  await expect(search).toHaveValue('');
  await panel.getByRole('button', { name: /^interface/ }).click();
  await search.fill('private-customer');
  await panel.getByRole('button', { name: 'first', exact: true }).click();
  await expect(search).toHaveValue('public');
  await page.clock.runFor(300);
  const calls = await requests(page);
  expect(calls.map(({ query }) => query)).not.toContain('private-customer');
  expect(calls.slice(-2).map(({ kind, query }) => [kind, query])).toEqual([
    ['asset-facets', 'public'],
    ['assets', 'public'],
  ]);
  expect(calls.at(-1)?.categories).toBeUndefined();
  await panel.getByRole('button', { name: 'This browser' }).click();
  await expect(search).toHaveValue('private-customer');
});

test('deactivation cancels the scheduled search and reactivation searches once', async ({ page }) => {
  await page.evaluate(() => window.assetTest.setActive(false));
  await page.clock.runFor(300);
  expect((await requests(page)).filter((entry) => entry.kind === 'assets')).toHaveLength(0);
  await page.evaluate(() => window.assetTest.setActive(true));
  await page.clock.runFor(300);
  expect((await requests(page)).filter((entry) => entry.kind === 'assets')).toHaveLength(1);
});

test('disposal ignores pending search and facet responses', async ({ page }) => {
  await page.clock.runFor(300);
  await expect.poll(async () => (await requests(page)).length).toBe(2);
  await page.evaluate(async () => {
    await window.assetTest.dispose();
    await window.assetTest.settle(0, 'Late category');
    await window.assetTest.settle(1, 'Late item');
  });
  expect((await requests(page)).map((entry) => entry.reads)).toEqual([0, 0]);
});
