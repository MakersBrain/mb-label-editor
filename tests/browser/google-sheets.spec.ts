// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import jsQR from 'jsqr';

// Only the local Playwright server approves this synthetic origin.
test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The hosted origin must never trust the test dialog.');
const dialogOrigin = 'https://dialog.example.test';
const dialog = readFileSync(resolve(import.meta.dirname, '../../integrations/google-sheets/Dialog.html'), 'utf8');
const snapshot = {
  version: 1,
  type: 'inventory.preview',
  scope: 'sheet',
  tab: 'Synthetic inventory',
  rows: [5, 5, 1, 1, 2, 2, 2, 1, 1].map((quantityOnHand, i) => ({
    row: i + 4,
    name: i === 1 ? 'Café {{sku}} </div><img src=x>' : 'Tasse ' + i,
    sku: String(i + 7).padStart(4, '0'),
    salesPrice: 30.5,
    quantityOnHand,
    labelQuantity: i === 0 ? 0 : quantityOnHand,
  })),
};
const template = {
  name: 'example-label.json',
  mimeType: 'application/json',
  buffer: readFileSync(resolve(import.meta.dirname, '../../integrations/google-sheets/example-label.json')),
};

async function loadDialog(page: Page, baseURL: string) {
  const transfer = JSON.stringify({ origin: baseURL, snapshot }).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
  await page.route(dialogOrigin + '/', (route) =>
    route.fulfill({ contentType: 'text/html', body: dialog.replace('<?= transfer ?>', () => transfer) }),
  );
  await page.route('https://sheet.example.test/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<iframe sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox" src="${dialogOrigin}/"></iframe>`,
    }),
  );
  await page.goto('https://sheet.example.test/');
  return page.frameLocator('iframe');
}

async function decodeFirst(page: Page) {
  const image = await page
    .locator('canvas')
    .first()
    .evaluate((canvas) => {
      const { width, height } = canvas;
      return { width, height, rgba: Array.from(canvas.getContext('2d')!.getImageData(0, 0, width, height).data) };
    });
  return jsQR(new Uint8ClampedArray(image.rgba), image.width, image.height)?.data;
}

test('sandboxed dialog hands off nine rows once and the WASM preview stays private', async ({
  page,
  context,
  baseURL,
}) => {
  const writes: string[] = [];
  context.on('request', (request) => {
    if (request.method() !== 'GET' || request.url().includes('/v1/')) writes.push(request.url());
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'bluetooth', { value: undefined });
  });
  const frame = await loadDialog(page, baseURL!);
  await expect(frame.locator('#destination')).toHaveText(baseURL!);
  await expect(frame.locator('#scope')).toContainText('including hidden and filtered rows');
  await expect(frame.locator('img')).toHaveCount(0);
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Open preview' }).click();
  const editor = await popup;
  await expect(editor).toHaveURL(baseURL + '/#google-sheets');
  await expect(frame.getByRole('status')).toContainText('Rows received', { timeout: 15000 });
  await expect(frame.getByRole('button', { name: 'Open preview' })).toBeDisabled();
  await expect(editor.getByText('20 labels', { exact: true })).toBeVisible();
  await expect(editor.getByText(snapshot.rows[1].name)).toBeVisible();
  await expect(editor.locator('img')).toHaveCount(0);
  await expect(editor.getByText(/Counts differ/)).toContainText('On hand 5');
  await expect(editor.getByRole('button', { name: /print|connect/i })).toHaveCount(0);
  await editor.locator('input[type=file]').setInputFiles(template);
  await expect(editor.locator('canvas')).toHaveCount(9, { timeout: 15000 });
  expect(await decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0007');
  await editor.getByRole('button', { name: 'Save to Library' }).click();
  await expect(editor.getByText(/Template saved/)).toBeVisible();
  await editor.getByLabel('Batch').fill('TEST-BATCH');
  await expect.poll(() => decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0007/TEST-BATCH');
  await editor.getByLabel('Copies from').selectOption('labelQuantity');
  await expect(editor.getByText('15 labels', { exact: true })).toBeVisible();
  await expect(editor.locator('canvas')).toHaveCount(8);
  await editor.setViewportSize({ width: 360, height: 800 });
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(editor.getByText('Skipped', { exact: true })).toBeVisible();
  expect(await decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0008/TEST-BATCH');
  const templates = editor.getByRole('combobox', { name: 'Template' });
  await templates.selectOption('');
  await expect(editor.locator('canvas')).toHaveCount(0);
  await templates.selectOption({ label: 'Workshop template' });
  await expect(editor.locator('canvas')).toHaveCount(8);

  const storage = await editor.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open('makersbrain-label-editor');
      request.onsuccess = () => resolve(request.result);
    });
    const records = await Promise.all(
      [...db.objectStoreNames].map(
        (store) =>
          new Promise<unknown[]>((resolve) => {
            const request = db.transaction(store).objectStore(store).getAll();
            request.onsuccess = () => resolve(request.result);
          }),
      ),
    );
    db.close();
    return { count: records.flat().length, data: JSON.stringify([localStorage, sessionStorage, records]) };
  });
  expect(storage.count).toBe(1);
  expect(storage.data).toContain('{{qr}}');
  expect(storage.data).not.toMatch(/Tasse|Café|TEST-BATCH|Synthetic inventory/);
  expect(writes).toEqual([]);
  await editor.getByRole('button', { name: 'Discard preview' }).click();
  await expect(editor.getByText(/Preview closed/)).toBeVisible();
  await expect(editor.locator('canvas')).toHaveCount(0);
});

