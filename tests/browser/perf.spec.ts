// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';

/**
 * Performance budget for one pointer drag on a label with an embedded image
 * and 40 extra text elements. The numbers only go down; each remediation
 * commit tightens the entry it fixes (see docs/editor-remediation-plan.md).
 */
const budget = {
  /** Longest task while the pointer is down: the drag must never stall a frame. */
  dragTaskMs: 50,
  /** Longest task after release: the debounced SDK preview rasterises once through synchronous WASM. Drops when rendering moves to a Worker. */
  settleTaskMs: 150,
  idbWriteTransactions: 1,
  sdkRenders: 2,
  sdkMeasures: 2,
};

declare global {
  interface Window {
    __mbIdb: { mode: string; stores: string[] }[];
    __mbLongTasks: number[];
  }
}

test.describe.configure({ retries: 1 });

test('a drag stays within the interaction budget', async ({ page }) => {
  test.slow();
  await page.addInitScript(() => {
    window.__mbIdb = [];
    window.__mbLongTasks = [];
    const transaction = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (this: IDBDatabase, stores, mode, options) {
      window.__mbIdb.push({ mode: mode ?? 'readonly', stores: Array.isArray(stores) ? [...stores] : [String(stores)] });
      return transaction.call(this, stores, mode, options);
    } as typeof transaction;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) window.__mbLongTasks.push(entry.duration);
    }).observe({ type: 'longtask', buffered: true });
  });

  const fixture = await readFile(new URL('../fixtures/product-label.mbs.json', import.meta.url));
  await page.goto('/');
  await expect(page.locator('footer')).toContainText(/sdk-[0-9]/, { timeout: 20000 });
  const input = page.locator('input[type=file][accept*=".mbs.json"]');
  await input.setInputFiles({ name: 'fixture.mbs.json', mimeType: 'application/json', buffer: fixture });
  await expect(page.locator('footer')).toContainText('Opened');
  // Warm-up: only the thermal preview renders through the SDK, so show it until the opened label has
  // rendered once. A render counter that is not wired fails here instead of passing every budget at 0.
  const mode = page.getByRole('group', { name: 'Rendering mode' });
  await mode.getByRole('button', { name: 'Thermal preview' }).click();
  await expect
    .poll(() => page.evaluate(() => window.__mbPerf?.render ?? 0), { message: 'SDK renders in the warm-up' })
    .toBeGreaterThan(0);
  // The thermal preview hides the editing layers: drag in the SVG editor, where a render is a regression.
  await mode.getByRole('button', { name: 'SVG editor' }).click();
  await expect(mode.getByRole('button', { name: 'SVG editor' })).toHaveAttribute('aria-pressed', 'true');

  const insertText = page.getByRole('button', { name: 'Text', exact: true }).first();
  const insertStart = Date.now();
  for (let i = 0; i < 40; i++) await insertText.click();
  const insertMs = Date.now() - insertStart;
  await expect(page.locator('.element')).toHaveCount(46);
  // Let the insert-phase autosave land so only the drag's own writes are counted.
  await page.waitForTimeout(2500);

  await page.evaluate(() => {
    window.__mbPerf?.reset();
    window.__mbIdb.length = 0;
    window.__mbLongTasks.length = 0;
  });

  const target = page.locator('.element').last();
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 100 });
  const dragTasks = await page.evaluate(() => window.__mbLongTasks.splice(0));
  await page.mouse.up();
  await page.waitForTimeout(2500);

  const measured = await page.evaluate(() => ({
    settleTaskMs: Math.max(0, ...window.__mbLongTasks),
    idbWriteTransactions: window.__mbIdb.filter((item) => item.mode === 'readwrite').length,
    idbWrites: window.__mbIdb.filter((item) => item.mode === 'readwrite').map((item) => item.stores.join('+')),
    sdkRenders: window.__mbPerf?.render ?? 0,
    sdkMeasures: window.__mbPerf?.measure ?? 0,
  }));
  const dragTaskMs = Math.max(0, ...dragTasks);
  test.info().annotations.push({ type: 'perf', description: JSON.stringify({ insertMs, dragTaskMs, ...measured }) });
  console.log('perf', JSON.stringify({ insertMs, dragTaskMs, ...measured }));

  expect(dragTaskMs, 'longest task during the drag').toBeLessThanOrEqual(budget.dragTaskMs);
  expect(measured.settleTaskMs, 'longest task after release').toBeLessThanOrEqual(budget.settleTaskMs);
  expect(measured.idbWriteTransactions, 'IndexedDB write transactions during the drag').toBeLessThanOrEqual(
    budget.idbWriteTransactions,
  );
  expect(measured.sdkRenders, 'SDK renders during the drag').toBeLessThanOrEqual(budget.sdkRenders);
  expect(measured.sdkMeasures, 'SDK measures during the drag').toBeLessThanOrEqual(budget.sdkMeasures);
});
