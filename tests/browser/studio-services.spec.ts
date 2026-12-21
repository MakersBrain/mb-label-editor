// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from '@playwright/test';

test.use({ serviceWorkers: 'block' });

test('a LabelEditor prop wins over the same service given through setStudioServices', async ({ page }) => {
  await page.goto('/?test-host=services');
  const records = page.getByRole('region', { name: 'Records' });
  await records.getByRole('button', { name: 'Choose data' }).click();
  await expect(page.getByRole('status', { name: 'Data chooser' })).toHaveText('prop');
});
