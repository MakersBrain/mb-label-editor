// SPDX-License-Identifier: AGPL-3.0-or-later
import { untrack } from 'svelte';
import type { ExternalAsset, ExternalFont, ExternalResourceProvider } from '../../sources/external-resources/types.js';

export function createAssetQueryController(options: {
  query(): string;
  category(): string;
  kind(): 'assets' | 'fonts';
  providerFilter(): string;
  provider(): ExternalResourceProvider | undefined;
  enabled(): boolean;
  onSchedule(): void;
  clearProviderFilter(): void;
  pageSize: number;
}) {
  const query = $derived(options.query());
  const category = $derived(options.category());
  const remoteKind = $derived(options.kind());
  const providerFilter = $derived(options.providerFilter());
  const resourceProvider = $derived(options.provider());
  const active = $derived(options.enabled());
  const pageSize = options.pageSize;
  let searchStatus = $state('');
  let searchError = $state('');
  let remotePage = $state(1);
  let remotePages = $state(1);
  let remoteTotal = $state(0);
  let remoteAssets = $state.raw<ExternalAsset[]>([]);
  let remoteFonts = $state.raw<ExternalFont[]>([]);
  let remoteLoading = $state(false);
  let mounted = $state(false);
  let timer = $state.raw<ReturnType<typeof setTimeout> | undefined>();
  let requestSequence = 0;
  let facetSequence = 0;
  let facetCategories: { value: string; count: number }[] = $state.raw([]);
  let facetProviders: { value: string; count: number }[] = $state.raw([]);
  // Remote search and facets follow the query inputs; the work itself runs untracked so it cannot re-trigger the effect.
  $effect(() => {
    const inputs = `${query}\u0000${category}\u0000${remoteKind}\u0000${providerFilter}`;
    if (mounted && active && resourceProvider && inputs) untrack(scheduleRemoteSearch);
    return () => untrack(cancelRemoteSearch);
  });
  $effect(() => {
    const inputs = `${query}\u0000${remoteKind}`;
    if (mounted && active && resourceProvider && inputs) untrack(() => loadFacets()).catch(() => {});
    return () => {
      facetSequence += 1;
    };
  });
  async function loadFacets() {
    const provider = resourceProvider;
    const sequence = ++facetSequence;
    if (!provider) {
      facetCategories = [];
      facetProviders = [];
      return;
    }
    const loader = remoteKind === 'assets' ? provider.assetFacets : provider.fontFacets;
    if (!loader) {
      facetCategories = [];
      facetProviders = [];
      return;
    }
    try {
      const facets = await loader.call(provider, query);
      if (sequence !== facetSequence) return;
      facetCategories = facets.categories.slice(0, 16);
      facetProviders = facets.providers;
      if (providerFilter && !facetProviders.some((item) => item.value === providerFilter))
        options.clearProviderFilter();
    } catch {
      if (sequence !== facetSequence) return;
      facetCategories = [];
      facetProviders = [];
    }
  }
  function cancelRemoteSearch() {
    if (timer) clearTimeout(timer);
    timer = undefined;
    requestSequence += 1;
    remoteLoading = false;
  }
  function scheduleRemoteSearch() {
    options.onSchedule();
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void searchRemote(1), 250);
  }

  async function searchRemote(nextPage: number) {
    if (!mounted || !active || !resourceProvider) return;
    const provider = resourceProvider;
    const kind = remoteKind;
    const sequence = ++requestSequence;
    remoteLoading = true;
    try {
      const common = {
        query,
        categories: category ? [category] : undefined,
        providers: providerFilter ? [providerFilter] : undefined,
        page: nextPage,
        pageSize,
      };
      const result = kind === 'assets' ? await provider.searchAssets(common) : await provider.searchFonts(common);
      if (sequence !== requestSequence) return;
      remotePage = result.page;
      remotePages = result.pages;
      remoteTotal = result.total;
      if (kind === 'assets') {
        remoteAssets = result.items as ExternalAsset[];
        remoteFonts = [];
      } else {
        remoteFonts = result.items as ExternalFont[];
        remoteAssets = [];
      }
      searchStatus = `${result.total} ${kind} from ${provider.displayName}.`;
      searchError = '';
    } catch (error) {
      if (sequence === requestSequence) {
        searchStatus = '';
        searchError = message(error);
      }
    } finally {
      if (sequence === requestSequence) remoteLoading = false;
    }
  }

  return {
    get remotePage() {
      return remotePage;
    },
    get remotePages() {
      return remotePages;
    },
    get remoteTotal() {
      return remoteTotal;
    },
    get remoteAssets() {
      return remoteAssets;
    },
    get remoteFonts() {
      return remoteFonts;
    },
    get remoteLoading() {
      return remoteLoading;
    },
    get facetCategories() {
      return facetCategories;
    },
    get facetProviders() {
      return facetProviders;
    },
    get searchStatus() {
      return searchStatus;
    },
    get searchError() {
      return searchError;
    },
    searchRemote,
    start() {
      mounted = true;
    },
    dispose() {
      mounted = false;
      cancelRemoteSearch();
      facetSequence += 1;
    },
  };
}
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
