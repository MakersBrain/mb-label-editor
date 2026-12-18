// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { addon, addonBundle } from './google-sheets-addon.mjs';
import { digest, projects } from './google-sheets-api.mjs';

const origin = 'https://labels.dev1.makersbrain.net';
const expected = addonBundle('dev');
const target = digest(expected);
const external = ['--script-id', 'example'];
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'mb-addon-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const messages = [];
  const project = { title: 'MakersBrain Labels (dev)', scriptId: 'example' };
  const remote = { files: [{ type: 'JSON', name: 'appsscript', source: '{}' }], versions: [] };
  const request = async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (url === 'https://oauth2.googleapis.com/token') {
      assert.equal(options.body.get('refresh_token'), 'example-refresh');
      return Response.json({ access_token: 'example-token' });
    }
    assert.equal(options.headers.authorization, 'Bearer example-token');
    assert.ok(url.startsWith(projects));
    const route = options.method + ' ' + url.slice(projects.length);
    calls.push(route);
    const body = options.body && JSON.parse(options.body);
    switch (route) {
      case 'POST ':
        assert.deepEqual(body, { title: project.title });
        if (remote.forbidden) return new Response('private response', { status: 403 });
        if (remote.lost) throw new Error('Dropped response');
        return Response.json(project);
      case 'GET /example':
        return Response.json(project);
      case 'GET /example/content':
        return Response.json({ scriptId: 'example', files: remote.files });
      case 'PUT /example/content':
        remote.files = body.files.reverse();
        if (remote.lostUpload) throw new Error('Lost upload');
        if (remote.corrupt) remote.files.pop();
        return Response.json({});
      case 'GET /example/versions':
        return Response.json({ nextPageToken: 'next/1' });
      case 'GET /example/versions?pageToken=next%2F1':
        return Response.json({ versions: remote.versions });
      case 'POST /example/versions':
        remote.versions.push({ ...body, versionNumber: 7 });
        if (remote.lostVersion) throw new Error('Lost version');
        return Response.json(remote.versions[0]);
      case 'GET /example/content?versionNumber=7':
        return Response.json({ scriptId: 'example', files: remote.corrupt ? [] : remote.files });
      default:
        assert.fail(route);
    }
  };
  const options = {
    dir,
    out: dir,
    request,
    log: (msg) => messages.push(msg),
    auth: (_dir, scope) => {
      assert.equal(scope, 'https://www.googleapis.com/auth/script.projects');
      return 'example-token';
    },
    adc: undefined,
  };
  return {
    dir,
    project,
    remote,
    calls,
    messages,
    options,
    run: (...args) => addon(['--env', 'dev', ...args], options),
  };
}

