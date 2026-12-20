// SPDX-License-Identifier: AGPL-3.0-or-later
import { drawShape } from './draw-shape.js';
import { expect, test } from '@playwright/test';
import { openPanel } from './panels.js';

test('group properties move and resize its children', async ({ page }) => {
  await page.goto('/');
  await drawShape(page, 'Rectangle');
  await page.getByLabel('X (mm)').fill('1');
  await page.getByLabel('X (mm)').press('Tab');
  await drawShape(page, 'Rectangle');
  await page.getByLabel('X (mm)').fill('20');
  await page.getByLabel('X (mm)').press('Tab');
  await openPanel(page, 'Layers');
  await page
    .locator('#sidebar-panel-layers')
    .locator('button.name')
    .last()
    .click({ modifiers: ['Shift'] });
  await page.getByRole('toolbar', { name: 'Selection' }).getByRole('button', { name: 'Group', exact: true }).click();
  await openPanel(page, 'Properties');
  await expect(page.getByText('2 child elements', { exact: true })).toBeVisible();
  const children = page.locator('.element.rectangle');
  const geometry = () =>
    children.evaluateAll((nodes) =>
      nodes.map((node) => {
        const style = (node as HTMLElement).style;
        return {
          x: parseFloat(style.left),
          y: parseFloat(style.top),
          width: parseFloat(style.width),
          height: parseFloat(style.height),
        };
      }),
    );
  const before = await geometry();
  for (const [label, key] of [
    ['X (mm)', 'x'],
    ['Y (mm)', 'y'],
  ] as const) {
    const original = Number(await page.getByLabel(label).inputValue());
    await page.getByLabel(label).fill(String(original + 3));
    await page.getByLabel(label).press('Tab');
    await expect(page.getByLabel(label)).toHaveValue(String(original + 3));
    const moved = await geometry();
    moved.forEach((child, i) => expect(child[key] - before[i][key]).toBeCloseTo((3 * 96) / 25.4, 3));
  }
  for (const [label, key] of [
    ['Width', 'width'],
    ['Height', 'height'],
  ] as const) {
    const original = Number(await page.getByLabel(label, { exact: true }).inputValue());
    await page.getByLabel(label, { exact: true }).fill(String(original * 2));
    await page.getByLabel(label, { exact: true }).press('Tab');
    await expect(page.getByLabel(label, { exact: true })).toHaveValue(String(original * 2));
    const resized = await geometry();
    resized.forEach((child, i) => expect(child[key]).toBeCloseTo(before[i][key] * 2, 3));
  }
});
