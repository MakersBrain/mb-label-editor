// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BrowserContext } from '@playwright/test';

export const testToken = 'synthetic-drive-access-only';
export const input = readFileSync(
  resolve(import.meta.dirname, '../../integrations/google-sheets/example-label.json'),
  'utf8',
);
const identity = `
window.google = { accounts: { oauth2: { initTokenClient(options) {
  const install = window.allowInstall && options.scope === 'https://www.googleapis.com/auth/drive.install';
  const settings = window.allowSettings && options.scope === 'https://www.googleapis.com/auth/drive.appdata';
  if (options.include_granted_scopes !== false || (!settings && !install && options.scope !== 'https://www.googleapis.com/auth/drive.file') ||
      options.client_id !== '123456789012-demo.apps.googleusercontent.com') throw Error('Unexpected OAuth request');
  (window.driveGrants ??= []).push({scope: options.scope, hint: options.login_hint});
  return { requestAccessToken() {
    options.callback(window.denyDrive || (settings && window.denySettings) ? {error:'access_denied'} :
      { access_token:install ? 'fixture-install' : settings ? 'fixture-appdata' : '${testToken}', expires_in:3600, scope: window.grantedScope ?? options.scope });
  } };
} } } };
`;
const picker = `
window.gapi = { load(name, {callback}) {
  if (name !== 'picker') throw Error('Unexpected API');
  window.google.picker = {
    Feature: {MULTISELECT_ENABLED:'multi'},
    Action: { CANCEL:'cancel', PICKED:'picked', ERROR:'error' },
    DocsView: class {
      setIncludeFolders() { return this }
      setSelectFolderEnabled(folder) { this.folder = folder; return this }
      setMimeTypes(types) { this.types = types; return this }
    },
    PickerBuilder: class {
      enableFeature(feature) { this.multiple = feature === 'multi'; return this }
      setOAuthToken(value) { this.token = value; return this }
      setDeveloperKey(value) { this.key = value; return this }
      setLocale() { return this }
      setAppId(value) { this.id = value; return this }
      setCallback(callback) { this.cb = callback; return this }
      addView(view) { this.view = view; return this }
      build() {
        if (this.token !== '${testToken}' || this.key !== 'AIza' + 'x'.repeat(35) || this.id !== '123456789012')
          throw Error('Unexpected Picker settings');
        const id = this.view.folder ? (window.driveFolder || 'folder') : this.view.types.includes('image/png') ? 'logo'
          : this.view.types === 'application/vnd.google-apps.spreadsheet' ? 'sheet'
          : this.view.types.includes('text/csv') ? 'data' : 'label';
        return {
          setVisible: () => this.cb(window.cancelDrive ? {action:'cancel'} : {action:'picked', docs:this.multiple ? window.driveAssets.map(id=>({id})) : [{id}]}),
          dispose() {}
        };
      }
    },
  };
  callback();
} };
`;

export async function mockDrive(context: BrowserContext) {
  const mock = {
    version: 1,
    fileName: 'label.mbs.json',
    data: input,
    source: { name: 'Stock.csv', mimeType: 'text/csv', content: 'SKU,Product\n0018,Mug\n0072,Plate' },
    canEdit: true,
    logo: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="8" height="6"/></svg>',
    png: false,
    status: 200,
    scripts: 0,
    writes: [] as string[],
    requests: [] as string[],
    unsafe: false,
    hold: undefined as Promise<void> | undefined,
  };
  context.on('request', (request) => {
    if (
      request.url().includes(testToken) ||
      request.postData()?.includes(testToken) ||
      (request.headers().authorization?.includes(testToken) &&
        !request.url().startsWith('https://www.googleapis.com/') &&
        !request.url().startsWith('https://sheets.googleapis.com/v4/spreadsheets/'))
    )
      mock.unsafe = true;
  });
  await context.route(/^https:\/\/(?:accounts|apis)\.google\.com\/.*/, (route) => {
    mock.scripts++;
    const url = route.request().url();
    if (url === 'https://accounts.google.com/gsi/client')
      return route.fulfill({ contentType: 'text/javascript', body: identity });
    if (url === 'https://apis.google.com/js/api.js')
      return route.fulfill({ contentType: 'text/javascript', body: picker });
    return route.abort();
  });
  await context.route('https://www.googleapis.com/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    mock.requests.push([method, url.href, req.postData()].join(' '));
    if (req.headers().authorization !== 'Bearer ' + testToken || url.searchParams.has('key')) return route.abort();
    if (mock.status !== 200) return route.fulfill({ status: mock.status, body: 'Failure' });
    const id = method === 'POST' ? 'label' : url.pathname.split('/').pop()!;
    if (method === 'GET' && (id === 'sheet' || id === 'data')) {
      const { name, mimeType, content } =
        id === 'sheet'
          ? { name: 'Inventory', mimeType: 'application/vnd.google-apps.spreadsheet', content: '' }
          : mock.source;
      if (url.searchParams.get('alt') === 'media') return route.fulfill({ contentType: mimeType, body: content });
      return route.fulfill({ json: { id, mimeType, name, version: String(mock.version) } });
    }
    const mimeType =
      id === 'folder'
        ? 'application/vnd.google-apps.folder'
        : id === 'logo'
          ? mock.png
            ? 'image/png'
            : 'image/svg+xml'
          : 'application/json';
    if (url.searchParams.get('alt') === 'media') {
      await mock.hold;
      return route.fulfill({
        contentType: mimeType,
        body: id === 'logo' ? (mock.png ? Buffer.from(mock.logo, 'base64') : mock.logo) : mock.data,
      });
    }
    if (method !== 'GET') {
      mock.writes.push(method);
      const data = req.postData()!;
      if (method === 'POST') {
        const parts = data.split('\r\n\r\n');
        if (!parts[1].includes('"parents":["folder"]')) return route.abort();
        mock.data = parts[2].split('\r\n--')[0];
      } else mock.data = data;
      mock.version++;
    }
    return route.fulfill({
      json: {
        id,
        mimeType,
        name: id === 'logo' ? (mock.png ? 'logo.png' : 'logo.svg') : mock.fileName,
        version: String(mock.version),
        capabilities: { canEdit: mock.canEdit, canAddChildren: true },
      },
    });
  });
  return mock;
}