async function openReceiver(page: Page, baseURL: string) {
  await page.route(dialogOrigin + '/', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Dialog</p>' }));
  await page.goto(dialogOrigin);
  const popup = page.waitForEvent('popup');
  await page.evaluate((url) => {
    window.open(url, '_blank');
  }, baseURL + '/#google-sheets');
  const editor = await popup;
  await expect(editor.getByText(/Waiting for the Google Sheets/)).toBeVisible({ timeout: 15000 });
  return editor;
}

test('only accepts a matching hello and snapshot from the approved opener, once', async ({ page, baseURL }) => {
  const editor = await openReceiver(page, baseURL!);
  await editor.evaluate(
    ({ snapshot, dialogOrigin }) => {
      const requestId = 'a'.repeat(32);
      const hello = { version: 1, type: 'inventory.hello', requestId, expiresAt: Date.now() + 30000 };
      const payload = { ...snapshot, requestId, tab: 'Untrusted tab' };
      const send = (data: unknown, origin = dialogOrigin, source = window.opener) =>
        window.dispatchEvent(new MessageEvent('message', { source, origin, data }));
      send(payload);
      send({ ...hello, version: 2 });
      send({ ...hello, expiresAt: Date.now() - 1 });
      send(hello, dialogOrigin + '.invalid');
      send(hello, dialogOrigin, window);
      send(payload);
      send(hello);
      send(payload, dialogOrigin + '.invalid');
      send(payload, dialogOrigin, window);
      send({ ...payload, requestId: 'b'.repeat(32) });
      send({ ...snapshot, requestId });
      send(payload);
    },
    { snapshot, dialogOrigin },
  );
  await expect(editor.getByText('Synthetic inventory')).toBeVisible();
  await expect(editor.getByText('Untrusted tab')).toHaveCount(0);
});

test('the receiver rejects commands and cannot be reopened by resending the snapshot', async ({ page, baseURL }) => {
  const editor = await openReceiver(page, baseURL!);
  await editor.evaluate(
    ({ snapshot, dialogOrigin }) => {
      const requestId = 'a'.repeat(32);
      for (const data of [
        { version: 1, type: 'inventory.hello', requestId, expiresAt: Date.now() + 30000 },
        { ...snapshot, requestId, printer: 'm110' },
        { ...snapshot, requestId },
      ])
        window.dispatchEvent(new MessageEvent('message', { source: window.opener, origin: dialogOrigin, data }));
    },
    { snapshot, dialogOrigin },
  );
  await expect(editor.getByText(/Invalid or oversized/)).toBeVisible();
  await expect(editor.getByText(snapshot.tab)).toHaveCount(0);
});

test('direct navigation, blocked popups and missing replies explain how to recover', async ({ page, baseURL }) => {
  await page.goto('/#google-sheets');
  await expect(page.getByText(/needs a connection/)).toBeVisible();
  await page.clock.install();
  await page.addInitScript(() => {
    window.open = () => null;
  });
  const frame = await loadDialog(page, baseURL!);
  await frame.getByRole('button', { name: 'Open preview' }).click();
  await expect(frame.getByRole('status')).toContainText('blocked');
  await frame.locator('body').evaluate(() => {
    window.open = () => window;
  });
  await frame.getByRole('button', { name: 'Open preview' }).click();
  await page.clock.fastForward(46000);
  await expect(frame.getByRole('status')).toContainText('CSV import');
});

test('the dialog retries only hello, ignores forged replies and sends the snapshot once', async ({
  page,
  context,
  baseURL,
}) => {
  const frame = await loadDialog(page, baseURL!);
  // Hold the real popup at a minimal same-origin page while the dialog retries.
  await context.route(baseURL + '/', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<script>window.messages = []; onmessage = (event) => messages.push(event.data)</script>',
    }),
  );
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Open preview' }).dblclick();
  const editor = await popup;
  await editor.waitForFunction('window.messages.length >= 2');
  expect(context.pages().length).toBe(2);
  const hello = await editor.evaluate('window.messages[0]');
  expect(hello).toEqual({
    version: 1,
    type: 'inventory.hello',
    requestId: expect.stringMatching(/^[a-f0-9]{32}$/),
    expiresAt: expect.any(Number),
  });
  const ready = { version: 1, type: 'inventory.ready', requestId: hello.requestId };
  await frame.locator('body').evaluate(
    (_, { ready, origin }) => {
      window.dispatchEvent(new MessageEvent('message', { source: window, origin, data: ready }));
    },
    { ready, origin: baseURL! },
  );
  await editor.evaluate(
    ({ ready, dialogOrigin }) => {
      window.opener.postMessage({ ...ready, requestId: 'stale' }, dialogOrigin);
      window.opener.postMessage({ ...ready, version: 0 }, dialogOrigin);
    },
    { ready, dialogOrigin },
  );
  await editor.waitForFunction('window.messages.length >= 3');
  expect(await editor.evaluate('window.messages.every(m => m.type === "inventory.hello" && !m.rows)')).toBe(true);
  await editor.evaluate(
    ({ ready, dialogOrigin }) => {
      window.opener.postMessage(ready, dialogOrigin);
      window.opener.postMessage(ready, dialogOrigin);
    },
    { ready, dialogOrigin },
  );
  await editor.waitForFunction('window.messages.some(m => m.type === "inventory.preview")');
  await expect(frame.getByRole('status')).toContainText('Waiting for receipt');
  await editor.evaluate(
    ({ ready, dialogOrigin }) => {
      window.opener.postMessage({ ...ready, type: 'inventory.received' }, dialogOrigin);
    },
    { ready, dialogOrigin },
  );
  await expect(frame.getByRole('status')).toContainText('Rows received');
  expect(await editor.evaluate('window.messages.filter(m => m.type === "inventory.preview")')).toEqual([
    { ...snapshot, requestId: hello.requestId },
  ]);
});

