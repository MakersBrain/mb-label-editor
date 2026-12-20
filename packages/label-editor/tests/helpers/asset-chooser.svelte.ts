// SPDX-License-Identifier: AGPL-3.0-or-later
import { flushSync, mount, tick, unmount } from 'svelte';
import AssetChooser from '../../src/lib/components/AssetChooser.svelte';
import { createAssetSourceRegistry } from '../../src/lib/asset-sources/registry.js';
import { assetKey, type AssetPage, type AssetSource, type AssetSourceKind } from '../../src/lib/asset-sources/types.js';

/**
 * Mounts the Assets chooser over This browser and a catalog whose searches answer only when the test settles
 * them, and ignore abort signals, so the chooser alone must keep stale answers out.
 */
export function mountAssetChooser(target: HTMLElement) {
  const pending: Array<{
    source: string;
    kind: string;
    query?: string;
    reads: number;
    resolve(label: string): void;
    reject(error: Error): void;
  }> = [];
  function source(id: string, kind: AssetSourceKind, label: string): AssetSource {
    return {
      id,
      kind,
      label,
      account: '',
      kinds: ['graphic', 'font', 'template'],
      connected: () => true,
      actions: () => ['insert'],
      search: (search) =>
        new Promise<AssetPage>((resolve, reject) => {
          const entry = {
            source: id,
            kind: search.kind,
            query: search.query,
            reads: 0,
            resolve: (title: string) =>
              resolve({
                total: 1,
                get items() {
                  entry.reads++;
                  return [{ key: assetKey(id, '', title), kind: search.kind, title }];
                },
              }),
            reject,
          };
          pending.push(entry);
        }),
      load: async () => {
        throw new Error('Not used');
      },
    };
  }
  const registry = createAssetSourceRegistry([
    source('browser', 'browser', 'This browser'),
    source('library', 'library', 'MakersBrain library'),
  ]);
  let active = $state(true);
  const component = mount(AssetChooser, {
    target,
    props: {
      registry,
      get active() {
        return active;
      },
      onInsert: () => {},
    },
  });
  flushSync();
  return {
    requests: () => pending.map(({ source, kind, query, reads }, index) => ({ source, kind, query, reads, index })),
    async settle(index: number, label: string, fail = false) {
      if (fail) pending[index].reject(new Error(label));
      else pending[index].resolve(label);
      await tick();
    },
    setActive(value: boolean) {
      active = value;
      flushSync();
    },
    dispose: () => unmount(component),
  };
}
