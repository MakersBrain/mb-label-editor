// SPDX-License-Identifier: AGPL-3.0-or-later
import { EditorDatabase } from '../persistence/database.js';
import type { StudioAssetServices } from '../services.js';
import { createBrowserAssetSource } from '../sources/browser.js';
import { createExternalAssetSource } from '../sources/external.js';
import { providerSourceKind } from '../sources/external-resources/settings.js';
import type { ExternalResourceProvider } from '../sources/external-resources/types.js';
import { createAssetSourceRegistry } from '../sources/registry.js';
import type { AssetSource, AssetSourceRegistry } from '../sources/types.js';
import { createAssetLibrary } from './assets/asset-library.svelte.js';

export interface DefaultServicesOptions {
  /** The host's library. Without one, This browser and file imports share one of the editor's own. */
  library?: StudioAssetServices['library'];
  /** The connection the default sources offer beside This browser, read each time the chooser lists its sources. */
  resourceProvider: () => ExternalResourceProvider | undefined;
}

/**
 * What the editor uses when the host gives no asset library or asset sources: a library in a new `EditorDatabase`,
 * and sources for This browser and the `resourceProvider` connection. The sources are built the first time they are
 * read, so an editor whose host gives sources opens no second database.
 */
export function createDefaultServices({
  library = createAssetLibrary(new EditorDatabase()),
  resourceProvider,
}: DefaultServicesOptions) {
  let sources: AssetSourceRegistry | undefined;
  function defaultSources() {
    const browser = createBrowserAssetSource({ library, database: new EditorDatabase() });
    let external: { provider: ExternalResourceProvider; source: AssetSource } | undefined;
    return createAssetSourceRegistry(() => {
      const provider = resourceProvider();
      if (!provider) return [browser];
      if (external?.provider !== provider)
        external = {
          provider,
          source: createExternalAssetSource({
            provider: () => provider,
            kind: providerSourceKind(provider),
            account: provider.connectionId,
            label: provider.displayName,
            favorites: library,
          }),
        };
      return [browser, external.source];
    });
  }
  return {
    assets: {
      library,
      get sources() {
        return (sources ??= defaultSources());
      },
    },
  };
}
