// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, type Page } from '@playwright/test';
import { test } from './engine-fixture.js';
import { openPanel } from './panels.js';

async function setSize(page: Page, width: number, height: number) {
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  await dialog.getByLabel('Width (mm)').fill(String(width));
  await dialog.getByLabel('Height (mm)').fill(String(height));
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
}

test('a saved continuous design can switch to separate labels without changing dimensions', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Printer model').selectOption('m110s');
  await page.getByLabel('Editor menus').getByText('Label', { exact: true }).click();
  await page.getByRole('button', { name: 'Media & zones…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Media & zones' });
  const stock = dialog.getByLabel('Media for this printer');
  await stock.selectOption('40x60:rectangle');
  await dialog.getByLabel('Shape').selectOption('continuous');
  await expect(stock).toHaveValue('');
  await dialog.getByRole('button', { name: 'Close Media & zones' }).click();
  await openPanel(page, 'Printer');
  await expect(page.locator('.printer-card')).toContainText('This design is set to continuous roll');
  await page.getByRole('button', { name: 'Use rectangular labels' }).click();
  await expect(page.locator('.media-summary')).toContainText('rectangle · gap sensing');
  await expect(page.locator('.statusbar .label-info')).toContainText('40 × 60 mm · rectangle');
});

test(
  'M110S confirms 40 mm stock and prints the rotated design over credit-controlled Bluetooth',
  { tag: '@direct-print' },
  async ({ page }) => {
    await page.goto('/');
    const packets = await page.evaluateHandle(() => {
      const writes: number[][] = [];
      let ready = false;
      const channel = Object.assign(new EventTarget(), {
        value: new DataView(new ArrayBuffer(0)),
        async startNotifications(): Promise<EventTarget> {
          notify(2, 96, 0);
          setTimeout(grant, 20);
          return channel;
        },
        async writeValueWithoutResponse(data: ArrayBuffer) {
          if (!ready || data.byteLength > 96) throw new Error('Exceeded the printer grant or packet size.');
          ready = false;
          const bytes = [...new Uint8Array(data)];
          if (
            bytes.length === 3 &&
            bytes[0] === 0x1f &&
            bytes[1] === 0x11 &&
            [8, 17, 18, 7, 9, 25].includes(bytes[2])
          ) {
            // The device was last set to continuous. That does not identify the roll currently loaded.
            if (bytes[2] === 0x19) notify(0x1a, 0x0c, 0x0b);
            else notify(0x1a, 4, 0xa2);
          } else writes.push(bytes);
          setTimeout(grant, 5);
        },
      });
      function notify(...bytes: number[]) {
        channel.value = new DataView(Uint8Array.from(bytes).buffer);
        channel.dispatchEvent(new Event('characteristicvaluechanged'));
      }
      function grant() {
        ready = true;
        notify(1, 1);
      }
      const server = { getPrimaryService: async () => ({ getCharacteristic: async () => channel }) };
      const gatt = { connected: true, connect: async () => server, disconnect() {} };
      Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => ({ gatt }) } });
      return writes;
    });
    await page.getByLabel('Printer model').selectOption('m110s');
    await setSize(page, 60, 60);
    await page
      .getByRole('navigation', { name: 'Drawing tools' })
      .getByRole('button', { name: 'Text', exact: true })
      .click();
    await expect(page.locator('.element.text .text-body')).toHaveText('Text');
    await openPanel(page, 'Printer');
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(page.locator('.printer-card .message')).toContainText('printer ready');
    const sidebar = page.getByRole('button', { name: 'Print label', exact: true });
    await sidebar.click();
    const problem = page.getByRole('dialog', { name: 'Print problem' });
    await expect(problem).toContainText('M110S prints up to 48 mm across');
    await problem.getByRole('button', { name: 'Close Print problem' }).click();
    await expect(sidebar).toBeEnabled();
    await setSize(page, 60, 40);
    page.once('dialog', (dialog) => dialog.dismiss());
    await sidebar.click();
    await expect(page.locator('.printer-card .message')).toContainText('Nothing was sent');
    expect(await packets.jsonValue()).toEqual([]);

    const download = page.waitForEvent('download');
    await page.getByLabel('Editor menus').getByText('File', { exact: true }).click();
    await page.getByRole('button', { name: 'Export PNG' }).click();
    const png = Buffer.concat(await (await (await download).createReadStream()).toArray());
    let prompt = '';
    page.once('dialog', async (dialog) => {
      prompt = dialog.message();
      await dialog.accept();
    });
    await page.getByRole('button', { name: 'Print', exact: true }).click();
    await expect(page.locator('footer')).toContainText(/Sent .* bytes/, { timeout: 15000 });
    expect(prompt).toContain('40 mm across and 60 mm along the feed');
    await expect(page.locator('.statusbar .label-info')).toContainText('60 × 40 mm · rectangle');

    // Compare every printed dot, including the blank strip to the left of the right-aligned roll.
    const comparison = await packets.evaluate(
      async (writes, data) => {
        const bitmap = await createImageBitmap(new Blob([Uint8Array.from(data)], { type: 'image/png' }));
        const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d')!;
        context.drawImage(bitmap, 0, 0);
        const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
        const header = writes.findIndex(([a, b, c]) => a === 0x1d && b === 0x76 && c === 0x30);
        const raster = writes
          .slice(header + 1)
          .flat()
          .slice(0, 48 * 480);
        let ink = 0;
        let differences = 0;
        for (let y = 0; y < 480; y++) {
          for (let x = 0; x < 384; x++) {
            const actual = !!(raster[y * 48 + (x >> 3)] & (128 >> (x % 8)));
            const expected = x >= 64 && pixels[((383 - x) * 480 + y) * 4] < 128;
            if (actual) ink++;
            if (actual !== expected) differences++;
          }
        }
        return { ink, differences, commands: writes.slice(0, header), header: writes[header] };
      },
      [...png],
    );
    expect(comparison.commands).toContainEqual([0x1f, 0x11, 0x0a]); // gap sensing
    expect(comparison.commands).not.toContainEqual([0x1f, 0x11, 0x0b]); // continuous
    expect(comparison.header).toEqual([0x1d, 0x76, 0x30, 0, 48, 0, 224, 1]);
    expect(comparison.ink).toBeGreaterThan(0);
    expect(comparison.differences).toBe(0);
  },
);
