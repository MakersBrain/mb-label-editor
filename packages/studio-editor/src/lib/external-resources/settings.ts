// SPDX-License-Identifier: AGPL-3.0-or-later
import { ExternalResourceConnectionManager } from './manager.js';
import { assetCatalogProviderFactory } from './asset-catalog-provider.js';
import type { ExternalResourceConnection, ExternalResourceProvider, ExternalResourceProviderFactory } from './types.js';

export const resourceConnectionsKey = 'mb-external-resource-connections-v1';
export const selectedResourceKey = 'mb-external-resource-selected-v1';
/** The connection created for the MakersBrain asset catalog (`mbs-assets`) on first run. */
export const catalogConnectionId = 'default-asset-catalog';
const catalogKind = assetCatalogProviderFactory.kind;
const legacyUrlKey = 'mb-asset-catalog-url';
const legacyTokenKey = 'mb-asset-catalog-token';

export type SettingsStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The MakersBrain catalog connection: the default one, else the first catalog connection. */
export function catalogConnection(
  manager: Pick<ExternalResourceConnectionManager, 'connections'>,
): ExternalResourceConnection | undefined {
  const connections = manager.connections();
  return (
    connections.find((item) => item.id === catalogConnectionId && item.providerKind === catalogKind) ??
    connections.find((item) => item.providerKind === catalogKind)
  );
}

/**
 * The asset source a provider feeds: the catalog connection (`catalogConnection`) is the MakersBrain library,
 * any other connection an external source, as in `externalAssetSources`. Without the connections, only the
 * default catalog connection counts as the library.
 */
export function providerSourceKind(
  provider: Pick<ExternalResourceProvider, 'connectionId'>,
  manager?: Pick<ExternalResourceConnectionManager, 'connections'>,
): 'library' | 'external' {
  const library = manager ? catalogConnection(manager)?.id : catalogConnectionId;
  return provider.connectionId === library ? 'library' : 'external';
}

function readConnections(storage: SettingsStorage): ExternalResourceConnection[] | undefined {
  try {
    const value = JSON.parse(storage.getItem(resourceConnectionsKey) ?? 'null');
    return Array.isArray(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

export interface CatalogServerSettings {
  url: string;
  enabled: boolean;
  /** Tokens live in memory for this tab only; this says whether one is set, never what it is. */
  hasToken: boolean;
}

/**
 * Loads external resource connections from browser storage, migrating the legacy catalog URL and token,
 * and exposes the catalog server settings (URL and token) for a "Storage and sync" screen. Connection
 * metadata is persisted; tokens never are.
 */
export function loadExternalResourceSettings(
  storage: SettingsStorage,
  options: { defaultCatalogUrl?: string; factories?: ExternalResourceProviderFactory[] } = {},
) {
  const legacyUrl = storage.getItem(legacyUrlKey) ?? options.defaultCatalogUrl ?? '';
  const initial =
    readConnections(storage) ??
    (legacyUrl
      ? [
          {
            version: 1 as const,
            id: catalogConnectionId,
            name: 'MakersBrain assets',
            providerKind: catalogKind,
            endpoint: legacyUrl,
            enabled: true,
          },
        ]
      : []);
  const manager = new ExternalResourceConnectionManager(
    options.factories ?? [assetCatalogProviderFactory],
    initial,
    storage.getItem(selectedResourceKey) ?? '',
  );
  const legacyToken = storage.getItem(legacyTokenKey) ?? '';
  if (legacyToken && manager.selectedId()) manager.setSessionToken(manager.selectedId(), legacyToken);
  storage.removeItem(legacyTokenKey);
  storage.removeItem(legacyUrlKey);

  function save(connections = manager.connections()) {
    storage.setItem(resourceConnectionsKey, JSON.stringify(connections));
  }
  function select(id: string) {
    manager.select(id);
    const selected = manager.selectedId();
    if (selected) storage.setItem(selectedResourceKey, selected);
    else storage.removeItem(selectedResourceKey);
    return manager.selected();
  }
  save();

  return {
    manager,
    /** Persists connection metadata, e.g. after the connections panel changes it. */
    save,
    /** Selects the active connection and remembers it. */
    select,
    catalogServer(): CatalogServerSettings | undefined {
      const connection = catalogConnection(manager);
      return connection
        ? { url: connection.endpoint, enabled: connection.enabled, hasToken: manager.hasSessionToken(connection.id) }
        : undefined;
    },
    /**
     * Points the MakersBrain library at a catalog server. A token, when given, is kept for this tab only;
     * an empty string clears it and `undefined` keeps the current one, unless the URL changed: a token is
     * never carried over to another server.
     */
    setCatalogServer(value: { url: string; token?: string; enabled?: boolean }) {
      const existing = catalogConnection(manager);
      const connection = manager.upsert({
        id: existing?.id ?? catalogConnectionId,
        name: existing?.name ?? 'MakersBrain assets',
        providerKind: catalogKind,
        endpoint: value.url,
        enabled: value.enabled ?? existing?.enabled ?? true,
      });
      if (value.token !== undefined) manager.setSessionToken(connection.id, value.token);
      save();
      return connection;
    },
  };
}
export type ExternalResourceSettings = ReturnType<typeof loadExternalResourceSettings>;
