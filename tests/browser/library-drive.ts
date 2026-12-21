// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import type { BrowserContext } from '@playwright/test';
import { mockDrive, testToken } from './mock-drive.js';
import type { StorageFile } from '../../apps/pwa/src/integrations/google-drive/storage.js';

const folderType = 'application/vnd.google-apps.folder';
export function libraryStore() {
  const files = new Map<string, StorageFile>();
  const contents = new Map<string, Buffer>();
  function add(
    id: string,
    name: string,
    parent: string,
    props: Record<string, string> = {},
    mimeType = folderType,
    data?: Buffer,
  ) {
    const file = {
      id,
      name,
      parents: [parent],
      appProperties: props,
      mimeType,
      version: '1',
      ownedByMe: true,
      shared: false,
      modifiedTime: new Date().toISOString(),
      capabilities: { canAddChildren: true, canEdit: true, canDownload: true },
      ...(data ? { size: String(data.length), sha256Checksum: createHash('sha256').update(data).digest('hex') } : {}),
    };
    files.set(id, file);
    if (data) contents.set(id, data);
    return file;
  }
  add('home', 'My Drive', '');
  add('folder', 'Workshop', 'home');
  add('other', 'Workshop', 'home');
  add('child', 'Artwork', 'folder');
  let seq = 0;
  return {
    files,
    contents,
    add,
    writes: [] as string[],
    calls: [] as string[],
    unauthorized: new Set<string>(),
    next: () => 'item-' + ++seq,
    lost: false,
    forbidden: false,
    quota: false,
    failParent: '',
    corrupt: false,
    denyDelete: false,
    account: 'account-one',
    settingsAccount: 'account-one',
  };
}
export async function libraryDrive(context: BrowserContext, store = libraryStore()) {
  await mockDrive(context);
  await context.addInitScript(() => Object.assign(window, { allowSettings: true }));
  await context.route('https://www.googleapis.com/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const auth = req.headers().authorization;
    const settings = auth === 'Bearer fixture-appdata';
    if (!settings && auth !== 'Bearer ' + testToken) return route.abort();
    const id = url.pathname.split('/').pop()!;
    const param = url.searchParams;
    store.calls.push(method + ' ' + id);
    if (store.forbidden) return route.fulfill({ status: 401 });
    if (id === 'about') {
      const account = settings ? store.settingsAccount : store.account;
      return route.fulfill({ json: { user: { permissionId: account, emailAddress: account + '@example.test' } } });
    }
    const space = settings ? 'appDataFolder' : 'drive';
    if (id === 'generateIds') {
      if (param.get('space') !== space) return route.abort();
      return route.fulfill({ json: { ids: [store.next()] } });
    }
    if (id === 'files' && method === 'GET') {
      if (param.get('spaces') !== space) return route.abort();
      const q = param.get('q')!;
      const parent = q.match(/'([^']+)' in parents/)?.[1];
      const files = [...store.files.values()].filter((file) => {
        if (file.trashed || store.unauthorized.has(file.id) || settings !== file.parents?.includes('appDataFolder'))
          return false;
        if (parent) return file.parents?.includes(parent);
        return settings ? file.appProperties?.mbKind === 'settings' : file.appProperties?.mbRole;
      });
      return route.fulfill({ json: { files } });
    }
    if (id === 'files' && method === 'POST') {
      if (store.quota)
        return route.fulfill({ status: 403, json: { error: { errors: [{ reason: 'storageQuotaExceeded' }] } } });
      let data: Buffer | undefined;
      let header;
      if (param.get('uploadType') === 'multipart') {
        const boundary = req.headers()['content-type'].split('boundary=')[1];
        const raw = req.postDataBuffer()!;
        const text = raw.toString('latin1');
        const parts = text.split('\r\n\r\n');
        header = JSON.parse(Buffer.from(parts[1].split('\r\n--')[0], 'latin1').toString());
        const start = text.indexOf('\r\n\r\n', text.indexOf('\r\n\r\n') + 4) + 4;
        data = raw.subarray(start, text.lastIndexOf('\r\n--' + boundary));
      } else header = req.postDataJSON();
      if (settings !== (header.parents[0] === 'appDataFolder')) return route.abort();
      if (header.parents[0] === store.failParent) return route.fulfill({ status: 403 });
      if (store.files.has(header.id)) return route.fulfill({ status: 409 });
      store.writes.push(method + ' ' + header.parents[0]);
      const file = store.add(header.id, header.name, header.parents[0], header.appProperties, header.mimeType, data);
      if (store.lost) {
        store.lost = false;
        return route.abort();
      }
      return route.fulfill({ json: file });
    }
    const file = store.files.get(id === 'root' ? 'home' : id);
    if (!file || store.unauthorized.has(file.id) || settings !== file.parents?.includes('appDataFolder'))
      return route.fulfill({ status: 404 });
    if (method === 'PATCH') {
      store.writes.push(method + ' ' + file.id);
      Object.assign(file.appProperties!, req.postDataJSON().appProperties);
      file.version = String(Number(file.version) + 1);
    }
    if (method === 'DELETE') {
      if (!settings || store.denyDelete) return route.fulfill({ status: 403 });
      store.writes.push(method + ' ' + file.id);
      store.files.delete(file.id);
      return route.fulfill({ status: 204 });
    }
    if (param.get('alt') === 'media')
      return route.fulfill({ contentType: file.mimeType, body: store.corrupt ? 'broken' : store.contents.get(id)! });
    return route.fulfill({ json: file });
  });
  return store;
}
