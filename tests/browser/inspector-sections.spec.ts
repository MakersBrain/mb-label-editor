// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { drawShape } from './draw-shape.js';

/**
 * The inspector's sections are long Svelte templates whose tags close on the next line (`</label` then
 * `>`). An `{#if}` block inserted between the two leaves the `>` behind as a text node the user sees.
 */
async function strayText(page: Page) {
  return page.getByRole('complementary', { name: 'Inspector' }).evaluate((root) => {
    const stray: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim() ?? '';
      if (/^[<>/{}]+$/.test(text)) stray.push(`${JSON.stringify(text)} in ${node.parentElement?.className ?? ''}`);
    }
    return stray;
  });
}

test('the text and shape sections show no stray template text', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Text', exact: true }).first().click();
  await expect(page.getByRole('textbox', { name: 'Text', exact: true })).toBeVisible();
  expect(await strayText(page), 'text section').toEqual([]);
  for (const shape of ['Rectangle', 'Ellipse', 'Star'] as const) {
    await drawShape(page, shape);
    await expect(page.getByLabel('Stroke color')).toBeVisible();
    expect(await strayText(page), `${shape} section`).toEqual([]);
  }
});
