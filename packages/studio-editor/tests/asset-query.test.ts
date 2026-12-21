// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, expect, it, vi } from 'vitest';
import { flushSync } from 'svelte';
import { createAssetQueryController } from '../src/ui/assets/asset-query.svelte.js';
import { effectScope, reactiveValue } from './helpers/runes.svelte.js';
import type {
  ExternalResourcePage,
  ExternalAsset,
  ExternalResourceProvider,
} from '../src/sources/external-resources/types.js';

const cleanup: Array<() => void> = [];
afterEach(() => {
  cleanup.splice(0).forEach((dispose) => dispose());
  vi.useRealTimers();
});
function fixture() {
  const input = reactiveValue({ query: '', enabled: true });
  const searchAssets = vi.fn(async (): Promise<ExternalResourcePage<ExternalAsset>> => ({
    items: [],
    total: 0,
    page: 1,
    pages: 1,
  }));
  const provider: ExternalResourceProvider = {
    connectionId: 'test',
    kind: 'test',
    displayName: 'Test',
    searchAssets,
    searchFonts: async () => ({ items: [], total: 0, page: 1, pages: 1 }),
    fetchBlob: async () => new Blob(),
  };
  const scope = effectScope(() =>
    createAssetQueryController({
      query: () => input.query,
      category: () => '',
      kind: () => 'assets',
      providerFilter: () => '',
      provider: () => provider,
      enabled: () => input.enabled,
      onSchedule: vi.fn(),
      clearProviderFilter: vi.fn(),
      pageSize: 24,
    }),
  );
  cleanup.push(() => {
    scope.value.dispose();
    scope.dispose();
  });
  scope.value.start();
  flushSync();
  return { input, searchAssets, controller: scope.value };
}

it('debounces edits and retries a failed page without rendering a panel', async () => {
  vi.useFakeTimers();
  const f = fixture();
  f.searchAssets.mockRejectedValueOnce(new Error('offline'));
  f.input.query = 'latest';
  flushSync();
  await vi.advanceTimersByTimeAsync(249);
  expect(f.searchAssets).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(f.searchAssets).toHaveBeenCalledWith({
    query: 'latest',
    categories: undefined,
    providers: undefined,
    page: 1,
    pageSize: 24,
  });
  expect(f.controller.searchError).toBe('offline');
  await f.controller.searchRemote(2);
  expect(f.searchAssets).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
  expect(f.controller.searchError).toBe('');
  expect(f.controller.remoteLoading).toBe(false);
});

it('discards a response as soon as the query changes and cancels inactive timers', async () => {
  vi.useFakeTimers();
  const f = fixture();
  let resolve!: (page: ExternalResourcePage<ExternalAsset>) => void;
  f.searchAssets.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    }),
  );
  await vi.advanceTimersByTimeAsync(250);
  f.input.query = 'changed';
  flushSync();
  resolve({ items: [], total: 123, page: 9, pages: 10 });
  await Promise.resolve();
  expect(f.controller.remoteTotal).toBe(0);
  expect(f.controller.remotePage).toBe(1);
  f.input.enabled = false;
  flushSync();
  await vi.advanceTimersByTimeAsync(300);
  expect(f.searchAssets).toHaveBeenCalledOnce();
});
