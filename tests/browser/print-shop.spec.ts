// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

/** Draws a card with `exportPrintPng` in the page and reads pixels back, positions in millimetres from the trim corner. */
async function printCard(page: Page, points: [number, number][]) {
  return await page.evaluate(
    async ({ root, points }) => {
      const source = `${root}packages/studio-editor/src`;
      const { defaultDocument } = await import(`${source}/model/model.ts`);
      const { exportPrintPng } = await import(`${source}/ui/canvas/print-image.ts`);
      const bytes = new Uint8Array(
        await (await fetch(`${root}packages/studio-editor/assets/fonts/oswald-700.ttf`)).arrayBuffer(),
      );
      const document = defaultDocument();
      document.media = {
        ...document.media,
        width: 85,
        height: 55,
        shape: 'rectangle',
        bleedMm: 1.5,
        background: '#c02030',
      };
      document.fonts = [
        {
          id: 'print-test-oswald',
          name: 'Oswald',
          mimeType: 'font/ttf',
          sha256: 'x',
          data: btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')),
          family: 'Print Test Oswald',
          weight: 700,
          style: 'normal',
        },
      ];
      const common = { visible: true, locked: false };
      document.elements = [
        {
          ...common,
          id: 'white',
          name: 'White',
          type: 'rectangle',
          filled: true,
          fillColor: '#ffffff',
          strokeColor: '#ffffff',
          strokeWidth: 0,
          transform: { x: 10, y: 10, width: 30, height: 30, rotation: 0 },
          zIndex: 0,
        },
        {
          ...common,
          id: 'text',
          name: 'Text',
          type: 'text',
          text: 'MMMM MMMM MMMM',
          fontFamily: 'Print Test Oswald',
          fontSize: 8,
          fontWeight: 700,
          horizontalAlign: 'left',
          verticalAlign: 'top',
          overflow: 'word-wrap',
          color: '#0040ff',
          transform: { x: 10, y: 10, width: 30, height: 30, rotation: 0 },
          zIndex: 1,
        },
      ];
      const image = await exportPrintPng(document);
      const bitmap = await createImageBitmap(new Blob([image.bytes], { type: 'image/png' }));
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d')!;
      context.drawImage(bitmap, 0, 0);
      const scale = 300 / 25.4;
      const blue = (y0: number, y1: number) => {
        const { data } = context.getImageData(
          Math.round(11.5 * scale),
          Math.round((y0 + 1.5) * scale),
          Math.round(30 * scale),
          Math.round((y1 - y0) * scale),
        );
        let count = 0;
        for (let at = 0; at < data.length; at += 4) if (data[at + 2] > 200 && data[at] < 60) count += 1;
        return count;
      };
      return {
        size: [image.width, image.height, bitmap.width, bitmap.height],
        header: Array.from(image.bytes.subarray(37, 41) as Uint8Array, (byte) => String.fromCharCode(byte)).join(''),
        pixels: points.map(([x, y]) =>
          Array.from(context.getImageData(Math.round((x + 1.5) * scale), Math.round((y + 1.5) * scale), 1, 1).data),
        ),
        lines: [blue(10, 19.6), blue(19.6, 29.2), blue(29.2, 38.8)],
      };
    },
    { root: `/@fs${root}`, points },
  );
}

test('the print PNG is 300 DPI colour, fills the bleed and wraps text as the canvas does', async ({ page }) => {
  await page.goto('/');
  const result = await printCard(page, [
    [-1.4, -1.4],
    [86.3, 56.3],
    [39, 39],
  ]);
  expect(result.size).toEqual([1039, 685, 1039, 685]);
  expect(result.header).toBe('pHYs');
  expect(result.pixels).toEqual([
    [192, 32, 48, 255],
    [192, 32, 48, 255],
    [255, 255, 255, 255],
  ]);
  // Three words that do not fit side by side: ink on each of three lines.
  for (const ink of result.lines) expect(ink).toBeGreaterThan(500);
});

test.describe('from Home', () => {
  // A first visit: nothing remembers the editor, so Studio Home is the landing page.
  test.use({ storageState: { cookies: [], origins: [] }, locale: 'fr-FR' });

  test('a VistaPrint card opens at its size and downloads with its bleed', async ({ page }) => {
    await page.goto('/');
    const home = page.getByRole('main', { name: 'What are you making?' });
    await home.getByRole('button', { name: 'Choose a product' }).click();
    // The country follows the browser's language.
    await expect(home.getByLabel('Country')).toHaveValue('FR');
    await expect(home.getByText('88 × 58 mm with bleed. Keep text inside 82 × 52 mm.')).toBeVisible();
    await home.getByLabel('Product').selectOption('vistaprint-fr-card-square');
    await expect(home.getByText('69 × 69 mm with bleed. Keep text inside 61 × 61 mm.')).toBeVisible();
    // Another country lists its own products and starts at its first.
    await home.getByLabel('Country').selectOption('US');
    await expect(home.getByLabel('Product')).toHaveValue('vistaprint-us-card-standard');
    await home.getByLabel('Country').selectOption('FR');
    await home.getByLabel('Product').selectOption('vistaprint-fr-card-standard');
    await home.getByRole('button', { name: 'Create design' }).click();

    await expect(page.locator('.statusbar .label-info')).toContainText('85 × 55 mm');
    await expect(page.getByLabel('Bleed 1.5 mm')).toBeVisible();
    await expect(page.getByLabel('Trim line')).toBeVisible();
    await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Export print PNG' }).click();
    const result = await download;
    expect(result.suggestedFilename()).toBe('Business card-print.png');
    const png = Buffer.concat(await (await result.createReadStream()).toArray());
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1039, 685]);
  });
});
