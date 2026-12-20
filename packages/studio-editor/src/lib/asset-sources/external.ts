// SPDX-License-Identifier: AGPL-3.0-or-later
import { fontMimeType, importAsset, importFont } from '../../formats/imports.js';
import type { ExternalResourceConnectionManager } from '../external-resources/manager.js';
import type { ExternalAsset, ExternalFont, ExternalResourceProvider } from '../external-resources/types.js';
import { catalogConnection } from '../external-resources/settings.js';
import { withOrigin } from './registry.js';
import { assetKey, parseAssetKey, type AssetContent, type AssetItem, type AssetSource } from './types.js';

export interface ExternalAssetSourceOptions {
  /** Resolved on every call, so a token or endpoint change takes effect without rebuilding the source. */
  provider: () => ExternalResourceProvider | undefined;
  /** `library` for the MakersBrain catalog, `external` for any other connection. */
  kind: 'library' | 'external';
  /** The connection id; the account part of every key. */
  account: string;
  label: string;
  /** Network sources are skipped while offline. Defaults to `navigator.onLine`. */
  online?: () => boolean;
  /** Stars for catalog items, kept in the browser library as on the older Assets panel. */
  favorites?: RemoteFavorites;
}

/** The browser library's remote favourites (`createAssetLibrary`'s `isRemoteFavorite` and `favoriteRemote`). */
export interface RemoteFavorites {
  isRemoteFavorite(kind: 'asset' | 'font', id: string): boolean;
  favoriteRemote(kind: 'asset' | 'font', item: ExternalAsset | ExternalFont): Promise<void>;
}

const online = () => globalThis.navigator?.onLine ?? true;

/**
 * An `ExternalResourceProvider` connection as an asset source. Graphics and fonts are searched in place; the
 * full font catalog pages through `searchFonts`, so the chooser never needs a separate font browser.
 */
