// SPDX-License-Identifier: AGPL-3.0-or-later
import { drawShape } from './draw-shape.js';
import { expect, test } from '@playwright/test';

for (const [handle, x, y, width, height] of [
  ['nw', 12, 11, 8, 5],
  ['n', 10, 11, 10, 5],
  ['ne', 10, 11, 12, 5],
  ['e', 10, 10, 12, 6],
  ['se', 10, 10, 12, 7],
  ['s', 10, 10, 10, 7],
  ['sw', 12, 10, 8, 7],
  ['w', 12, 10, 8, 6],
] as const) {
  test(`the ${handle} resize handle previews and commits its opposite edge anchor`, async ({ page }) => {
    await page.goto('/');
    await drawShape(page, 'Rectangle');
    for (const [label, value] of [
      ['X (mm)', '10'],
      ['Y (mm)', '10'],
      ['Width', '10'],
      ['Height', '6'],
    ]) {
      const input = page.getByLabel(label, { exact: true });
      await input.fill(value);
      await input.press('Tab');
    }
    const element = page.locator('.element.rectangle');
    const original = (await element.boundingBox())!;
    const knob = (await page.locator(`.handle.resize.${handle}`).boundingBox())!;
    await page.mouse.move(knob.x + knob.width / 2, knob.y + knob.height / 2);
    await page.mouse.down();
    await page.mouse.move(knob.x + knob.width / 2 + original.width / 5, knob.y + knob.height / 2 + original.height / 6);
    await expect
      .poll(async () => parseFloat(await element.evaluate((node) => (node as HTMLElement).style.width)))
      .toBeCloseTo((width * 96) / 25.4, 1);
    // The committed document and Inspector remain unchanged during preview.
    await expect(page.getByLabel('Width', { exact: true })).toHaveValue('10');
    await page.mouse.up();
    for (const [label, value] of [
      ['X (mm)', x],
      ['Y (mm)', y],
      ['Width', width],
      ['Height', height],
    ] as const)
      await expect
        .poll(async () => Number(await page.getByLabel(label, { exact: true }).inputValue()))
        .toBeCloseTo(value, 1);
  });
}
