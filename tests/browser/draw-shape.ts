// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, type Page } from '@playwright/test';

/** Draw on the label, then switch to Select so further gestures manipulate the new shape. */
export async function drawShape(page: Page, shape: 'Rectangle' | 'Ellipse' | 'Star') {
  const tools = page.getByRole('navigation', { name: 'Drawing tools' });
  const count = await page.locator('.element').count();
  const button = tools.getByRole('button', { name: shape === 'Star' ? 'Star/Polygon' : shape, exact: true });
  await button.click();
  if (shape === 'Star') await page.getByLabel('Shape mode').selectOption('star');
  const media = page.locator('.media');
  await expect(media).toBeVisible();
  // The tool settings resize the canvas while fit-to-view is active.
  await (await media.elementHandle()).waitForElementState('stable');
  const box = (await media.boundingBox())!;
  // The default label is 50 mm wide. Start subsequent gestures outside the first
  // shape so the pointer reaches the canvas instead of its selection handles.
  const px = box.width / 50;
  const x = box.x + box.width / 2 + count * (shape === 'Rectangle' ? -2 : 9) * px;
  const y = box.y + box.height / 2 + count * px;
  const radius = 6 * px;
  if (shape === 'Rectangle') {
    await page.mouse.click(x - radius, y - radius);
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + radius, y + radius, { steps: 4 });
    await page.mouse.up();
  }
  await expect(page.locator('.element')).toHaveCount(count + 1);
  await expect(page.locator('.element.' + shape.toLowerCase() + '.selected')).toHaveCount(1);
  await tools.getByRole('button', { name: 'Select', exact: true }).click();
  await (await media.elementHandle()).waitForElementState('stable');
}