export function createExternalAssetSource(options: ExternalAssetSourceOptions): AssetSource {
  const seen = new Map<string, ExternalAsset | ExternalFont>();
  const isOnline = options.online ?? online;
  const required = () => {
    const provider = options.provider();
    if (!provider) throw new Error(`${options.label} is not connected.`);
    return provider;
  };
  const key = (itemId: string) => assetKey(options.kind, options.account, itemId);
  const remember = <T extends ExternalAsset | ExternalFont>(itemId: string, value: T) => {
    seen.set(itemId, value);
    return key(itemId);
  };
  function record(item: AssetItem) {
    const parsed = parseAssetKey(item.key);
    if (!parsed || parsed.source !== options.kind || parsed.account !== options.account)
      throw new Error(`Not an asset of ${options.label}: ${item.key}`);
    const value = seen.get(parsed.itemId);
    if (!value) throw new Error(`Search ${options.label} again to insert ${item.title}.`);
    return value;
  }
  async function loadFont(
    provider: ExternalResourceProvider,
    item: AssetItem,
    font: ExternalFont,
    signal?: AbortSignal,
  ): Promise<AssetContent> {
    let family = font;
    if (!family.faces.length || family.availability === 'remote') {
      const preferred = family.variants.includes('regular') ? ['regular'] : family.variants.slice(0, 1);
      if (!provider.cacheFont) throw new Error(`${provider.displayName} cannot cache remote fonts.`);
      family = await provider.cacheFont(family.id, preferred);
    }
    signal?.throwIfAborted();
    const face = family.faces.find((candidate) => candidate.variant === 'regular') ?? family.faces[0];
    if (!face) throw new Error(`${family.family} has no downloadable font face.`);
    const blob = await provider.fetchBlob(face.fileUrl, signal);
    signal?.throwIfAborted();
    const extension = face.format === 'opentype' ? 'otf' : face.format === 'collection' ? 'ttc' : 'ttf';
    const mimeType = blob.type || (extension === 'ttc' ? 'font/collection' : `font/${extension}`);
    const imported = await importFont(new File([blob], `${family.family}.${extension}`, { type: mimeType }), {
      family: face.familyName || family.family,
      weight: face.weight,
      style: face.style === 'italic' ? 'italic' : 'normal',
    });
    return {
      kind: 'font',
      family: imported.family,
      resources: [withOrigin(imported, item.key, options.kind)],
    };
  }
  async function loadAsset(
    provider: ExternalResourceProvider,
    item: AssetItem,
    asset: ExternalAsset,
    signal?: AbortSignal,
  ): Promise<AssetContent> {
    const blob = await provider.fetchBlob(asset.contentUrl, signal);
    signal?.throwIfAborted();
    // A catalogue may serve a face as application/octet-stream, so trust the item's own kind and the signature too.
    const font =
      asset.kinds.includes('font') || blob.type.startsWith('font/')
        ? fontMimeType(new Uint8Array(await blob.slice(0, 4).arrayBuffer()), asset.title, blob.type)
        : undefined;
    if (font) {
      const imported = await importFont(new File([blob], asset.title, { type: font }));
      return {
        kind: 'font',
        family: imported.family,
        resources: [withOrigin(imported, item.key, options.kind)],
      };
    }
    const { resource } = await importAsset(new File([blob], asset.title, { type: blob.type }), undefined, undefined, {
      preserveSvg: true,
    });
    return { kind: 'graphic', resource: withOrigin(resource, item.key, options.kind) };
  }

  return {
    id: options.kind,
    kind: options.kind,
    label: options.label,
    account: options.account,
    kinds: ['graphic', 'font'],
    connected: () => !!options.provider() && isOnline(),
    actions: () => (options.favorites ? ['insert', 'favorite'] : ['insert']),
    async search(search) {
      const provider = required();
      const page = Math.max(1, Number.parseInt(search.cursor ?? '1', 10) || 1);
      const pageSize = search.pageSize ?? 48;
      if (search.kind === 'font') {
        const result = await provider.searchFonts({
          query: search.query || undefined,
          page,
          pageSize,
          ...(search.signal ? { signal: search.signal } : {}),
        });
        search.signal?.throwIfAborted();
        return {
          items: result.items.map((font) => ({
            key: remember('font/' + font.id, font),
            kind: 'font' as const,
            title: font.family,
            detail: font.category,
            previewUrl: font.previewUrl,
            offline: false,
            ...(options.favorites?.isRemoteFavorite('font', font.id) ? { favorite: true } : {}),
          })),
          total: result.total,
          ...(result.page < result.pages ? { next: String(result.page + 1) } : {}),
        };
      }
      if (search.kind !== 'graphic') return { items: [], total: 0 };
      const result = await provider.searchAssets({
        query: search.query || undefined,
        page,
        pageSize,
        ...(search.signal ? { signal: search.signal } : {}),
      });
      search.signal?.throwIfAborted();
      return {
        items: result.items
          .filter((asset) => !asset.kinds.includes('font'))
          .map((asset) => ({
            key: remember('asset/' + asset.id, asset),
            kind: 'graphic' as const,
            title: asset.title,
            detail: asset.category,
            previewUrl: asset.previewUrl,
            offline: false,
            ...(options.favorites?.isRemoteFavorite('asset', asset.id) ? { favorite: true } : {}),
          })),
        total: result.total,
        ...(result.page < result.pages ? { next: String(result.page + 1) } : {}),
      };
    },
    ...(options.favorites
      ? {
          async favorite(item: AssetItem) {
            const value = record(item);
            await options.favorites!.favoriteRemote('family' in value ? 'font' : 'asset', value);
          },
        }
      : {}),
    async load(item, signal): Promise<AssetContent> {
      const value = record(item);
      const provider = required();
      return 'family' in value ? loadFont(provider, item, value, signal) : loadAsset(provider, item, value, signal);
    },
    /** Catalog previews need the connection's token. Fonts are rendered as their family name in their own face. */
    async preview(item, signal) {
      const value = record(item);
      const path =
        'family' in value
          ? `${value.previewUrl}${value.previewUrl.includes('?') ? '&' : '?'}text=${encodeURIComponent(value.family)}&size=40`
          : value.previewUrl;
      return required().fetchBlob(path, signal);
    },
  };
}

/**
 * One source per enabled connection: the MakersBrain catalog connection becomes "MakersBrain library" and
 * every other connection an external source named after itself.
 */
export function externalAssetSources(
  manager: Pick<ExternalResourceConnectionManager, 'connections' | 'provider'>,
  options: { online?: () => boolean; libraryLabel?: string; favorites?: RemoteFavorites } = {},
): AssetSource[] {
  const library = catalogConnection(manager)?.id;
  // Keys must match what asset-placement records for the same connection (see providerSourceKind).
  return manager
    .connections()
    .filter((connection) => connection.enabled)
    .map((connection) =>
      createExternalAssetSource({
        provider: () => manager.provider(connection.id),
        kind: connection.id === library ? 'library' : 'external',
        account: connection.id,
        label: connection.id === library ? (options.libraryLabel ?? 'MakersBrain library') : connection.name,
        online: options.online,
        favorites: options.favorites,
      }),
    );
}
