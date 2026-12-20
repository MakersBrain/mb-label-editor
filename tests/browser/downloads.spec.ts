// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { openPanel } from './panels.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('document fallback preserves serialized UTF-8 bytes and filename', async ({ page }) => {
  await page.goto('/');
  const download = page.waitForEvent('download');
  const expected = await page.evaluate(async (root) => {
    const { defaultDocument } = await import(`${root}packages/studio-editor/src/model/model.ts`);
    const { saveDocument, serializeDocument } = await import(`${root}packages/studio-editor/src/formats/files.ts`);
    const document = defaultDocument();
    document.title = 'Étiquettes';
    Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
    await saveDocument(document);
    return serializeDocument(document);
  }, `/@fs${root}`);
  const result = await download;
  expect(result.suggestedFilename()).toBe('Étiquettes.mbs.json');
  expect(Buffer.concat(await (await result.createReadStream()).toArray()).toString()).toBe(expected);
});

test('private collection download preserves JSON formatting and non-ASCII names', async ({ page }) => {
  await page.goto('/');
  await openPanel(page, 'Assets');
  const panel = page.locator('#sidebar-panel-assets');
  await panel.getByText('Import files', { exact: true }).click();
  const asset = {
    id: 'private-test',
    name: 'Étoile',
    kind: 'icon',
    category: 'test',
    tags: [],
    source: 'local',
    author: 'test',
    license: 'private',
    licenseUrl: '',
    sha256: 'test',
    mediaType: 'image/svg+xml',
    dataBase64: '',
  };
  await panel.locator('input[accept=".mb-assets,application/json"]').setInputFiles({
    name: 'test.mb-assets',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify([asset])),
  });
  const button = panel.getByRole('button', { name: 'Export private collection' });
  await expect(button).toBeEnabled();
  const download = page.waitForEvent('download');
  await button.click();
  const result = await download;
  expect(result.suggestedFilename()).toBe('private-assets.mb-assets');
  expect(Buffer.concat(await (await result.createReadStream()).toArray()).toString()).toBe(
    JSON.stringify(
      { version: 1, assets: [{ ...asset, visibility: 'private', redistributionStatus: 'private-only' }] },
      null,
      2,
    ),
  );
});

test('La Poste download preserves the SDK PDF bytes and filename', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(async (root) => {
    const { mount } = await import('/node_modules/.vite/deps/svelte.js');
    const { default: Panel } = await import(`${root}packages/studio-editor/src/lib/components/LaPostePanel.svelte`);
    const target = document.createElement('div');
    target.id = 'postage-test';
    document.body.prepend(target);
    mount(Panel, {
      target,
      props: {
        sdk: {
          inspectLaPoste: async () => [
            {
              id: '1',
              sourcePage: 1,
              slot: 1,
              occupied: true,
              widthMm: 63.5,
              heightMm: 33.9,
              preview: { width: 1, height: 1, rgba: new Uint8Array([0, 0, 0, 255]) },
            },
          ],
          laPosteSlotDocument: async () => ({}),
          exportPdf: async () => new Uint8Array([37, 80, 68, 70, 45, 255, 0, 10]),
        },
      },
    });
  }, `/@fs${root}`);
  const panel = page.locator('#postage-test');
  await panel
    .locator('input[type=file]')
    .setInputFiles({ name: 'source.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-') });
  const download = page.waitForEvent('download');
  await panel.getByRole('button', { name: 'Export selected PDF' }).click();
  const result = await download;
  expect(result.suggestedFilename()).toBe('la-poste-labels.pdf');
  expect(Buffer.concat(await (await result.createReadStream()).toArray())).toEqual(
    Buffer.from([37, 80, 68, 70, 45, 255, 0, 10]),
  );
});
