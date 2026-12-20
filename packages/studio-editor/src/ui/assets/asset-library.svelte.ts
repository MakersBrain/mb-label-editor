// SPDX-License-Identifier: AGPL-3.0-or-later
import { SvelteDate, SvelteSet } from 'svelte/reactivity';
import type { EditorDatabase } from '../../persistence/database.js';
import type { CatalogueAsset } from '../../sources/catalogue.js';
import type { Resource } from '../../model/model.js';
import type { ExternalAsset, ExternalFont } from '../../sources/external-resources/types.js';
import type { AssetLibrary } from '../../sources/library.js';

/**
 * Browser-library state and its existing persistence keys. The result satisfies `AssetLibrary`, what the asset
 * sources use, and keeps its full type for the UI.
 */
export function createAssetLibrary(
  database: Pick<EditorDatabase, 'entries' | 'get' | 'put' | 'delete' | 'saveRecent' | 'saveAsset'>,
) {
  let privateAssets = $state.raw<CatalogueAsset[]>([]);
  let savedResources = $state.raw<Resource[]>([]);
  let favorites = $state.raw(new SvelteSet<string>());
  let recents = $state.raw<string[]>([]);
  let remoteFavorites: { assets: Record<string, ExternalAsset>; fonts: Record<string, ExternalFont> } = {
    assets: {},
    fonts: {},
  };
  async function restoreLocalAssets() {
    const stored = await database.entries<unknown>('assets');
    privateAssets = stored
      .map((item) => item.value)
      .filter(
        (item): item is CatalogueAsset =>
          !!item && typeof item === 'object' && 'visibility' in item && item.visibility === 'private',
      );
    savedResources = stored
      .map((item) => item.value)
      .filter((item): item is Resource => !!item && typeof item === 'object' && 'mimeType' in item && 'data' in item);
    favorites = new SvelteSet((await database.get<string[]>('preferences', 'asset-favorites')) ?? []);
    const savedFavorites = await database.get<typeof remoteFavorites>('preferences', 'asset-remote-favorites');
    if (savedFavorites && typeof savedFavorites === 'object')
      remoteFavorites = { assets: savedFavorites.assets ?? {}, fonts: savedFavorites.fonts ?? {} };
    recents = (await database.get<string[]>('preferences', 'asset-recents')) ?? [];
  }

  async function remember(id: string) {
    recents = [id, ...recents.filter((item) => item !== id)].slice(0, 24);
    await database.put('preferences', 'asset-recents', recents);
    await database.saveRecent({ id, kind: 'asset', openedAt: new SvelteDate().toISOString() });
  }
  async function favorite(id: string) {
    favorites = new SvelteSet(favorites);
    favorites.has(id) ? favorites.delete(id) : favorites.add(id);
    await database.put('preferences', 'asset-favorites', [...favorites]);
  }
  const isRemoteFavorite = (kind: 'asset' | 'font', id: string) =>
    kind === 'asset' ? id in remoteFavorites.assets : id in remoteFavorites.fonts;
  async function favoriteRemote(kind: 'asset' | 'font', item: ExternalAsset | ExternalFont) {
    const bucket = kind === 'asset' ? { ...remoteFavorites.assets } : { ...remoteFavorites.fonts };
    if (item.id in bucket) delete bucket[item.id];
    else bucket[item.id] = structuredClone(item) as never;
    remoteFavorites =
      kind === 'asset'
        ? { ...remoteFavorites, assets: bucket as Record<string, ExternalAsset> }
        : { ...remoteFavorites, fonts: bucket as Record<string, ExternalFont> };
    await database.put('preferences', 'asset-remote-favorites', remoteFavorites);
  }
  async function saveResource(resource: Resource) {
    await database.saveAsset(resource);
    savedResources = [resource, ...savedResources.filter((value) => value.sha256 !== resource.sha256)];
  }
  /** Deletes a saved resource (stored under its content hash) from this browser. */
  async function removeResource(sha256: string) {
    await database.delete('assets', sha256);
    savedResources = savedResources.filter((value) => value.sha256 !== sha256);
  }
  async function removeLocal(id: string) {
    await database.delete('assets', 'catalogue:' + id);
    privateAssets = privateAssets.filter((item) => item.id !== id);
  }
  async function importCollection(value: CatalogueAsset[] | { assets: CatalogueAsset[] }) {
    const imported = (Array.isArray(value) ? value : value.assets).map((item) => ({
      ...item,
      visibility: 'private' as const,
      redistributionStatus: 'private-only' as const,
    }));
    for (const item of imported) await database.put('assets', `catalogue:${item.id}`, item);
    privateAssets = [...privateAssets, ...imported];
    return imported;
  }
  const library = {
    get privateAssets() {
      return privateAssets;
    },
    get savedResources() {
      return savedResources;
    },
    get favorites() {
      return favorites;
    },
    get recents() {
      return recents;
    },
    get remoteFavorites() {
      return remoteFavorites;
    },
    restore: restoreLocalAssets,
    remember,
    favorite,
    isRemoteFavorite,
    favoriteRemote,
    saveResource,
    removeResource,
    removeLocal,
    importCollection,
  };
  return library satisfies AssetLibrary;
}
