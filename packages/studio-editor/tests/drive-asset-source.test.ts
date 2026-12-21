// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { createDriveAssetSource } from '../../../apps/pwa/src/integrations/google-drive/asset-source.js';
import type { LibraryFile } from '../../../apps/pwa/src/integrations/google-drive/library.svelte.js';
import {
  assetKey,
  createAssetPlacement,
  createAssetSourceRegistry,
  createBrowserAssetSource,
  createEditorStore,
  defaultDocument,
  searchSources,
} from '../src/index.js';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><path d="M0 0h4v4z"/></svg>';
const file = (id: string, name: string, kind: LibraryFile['kind']): LibraryFile => ({
  id,
  name,
  kind,
  version: '1',
  mimeType: kind === 'fonts' ? 'font/ttf' : 'image/svg+xml',
});

function fixture() {
  const drive = { connected: false, connect: vi.fn(async () => void (drive.connected = true)) };
  const state = {
    account: undefined as { permissionId: string; emailAddress?: string } | undefined,
    current: undefined as object | undefined,
    items: [] as LibraryFile[],
    favorites: [] as string[],
  };
  const library = {
    get account() {
      return state.account;
    },
    get current() {
      return state.current;
    },
    get items() {
      return state.items;
    },
    get favorites() {
      return state.favorites;
    },
    signal: new AbortController().signal,
    locate: vi.fn(async () => {
      state.account = { permissionId: 'perm-1', emailAddress: 'maker@example.test' };
      state.current = { id: 'library' };
      state.items = [file('same', 'Logo.svg', 'logos'), file('font', 'Face.ttf', 'fonts')];
    }),
    asset: vi.fn(async (target: LibraryFile) => ({
      file: new File([svg], target.name, { type: 'image/svg+xml' }),
      kind: target.kind,
      digest: 'd',
    })),
    read: vi.fn(),
    setFavorites: vi.fn((ids: string[]) => void (state.favorites = ids)),
  };
  const source = createDriveAssetSource({ drive, library: library as never, open: vi.fn() });
  return { drive, library, source, state };
}

describe('Drive asset source', () => {
  it('stays disconnected until connect() is called explicitly', async () => {
    const { drive, library, source } = fixture();
    expect(source.connected()).toBe(false);
    expect(source.label).toBe('My Drive');
    expect(drive.connect).not.toHaveBeenCalled();
    await source.connect!();
    expect(drive.connect).toHaveBeenCalledTimes(1);
    expect(library.locate).toHaveBeenCalledTimes(1);
    expect(source.connected()).toBe(true);
    expect(source.account).toBe('perm-1');
    expect(source.label).toBe('maker@example.test');
  });

  it('searches by kind, loads with the drive key as origin, saves offline and stars', async () => {
    const { library, source } = fixture();
    await source.connect!();
    const graphics = await source.search({ kind: 'graphic' });
    expect(graphics.items).toMatchObject([{ key: 'drive:perm-1:same', kind: 'graphic', title: 'Logo.svg' }]);
    expect((await source.search({ kind: 'font' })).items.map((item) => item.key)).toEqual(['drive:perm-1:font']);
    const [item] = graphics.items;
    expect(source.actions(item)).toEqual(['insert', 'save-offline', 'favorite']);
    const content = await source.load(item);
    expect(content).toMatchObject({
      kind: 'graphic',
      resource: { mimeType: 'image/svg+xml', origin: { key: 'drive:perm-1:same', source: 'drive' } },
    });
    library.asset.mockClear();
    await source.saveOffline!(item);
    expect(library.asset).toHaveBeenCalledWith(expect.objectContaining({ id: 'same' }), library.signal);
    // A one-off read would skip the cache; saveOffline must not pass oneOff.
    expect(library.asset.mock.calls[0]).toHaveLength(2);
    await source.favorite!(item);
    expect((await source.search({ kind: 'graphic' })).items[0].favorite).toBe(true);
  });

  it('rejects keys from another Drive account', async () => {
    const { source } = fixture();
    await source.connect!();
    await expect(
      source.load({ key: assetKey('drive', 'other', 'same'), kind: 'graphic', title: 'X' }),
    ).rejects.toThrow();
  });

  it('lets local insertion work while Drive is disconnected, with identical ids kept apart', async () => {
    const { source: drive, library } = fixture();
    const browser = createBrowserAssetSource({
      library: {
        privateAssets: [],
        savedResources: [
          { id: 'r', name: 'Local logo.svg', mimeType: 'image/svg+xml', sha256: 'same', data: btoa(svg) },
        ],
        favorites: new Set(),
        favorite: vi.fn(),
        removeLocal: vi.fn(),
      } as never,
      database: { listDocuments: vi.fn(async () => []) },
      catalogue: [],
      fonts: [],
    });
    const registry = createAssetSourceRegistry([browser, drive]);
    const offline = await searchSources(registry, { kind: 'graphic' });
    expect(offline.skipped).toEqual(['My Drive']);
    expect(library.locate).not.toHaveBeenCalled();
    const editor = createEditorStore(defaultDocument());
    const placement = createAssetPlacement({
      editor,
      sdk: undefined,
      provider: undefined,
      profile: 'logo',
      library: { saveResource: vi.fn(), remember: vi.fn() },
      status: vi.fn(),
      refresh: vi.fn(),
    });
    const [local] = offline.results[0].page.items;
    placement.insert(await registry.get(local.key)!.load(local));
    expect(editor.document.resources[0].origin).toEqual({ key: 'browser::resource/same', source: 'browser' });

    await drive.connect!();
    const both = await searchSources(registry, { kind: 'graphic' });
    expect(both.skipped).toEqual([]);
    const keys = both.results.flatMap((result) => result.page.items.map((item) => item.key));
    expect(keys).toEqual(['browser::resource/same', 'drive:perm-1:same']);
    const remote = both.results[1].page.items[0];
    expect(registry.get(remote.key)).toBe(drive);
    placement.insert(await registry.get(remote.key)!.load(remote));
    expect(editor.document.resources.map((resource) => resource.origin?.source)).toEqual(['browser', 'drive']);
  });
});
