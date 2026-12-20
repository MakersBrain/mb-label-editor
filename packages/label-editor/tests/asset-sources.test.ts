// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import {
  assetKey,
  catalogConnectionId,
  createAssetPlacement,
  createAssetSourceRegistry,
  createBrowserAssetSource,
  createEditorStore,
  createExternalAssetSource,
  defaultDocument,
  ExternalResourceConnectionManager,
  externalAssetSources,
  loadExternalResourceSettings,
  parseAssetKey,
  parseDocument,
  providerSourceKind,
  resourceConnectionsKey,
  searchSources,
  serializeDocument,
  sha256,
  sourceId,
  type AssetSource,
  type CatalogueAsset,
  type ExternalAsset,
  type ExternalFont,
  type ExternalResourceProvider,
  type LabelDocument,
  type Resource,
} from '../src/index.js';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
const svgBase64 = btoa(svg);
const svgHash = () => sha256(new TextEncoder().encode(svg).buffer as ArrayBuffer);

function fakeProvider(connectionId: string, assets: ExternalAsset[] = [], fonts: ExternalFont[] = []) {
  return {
    connectionId,
    kind: 'mbprint-asset-catalog',
    displayName: connectionId,
    searchAssets: vi.fn(async (options?: { page?: number; pageSize?: number }) => ({
      items: assets,
      page: options?.page ?? 1,
      pages: 2,
      total: assets.length * 2,
    })),
    searchFonts: vi.fn(async (options?: { page?: number }) => ({
      items: fonts,
      page: options?.page ?? 1,
      pages: 1,
      total: fonts.length,
    })),
    fetchBlob: vi.fn(async (path: string) =>
      path.endsWith('.ttf')
        ? new Blob([new Uint8Array([0, 1, 0, 0, 9, 9])], { type: 'font/ttf' })
        : new Blob([`${svg}<!-- ${connectionId} ${path} -->`], { type: 'image/svg+xml' }),
    ),
    cacheFont: vi.fn(),
  } satisfies ExternalResourceProvider;
}
const asset = (id: string, title = 'Logo'): ExternalAsset => ({
  id,
  title,
  provider: 'test',
  category: 'logos',
  kinds: ['svg'],
  previewUrl: `/preview/${id}`,
  contentUrl: `/content/${id}`,
});

function fakeSource(id: string, overrides: Partial<AssetSource> = {}): AssetSource {
  return {
    id,
    kind: 'external',
    label: `Source ${id}`,
    account: '',
    kinds: ['graphic'],
    connected: () => true,
    actions: () => ['insert'],
    search: async () => ({ items: [{ key: assetKey(id, '', 'same'), kind: 'graphic', title: id }] }),
    load: async () => {
      throw new Error('unused');
    },
    ...overrides,
  };
}

function browserFixture(extra: { saved?: Resource[]; privateAssets?: CatalogueAsset[]; documents?: LabelDocument[] }) {
  const library = {
    privateAssets: extra.privateAssets ?? [],
    savedResources: extra.saved ?? [],
    favorites: new Set<string>(),
    favorite: vi.fn(async (id: string) => void library.favorites.add(id)),
    removeLocal: vi.fn(async () => {}),
    removeResource: vi.fn(async () => {}),
    restore: vi.fn(async () => {}),
  };
  const documents = extra.documents ?? [];
  const database = { listDocuments: vi.fn(async () => documents), removeDocument: vi.fn(async () => {}) };
  const source = createBrowserAssetSource({
    library: library as never,
    database,
    catalogue: [],
    fonts: [],
  });
  return { library, database, source };
}

describe('asset keys', () => {
  it('formats and parses source:account:itemId, keeping colons in item ids', () => {
    expect(assetKey('browser', '', 'resource/abc')).toBe('browser::resource/abc');
    expect(parseAssetKey('drive:42:file:with:colons')).toEqual({
      source: 'drive',
      account: '42',
      itemId: 'file:with:colons',
    });
    expect(parseAssetKey('browser::x')).toEqual({ source: 'browser', account: '', itemId: 'x' });
    expect(parseAssetKey('nocolon')).toBeUndefined();
    expect(parseAssetKey(':account:item')).toBeUndefined();
    expect(parseAssetKey('one:colon')).toBeUndefined();
  });
});

