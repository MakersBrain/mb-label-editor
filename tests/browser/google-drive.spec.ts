// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { mockDrive, testToken } from './mock-drive.js';

test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The fake OAuth application only runs on the local test server.');

async function fileAction(page: Page, name: string) {
  await page.getByText('File', { exact: true }).click();
  await page.getByRole('button', { name, exact: true }).click();
}
async function start(page: Page) {
  const mock = await mockDrive(page.context());
  await page.goto('/');
  await expect(page.locator('.save-state')).toBeVisible();
  expect(mock.scripts).toBe(0);
  expect(mock.requests).toEqual([]);
  await fileAction(page, 'Connecter Google Drive');
  await expect(page.locator('footer')).toContainText('Drive connecté');
  return mock;
}
const open = 'Ouvrir depuis Drive';
const save = 'Enregistrer dans Drive';
const title = (page: Page) => page.getByLabel('Document title');

const launch = (
  state: unknown = { action: 'open', ids: ['label'], userId: '12345', resourceKeys: { label: 'rk_123' } },
) => '/drive-open?state=' + encodeURIComponent(JSON.stringify(state));
const openStudio = (page: Page) => page.getByRole('button', { name: 'Open Studio file' });

test('install is optional, separate from Drive file access and keeps the linked document', async ({ page }) => {
  const mock = await start(page);
  await fileAction(page, open);
  await expect(title(page)).toHaveValue('Workshop template');
  await page.evaluate(() => Object.assign(window, { allowInstall: true }));
  await fileAction(page, 'Add Studio to Google Drive');
  await expect(page.locator('footer')).toContainText('Open with');
  const grants = await page.evaluate(() => Reflect.get(window, 'driveGrants'));
  expect(grants.map((grant: { scope: string }) => grant.scope.split('/').pop())).toEqual([
    'drive.file',
    'drive.install',
  ]);
  await fileAction(page, save);
  await expect(page.locator('footer')).toContainText('Enregistré dans Drive');
  expect(mock.writes).toEqual(['PATCH']);
});

test('Drive opens the selected Studio file once without Picker and saves to that ID only on request', async ({
  page,
}) => {
  const mock = await mockDrive(page.context());
  const requests: { url: string; key?: string }[] = [];
  page.on('request', (request) => {
    if (request.url().startsWith('https://www.googleapis.com/'))
      requests.push({ url: request.url(), key: request.headers()['x-goog-drive-resource-keys'] });
  });
  await page.goto(launch());
  await expect(openStudio(page)).toBeEnabled();
  expect(new URL(page.url()).search).toBe('');
  expect(mock.scripts).toBe(0);
  await openStudio(page).click();
  await expect(title(page)).toHaveValue('Workshop template');
  expect(mock.scripts).toBe(1);
  expect(mock.writes).toEqual([]);
  expect(await page.evaluate(() => Reflect.get(window, 'driveGrants'))).toEqual([
    { scope: 'https://www.googleapis.com/auth/drive.file', hint: '12345' },
  ]);
  await title(page).fill('Étiquette');
  await title(page).press('Enter');
  await fileAction(page, save);
  await expect(page.locator('footer')).toContainText('Enregistré dans Drive');
  expect(mock.writes).toEqual(['PATCH']);
  expect(requests.length).toBeGreaterThan(3);
  expect(
    requests.every(({ url, key }) => new URL(url).pathname.endsWith('/files/label') && key === 'label/rk_123'),
  ).toBe(true);
  expect(mock.requests.join(' ')).not.toContain('rk_123');
  await fileAction(page, 'Enregistrer une copie Drive');
  await expect.poll(() => mock.writes).toEqual(['PATCH', 'POST']);
  expect(requests.at(-1)?.key).toBeUndefined();
  await page.reload();
  await expect(page.locator('.save-state')).toBeVisible();
  await expect(openStudio(page)).toHaveCount(0);
});

test('invalid Drive launches stay local, including multiple selections and malformed resource keys', async ({
  page,
}) => {
  const mock = await mockDrive(page.context());
  for (const url of [
    '/drive-open?state=%2B',
    launch({ action: 'create' }),
    launch({ action: 'open', ids: ['a', 'b'] }),
    launch({ action: 'open', ids: ['../a'] }),
    launch({ action: 'open', ids: ['a'], resourceKeys: { a: 'bad,another/key' } }),
  ]) {
    await page.goto(url);
    await expect(page.getByRole('alert')).toContainText('single .mbs.json');
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(new URL(page.url()).pathname).toBe('/');
  }
  expect(mock.scripts).toBe(0);
  expect(mock.requests).toEqual([]);
});