test('offline packages set per-environment defaults and ship only current-document code', async (t) => {
  const { dir, calls, run, options } = fixture(t);
  options.auth = () => assert.fail('offline command authenticated');
  await run();
  assert.deepEqual(readdirSync(dir), []);
  await run('--build');
  const bytes = () => readFileSync(join(dir, 'dev.json'), 'utf8');
  const first = bytes();
  await run('--build');
  assert.equal(first, bytes());
  const { files } = JSON.parse(first);
  assert.deepEqual(
    files.map((f) => f.name),
    ['Code', 'Columns', 'Dialog', 'Settings', 'appsscript'],
  );
  assert.deepEqual(
    JSON.parse(files.find((f) => f.name === 'appsscript').source).oauthScopes,
    ['spreadsheets.currentonly', 'script.container.ui'].map((s) => 'https://www.googleapis.com/auth/' + s),
  );
  assert.equal(runInNewContext(files[0].source + '\npilotEditorOrigin'), origin);
  assert.doesNotMatch(first, /GESTION|createMenu\(|example-token/);
  assert.equal(new Set(['dev', 'staging', 'prod'].map((env) => digest(addonBundle(env)))).size, 3);
  assert.throws(() => addonBundle('../invalid'));
  await assert.rejects(run('--apply', '--check'));
  await assert.rejects(run('--apply', ...external));
  assert.deepEqual(calls, []);
});

test('provisions once, detects drift, and confirms immutable version bytes even after a lost response', async (t) => {
  const { run, dir, remote, calls, project, messages } = fixture(t);
  await run('--create');
  const state = readFileSync(join(dir, 'dev/project.json'), 'utf8');
  assert.deepEqual(JSON.parse(state), { digest: target, scriptId: 'example' });
  await assert.rejects(run('--create'), /Already/);
  calls.length = 0;
  await run('--apply');
  await run('--check');
  project.parentId = 'book';
  await assert.rejects(run('--apply'), /standalone/);
  delete project.parentId;
  project.title = 'MakersBrain Labels';
  await assert.rejects(run('--apply'), /standalone/);
  project.title = 'MakersBrain Labels (dev)';
  remote.files.push({ name: 'Other', type: 'SERVER_JS', source: 'manual changes' });
  await assert.rejects(run('--apply'), /Refusing/);
  await assert.rejects(run('--check'), /differs/);
  await assert.rejects(run('--version'), /differs/);
  assert.ok(calls.every((call) => call.startsWith('GET')));
  remote.files.pop();
  remote.lostVersion = true;
  await assert.rejects(run('--version'), /Lost version/);
  assert.equal(await run('--version'), 7);
  assert.equal(remote.versions.length, 1);
  remote.corrupt = true;
  await assert.rejects(run('--version'), /Do not promote/);
  assert.doesNotMatch(state + messages.join(' '), /example-token/);
});

test('protected runner checks previous digest, exact project and upload without local state', async (t) => {
  const { run, remote, dir, options, calls } = fixture(t);
  options.auth = () => assert.fail('unexpected local auth');
  options.adc = JSON.stringify({
    type: 'authorized_user',
    client_id: 'client',
    client_secret: 'secret',
    refresh_token: 'example-refresh',
    token_uri: 'https://invalid.test',
  });
  remote.files = addonBundle('dev');
  remote.files[0].source += '// old';
  const deploy = ['--apply', ...external, '--previous', digest(remote.files)];
  await assert.rejects(run('--apply', ...external, '--previous', target), /Refusing/);
  remote.corrupt = true;
  await assert.rejects(run(...deploy), /did not match/);
  remote.corrupt = false;
  remote.files = addonBundle('dev');
  remote.files[0].source += '// old';
  await run(...deploy);
  assert.equal(digest(remote.files), target);
  await run('--check', ...external);
  assert.equal(await run('--version', ...external), 7);
  assert.equal(calls.filter((s) => s.startsWith('PUT')).length, 2);
  assert.deepEqual(readdirSync(dir), []);
});

test('uncertain project creation requires reconciliation, while a lost upload can be read back', async (t) => {
  const { run, remote, calls } = fixture(t);
  remote.forbidden = true;
  await assert.rejects(run('--create'), /HTTP 403/);
  remote.forbidden = false;
  remote.lost = true;
  await assert.rejects(run('--create'), /Dropped response/);
  calls.length = 0;
  await assert.rejects(run('--create'), /Unconfirmed/);
  assert.deepEqual(calls, []);
  const second = fixture(t);
  second.remote.lostUpload = true;
  await assert.rejects(second.run('--create'), /Lost upload/);
  second.calls.length = 0;
  await second.run('--apply');
  assert.ok(second.calls.every((call) => call.startsWith('GET')));
});

test('before activation the menu only reads Google locale, then respects each user’s language', () => {
  let locale = 'fr_CA';
  const items = [];
  const ui = {
    createAddonMenu() {
      items.length = 0;
      return this;
    },
    addItem(text) {
      items.push(text);
      return this;
    },
    addSeparator() {
      return this;
    },
    addToUi() {},
  };
  const context = {
    SpreadsheetApp: { getUi: () => ui },
    Session: { getActiveUserLocale: () => locale },
    ScriptApp: { AuthMode: { NONE: 'none' } },
  };
  runInNewContext(expected[0].source, context);
  context.onOpen({ authMode: 'none' });
  assert.equal(items[1], 'Imprimer la sélection');
  assert.equal(items.at(-1), 'Paramètres');
  locale = 'de-DE';
  context.onOpen({ authMode: 'none' });
  assert.equal(items[1], 'Print selection');
  assert.equal(items.at(-1), 'Settings');
  const firstUser = new Map();
  let user = firstUser;
  context.PropertiesService = {
    getUserProperties: () => ({
      getProperty: (key) => user.get(key),
      setProperty: (key, value) => user.set(key, value),
      deleteProperty: (key) => user.delete(key),
    }),
  };
  assert.equal(context.saveSettings({ preference: 'fr' }), true);
  assert.equal(items[1], 'Imprimer la sélection');
  assert.equal(context.saveSettings({ preference: 'invalid', origin: 'https://other.example.org' }), false);
  assert.equal(context.editorOrigin_(), origin);
  assert.equal(context.languageSettings_().language, 'fr');
  user = new Map();
  context.onOpen({ authMode: 'limited' });
  assert.equal(items[1], 'Print selection');
  user = firstUser;
  assert.equal(context.saveSettings({ preference: 'auto' }), true);
  assert.equal(items.at(-1), 'Settings');
  assert.equal(firstUser.size, 0);
  locale = 'fr-FR';
  assert.equal(context.languageSettings_().language, 'fr');
  assert.equal(context.saveSettings({ preference: 'en' }), true);
  assert.match(context.capture_({ getLastRow: () => 1 }, 'selection', [], 'preview', {}, 'en').error, /No data rows/);
});

test('standalone menu maps unique headers per tab and captures only confirmed fields with correct intent', () => {
  const data = [
    ['Prix', 'Produit', 'Copies', 'Réf', 'Note'],
    [9, 'Tasse', 2, '0007', 'private'],
    [3, 'Bol', 0, '0008', 'private'],
  ];
  const fields = { name: 'Produit', sku: 'Réf', salesPrice: 'Prix', labelQuantity: 'Copies' };
  const sheet = {
    getName: () => 'Boutique',
    getSheetId: () => 42,
    getLastColumn: () => 5,
    getLastRow: () => 3,
    getRange(first, col, count, width) {
      const read = () => data.slice(first - 1, first - 1 + count).map((row) => row.slice(col - 1, col - 1 + width));
      return { getValues: read, getDisplayValues: () => read().map((row) => row.map(String)) };
    },
  };
  const properties = new Map();
  let tab,
    transfer,
    settings,
    title,
    bookId = 'shop';
  const actions = [];
  let firstItem;
  const ui = {
    createAddonMenu() {
      firstItem = undefined;
      return this;
    },
    addItem(text, fn) {
      firstItem ??= text;
      actions.push(fn);
      return this;
    },
    addSeparator() {
      return this;
    },
    addToUi() {},
    showSidebar(sidebar) {
      tab = JSON.parse(sidebar.settings);
    },
    showModalDialog(dialog, heading) {
      title = heading;
      if (dialog.name === 'Settings') settings = JSON.parse(dialog.settings);
      else transfer = JSON.parse(dialog.transfer);
    },
  };
  const app = { getUi: () => ui };
  const context = {
    SpreadsheetApp: app,
    Session: { getActiveUserLocale: () => 'en-US' },
    ScriptApp: { AuthMode: { NONE: 'none' } },
    PropertiesService: {
      getUserProperties: () => ({
        getProperty: (key) => properties.get(key),
        getProperties: () => Object.fromEntries(properties),
        setProperties: (values) => Object.entries(values).forEach(([k, v]) => properties.set(k, v)),
        setProperty: (key, value) => properties.set(key, value),
        deleteProperty: (key) => properties.delete(key),
      }),
    },
    Utilities: { newBlob: (s) => ({ getBytes: () => Buffer.from(s) }) },
    HtmlService: {
      createTemplateFromFile: (name) => ({
        name,
        evaluate() {
          return this;
        },
        setTitle() {
          return this;
        },
        setWidth() {
          return this;
        },
        setHeight() {
          return this;
        },
      }),
    },
  };
  runInNewContext(expected[0].source, context);
  context.onInstall({});
  assert.deepEqual(actions, [
    'configureColumns',
    'printSelection',
    'printRequested',
    'previewSelection',
    'previewSheet',
    'showSettings',
  ]);
  // Settings must open even with no sheet data or active spreadsheet.
  context.showSettings();
  assert.equal(title, 'MakersBrain Labels · Settings');
  assert.deepEqual(settings, { preference: 'auto', googleLanguage: 'en', origin, defaultOrigin: origin });
  app.getActiveSpreadsheet = () => ({
    getId: () => bookId,
    getActiveSheet: () => sheet,
    getSelection: () => ({
      getActiveSheet: () => sheet,
      getActiveRangeList: () => ({ getRanges: () => [{ getRow: () => 2, getLastRow: () => 2 }] }),
    }),
  });
  context.printSelection();
  assert.equal(transfer, undefined);
  assert.equal(tab.tab, 'Boutique');
  assert.equal(tab.language, 'en');
  assert.deepEqual(Object.keys(tab).sort(), [
    'active',
    'fields',
    'hasPreset',
    'headers',
    'key',
    'language',
    'mappings',
    'needsQuantity',
    'origin',
    'tab',
  ]);
  assert.equal(context.saveColumns('different', fields, origin), false);
  assert.equal(context.saveColumns(tab.key, { ...fields, sku: 'Produit' }, origin), false);
  assert.equal(context.saveColumns(tab.key, { ...fields, note: 'Note' }, origin), false);
  assert.equal(context.saveColumns(tab.key, fields, origin), true);
  context.printSelection();
  assert.equal(transfer.origin, origin);
  assert.equal(transfer.language, 'en');
  assert.deepEqual(transfer.snapshot, {
    version: 1,
    type: 'labels.print',
    scope: 'selection',
    tab: 'Boutique',
    rows: [{ row: 2, name: 'Tasse', sku: '0007', salesPrice: 9, labelQuantity: 2, quantityOnHand: null }],
  });
  assert.equal(context.saveSettings({ origin: 'https://Custom.Example.org:443/' }), true);
  assert.equal(context.editorOrigin_(), 'https://custom.example.org');
  const custom = 'https://custom.example.org:8443';
  assert.equal(context.saveSettings({ origin: custom }), true);
  for (const invalid of [
    'http://example.org',
    'https://bad@host.test',
    custom + '/wrong',
    custom + '?query',
    custom + '#hash',
    'https://bad..test',
    'https://bad.test:65536',
    'https://bad.test:0',
    'https://*.test',
    '',
    null,
  ]) {
    assert.equal(context.saveSettings({ origin: invalid, preference: 'fr' }), false);
    assert.equal(context.languageSettings_().language, 'en');
    assert.equal(context.editorOrigin_(), custom);
  }
  context.saveSettings({ preference: 'fr' });
  context.onOpen({ authMode: 'none' });
  assert.equal(firstItem, 'Configure columns');
  context.printRequested();
  assert.equal(firstItem, 'Configurer les colonnes');
  assert.equal(transfer.origin, custom);
  assert.equal(transfer.language, 'fr');
  assert.equal(transfer.snapshot.type, 'labels.requested');
  assert.equal(transfer.snapshot.rows.length, 1);
  context.previewSheet();
  assert.equal(transfer.snapshot.type, 'labels.preview');
  assert.equal(transfer.snapshot.rows.length, 2);
  transfer = undefined;
  bookId = 'different';
  context.onOpen({ authMode: 'none' });
  context.printSelection();
  assert.equal(firstItem, 'Configurer les colonnes');
  assert.equal(transfer, undefined);
  assert.equal(tab.language, 'fr');
  context.showSettings();
  assert.equal(title, 'MakersBrain Labels · Paramètres');
  assert.deepEqual(settings, { preference: 'fr', googleLanguage: 'en', origin: custom, defaultOrigin: origin });
  assert.equal(context.saveSettings({ origin }), true);
  assert.equal(properties.has('labels.editorOrigin.v1'), false);
  bookId = 'shop';
  context.previewSelection();
  assert.equal(transfer.origin, origin);
  assert.equal(transfer.language, 'fr');
  transfer = undefined;
  properties.set('labels.editorOrigin.v1', 'invalid');
  settings = undefined;
  context.printSelection();
  assert.equal(transfer, undefined);
  assert.equal(settings.origin, '');
  assert.equal(context.saveSettings({ origin, preference: 'auto' }), true);
  assert.equal(properties.size, 1);
  assert.equal(context.languageSettings_().preference, 'auto');
  context.configureColumns();
  const template = { source: 'drive', id: 'label_1', title: 'Badge', fields: ['row', 'badge', 'labelQuantity'] };
  const mapping = { template, columns: ['Produit', 'Réf', 'Réf'], quantity: '' };
  const save = (value) => context.saveColumns(tab.key, value, origin);
  assert.equal(context.saveColumns(tab.key, mapping, custom), false);
  for (const invalid of [
    { ...mapping, columns: ['Réf'] },
    { ...mapping, columns: ['Missing', 'Réf', 'Réf'] },
    { ...mapping, quantity: 'Missing' },
    { ...mapping, template: { ...template, fields: ['one', 'one', 'two'] } },
    { ...mapping, template: { ...template, id: 'a/b' } },
    { ...mapping, template: { ...template, records: [] } },
    { ...mapping, template: { ...template, fields: ['one', '__proto__', 'two'] } },
    { ...mapping, template: { ...template, fields: [] }, columns: [] },
  ])
    assert.equal(save(invalid), false);
  assert.equal(save(mapping), true);
  context.printSelection();
  assert.deepEqual(transfer.snapshot, {
    version: 2,
    type: 'labels.print',
    scope: 'selection',
    tab: 'Boutique',
    template,
    rows: [{ row: 2, values: ['Tasse', '0007', '0007'], labelQuantity: 1 }],
  });
  assert.deepEqual(transfer.sharedHeaders, ['Produit', 'Réf']);
  assert.doesNotMatch(JSON.stringify(transfer), /private|Prix|Note/);
  const expression = 'https://instagram.com/c_marteau_ceramics/#{{sku}}[[/{{batch}}]]';
  const qrMapping = {
    template: { ...template, fields: ['qr', 'batch', 'ref'] },
    columns: [{ expression }, { expression: '' }, 'Réf'],
    quantity: 'Copies',
  };
  assert.equal(save(qrMapping), true);
  context.previewSheet();
  assert.deepEqual(transfer.sharedHeaders, ['Réf', 'Copies']);
  assert.deepEqual(transfer.snapshot.rows[0].values, ['https://instagram.com/c_marteau_ceramics/#0007', '', '0007']);
  assert.doesNotMatch(JSON.stringify(transfer), /private|Note|Produit|\{\{sku/);
  context.configureColumns();
  assert.deepEqual(tab.mappings.find((m) => m.active).columns, qrMapping.columns);
  for (const bad of ['{{Note}}', '{{qr}}', '[[{{batch}}', '{{sku|upper}}', '[[{{sku}}[[{{ref}}]]]]', 'x'.repeat(1025)])
    assert.equal(save({ ...qrMapping, columns: [{ expression: bad }, { expression: '' }, 'Réf'] }), false);
  assert.equal(save({ ...qrMapping, columns: [{ expression }, { expression: '{{qr}}' }, 'Réf'] }), false);
  assert.equal(save({ ...qrMapping, columns: [{ expression }, 'Produit', 'Réf'] }), true);
  context.printRequested();
  assert.deepEqual(transfer.snapshot.rows[0].values, [
    'https://instagram.com/c_marteau_ceramics/#0007/Tasse',
    'Tasse',
    '0007',
  ]);
  assert.deepEqual(transfer.sharedHeaders, ['Produit', 'Réf', 'Copies']);
  data[1][1] = '{{sku}}';
  context.printSelection();
  assert.equal(transfer.snapshot.rows[0].values[0], 'https://instagram.com/c_marteau_ceramics/#0007/{{sku}}');
  data[1][1] = '   ';
  context.previewSelection();
  assert.equal(transfer.snapshot.rows[0].values[0], 'https://instagram.com/c_marteau_ceramics/#0007');
  data[1][1] = 'Tasse';
  assert.equal(save(mapping), true);
  transfer = undefined;
  context.printRequested();
  assert.equal(tab.needsQuantity, true);
  assert.equal(transfer, undefined);
  assert.equal(save({ ...mapping, quantity: 'Copies' }), true);
  context.printRequested();
  assert.deepEqual(transfer.snapshot.rows, [{ row: 2, values: ['Tasse', '0007', '0007'], labelQuantity: 2 }]);
  assert.equal(
    save({ ...mapping, template: { ...template, source: 'library', fields: [] }, columns: [], quantity: 'Copies' }),
    true,
  );
  context.previewSheet();
  assert.deepEqual(transfer.snapshot.rows, [
    { row: 2, values: [], labelQuantity: 2 },
    { row: 3, values: [], labelQuantity: 0 },
  ]);
  context.configureColumns();
  assert.equal(tab.mappings.length, 2);
  assert.equal(tab.mappings.find((m) => m.active).template.source, 'library');
  transfer = undefined;
  context.saveSettings({ origin: custom });
  context.printSelection();
  assert.equal(transfer, undefined);
  assert.deepEqual(tab.mappings, []);
  context.saveSettings({ origin });
  assert.equal(save(mapping), true);
  data[0][4] = 'Réf';
  context.printSelection();
  assert.equal(transfer, undefined);
  data[0][4] = 'Note';
  assert.equal(save(fields), true);
  context.previewSelection();
  assert.equal(transfer.snapshot.version, 1);
  transfer = undefined;
  data[0][4] = 'Réf';
  context.printSelection();
  assert.equal(transfer, undefined);
});
