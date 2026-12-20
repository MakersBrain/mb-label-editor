// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Page } from '@playwright/test';

export type PanelName = 'Properties' | 'Layers' | 'Assets' | 'Records' | 'Printer';

/** A rail button that opens an inspector page. */
export const panelButton = (page: Page, name: Exclude<PanelName, 'Properties' | 'Layers'>) =>
  page.getByRole('group', { name: 'Editor panels' }).getByRole('button', { name, exact: true });

/** Properties and Layers are the inspector's tabs; the rail opens Assets, Records and Printer in their place. */
export async function openPanel(page: Page, name: PanelName) {
  if (name === 'Properties' || name === 'Layers') {
    const back = page.getByRole('button', { name: /^Back to / });
    if (await back.isVisible()) await back.click();
    await page.getByRole('tab', { name, exact: true }).click();
  } else {
    // Rail buttons toggle: pressing an open page's button goes back.
    const button = panelButton(page, name);
    if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click();
  }
}
