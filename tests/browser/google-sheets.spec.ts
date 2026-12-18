// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import jsQR from 'jsqr';
import { mockDrive, testToken } from './mock-drive.js';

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

async function loadDialog(page: Page, baseURL: string, input = snapshot) {
  const transfer = JSON.stringify({ origin: baseURL, snapshot: input })
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;');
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

test('Gestion confirms reviewed copies, sends ordered jobs and never repeats a failed write', async ({
  page,
  context,
  baseURL,
}) => {
  const frame = await loadDialog(page, baseURL!, {
    ...snapshot,
    type: 'inventory.print',
    tab: 'INVENTAIRE',
    scope: 'selection',
    rows: [snapshot.rows[0], { ...snapshot.rows[2], labelQuantity: 2 }, snapshot.rows[3]],
  });
  await context.addInitScript(() => {
    // In-memory USB device. Count transfers without a physical printer.
    const state = { writes: 0, fail: false };
    Object.assign(window, { mockPrinter: state });
    Object.defineProperty(navigator, 'usb', {
      value: {
        requestDevice: async () => ({
          open: async () => {},
          configuration: {
            interfaces: [
              {
                interfaceNumber: 0,
                alternates: [{ endpoints: [{ direction: 'out', type: 'bulk', endpointNumber: 1, packetSize: 64 }] }],
              },
            ],
          },
          claimInterface: async () => {},
          releaseInterface: async () => {},
          close: async () => {},
          transferOut: async (_endpoint: number, data: Uint8Array) => {
            state.writes++;
            if (state.fail) throw new Error('unknown reason');
            return { status: 'ok', bytesWritten: data.byteLength };
          },
        }),
      },
    });
  });
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Préparer les étiquettes' }).click();
  const editor = await popup;
  await expect(editor.getByText('3 étiquettes', { exact: true })).toBeVisible();
  await expect(editor.locator('canvas')).toHaveCount(2);
  const writes = () => editor.evaluate(() => Reflect.get(window, 'mockPrinter').writes);
  await editor.getByRole('combobox', { name: 'Connexion' }).selectOption('usb', { timeout: 3500 });
  const connect = editor.getByRole('button', { name: 'Connecter l’imprimante' });
  const send = editor.getByRole('button', { name: 'Imprimer 3 étiquettes' });
  await connect.click();
  await expect(send).toBeVisible();
  expect(await writes()).toBe(0);
  await send.click();
  await expect(editor.getByText(/Envoi terminé/)).toBeVisible({ timeout: 15000 });
  const sent = await writes();
  expect(sent).toBeGreaterThan(1);
  await editor.evaluate(() => (Reflect.get(window, 'mockPrinter').fail = true));
  await connect.click();
  await send.click();
  await expect(editor.getByText(/Arrêt à la ligne 6/)).toBeVisible();
  expect(await writes()).toBe(sent + 1);
  await expect(editor.getByText('Ligne 7 · 1 ex. · non envoyée')).toBeVisible();
  expect((await storedLayouts(editor)).data).not.toMatch(/Tasse|Café|INVENTAIRE/);
});

test('Gestion Bluetooth holds the print lock and cancellation leaves later rows unsent', async ({
  page,
  context,
  baseURL,
}) => {
  const frame = await loadDialog(page, baseURL!, {
    ...snapshot,
    type: 'inventory.requested',
    tab: 'INVENTAIRE',
    rows: snapshot.rows.slice(2, 4),
  });
  await context.addInitScript(() => {
    const state = { writes: 0, max: 0 };
    Object.assign(window, { mockPrinter: state });
    const channel = Object.assign(new EventTarget(), {
      async startNotifications() {
        return channel;
      },
      async writeValueWithoutResponse(data: ArrayBuffer) {
        state.writes++;
        state.max = Math.max(state.max, data.byteLength);
        await new Promise((resolve) => setTimeout(resolve, 80));
      },
    });
    const server = { getPrimaryService: async () => ({ getCharacteristic: async () => channel }) };
    const gatt = { connected: true, connect: async () => server, disconnect() {} };
    Object.defineProperty(navigator, 'bluetooth', { value: { requestDevice: async () => ({ gatt }) } });
  });
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Préparer les étiquettes' }).click();
  const editor = await popup;
  await expect(editor.locator('canvas')).toHaveCount(2);
  await expect(editor.getByLabel('Quantité à utiliser')).toBeDisabled();
  await editor.getByRole('button', { name: 'Connecter l’imprimante' }).click();
  const stats = () => editor.evaluate(() => Reflect.get(window, 'mockPrinter'));
  expect((await stats()).writes).toBe(0);
  await editor.getByRole('button', { name: 'Imprimer 2 étiquettes' }).click();
  await expect.poll(async () => (await stats()).writes).toBeGreaterThan(0);
  expect(
    await editor.evaluate(() =>
      navigator.locks.request('makersbrain.device-output.v1', { ifAvailable: true }, (lock) => !!lock),
    ),
  ).toBe(false);
  await editor.getByRole('button', { name: 'Annuler l’envoi' }).click();
  await expect(editor.getByText('Ligne 6 · 1 ex. · à vérifier')).toBeVisible();
  await expect(editor.getByText('Ligne 7 · 1 ex. · non envoyée')).toBeVisible();
  expect((await stats()).max).toBeLessThanOrEqual(20);
});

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
  await expect(frame.locator('#scope')).toContainText('y compris les lignes masquées et filtrées');
  await expect(frame.locator('img')).toHaveCount(0);
  const popup = context.waitForEvent('page');
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  const editor = await popup;
  await expect(editor).toHaveURL(baseURL + '/#google-sheets');
  await expect(frame.getByRole('status')).toContainText('Lignes reçues', { timeout: 15000 });
  await expect(frame.getByRole('button', { name: 'Ouvrir l’aperçu' })).toBeDisabled();
  await expect(editor.getByText('20 étiquettes', { exact: true })).toBeVisible();
  await expect(editor.getByText(snapshot.rows[1].name)).toBeVisible();
  await expect(editor.locator('img')).toHaveCount(0);
  await expect(editor.getByText(/Quantités différentes/)).toContainText('En stock 5');
  await expect(editor.getByRole('button', { name: /print|connect|imprimer|connexion/i })).toHaveCount(0);
  await editor.locator('input[type=file]').setInputFiles(template);
  await expect(editor.locator('canvas')).toHaveCount(9, { timeout: 15000 });
  expect(await decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0007');
  await editor.getByRole('button', { name: 'Enregistrer dans la bibliothèque' }).click();
  await expect(editor.getByText(/Modèle enregistré/)).toBeVisible();
  await editor.getByLabel('Lot').fill('TEST-BATCH');
  await expect.poll(() => decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0007/TEST-BATCH');
  await editor.getByLabel('Quantité à utiliser').selectOption('labelQuantity');
  await expect(editor.getByText('15 étiquettes', { exact: true })).toBeVisible();
  await expect(editor.locator('canvas')).toHaveCount(8);
  await editor.setViewportSize({ width: 360, height: 800 });
  expect(await editor.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await expect(editor.getByText('Ignoré', { exact: true })).toBeVisible();
  expect(await decodeFirst(editor)).toBe('https://instagram.com/c_marteau_ceramics/#0008/TEST-BATCH');
  const templates = editor.getByRole('combobox', { name: 'Modèle' });
  await templates.selectOption('');
  await expect(editor.locator('canvas')).toHaveCount(0);
  await templates.selectOption({ label: 'Workshop template' });
  await expect(editor.locator('canvas')).toHaveCount(8);

  const storage = await storedLayouts(editor);
  expect(storage.count).toBe(1);
  expect(storage.data).toContain('{{qr}}');
  expect(storage.data).not.toMatch(/Tasse|Café|TEST-BATCH|Synthetic inventory/);
  expect(writes).toEqual([]);
  await editor.getByRole('button', { name: 'Fermer l’aperçu' }).click();
  await expect(editor.getByText(/Aperçu fermé/)).toBeVisible();
  await expect(editor.locator('canvas')).toHaveCount(0);
});

async function storedLayouts(editor: Page) {
  return editor.evaluate(async () => {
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
}

async function preview(page: Page, baseURL: string) {
  const frame = await loadDialog(page, baseURL);
  const popup = page.context().waitForEvent('page');
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  const review = await popup;
  await expect(review.getByText('20 étiquettes', { exact: true })).toBeVisible();
  return review;
}

test('with no Drive configuration the editor and Sheets work without Google libraries', async ({ page, context }) => {
  const { createServer } = await import('vite');
  const server = await createServer({
    root: resolve(import.meta.dirname, '../../apps/pwa'),
    mode: 'test',
    envFile: false,
    cacheDir: '../../node_modules/.vite/without-drive',
    server: { host: '127.0.0.1', port: 0 },
    define: { 'import.meta.env.VITE_GOOGLE_SHEETS_ORIGINS': JSON.stringify(dialogOrigin) },
  });
  try {
    await server.listen();
    const url = server.resolvedUrls!.local[0].replace(/\/$/, '');
    const mock = await mockDrive(context);
    await page.goto(url);
    await expect(page.locator('.save-state')).toBeVisible();
    await page.getByText('File', { exact: true }).click();
    await expect(page.getByText('Connecter Google Drive')).toHaveCount(0);
    const review = await preview(page, url);
    await expect(review.getByText('Ouvrir un modèle Drive')).toHaveCount(0);
    await review.locator('input[type=file]').setInputFiles(template);
    await expect(review.locator('canvas')).toHaveCount(9);
    expect(mock.scripts).toBe(0);
    expect(mock.requests).toEqual([]);
  } finally {
    await server.close();
  }
});

test('a Drive layout populates only the isolated review and the library keeps no records', async ({
  page,
  context,
  baseURL,
}) => {
  const mock = await mockDrive(context);
  const review = await preview(page, baseURL!);
  expect(mock.scripts).toBe(0);
  const v4 = JSON.parse(
    readFileSync(resolve(import.meta.dirname, '../fixtures/product-label-v4.mb-label.json'), 'utf8'),
  );
  v4.extensions['makersbrain.editor:state'] = {
    id: 'remote-template-id',
    template: { fields: ['name'], records: [{ name: 'Private row' }, { name: 'Second row' }], currentRecord: 1 },
  };
  mock.data = JSON.stringify(v4);
  await review.getByRole('button', { name: 'Ouvrir un modèle Drive' }).click();
  await expect(review.locator('canvas')).toHaveCount(9);
  expect(await decodeFirst(review)).toBe('https://instagram.com/c_marteau_ceramics/#0007');
  await expect(review.getByText('30,50 €').first()).toBeVisible();
  await review.getByLabel('Lot').fill('DRIVE-BATCH');
  await review.getByLabel('Quantité à utiliser').selectOption('labelQuantity');
  await expect(review.getByText('15 étiquettes', { exact: true })).toBeVisible();
  await expect(review.locator('canvas')).toHaveCount(8);
  await expect.poll(() => decodeFirst(review)).toBe('https://instagram.com/c_marteau_ceramics/#0008/DRIVE-BATCH');
  await review.getByRole('button', { name: 'Enregistrer dans la bibliothèque' }).click();
  await expect(review.getByText(/Modèle enregistré/)).toBeVisible();
  const storage = await storedLayouts(review);
  expect(storage.count).toBe(1);
  expect(storage.data).not.toMatch(
    /Tasse|Café|DRIVE-BATCH|Synthetic inventory|remote-template-id|Private row|Second row/,
  );
  expect(storage.data).toContain('"currentRecord":0');
  expect(storage.data).toContain('"records":[]');
  expect(storage.data).not.toContain(testToken);
  expect(mock.requests).toHaveLength(3);
  expect(mock.requests.join(' ')).not.toMatch(/Tasse|Café|DRIVE-BATCH|Synthetic inventory/);
  expect(mock.unsafe).toBe(false);
  expect(mock.writes).toEqual([]);
});

test('Drive denial, cancellation, expiry, incompatible stock and oversized imports keep the previous review', async ({
  page,
  context,
  baseURL,
}) => {
  const mock = await mockDrive(context);
  const review = await preview(page, baseURL!);
  await review.locator('input[type=file]').setInputFiles(template);
  await expect(review.locator('canvas')).toHaveCount(9);
  const drive = review.getByRole('button', { name: 'Ouvrir un modèle Drive' });
  await review.evaluate(() => {
    Object.assign(window, { denyDrive: true });
  });
  await drive.click();
  await expect(review.getByText(/Accès à Drive refusé/)).toBeVisible();
  await review.evaluate(() => {
    Object.assign(window, { denyDrive: false, cancelDrive: true });
  });
  await drive.click();
  await expect(review.getByText(/Sélection annulée/)).toBeVisible();
  await review.evaluate(() => {
    Object.assign(window, { cancelDrive: false });
  });
  mock.status = 401;
  await drive.click();
  await expect(review.getByText(/Reconnectez-vous/)).toBeVisible();
  mock.status = 200;
  mock.data = JSON.stringify({ ...JSON.parse(mock.data), widthMm: 40 });
  await drive.click();
  await expect(review.getByText(/modèle rectangulaire/)).toBeVisible();
  mock.data = 'X'.repeat(8 * 1024 * 1024 + 1);
  await drive.click();
  await expect(review.getByText(/fichier plus petit/)).toBeVisible();
  await expect(review.locator('canvas')).toHaveCount(9);
  expect(mock.writes).toEqual([]);
});

test('a later local selection and discard invalidate pending Drive downloads', async ({ page, context, baseURL }) => {
  const mock = await mockDrive(context);
  const review = await preview(page, baseURL!);
  let release!: () => void;
  mock.hold = new Promise((resolve) => {
    release = resolve;
  });
  const drive = review.getByRole('button', { name: 'Ouvrir un modèle Drive' });
  await drive.click();
  await expect.poll(() => mock.requests.length).toBe(2);
  await review.locator('input[type=file]').setInputFiles({
    ...template,
    buffer: Buffer.from(JSON.stringify({ ...JSON.parse(mock.data), name: 'Modèle local' })),
  });
  release();
  await expect(review.locator('canvas')).toHaveCount(9);
  await expect(review.locator('option:checked').first()).toContainText('Modèle local');
  mock.hold = new Promise((resolve) => {
    release = resolve;
  });
  await drive.click();
  await expect.poll(() => mock.requests.length).toBe(4);
  await review.getByRole('button', { name: 'Fermer l’aperçu' }).click();
  release();
  await expect(review.getByText(/Aperçu fermé/)).toBeVisible();
  await expect(review.locator('canvas')).toHaveCount(0);
  expect((await storedLayouts(review)).count).toBe(0);
});

test('closing the popup stops the dialog before sharing', async ({ page, baseURL }) => {
  const frame = await loadDialog(page, baseURL!);
  await frame.locator('body').evaluate(() => {
    window.open = () => ({ closed: true }) as Window;
  });
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  await expect(frame.getByRole('status')).toContainText('n’a pas confirmé');
});

async function openReceiver(page: Page, baseURL: string) {
  await page.route(dialogOrigin + '/', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Dialog</p>' }));
  await page.goto(dialogOrigin);
  const popup = page.waitForEvent('popup');
  await page.evaluate((url) => {
    window.open(url, '_blank');
  }, baseURL + '/#google-sheets');
  const editor = await popup;
  await expect(editor.getByText(/En attente de Google Sheets/)).toBeVisible({ timeout: 15000 });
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
  await expect(editor.getByText(/invalides ou trop volumineuses/)).toBeVisible();
  await expect(editor.getByText(snapshot.tab)).toHaveCount(0);
});

test('direct navigation, blocked popups and missing replies explain how to recover', async ({ page, baseURL }) => {
  await page.goto('/#google-sheets');
  await expect(page.getByText(/depuis la boîte de dialogue/)).toBeVisible();
  await page.clock.install();
  await page.addInitScript(() => {
    window.open = () => null;
  });
  const frame = await loadDialog(page, baseURL!);
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  await expect(frame.getByRole('status')).toContainText('bloquée');
  await frame.locator('body').evaluate(() => {
    window.open = () => window;
  });
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  await page.clock.fastForward(46000);
  await expect(frame.getByRole('status')).toContainText('import CSV');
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
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).dblclick();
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
  await expect(frame.getByRole('status')).toContainText('En attente de confirmation');
  await editor.evaluate(
    ({ ready, dialogOrigin }) => {
      window.opener.postMessage({ ...ready, type: 'inventory.received' }, dialogOrigin);
    },
    { ready, dialogOrigin },
  );
  await expect(frame.getByRole('status')).toContainText('Lignes reçues');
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
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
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
  await frame.getByRole('button', { name: 'Ouvrir l’aperçu' }).click();
  const editor = await popup;
  await expect(editor).toHaveURL(login + '#google-sheets');
  await expect(frame.getByRole('status')).toContainText('En attente de l’éditeur');
  await editor.getByRole('link', { name: 'Continue' }).click();
  await expect(frame.getByRole('status')).toContainText('Lignes reçues');
  await expect(editor.getByText('20 étiquettes', { exact: true })).toBeVisible();
});
