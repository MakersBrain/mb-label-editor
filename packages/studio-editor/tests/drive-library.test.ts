// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />
import { afterEach, describe, expect, it, vi } from 'vitest';
import { driveConfig } from '../../../apps/pwa/src/integrations/google-drive/config.js';
import * as google from '../../../apps/pwa/src/integrations/google-drive/google.js';
import { createDrive } from '../../../apps/pwa/src/integrations/google-drive/index.js';
import { discover, checkFolder } from '../../../apps/pwa/src/integrations/google-drive/folders.js';
import { parseSettings, serializeSettings } from '../../../apps/pwa/src/integrations/google-drive/settings.js';
import { kindOf, parseLink, validateAsset } from '../../../apps/pwa/src/integrations/google-drive/assets.js';

async function connection() {
  vi.spyOn(google, 'authorize').mockResolvedValue({ token: 'synthetic', until: Date.now() + 3600000 });
  const drive = createDrive(
    driveConfig({
      VITE_GOOGLE_CLIENT_ID: '123456789012-demo.apps.googleusercontent.com',
      VITE_GOOGLE_PICKER_API_KEY: 'AIza' + 'x'.repeat(35),
      VITE_GOOGLE_CLOUD_PROJECT_NUMBER: '123456789012',
    })!,
  );
  await drive.connect();
  return drive.storage!;
}

const file = { id: 'one', name: 'logo.svg', version: '1', mimeType: 'image/svg+xml' };
function folder(id: string, role: string, parent: string, lib = 'library') {
  return {
    ...file,
    id,
    parents: [parent],
    ownedByMe: true,
    capabilities: { canAddChildren: true, canEdit: true },
    mimeType: google.folderType,
    appProperties: { mbLibraryId: lib, mbRole: role },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Drive discovery', () => {
  it('restarts a rejected token once and follows empty pages, keeping only the complete result', async () => {
    const api = await connection();
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ files: [{ ...file, id: 'old' }], nextPageToken: 'reject' }))
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ files: [], nextPageToken: 'more' }))
      .mockResolvedValueOnce(Response.json({ files: [file, file] }));
    vi.stubGlobal('fetch', request);
    expect(await api.children('folder')).toEqual([file]);
    const params = request.mock.calls.map(([url]) => new URL(url).searchParams);
    expect(params.map((p) => p.get('pageToken'))).toEqual([null, 'reject', null, 'more']);
    expect(params.every((p) => p.get('spaces') === 'drive' && p.get('q')?.includes("'folder' in parents"))).toBe(true);
    expect(() => api.children("bad'")).toThrow();
  });
  it('does not silently accept partial or canceled listings', async () => {
    const api = await connection();
    const request = vi.fn().mockResolvedValueOnce(Response.json({ files: [file], incompleteSearch: true }));
    vi.stubGlobal('fetch', request);
    await expect(api.children('folder')).rejects.toThrow();
    await expect(api.children('folder', AbortSignal.abort())).rejects.toThrow();
    expect(request).toHaveBeenCalledOnce();
  });
  it('isolates duplicate roles, moved subfolders and interrupted setup from healthy libraries', async () => {
    const api = await connection();
    const root = folder('root1', 'root', 'home');
    const assets = folder('assets', 'assets', 'root1');
    const files = [
      root,
      assets,
      folder('pending', 'root', 'home', 'second'),
      folder('x', 'root', 'home', 'dupe'),
      folder('y', 'root', 'home', 'dupe'),
      folder('z', 'root', 'home', 'moved'),
      folder('a', 'assets', 'outside', 'moved'),
    ];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ files })));
    const result = await discover(api, new AbortController().signal);
    expect(result.libraries).toEqual([{ id: 'library', root, assets, folders: {} }]);
    expect(result.problems).toHaveLength(2);
    expect(result.unfinished).toEqual([{ id: 'second', mode: 'root', folder: files[2] }]);
    for (const delta of [
      { driveId: 'shared' },
      { ownedByMe: false },
      { trashed: true },
      { mimeType: 'application/vnd.google-apps.shortcut' },
      { capabilities: { canEdit: false } },
    ])
      expect(() => checkFolder({ ...root, ...delta })).toThrow();
  });
  it('never sends bytes to an unexpected resumable session origin', async () => {
    const api = await connection();
    const request = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ids: ['new'] }))
      .mockResolvedValueOnce(
        new Response(null, { headers: { Location: 'https://example.test/upload/drive/v3/files?upload_id=x' } }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() });
    const data = new Blob([new Uint8Array(5000001)], { type: 'image/png' });
    await expect(api.create({ permissionId: 'user' }, 'folder', 'asset.png', {}, data)).rejects.toThrow();
    expect(request.mock.calls.map(([, init]) => init.method)).toEqual(['GET', 'POST', 'GET']);
    expect(request.mock.calls.every(([url]) => new URL(url).origin === 'https://www.googleapis.com')).toBe(true);
  });
});

describe('personal Drive files', () => {
  it('ignores folders and shortcuts, even with image names', () => {
    for (const mimeType of [google.folderType, 'application/vnd.google-apps.shortcut'])
      expect(kindOf({ ...file, mimeType })).toBeUndefined();
  });
  it('rejects invalid signatures, oversized links and wrong digests before placement', async () => {
    for (const name of ['bad.ttf', 'bad.png', 'bad.jpg'])
      await expect(validateAsset(new File(['fake'], name))).rejects.toThrow();
    const link = JSON.stringify({ title: 'shop', url: 'https://example.test', version: 1 });
    await expect(validateAsset(new File([link.padEnd(8193)], 'bad.mb-link.json'))).rejects.toThrow();
    await expect(
      validateAsset(new File([link], 'ok.mb-link.json'), { ...file, sha256Checksum: 'bad' }),
    ).rejects.toThrow();
    for (const url of ['//example.test', 'https://user@example.test', 'javascript:alert(1)', 'file:///tmp/x'])
      expect(() => parseLink(JSON.stringify({ version: 1, title: 'shop', url }))).toThrow();
  });
  it('allows only portable settings and de-duplicates scoped favorites', async () => {
    const input = {
      gridSize: 2,
      showGrid: true,
      showRulers: false,
      snapping: true,
      theme: 'dark' as const,
      defaultRoute: 'usb',
      defaultPrinterId: 'office',
      token: 'secret',
    };
    const text = await serializeSettings(input, { libraryId: 'library', files: ['one', 'one', 'two'] }).text();
    expect(text).not.toMatch(/usb|office|secret|defaultPrinterId/);
    const parsed = parseSettings(text);
    expect(parsed.favorites).toEqual({ libraryId: 'library', files: ['one', 'two'] });
    expect(parsed.preferences.theme).toBe('dark');
    expect(() => parseSettings(text.padEnd(256 * 1024 + 1))).toThrow();
    for (const delta of [
      { version: 2 },
      { favorites: { libraryId: 'library', files: ['a/b'] } },
      { createdAt: 0 },
      ...[
        { theme: 'other' },
        { gridSize: 0 },
        { snapping: 1 },
        { sheet: { version: 1, layoutId: 'bad', fillOrder: 'row-major' } },
      ].map((p) => ({ preferences: { ...input, ...p } })),
    ])
      expect(() => parseSettings(JSON.stringify({ ...parsed, ...delta }))).toThrow();
  });
});
