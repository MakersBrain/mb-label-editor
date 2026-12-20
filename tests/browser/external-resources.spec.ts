// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from '@playwright/test';
import { openPanel } from './panels.js';

test.use({ serviceWorkers: 'block' });

test('manages multiple external resource connections without persisting tokens', async ({ page }) => {
  const authorizations: (string | undefined)[] = [];
  await page.route('https://assets.example.test/**', async (route) => {
    authorizations.push(route.request().headers().authorization);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: [], total: 0, page: 1, pageSize: 1, pages: 1, revision: 'test' }),
    });
  });

  await page.goto('/');
  await page.locator('.menubar').getByText('File', { exact: true }).click();
  await page.getByRole('button', { name: 'External resources…' }).click();
  const dialog = page.getByRole('dialog', { name: 'External resources' });
  await expect(dialog.getByText('MakersBrain assets', { exact: true })).toBeVisible();

  await dialog.getByRole('button', { name: 'Add connection' }).isVisible();
  await dialog.getByLabel('Name').fill('Design library');
  await dialog.getByLabel('Endpoint').fill('https://assets.example.test');
  await dialog.getByLabel('Session token').fill('resource-session-secret');
  await dialog.getByRole('button', { name: 'Add connection' }).click();
  await expect(dialog.getByText('Design library', { exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: 'Test' }).last().click();
  await expect(dialog.getByText('Design library is reachable.')).toBeVisible();
  expect(authorizations).toEqual(['Bearer resource-session-secret']);

  const stored = await page.evaluate(() => ({
    connections: localStorage.getItem('mb-external-resource-connections-v1'),
    values: Object.values(localStorage),
  }));
  expect(JSON.parse(stored.connections ?? '[]')).toHaveLength(2);
  expect(stored.connections).not.toContain('resource-session-secret');
  expect(stored.values).not.toContain('resource-session-secret');
});

test('a failed catalogue search shows an alert whose Retry re-runs the search', async ({ page }) => {
  let failing = true;
  await page.route('http://127.0.0.1:8766/**', async (route) => {
    if (failing) await route.fulfill({ status: 503, contentType: 'text/plain', body: 'catalogue offline' });
    else
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [], total: 0, page: 1, pageSize: 24, pages: 1, revision: 'test' }),
      });
  });
  await page.goto('/');
  await openPanel(page, 'Assets');
  const chooser = page.locator('#sidebar-panel-assets .asset-chooser');
  const alert = chooser.getByRole('alert');
  await expect(alert).toContainText('Could not search MakersBrain library');
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible();
  failing = false;
  await alert.getByRole('button', { name: 'Retry' }).click();
  await expect(alert).toHaveCount(0);
  // The library answered with nothing, so only This browser's items are listed and nothing is skipped.
  await chooser.getByLabel('Asset source', { exact: true }).selectOption('library');
  await expect(chooser.locator('.summary')).toContainText('0 items.');
});

test('Storage and sync sets the catalog server, and the Fonts tab searches its whole font catalog in place', async ({
  page,
}) => {
  const requests: { path: string; query: string | null; authorization?: string }[] = [];
  const fonts = Array.from({ length: 30 }, (_, index) => ({
    id: `family-${index}`,
    family: index === 7 ? 'Workshop Serif' : `Catalog Sans ${index}`,
    provider: 'google',
    category: index === 7 ? 'serif' : 'sans-serif',
    availability: 'cached',
    license: 'OFL-1.1',
    variants: ['regular'],
    faces: [],
    previewUrl: `/v1/fonts/family-${index}/preview`,
  }));
  await page.route('https://catalog.example.test/**', async (route) => {
    const url = new URL(route.request().url());
    requests.push({
      path: url.pathname,
      query: url.searchParams.get('q'),
      authorization: route.request().headers().authorization,
    });
    if (url.pathname.endsWith('/preview'))
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>',
      });
    const query = (url.searchParams.get('q') ?? '').toLowerCase();
    const matched =
      url.pathname === '/v1/fonts' ? fonts.filter((font) => font.family.toLowerCase().includes(query)) : [];
    const pageSize = Number(url.searchParams.get('pageSize') ?? 24);
    await route.fulfill({
      json: {
        items: matched.slice(0, pageSize),
        total: matched.length,
        page: 1,
        pageSize,
        pages: Math.max(1, Math.ceil(matched.length / pageSize)),
        revision: 'test',
      },
    });
  });
  await page.route('http://127.0.0.1:8766/**', (route) => route.abort());

  await page.goto('/');
  await openPanel(page, 'Assets');
  const chooser = page.locator('#sidebar-panel-assets .asset-chooser');
  await chooser.getByRole('button', { name: 'Storage and sync' }).click();
  const dialog = page.getByRole('dialog', { name: 'Storage and sync' });
  await dialog.getByLabel('Server URL').fill('https://catalog.example.test');
  await dialog.getByLabel('Access token').fill('catalog-session-secret');
  await dialog.getByRole('button', { name: 'Save server' }).click();
  await expect(dialog.getByRole('status')).toHaveText('MakersBrain library server saved.');
  await dialog.getByRole('button', { name: 'Close Storage and sync' }).click();

  await chooser.getByRole('button', { name: 'Fonts', exact: true }).click();
  await chooser.getByLabel('Asset source', { exact: true }).selectOption('library');
  await expect(chooser.locator('.summary')).toContainText('of 30 items.');
  await chooser.getByRole('searchbox', { name: 'Search fonts' }).fill('workshop');
  const card = chooser.getByRole('button', { name: 'Workshop Serif, MakersBrain library' });
  await expect(card).toBeVisible();
  await expect(chooser.locator('.card')).toHaveCount(1);
  // Previews come through the catalog with its token, rendered as the family name.
  await expect(card.locator('img')).toHaveJSProperty('complete', true);
  expect(requests.some((entry) => entry.path === '/v1/fonts' && entry.query === 'workshop')).toBe(true);
  expect(requests.find((entry) => entry.path.endsWith('/preview'))?.authorization).toBe(
    'Bearer catalog-session-secret',
  );
  const stored = await page.evaluate(() => Object.values(localStorage).join('\n'));
  expect(stored).toContain('https://catalog.example.test');
  expect(stored).not.toContain('catalog-session-secret');
});