test('an import leaves an open editor and its autosave unchanged', async ({ page, context, baseURL }) => {
  const ordinary = await context.newPage();
  await ordinary.goto('/');
  await ordinary.getByRole('button', { name: 'Text', exact: true }).click();
  const field = ordinary.getByRole('textbox', { name: 'Text', exact: true });
  await field.fill('Existing unsaved label');
  await field.press('Tab');
  await expect(ordinary.locator('.save-state')).toHaveText('Saved', { timeout: 10000 });
  const autosaves = () =>
    ordinary.evaluate(async () => {
      const request = indexedDB.open('makersbrain-label-editor');
      return new Promise<unknown[]>((resolve) => {
        request.onsuccess = () => {
          const read = request.result.transaction('autosaves').objectStore('autosaves').getAll();
          read.onsuccess = () => {
            resolve(read.result);
            request.result.close();
          };
        };
      });
    });
  const before = await autosaves();
  expect(JSON.stringify(before)).toContain('Existing unsaved label');
  const frame = await loadDialog(page, baseURL!);
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Open preview' }).click();
  const editor = await popup;
  await expect(editor.getByText(snapshot.tab)).toBeVisible();
  await editor.locator('input[type=file]').setInputFiles(template);
  await expect(editor.locator('canvas')).toHaveCount(9);
  await editor.close();
  await expect(field).toHaveValue('Existing unsaved label');
  expect(await autosaves()).toEqual(before);
});

test('a sign-in detour can return to the import view without putting rows in the redirect', async ({
  page,
  context,
  baseURL,
}) => {
  const frame = await loadDialog(page, baseURL!);
  const login = 'https://login.example.test/';
  await context.route(baseURL + '/', (route) => route.fulfill({ status: 302, headers: { location: login } }), {
    times: 1,
  });
  await context.route(login, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<a href="${baseURL}/#google-sheets">Continue</a>`,
    }),
  );
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Open preview' }).click();
  const editor = await popup;
  await expect(editor).toHaveURL(login + '#google-sheets');
  await expect(frame.getByRole('status')).toContainText('Waiting for the editor');
  await editor.getByRole('link', { name: 'Continue' }).click();
  await expect(frame.getByRole('status')).toContainText('Rows received');
  await expect(editor.getByText('20 labels', { exact: true })).toBeVisible();
});