test('a Drive launch validates the name and contents and warns before editing a read-only file', async ({ page }) => {
  const mock = await mockDrive(page.context());
  mock.fileName = 'settings.json';
  await page.goto(launch({ action: 'open', ids: ['label'] }));
  await openStudio(page).click();
  await expect(page.getByRole('alert')).toContainText('Choose a .mbs.json');
  expect(mock.requests.length).toBe(1);
  mock.fileName = 'Template.mbs.json';
  const previous = mock.data;
  mock.data = '{"random":true}';
  await openStudio(page).click();
  await expect(page.getByRole('alert')).toContainText('Invalid Studio document');
  mock.data = previous;
  mock.canEdit = false;
  await openStudio(page).click();
  await expect(page.locator('footer')).toContainText('Read-only file');
  await page.getByText('File', { exact: true }).click();
  await expect(page.getByRole('button', { name: save, exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Enregistrer une copie Drive', exact: true })).toBeEnabled();
  expect(mock.writes).toEqual([]);
});

test('cancelling an in-flight Studio launch preserves the recovered document', async ({ page }) => {
  const mock = await mockDrive(page.context());
  let release!: () => void;
  mock.hold = new Promise((resolve) => (release = resolve));
  await page.goto(launch());
  await expect(openStudio(page)).toBeEnabled();
  const before = await title(page).inputValue();
  await openStudio(page).click();
  await expect.poll(() => mock.requests.some((url) => url.includes('alt=media'))).toBe(true);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  release();
  await expect(title(page)).toHaveValue(before);
  expect(mock.writes).toEqual([]);
});

test('offline editor does not initiate Google requests and a denied grant leaves local editing available', async ({
  page,
}) => {
  const mock = await mockDrive(page.context());
  await page.goto('/');
  await expect(page.locator('.save-state')).toBeVisible();
  await page.context().setOffline(true);
  await title(page).fill('Local');
  await title(page).press('Enter');
  await expect(title(page)).toHaveValue('Local');
  expect(mock.scripts).toBe(0);
  await page.context().setOffline(false);
  await page.evaluate(() => {
    Object.assign(window, { denyDrive: true });
  });
  await fileAction(page, 'Connecter Google Drive');
  await expect(page.locator('footer')).toContainText('refusé');
  await expect(title(page)).toHaveValue('Local');
  expect(mock.requests).toEqual([]);
});

test('open the example, import a logo, create a canonical v5 copy, reopen and update without leaking tokens', async ({
  page,
}) => {
  const mock = await start(page);
  await fileAction(page, open);
  await expect(title(page)).toHaveValue('Workshop template');
  mock.logo =
    '<svg xmlns="http://www.w3.org/2000/svg"><g data-mb="qr" data-mb-data="a" data-mb-error-correction="H"><path d="M0 0L1 1"/></g><text>Store</text></svg>';
  await fileAction(page, 'Importer un logo Drive');
  await expect(page.locator('footer')).toContainText('Logo Drive ajouté');
  await expect(page.locator('.save-state')).toHaveText('Drive à enregistrer');
  await fileAction(page, 'Enregistrer une copie Drive');
  await expect(page.locator('footer')).toContainText('Enregistré dans Drive');
  expect(mock.writes).toEqual(['POST']);
  expect(mock.requests.some((request) => request.includes('Workshop template - copie.mbs.json'))).toBe(true);
  const data = JSON.parse(mock.data);
  expect(data.version).toBe(5);
  expect(data.resources[0].mediaType).toBe('image/svg+xml');
  expect(atob(data.resources[0].dataBase64)).toBe(mock.logo);
  expect(data.elements.at(-1)).toMatchObject({ type: 'svg', resource: data.resources[0].id });
  const copyId = data.extensions['makersbrain.editor:state'].id;
  data.extensions['vendor:cache'] = { previousRow: 'private-cache' };
  data.extensions['makersbrain.editor:state'].template.records = [
    {
      qr: '0007',
      name: 'private-123',
      ref: '0007',
      price_short: '12',
      batch: '',
    },
  ];
  mock.data = JSON.stringify(data);
  await fileAction(page, open);
  await expect(page.locator('footer')).toContainText('ouverte depuis Drive');
  await title(page).fill('Nouvelle étiquette');
  await title(page).press('Enter');
  await fileAction(page, save);
  await expect(page.locator('footer')).toContainText('Enregistré dans Drive');
  expect(mock.writes).toEqual(['POST', 'PATCH']);
  expect(JSON.parse(mock.data).name).toBe('Nouvelle étiquette');
  expect(JSON.parse(mock.data).extensions['makersbrain.editor:state'].id).toBe(copyId);
  expect(mock.data).toContain('private-123');
  expect(mock.data).toContain('private-cache');
  await fileAction(page, 'Créer un modèle Drive sans données');
  await expect(page.locator('footer')).toContainText('Modèle sans données enregistré');
  expect(mock.requests.some((request) => request.includes('Nouvelle étiquette - modèle.mbs.json'))).toBe(true);
  expect(mock.data).not.toContain('private-123');
  expect(mock.data).not.toContain('private-cache');
  expect(JSON.parse(mock.data).extensions['makersbrain.editor:state'].id).not.toBe(copyId);
  expect(JSON.parse(mock.data).resources[0]).toEqual(data.resources[0]);
  expect(JSON.parse(mock.data).extensions['makersbrain.editor:state'].template.currentRecord).toBe(0);
  await fileAction(page, 'Déconnecter Drive');
  await expect(page.locator('footer')).toContainText('Drive déconnecté');
  await expect(page.locator('.save-state')).toHaveText('Saved');
  const storage = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open('makersbrain-studio');
      req.onsuccess = () => resolve(req.result);
    });
    const data = await Promise.all(
      [...db.objectStoreNames].map(
        (store) =>
          new Promise((resolve) => {
            const req = db.transaction(store).objectStore(store).getAll();
            req.onsuccess = () => resolve(req.result);
          }),
      ),
    );
    db.close();
    const keys = await Promise.all(
      (await caches.keys()).map(async (key) =>
        (await (await caches.open(key)).keys()).map((request) => [request.url, request.headers.get('authorization')]),
      ),
    );
    return JSON.stringify([localStorage, sessionStorage, data, keys]);
  });
  expect(storage).not.toContain(testToken);
  expect(mock.unsafe).toBe(false);
});

