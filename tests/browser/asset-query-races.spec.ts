// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { mountAssetChooser } from '../../packages/studio-editor/tests/helpers/asset-chooser.svelte.js';

declare global {
  interface Window {
    assetTest: ReturnType<typeof mountAssetChooser>;
  }
}
const root = fileURLToPath(new URL('../../', import.meta.url));
const requests = (page: Page) => page.evaluate(() => window.assetTest.requests());
const chooser = (page: Page) => page.locator('#asset-query-test');
const clockStart = new Date('2026-01-01T00:00:00Z');
/** Answers the requests from index `from` up to, not including, `to` with `label` and the source id. */
async function settleFrom(page: Page, from: number, label: string, to = Infinity) {
  const open = (await requests(page)).filter((entry) => entry.index >= from && entry.index < to);
  for (const entry of open)
    await page.evaluate(([index, label]) => window.assetTest.settle(index, label), [
      entry.index,
      `${label} ${entry.source}`,
    ] as const);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  // The page clock stands still, so the 200 ms typing pause and the sources' timeout pass only in the tests' runFor
  // calls, never while the runner is slow between two steps. pauseAt jumps ahead; a minute is ample for the moment the
  // clock runs between the two calls.
  await page.clock.install({ time: clockStart });
  await page.clock.pauseAt(clockStart.getTime() + 60_000);
  await page.evaluate(async (root) => {
    const { mountAssetChooser } = await import(`${root}packages/studio-editor/tests/helpers/asset-chooser.svelte.ts`);
    const target = document.createElement('div');
    target.id = 'asset-query-test';
    document.body.prepend(target);
    window.assetTest = mountAssetChooser(target);
  }, `/@fs${root}`);
  // The first search asks both sources at once.
  await expect.poll(async () => (await requests(page)).length).toBe(2);
});

for (const fail of [false, true]) {
  test(`an obsolete search ${fail ? 'failure' : 'answer'} cannot overwrite current results`, async ({ page }) => {
    await chooser(page).getByRole('searchbox', { name: 'Search graphics' }).fill('new');
    await page.clock.runFor(300);
    await expect.poll(async () => (await requests(page)).length).toBe(4);
    await settleFrom(page, 2, 'Current item');
    for (const index of [0, 1])
      await page.evaluate(([index, fail]) => window.assetTest.settle(index, 'Obsolete item', fail), [
        index,
        fail,
      ] as const);
    await expect(chooser(page)).toContainText('Current item library');
    await expect(chooser(page)).not.toContainText('Obsolete item');
    await expect(chooser(page).getByRole('alert')).toHaveCount(0);
    expect((await requests(page)).slice(0, 2).map((entry) => entry.reads)).toEqual([0, 0]);
  });
}

test('a kind change invalidates a search during and after the typing pause', async ({ page }) => {
  await chooser(page).getByRole('searchbox', { name: 'Search graphics' }).fill('stamp');
  // Changing the tab inside the typing pause searches the new kind with the terms typed so far.
  await chooser(page).getByRole('tab', { name: 'Fonts', exact: true }).click();
  await expect.poll(async () => (await requests(page)).length).toBe(4);
  expect((await requests(page)).slice(2).map(({ kind }) => kind)).toEqual(['font', 'font']);
  await page.clock.runFor(300);
  await expect.poll(async () => (await requests(page)).length).toBe(6);
  await settleFrom(page, 4, 'Current item');
  await settleFrom(page, 0, 'Stale item', 4);
  await expect(chooser(page)).toContainText('Current item library');
  await expect(chooser(page)).not.toContainText('Stale item');
  expect((await requests(page)).slice(0, 4).map((entry) => entry.reads)).toEqual([0, 0, 0, 0]);
  expect((await requests(page)).slice(4).map(({ kind, query }) => [kind, query])).toEqual([
    ['font', 'stamp'],
    ['font', 'stamp'],
  ]);
});

test('a search restricted to This browser never reaches the catalog', async ({ page }) => {
  await chooser(page)
    .getByRole('navigation', { name: 'Asset sources' })
    .getByRole('button', { name: 'This browser' })
    .click();
  await chooser(page).getByRole('searchbox', { name: 'Search graphics' }).fill('private-customer');
  await page.clock.runFor(300);
  await expect.poll(async () => (await requests(page)).at(-1)?.query).toBe('private-customer');
  const calls = await requests(page);
  expect(calls.filter(({ query }) => query === 'private-customer').map(({ source }) => source)).toEqual(['browser']);
  expect(calls.slice(2).every(({ source }) => source === 'browser')).toBe(true);
});

test('deactivation cancels the scheduled search and reactivation searches once', async ({ page }) => {
  await chooser(page).getByRole('searchbox', { name: 'Search graphics' }).fill('later');
  await page.evaluate(() => window.assetTest.setActive(false));
  await page.clock.runFor(300);
  expect(await requests(page)).toHaveLength(2);
  await page.evaluate(() => window.assetTest.setActive(true));
  await page.clock.runFor(300);
  await expect.poll(async () => (await requests(page)).length).toBe(4);
  await page.clock.runFor(300);
  expect((await requests(page)).slice(2).map(({ source, query }) => [source, query])).toEqual([
    ['browser', 'later'],
    ['library', 'later'],
  ]);
});

test('disposal ignores pending answers', async ({ page }) => {
  await page.evaluate(async () => {
    await window.assetTest.dispose();
    await window.assetTest.settle(0, 'Late item');
    await window.assetTest.settle(1, 'Late item');
  });
  expect((await requests(page)).map((entry) => entry.reads)).toEqual([0, 0]);
  await expect(chooser(page)).not.toContainText('Late item');
});
