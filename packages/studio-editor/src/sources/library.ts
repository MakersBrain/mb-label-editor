// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CatalogueAsset } from './catalogue.js';
import type { Resource } from '../model/model.js';

/**
 * The browser asset library as the asset sources use it: private artwork, saved resources and favourites kept in
 * IndexedDB. `createAssetLibrary` returns one; sources take it as a parameter instead of importing the ui layer.
 */
export interface AssetLibrary {
  readonly privateAssets: readonly CatalogueAsset[];
  readonly savedResources: readonly Resource[];
  readonly favorites: ReadonlySet<string>;
  /** Loads the stored library. */
  restore(): Promise<void>;
  remember(id: string): Promise<void>;
  favorite(id: string): Promise<void>;
  saveResource(resource: Resource): Promise<void>;
  /** Deletes a saved resource, stored under its content hash. */
  removeResource(sha256: string): Promise<void>;
  removeLocal(id: string): Promise<void>;
}