test('cancellation, invalid files, blocked SVG and expiry preserve local edits', async ({ page }) => {
  const mock = await start(page);
  const local = await title(page).inputValue();
  await page.evaluate(() => {
    Object.assign(window, { cancelDrive: true });
  });
  await fileAction(page, open);
  await page.evaluate(() => {
    Object.assign(window, { cancelDrive: false });
  });
  expect(mock.requests).toEqual([]);
  mock.data = '{';
  await fileAction(page, open);
  await expect(page.locator('footer')).toContainText('Étiquette invalide');
  mock.logo = '<svg><script>alert(1)</script></svg>';
  await fileAction(page, 'Importer un logo Drive');
  await expect(page.locator('footer')).toContainText('Logo invalide');
  mock.status = 401;
  await fileAction(page, open);
  await expect(page.locator('footer')).toContainText('Reconnectez-vous');
  await expect(title(page)).toHaveValue(local);
  expect(mock.writes).toEqual([]);
});

test('a different OAuth scope is rejected before loading Picker', async ({ page }) => {
  const mock = await mockDrive(page.context());
  await page.goto('/');
  await page.evaluate(() => {
    Object.assign(window, { grantedScope: 'openid' });
  });
  await fileAction(page, 'Connecter Google Drive');
  await expect(page.locator('footer')).toContainText('refusé');
  expect(mock.scripts).toBe(1);
  expect(mock.requests).toEqual([]);
});

test('a PNG logo is embedded locally before an explicit first save', async ({ page }) => {
  const mock = await start(page);
  mock.png = true;
  mock.logo = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  await fileAction(page, 'Importer un logo Drive');
  await expect(page.locator('footer')).toContainText('Logo Drive ajouté');
  expect(mock.writes).toEqual([]);
  await fileAction(page, save);
  await expect(page.locator('footer')).toContainText('Enregistré dans Drive');
  expect(mock.writes).toEqual(['POST']);
  expect(JSON.parse(mock.data).resources[0]).toMatchObject({ mediaType: 'image/png', dataBase64: mock.logo });
});

test('edit capability and conflict checks preserve work until reload is confirmed', async ({ page }) => {
  const mock = await start(page);
  await fileAction(page, open);
  await expect(title(page)).toHaveValue('Workshop template');
  await title(page).fill('Édition locale');
  await title(page).press('Enter');
  mock.canEdit = false;
  await fileAction(page, save);
  await expect(page.locator('footer')).toContainText('lecture seule');
  mock.canEdit = true;
  mock.version++;
  await fileAction(page, save);
  await page.getByRole('button', { name: 'Garder les modifications locales' }).click();
  await expect(title(page)).toHaveValue('Édition locale');
  expect(mock.writes).toEqual([]);
  await fileAction(page, save);
  await page.getByRole('button', { name: 'Confirmer le rechargement' }).click();
  await expect(title(page)).toHaveValue('Workshop template');
  await page.route('https://www.googleapis.com/upload/**', (route) => route.fulfill({ status: 503 }));
  await fileAction(page, save);
  await expect(page.locator('footer')).toContainText('Échec');
  await fileAction(page, 'Enregistrer une copie Drive');
  await expect(page.locator('footer')).toContainText('Création non confirmée');
  await expect(title(page)).toHaveValue('Workshop template');
});

test('late download cannot replace a different document', async ({ page }) => {
  const mock = await start(page);
  let release!: () => void;
  mock.hold = new Promise((resolve) => {
    release = resolve;
  });
  await fileAction(page, open);
  await expect.poll(() => mock.requests.length).toBe(2);
  await fileAction(page, 'New');
  await page.getByRole('button', { name: /A4 Portrait/ }).click();
  release();
  await expect.poll(() => mock.requests.length).toBe(3);
  await expect(title(page)).toHaveValue('A4 Portrait');
  await fileAction(page, save);
  await expect(page.locator('footer')).toContainText('Enregistré dans Drive');
  expect(mock.writes).toEqual(['POST']);
});
