// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { openPanel } from './panels.js';

/**
 * Path node editing with the Nodes tool, driven by a real pointer (page.mouse) as a user would,
 * so the overlay's hit testing and the click that follows a pointer release are exercised.
 */

/** Imports a square path, selects it, switches to the Nodes tool and returns a mapper from its unit box to the screen. */
async function editSquarePath(page: Page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto('/');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0L10 0L10 10L0 10Z"/></svg>';
  await openPanel(page, 'Assets');
  await page
    .locator('input[type=file][accept*="image"]')
    .setInputFiles({ name: 'square.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(svg) });
  const path = page.locator('.element.path');
  await expect(path).toHaveCount(1);
  await openPanel(page, 'Properties');
  await path.click();
  await expect(path).toHaveClass(/selected/);
  await page.getByRole('button', { name: 'Nodes', exact: true }).click();
  const editor = page.getByRole('group', { name: 'Path nodes' });
  await expect(editor).toBeVisible();
  await expect(page.getByLabel('Path data')).toHaveValue('M0 0 L1 0 L1 1 L0 1 Z');
  await expect(editor.locator('circle.anchor')).toHaveCount(4);
  await (await editor.elementHandle())!.waitForElementState('stable');
  const box = (await editor.boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.x + x * box.width, y: box.y + y * box.height });
  return { path, editor, at };
}

/** Drags a node marquee with the real pointer from one unit-box point to another. */
async function marquee(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
}

test('a node marquee keeps the path selected and selects the nodes inside it', async ({ page }) => {
  const { path, editor, at } = await editSquarePath(page);
  // Drag from inside the path past its bottom-right corner: only the anchor at (1, 1) is inside.
  const start = at(0.5, 0.5);
  const end = at(1.1, 1.1);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await expect(editor.locator('.node-marquee')).toBeVisible();
  await page.mouse.up();
  await expect(editor.locator('.node-marquee')).toHaveCount(0);
  await expect(path).toHaveClass(/selected/);
  await expect(editor).toBeVisible();
  await expect(editor.locator('circle.selected')).toHaveCount(1);
  await expect(editor.getByLabel('Anchor point 2:0')).toHaveClass(/selected/);

  // Shift adds to the node selection, as in Illustrator, Figma and Inkscape.
  const topLeft = at(-0.1, -0.1);
  const middle = at(0.5, 0.5);
  await page.keyboard.down('Shift');
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(topLeft.x, topLeft.y, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(path).toHaveClass(/selected/);
  await expect(editor.locator('circle.selected')).toHaveCount(2);
  await expect(editor.getByLabel('Anchor point 0:0')).toHaveClass(/selected/);

  // A click on empty space inside the path clears the node selection but keeps the path selected.
  const inside = at(0.3, 0.6);
  await page.mouse.click(inside.x, inside.y);
  await expect(path).toHaveClass(/selected/);
  await expect(editor).toBeVisible();
  await expect(editor.locator('circle.selected')).toHaveCount(0);
});

test('a double-click on a path segment inserts a node there', async ({ page }) => {
  const { path, editor, at } = await editSquarePath(page);
  const pathData = page.getByLabel('Path data');
  // Just inside the top edge, halfway along it.
  const onTopEdge = at(0.5, 0.02);
  await page.mouse.dblclick(onTopEdge.x, onTopEdge.y);
  await expect(editor.locator('circle.anchor')).toHaveCount(5);
  await expect(pathData).not.toHaveValue('M0 0 L1 0 L1 1 L0 1 Z');
  // The new node follows the first one, on the top segment, where the pointer was.
  const [, x, y] = /^M0 0 L(\S+) (\S+) L1 0 /.exec(await pathData.inputValue()) ?? [];
  expect(Number(x)).toBeCloseTo(0.5, 1);
  expect(Number(y)).toBeGreaterThanOrEqual(0);
  expect(Number(y)).toBeLessThan(0.05);
  const inserted = (await editor.getByLabel('Anchor point 1:0').boundingBox())!;
  expect(Math.abs(inserted.x + inserted.width / 2 - onTopEdge.x)).toBeLessThan(3);
  expect(Math.abs(inserted.y + inserted.height / 2 - onTopEdge.y)).toBeLessThan(3);
  await expect(path).toHaveClass(/selected/);
  await expect(editor).toBeVisible();

  // Far from every segment, a double-click inserts nothing.
  const centre = at(0.5, 0.5);
  const before = await pathData.inputValue();
  await page.mouse.dblclick(centre.x, centre.y);
  await expect(editor.locator('circle.anchor')).toHaveCount(5);
  await expect(pathData).toHaveValue(before);
});

test('Escape clears the marqueed nodes and Delete removes them', async ({ page }) => {
  const { path, editor, at } = await editSquarePath(page);
  const pathData = page.getByLabel('Path data');
  const corner = editor.getByLabel('Anchor point 2:0');
  await marquee(page, at(0.5, 0.5), at(1.1, 1.1));
  await expect(corner).toHaveClass(/selected/);
  // Escape clears the node selection the canvas shows; the path and the Nodes tool stay.
  await page.keyboard.press('Escape');
  await expect(editor.locator('circle.selected')).toHaveCount(0);
  await expect(path).toHaveClass(/selected/);
  await expect(editor).toBeVisible();
  // With nothing selected, Delete removes no node.
  await page.keyboard.press('Delete');
  await expect(editor.locator('circle.anchor')).toHaveCount(4);
  await expect(pathData).toHaveValue('M0 0 L1 0 L1 1 L0 1 Z');

  await marquee(page, at(0.5, 0.5), at(1.1, 1.1));
  await expect(corner).toHaveClass(/selected/);
  await page.keyboard.press('Delete');
  await expect(editor.locator('circle.anchor')).toHaveCount(3);
  await expect(pathData).toHaveValue('M0 0 L1 0 L0 1 Z');
  await expect(editor.locator('circle.selected')).toHaveCount(0);
  await expect(path).toHaveClass(/selected/);

  // A Shift-click selects a node the same way, and Escape clears it too.
  const first = (await editor.getByLabel('Anchor point 1:0').boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.click(first.x + first.width / 2, first.y + first.height / 2);
  await page.keyboard.up('Shift');
  await expect(editor.getByLabel('Anchor point 1:0')).toHaveClass(/selected/);
  await page.keyboard.press('Escape');
  await expect(editor.locator('circle.selected')).toHaveCount(0);
});
