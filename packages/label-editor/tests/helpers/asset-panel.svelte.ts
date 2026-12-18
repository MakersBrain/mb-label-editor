// SPDX-License-Identifier: AGPL-3.0-or-later
import { flushSync, mount, tick, unmount } from 'svelte';
import AssetPanel from '../../src/lib/components/AssetPanel.svelte';
import { createEditorStore } from '../../src/lib/store.svelte.js';
import { defaultDocument } from '../../src/lib/model.js';
import type { ExternalResourceProvider } from '../../src/lib/external-resources/types.js';

export function mountAssetPanel(target: HTMLElement) {
  const pending: Array<{
    provider: string;
    kind: string;
    query?: string;
    categories?: string[];
    reads: number;
    resolve(label: string): void;
    reject(error: Error): void;
  }> = [];
  function request<T>(
    name: string,
    kind: string,
    query: string | undefined,
    value: (label: string, read: () => void) => T,
    categories?: string[],
  ) {
    return new Promise<T>((resolve, reject) => {
      const entry = {
        provider: name,
        kind,
        query,
        categories,
        reads: 0,
        resolve: (label: string) =>
          resolve(
            value(label, () => {
              entry.reads++;
            }),
          ),
        reject,
      };
      pending.push(entry);
    });
  }
  function makeProvider(name: string): ExternalResourceProvider {
    return {
      connectionId: name,
      kind: 'test',
      displayName: name,
      searchAssets: (options) =>
        request(
          name,
          'assets',
          options?.query,
          (label, read) => ({
            page: 1,
            pages: 1,
            total: 1,
            get items() {
              read();
              return [
                { id: label, title: label, category: '', provider: name, kinds: [], previewUrl: '', contentUrl: '' },
              ];
            },
          }),
          options?.categories,
        ),
      searchFonts: (options) =>
        request(
          name,
          'fonts',
          options?.query,
          (label, read) => ({
            page: 1,
            pages: 1,
            total: 1,
            get items() {
              read();
              return [
                {
                  id: label,
                  family: label,
                  category: '',
                  provider: name,
                  availability: 'cached',
                  license: '',
                  variants: [],
                  faces: [],
                  previewUrl: '',
                },
              ];
            },
          }),
          options?.categories,
        ),
      assetFacets: (query) =>
        request(name, 'asset-facets', query, (label, read) => ({
          providers: [],
          get categories() {
            read();
            return [{ value: label, count: 1 }];
          },
        })),
      fontFacets: (query) =>
        request(name, 'font-facets', query, (label, read) => ({
          providers: [],
          get categories() {
            read();
            return [{ value: label, count: 1 }];
          },
        })),
      fetchBlob: async () => new Blob(),
    };
  }
  let provider = $state.raw(makeProvider('first'));
  let active = $state(true);
  const component = mount(AssetPanel, {
    target,
    props: {
      editor: createEditorStore(defaultDocument()),
      get resourceProvider() {
        return provider;
      },
      get active() {
        return active;
      },
    },
  });
  flushSync();
  return {
    requests: () =>
      pending.map(({ provider, kind, query, categories, reads }, index) => ({
        provider,
        kind,
        query,
        categories,
        reads,
        index,
      })),
    async settle(index: number, label: string, fail = false) {
      if (fail) pending[index].reject(new Error(label));
      else pending[index].resolve(label);
      await tick();
    },
    setProvider(name: string) {
      provider = makeProvider(name);
      flushSync();
    },
    setActive(value: boolean) {
      active = value;
      flushSync();
    },
    dispose: () => unmount(component),
  };
}