describe('asset source registry', () => {
  it('keeps identical item ids from two sources apart and routes each key to its own source', async () => {
    const first = fakeProvider('one', [asset('same', 'First logo')]);
    const second = fakeProvider('two', [asset('same', 'Second logo')]);
    const registry = createAssetSourceRegistry([
      createExternalAssetSource({
        provider: () => first,
        kind: 'external',
        account: 'one',
        label: 'One',
        online: () => true,
      }),
      createExternalAssetSource({
        provider: () => second,
        kind: 'external',
        account: 'two',
        label: 'Two',
        online: () => true,
      }),
    ]);
    const { results } = await searchSources(registry, { kind: 'graphic' });
    const keys = results.flatMap((result) => result.page.items.map((item) => item.key));
    expect(keys).toEqual(['external:one:asset/same', 'external:two:asset/same']);
    expect(new Set(keys).size).toBe(2);
    const item = results[1].page.items[0];
    const source = registry.get(item.key)!;
    expect(source.label).toBe('Two');
    const content = await source.load(item);
    expect(second.fetchBlob).toHaveBeenCalledWith('/content/same', undefined);
    expect(first.fetchBlob).not.toHaveBeenCalled();
    expect(content).toMatchObject({ kind: 'graphic', resource: { origin: { key: item.key, source: 'external' } } });
  });

  it('replaces a source with the same id and account and reads dynamic lists on demand', () => {
    const registry = createAssetSourceRegistry();
    registry.add(fakeSource('a', { label: 'Old' }));
    registry.add(fakeSource('a', { label: 'New' }));
    expect(registry.sources().map((source) => source.label)).toEqual(['New']);
    let list = [fakeSource('b')];
    const dynamic = createAssetSourceRegistry(() => list);
    expect(dynamic.get('b::x')?.id).toBe('b');
    list = [];
    expect(dynamic.get('b::x')).toBeUndefined();
    expect(sourceId(fakeSource('c', { account: 'me' }))).toBe('c:me');
  });

  it('skips disconnected sources and reports failures by label without hiding other results', async () => {
    const slow = vi.fn();
    const registry = createAssetSourceRegistry([
      fakeSource('ok'),
      fakeSource('off', { label: 'My Drive', connected: () => false, search: slow }),
      fakeSource('broken', {
        label: 'Broken catalog',
        search: async () => {
          throw new Error('503');
        },
      }),
      fakeSource('fonts', { kinds: ['font'], label: 'Fonts only' }),
    ]);
    const outcome = await searchSources(registry, { kind: 'graphic', query: 'logo' });
    expect(outcome.results.map((result) => result.source.id)).toEqual(['ok']);
    expect(outcome.skipped).toEqual(['My Drive']);
    expect(outcome.skippedSources.map((source) => source.id)).toEqual(['off']);
    expect(outcome.failed.map((failure) => failure.label)).toEqual(['Broken catalog']);
    expect((outcome.failed[0].error as Error).message).toBe('503');
    expect(slow).not.toHaveBeenCalled();
  });

  it('searches in parallel with per-source cursors and throws when the caller aborts', async () => {
    const calls: (string | undefined)[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const waiting = (id: string) =>
      fakeSource(id, {
        search: async (options) => {
          calls.push(options.cursor);
          await gate;
          return { items: [] };
        },
      });
    const registry = createAssetSourceRegistry([waiting('a'), waiting('b')]);
    const controller = new AbortController();
    const pending = searchSources(registry, { kind: 'graphic', cursors: { 'b:': '48' }, signal: controller.signal });
    await Promise.resolve();
    expect(calls).toEqual([undefined, '48']);
    controller.abort();
    release();
    await expect(pending).rejects.toThrow();
    const filtered = await searchSources(registry, { kind: 'graphic', include: (source) => source.id === 'a' });
    expect(filtered.results.map((result) => result.source.id)).toEqual(['a']);
  });
});

describe('browser asset source', () => {
  it('lists saved graphics, private catalogue items and saved designs, all offline', async () => {
    const hash = await svgHash();
    const saved: Resource = {
      id: 'r1',
      name: 'Saved logo.svg',
      mimeType: 'image/svg+xml',
      sha256: 'abc',
      data: svgBase64,
    };
    const font = {
      id: 'f1',
      name: 'Face.ttf',
      mimeType: 'font/ttf',
      sha256: 'fff',
      data: 'AA==',
      family: 'Face',
      weight: 400,
      style: 'normal' as const,
    };
    const privateAsset: CatalogueAsset = {
      id: 'mine',
      name: 'Private stamp',
      kind: 'icon',
      category: 'stamps',
      tags: ['seal'],
      visibility: 'private',
      source: '',
      author: '',
      license: '',
      licenseUrl: '',
      sha256: hash,
      redistributionStatus: 'private-only',
      mediaType: 'image/svg+xml',
      dataBase64: svgBase64,
    };
    const document = { ...defaultDocument(), id: 'doc1', title: 'Shelf label' };
    const { source, library, database } = browserFixture({
      saved: [saved, font],
      privateAssets: [privateAsset],
      documents: [document],
    });
    const graphics = await source.search({ kind: 'graphic' });
    expect(library.restore).toHaveBeenCalledTimes(1);
    expect(graphics.items.map((item) => item.key)).toEqual(['browser::resource/abc', 'browser::catalogue/mine']);
    expect(graphics.items.every((item) => item.offline && item.previewUrl?.startsWith('data:image/svg+xml'))).toBe(
      true,
    );
    expect((await source.search({ kind: 'graphic', query: 'seal' })).items.map((item) => item.title)).toEqual([
      'Private stamp',
    ]);
    expect((await source.search({ kind: 'font' })).items).toMatchObject([
      { key: 'browser::resource/fff', detail: 'Face' },
    ]);
    const templates = await source.search({ kind: 'template' });
    expect(templates.items).toMatchObject([
      { key: 'browser::document/doc1', title: 'Shelf label', detail: '50 × 30 mm' },
    ]);

    const stamp = graphics.items[1];
    expect(source.actions(stamp)).toEqual(['insert', 'favorite', 'delete']);
    const loaded = await source.load(stamp);
    expect(loaded).toMatchObject({
      kind: 'graphic',
      resource: { sha256: hash, origin: { key: 'browser::catalogue/mine', source: 'browser' } },
    });
    expect(await source.load(templates.items[0])).toMatchObject({ kind: 'template', document: { id: 'doc1' } });
    expect(await source.load(graphics.items[0])).toMatchObject({
      kind: 'graphic',
      resource: { id: 'r1', origin: { source: 'browser' } },
    });
    expect(library.savedResources[0]).not.toHaveProperty('origin');

    await source.favorite!(stamp);
    expect(library.favorite).toHaveBeenCalledWith('mine');
    await source.remove!(graphics.items[0]);
    expect(library.removeResource).toHaveBeenCalledWith('abc');
    // Saved designs are deleted only in the template manager.
    expect(source.actions(templates.items[0])).toEqual(['insert']);
    await expect(source.remove!(templates.items[0])).rejects.toThrow(/cannot be deleted/);
    expect(database.removeDocument).not.toHaveBeenCalled();
  });

  it('pages large lists with an offset cursor', async () => {
    const saved = Array.from({ length: 5 }, (_, index) => ({
      id: `r${index}`,
      name: `Logo ${index}`,
      mimeType: 'image/png',
      sha256: `h${index}`,
      data: 'AA==',
    }));
    const { source } = browserFixture({ saved });
    const first = await source.search({ kind: 'graphic', pageSize: 2 });
    expect(first).toMatchObject({ total: 5, next: '2' });
    const last = await source.search({ kind: 'graphic', pageSize: 2, cursor: '4' });
    expect(last.items.map((item) => item.title)).toEqual(['Logo 4']);
    expect(last.next).toBeUndefined();
  });
});

describe('catalog and external sources', () => {
  it('searches the full font catalog in place and pages graphics by page number', async () => {
    const font: ExternalFont = {
      id: 'inter',
      family: 'Inter',
      provider: 'google',
      category: 'sans-serif',
      availability: 'cached',
      license: 'OFL-1.1',
      variants: ['regular'],
      faces: [{ variant: 'regular', weight: 400, style: 'normal', format: 'truetype', fileUrl: '/fonts/inter.ttf' }],
      previewUrl: '/preview/inter',
    };
    const provider = fakeProvider(catalogConnectionId, [asset('a'), { ...asset('f'), kinds: ['font'] }], [font]);
    const source = createExternalAssetSource({
      provider: () => provider,
      kind: 'library',
      account: catalogConnectionId,
      label: 'MakersBrain library',
      online: () => true,
    });
    const graphics = await source.search({ kind: 'graphic', query: 'logo', pageSize: 10 });
    expect(provider.searchAssets).toHaveBeenCalledWith({ query: 'logo', page: 1, pageSize: 10 });
    expect(graphics).toMatchObject({ next: '2', items: [{ key: 'library:default-asset-catalog:asset/a' }] });
    await source.search({ kind: 'graphic', cursor: graphics.next });
    expect(provider.searchAssets).toHaveBeenLastCalledWith({ query: undefined, page: 2, pageSize: 48 });
    const fonts = await source.search({ kind: 'font', query: 'int' });
    expect(fonts.items).toMatchObject([{ key: 'library:default-asset-catalog:font/inter', title: 'Inter' }]);
    const loaded = await source.load(fonts.items[0]);
    expect(loaded).toMatchObject({
      kind: 'font',
      family: 'Inter',
      resources: [
        { mimeType: 'font/ttf', origin: { key: 'library:default-asset-catalog:font/inter', source: 'library' } },
      ],
    });
    await source.preview!(graphics.items[0]);
    expect(provider.fetchBlob).toHaveBeenCalledWith('/preview/a', undefined);
    await source.preview!(fonts.items[0]);
    expect(provider.fetchBlob).toHaveBeenLastCalledWith('/preview/inter?text=Inter&size=40', undefined);
    await expect(
      source.load({ key: 'library:default-asset-catalog:asset/unknown', kind: 'graphic', title: 'X' }),
    ).rejects.toThrow(/Search MakersBrain library again/);
    expect(source.kinds).not.toContain('template');
  });

  it('stars catalog items through the browser library favourites', async () => {
    const provider = fakeProvider(catalogConnectionId, [asset('a'), asset('b')]);
    const starred = new Set(['b']);
    const favorites = {
      isRemoteFavorite: (_kind: 'asset' | 'font', id: string) => starred.has(id),
      favoriteRemote: vi.fn(async (_kind: 'asset' | 'font', item: { id: string }) => {
        if (starred.has(item.id)) starred.delete(item.id);
        else starred.add(item.id);
      }),
    };
    const source = createExternalAssetSource({
      provider: () => provider,
      kind: 'library',
      account: catalogConnectionId,
      label: 'MakersBrain library',
      online: () => true,
      favorites,
    });
    const page = await source.search({ kind: 'graphic' });
    expect(page.items.map((item) => item.favorite ?? false)).toEqual([false, true]);
    expect(source.actions(page.items[0])).toEqual(['insert', 'favorite']);
    await source.favorite!(page.items[0]);
    expect(favorites.favoriteRemote).toHaveBeenCalledWith('asset', expect.objectContaining({ id: 'a' }));
    expect((await source.search({ kind: 'graphic' })).items[0].favorite).toBe(true);
  });

  it('is disconnected while offline or without a provider', () => {
    let online = false;
    let provider: ExternalResourceProvider | undefined = fakeProvider('x');
    const source = createExternalAssetSource({
      provider: () => provider,
      kind: 'external',
      account: 'x',
      label: 'X',
      online: () => online,
    });
    expect(source.connected()).toBe(false);
    online = true;
    expect(source.connected()).toBe(true);
    provider = undefined;
    expect(source.connected()).toBe(false);
  });

  it('makes the catalog connection the library and other connections external sources', () => {
    const manager = new ExternalResourceConnectionManager(
      [{ kind: 'mbprint-asset-catalog', displayName: 'Catalog', create: (connection) => fakeProvider(connection.id) }],
      [
        {
          version: 1,
          id: catalogConnectionId,
          name: 'MakersBrain assets',
          providerKind: 'mbprint-asset-catalog',
          endpoint: 'https://a.example',
          enabled: true,
        },
        {
          version: 1,
          id: 'team',
          name: 'Team catalog',
          providerKind: 'mbprint-asset-catalog',
          endpoint: 'https://b.example',
          enabled: true,
        },
        {
          version: 1,
          id: 'off',
          name: 'Disabled',
          providerKind: 'mbprint-asset-catalog',
          endpoint: 'https://c.example',
          enabled: false,
        },
      ],
    );
    const sources = externalAssetSources(manager, { online: () => true });
    expect(sources.map((source) => [source.kind, source.account, source.label])).toEqual([
      ['library', catalogConnectionId, 'MakersBrain library'],
      ['external', 'team', 'Team catalog'],
    ]);
    expect(providerSourceKind({ connectionId: catalogConnectionId })).toBe('library');
    expect(providerSourceKind({ connectionId: 'team' })).toBe('external');
    expect(providerSourceKind({ connectionId: catalogConnectionId }, manager)).toBe('library');
  });

  it('records the same origin kind on both insert paths when the catalog is not the default connection', async () => {
    const connections = [
      {
        version: 1 as const,
        id: 'own-catalog',
        name: 'Own catalog',
        providerKind: 'mbprint-asset-catalog',
        endpoint: 'https://own.example',
        enabled: true,
      },
    ];
    const manager = new ExternalResourceConnectionManager(
      [{ kind: 'mbprint-asset-catalog', displayName: 'Catalog', create: (connection) => fakeProvider(connection.id) }],
      connections,
    );
    const [source] = externalAssetSources(manager, { online: () => true });
    expect(source.kind).toBe('library');
    expect(providerSourceKind({ connectionId: 'own-catalog' }, manager)).toBe('library');
    const editor = createEditorStore(defaultDocument());
    const placement = createAssetPlacement({
      editor,
      sdk: undefined,
      provider: manager.provider('own-catalog'),
      profile: 'logo',
      library: { saveResource: vi.fn(), remember: vi.fn() },
      status: vi.fn(),
      refresh: vi.fn(),
      connections: manager,
    });
    await placement.useRemoteAsset(asset('a'));
    expect(editor.document.resources[0].origin).toEqual({ key: 'library:own-catalog:asset/a', source: 'library' });
  });
});

describe('catalog server settings', () => {
  function memoryStorage(values: Record<string, string> = {}) {
    const map = new Map(Object.entries(values));
    return {
      map,
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
      removeItem: (key: string) => void map.delete(key),
    };
  }
  it('migrates the legacy URL and token, keeps tokens out of storage, and updates the server', () => {
    const storage = memoryStorage({
      'mb-asset-catalog-url': 'https://old.example/',
      'mb-asset-catalog-token': 'secret',
    });
    const settings = loadExternalResourceSettings(storage, { defaultCatalogUrl: 'http://127.0.0.1:8766' });
    expect(settings.catalogServer()).toEqual({ url: 'https://old.example', enabled: true, hasToken: true });
    expect(storage.map.has('mb-asset-catalog-token')).toBe(false);
    expect(storage.map.has('mb-asset-catalog-url')).toBe(false);
    settings.setCatalogServer({ url: 'https://new.example', token: '' });
    expect(settings.catalogServer()).toEqual({ url: 'https://new.example', enabled: true, hasToken: false });
    settings.setCatalogServer({ url: 'https://new.example', token: 'other' });
    const stored = storage.map.get(resourceConnectionsKey)!;
    expect(JSON.parse(stored)).toMatchObject([{ id: catalogConnectionId, endpoint: 'https://new.example' }]);
    expect(stored).not.toContain('other');
    expect(settings.select(catalogConnectionId)?.connectionId).toBe(catalogConnectionId);
    const reloaded = loadExternalResourceSettings(storage);
    expect(reloaded.catalogServer()).toEqual({ url: 'https://new.example', enabled: true, hasToken: false });
  });
  it('forgets the token when the server URL changes, so the new host never receives it', () => {
    const settings = loadExternalResourceSettings(memoryStorage(), { defaultCatalogUrl: 'https://one.example' });
    const fetches: (string | undefined)[] = [];
    settings.setCatalogServer({ url: 'https://one.example', token: 'secret-one' });
    expect(settings.catalogServer()?.hasToken).toBe(true);
    settings.setCatalogServer({ url: 'https://one.example', enabled: true });
    expect(settings.catalogServer()?.hasToken).toBe(true);
    settings.setCatalogServer({ url: 'https://two.example' });
    expect(settings.catalogServer()).toEqual({ url: 'https://two.example', enabled: true, hasToken: false });
    const manager = new ExternalResourceConnectionManager(
      [
        {
          kind: 'mbprint-asset-catalog',
          displayName: 'Catalog',
          create: (connection, options) => {
            fetches.push(options.getAccessToken?.());
            return fakeProvider(connection.id);
          },
        },
      ],
      [],
    );
    const item = manager.upsert({ name: 'A', providerKind: 'mbprint-asset-catalog', endpoint: 'https://a.example' });
    manager.setSessionToken(item.id, 'secret-a');
    manager.upsert({
      id: item.id,
      name: 'A renamed',
      providerKind: 'mbprint-asset-catalog',
      endpoint: 'https://a.example',
    });
    expect(manager.hasSessionToken(item.id)).toBe(true);
    manager.upsert({ id: item.id, name: 'A', providerKind: 'mbprint-asset-catalog', endpoint: 'https://b.example' });
    expect(manager.hasSessionToken(item.id)).toBe(false);
    manager.provider(item.id);
    expect(fetches).toEqual([undefined]);
  });
  it('starts empty without a default URL', () => {
    expect(loadExternalResourceSettings(memoryStorage()).catalogServer()).toBeUndefined();
  });
});

describe('inserted asset origin', () => {
  it('records the key and source in .mbs.json and leaves older files unchanged', async () => {
    const { source } = browserFixture({
      saved: [{ id: 'r1', name: 'Logo.svg', mimeType: 'image/svg+xml', sha256: await svgHash(), data: svgBase64 }],
    });
    const editor = createEditorStore(defaultDocument());
    const plain = serializeDocument(editor.document);
    const placement = createAssetPlacement({
      editor,
      sdk: undefined,
      provider: undefined,
      profile: 'logo',
      library: { saveResource: vi.fn(), remember: vi.fn() },
      status: vi.fn(),
      refresh: vi.fn(),
    });
    const [item] = (await source.search({ kind: 'graphic' })).items;
    placement.insert(await source.load(item), { x: 10, y: 10 });
    expect(editor.document.elements).toHaveLength(1);
    expect(editor.document.resources[0].origin).toEqual({ key: item.key, source: 'browser' });
    const saved = serializeDocument(editor.document);
    expect(JSON.parse(saved).resources[0].dataBase64).toBe(svgBase64);
    expect(JSON.parse(saved).extensions['makersbrain.editor:state'].resourceOrigins).toEqual({
      r1: { key: item.key, source: 'browser' },
    });
    expect(parseDocument(saved).resources[0].origin).toEqual({ key: item.key, source: 'browser' });
    expect(plain).not.toContain('resourceOrigins');
    expect(parseDocument(plain).resources).toEqual([]);
  });

  it('never saves the account part of a key, so shared files do not name the Drive account', () => {
    const origin = { key: 'drive:account-one:file-1', source: 'drive' };
    const resource = { id: 'r', name: 'R', mimeType: 'image/png', sha256: 'h', data: 'AA==', origin };
    const font = { ...resource, id: 'f', mimeType: 'font/ttf', family: 'Face', weight: 400, style: 'normal' as const };
    const document = { ...defaultDocument(), resources: [resource], fonts: [font] };
    const text = serializeDocument(document);
    expect(text).not.toContain('account-one');
    const reopened = parseDocument(text);
    expect(reopened.resources[0].origin).toEqual({ key: 'drive::file-1', source: 'drive' });
    expect(reopened.fonts[0].origin).toEqual({ key: 'drive::file-1', source: 'drive' });
    expect(document.resources[0].origin.key).toBe('drive:account-one:file-1');
  });

  it('drops malformed origins written by other tools', () => {
    const editor = createEditorStore(defaultDocument());
    const resource = { id: 'r', name: 'R', mimeType: 'image/png', sha256: 'h', data: 'AA==' };
    const text = serializeDocument({ ...editor.document, resources: [resource] });
    const value = JSON.parse(text);
    value.extensions['makersbrain.editor:state'].resourceOrigins = { r: { key: 5, source: 'Bad Source' } };
    expect(parseDocument(JSON.stringify(value)).resources[0]).not.toHaveProperty('origin');
  });

  it('records catalog origins when inserting through the existing Library panel path', async () => {
    const editor = createEditorStore(defaultDocument());
    const provider = fakeProvider(catalogConnectionId);
    const saveResource = vi.fn();
    const placement = createAssetPlacement({
      editor,
      sdk: undefined,
      provider,
      profile: 'logo',
      library: { saveResource, remember: vi.fn() },
      status: vi.fn(),
      refresh: vi.fn(),
    });
    await placement.useRemoteAsset(asset('a'));
    expect(editor.document.resources[0].origin).toEqual({
      key: 'library:default-asset-catalog:asset/a',
      source: 'library',
    });
  });
});
