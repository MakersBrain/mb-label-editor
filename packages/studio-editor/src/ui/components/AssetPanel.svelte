<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script module lang="ts">
  import type { Snippet } from 'svelte';
  import type { Point, Resource } from '../../model/model.js';
  import type { CatalogueAsset } from '../../sources/catalogue.js';

  export interface PersonalAssetContext {
    active: boolean;
    selected?: CatalogueAsset;
    saved: Resource[];
    keep(item: CatalogueAsset): Promise<void>;
    useBrowser(): void;
    drag(event: DragEvent, label: string, place: (point: Point) => Promise<void> | void): void;
    endDrag(): void;
  }
  export interface PersonalAssetPanel {
    label: string;
    saveLabel: string;
  }
</script>

<script lang="ts">
  import { createAssetPlacement } from '../../sources/asset-placement.js';
  import { createAssetLibrary } from '../assets/asset-library.svelte.js';
  import { createAssetQueryController } from '../assets/asset-query.svelte.js';
  import { downloadBytes } from '../../formats/browser-files.js';
  import { onMount, untrack } from 'svelte';
  import type { EditorStore } from '../store.svelte.js';
  import type { PrinterSdk } from '../../engine/sdk-types.js';
  import { AssetCatalogue } from '../../sources/catalogue.js';
  import type {
    ExternalAsset,
    ExternalFont,
    ExternalResourceProvider,
  } from '../../sources/external-resources/types.js';
  import { EditorDatabase } from '../../persistence/database.js';
  import RemoteAssetPreview from './RemoteAssetPreview.svelte';
  import { assetDrag, ASSET_DRAG_TYPE } from '../assets/asset-drag.svelte.js';
  import manifest from '../../../assets/public-catalogue.json';
  import { bundledFonts, bundledFontName as bundledName } from '../../sources/fonts/bundled-fonts.js';

  interface Props {
    personalAssets?: PersonalAssetPanel;
    personalPanel?: Snippet<[PersonalAssetContext]>;
    editor: EditorStore;
    sdk?: PrinterSdk;
    resourceProvider?: ExternalResourceProvider;
    /** False while the panel sits in a hidden tab, so it does not query the catalogue in the background. */ active?: boolean;
  }
  let { editor, sdk, resourceProvider, personalAssets, personalPanel, active = true }: Props = $props();

  const library = createAssetLibrary(new EditorDatabase());
  const { favorite, isRemoteFavorite, favoriteRemote } = library;
  const pageSize = 24;
  let status = $state('');
  let source = $state<'service' | 'browser' | 'personal'>(untrack(() => resourceProvider) ? 'service' : 'browser');
  let toUpload = $state.raw<CatalogueAsset>();
  const personalContext = $derived<PersonalAssetContext>({
    active,
    selected: toUpload,
    saved: library.savedResources,
    keep: async (item) => {
      await library.importCollection([item]);
    },
    useBrowser: () => {
      source = 'browser';
      page = 0;
    },
    drag: dragTile,
    endDrag: () => endDrag(),
  });
  const filters = $state({
    browser: { query: '', category: '' },
    service: { query: '', category: '' },
  });
  const filter = $derived(filters[source === 'service' ? 'service' : 'browser']);
  let remoteKind = $state<'assets' | 'fonts'>('assets');
  const privateAssets = $derived(library.privateAssets);
  const favorites = $derived(library.favorites);
  /** Catalogue favourites keep the whole record so they can be shown without a search. */
  let onlyFavorites = $state(false);
  const recents = $derived(library.recents);
  let page = $state(0);
  let imageProfile = $state<'photo' | 'logo' | 'line-art'>('photo');
  let providerFilter = $state('');
  /** Tile the user clicked; placing happens from the detail strip or by double-click. */
  let selected:
    | { kind: 'local'; item: CatalogueAsset }
    | { kind: 'asset'; item: ExternalAsset }
    | { kind: 'font'; item: ExternalFont }
    | undefined = $state.raw();
  let importOpen = $state(false);

  const queries = createAssetQueryController({
    // Both search and facet requests must only see terms entered in the catalogue.
    query: () => filters.service.query,
    category: () => filters.service.category,
    kind: () => remoteKind,
    providerFilter: () => providerFilter,
    provider: () => resourceProvider,
    enabled: () => active && source === 'service',
    onSchedule: () => {
      status = '';
    },
    clearProviderFilter: () => {
      providerFilter = '';
    },
    pageSize,
  });

  const placement = createAssetPlacement({
    get editor() {
      return editor;
    },
    get sdk() {
      return sdk;
    },
    get provider() {
      return resourceProvider;
    },
    get profile() {
      return imageProfile;
    },
    library,
    status: (value) => {
      status = value;
    },
    refresh: () => queries.searchRemote(queries.remotePage),
  });
  const { use, useRemoteAsset, useRemoteFont, useBundledFont } = placement;

  const catalogue = $derived(
    new AssetCatalogue([
      ...(manifest as CatalogueAsset[]).filter((item) => item.visibility === 'public'),
      ...privateAssets,
    ]),
  );
  const all = $derived(
    catalogue
      .search({ query: filters.browser.query, category: filters.browser.category || undefined })
      .filter((item) => !onlyFavorites || favorites.has(item.id))
      .sort((a, b) => recents.indexOf(b.id) - recents.indexOf(a.id)),
  );
  function matchesFavorite(text: string, category: string) {
    const search = filters.service;
    return (
      (!search.category || search.category === category) &&
      text.toLowerCase().includes(search.query.trim().toLowerCase())
    );
  }
  const favoriteAssets = $derived(
    Object.values(library.remoteFavorites.assets).filter((item) =>
      matchesFavorite(`${item.title} ${item.category} ${item.provider}`, item.category),
    ),
  );
  const favoriteFonts = $derived(
    Object.values(library.remoteFavorites.fonts).filter((item) =>
      matchesFavorite(`${item.family} ${item.category} ${item.provider}`, item.category),
    ),
  );
  const shownAssets = $derived(onlyFavorites ? favoriteAssets : queries.remoteAssets);
  const shownFonts = $derived(onlyFavorites ? favoriteFonts : queries.remoteFonts);
  const favoriteCount = $derived(
    source === 'service'
      ? remoteKind === 'assets'
        ? Object.keys(library.remoteFavorites.assets).length
        : Object.keys(library.remoteFavorites.fonts).length
      : favorites.size,
  );
  const results = $derived(all.slice(page * pageSize, (page + 1) * pageSize));
  const pages = $derived(Math.max(1, Math.ceil(all.length / pageSize)));
  const localCategories = $derived.by(() => {
    const counts: Record<string, number> = {};
    for (const asset of catalogue.search({ query: filters.browser.query }))
      counts[asset.category] = (counts[asset.category] ?? 0) + 1;
    return Object.keys(counts)
      .sort()
      .map((value) => ({ value, count: counts[value] }));
  });
  const chips = $derived(source === 'service' ? queries.facetCategories : localCategories);
  /** Switching source or kind drops the detail strip, which belongs to the previous list. */
  $effect(() => {
    const scope = `${source}:${remoteKind}`;
    if (scope)
      untrack(() => {
        selected = undefined;
      });
  });

  onMount(() => {
    queries.start();
    void library.restore();
    return () => {
      queries.dispose();
    };
  });

  function toggleCategory(value: string) {
    filter.category = filter.category === value ? '' : value;
    page = 0;
  }
  function placeSelected() {
    if (!selected) return;
    if (selected.kind === 'local') void use(selected.item);
    else if (selected.kind === 'asset') void useRemoteAsset(selected.item);
    else void useRemoteFont(selected.item);
  }
  const isSelected = (kind: string, id: string) => selected?.kind === kind && selected.item.id === id;
  /** Font previews are rendered by the catalogue; the family name set in its own face reads like a type specimen. */
  const fontSample = (item: ExternalFont, text = item.family, size = 40) =>
    `${item.previewUrl}?text=${encodeURIComponent(text)}&size=${size}`;
  function toggleFavoriteFor(entry: NonNullable<typeof selected>) {
    if (entry.kind === 'local') void favorite(entry.item.id);
    else void favoriteRemote(entry.kind, entry.item);
  }
  const isFavoriteEntry = (entry: NonNullable<typeof selected>) =>
    entry.kind === 'local' ? favorites.has(entry.item.id) : isRemoteFavorite(entry.kind, entry.item.id);
  /** Starts a drag the canvas can resolve into a drop position on the label. */
  function dragTile(event: DragEvent, label: string, placeAt: (at: Point) => Promise<void> | void) {
    event.dataTransfer?.setData(ASSET_DRAG_TYPE, label);
    event.dataTransfer?.setData('text/plain', label);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
    assetDrag.current = { label, place: placeAt };
  }
  const endDrag = () => {
    assetDrag.current = undefined;
  };
  async function collection(event: Event) {
    try {
      const file = (event.currentTarget as HTMLInputElement).files?.[0];
      if (!file) return;
      const value = JSON.parse(await file.text()) as CatalogueAsset[] | { assets: CatalogueAsset[] };
      const imported = await library.importCollection(value);
      status = `Persisted ${imported.length} private assets locally.`;
    } catch (error) {
      status = message(error);
    }
  }
  function exportCollection() {
    downloadBytes(new TextEncoder().encode(JSON.stringify({ version: 1, assets: privateAssets }, null, 2)), {
      filename: 'private-assets.mb-assets',
      mimeType: 'application/json',
    });
  }
  async function asset(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (file) await placement.asset(file);
  }
  async function font(event: Event) {
    const file = (event.currentTarget as HTMLInputElement).files?.[0];
    if (file) await placement.font(file);
  }
  const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
  const imageURL = (item: CatalogueAsset) =>
    item.dataBase64 && ['image/svg+xml', 'image/png', 'image/jpeg'].includes(item.mediaType)
      ? `data:${item.mediaType};base64,${item.dataBase64}`
      : undefined;
  async function removeLocalCopy(id: string) {
    try {
      await library.removeLocal(id);
      selected = undefined;
    } catch (error) {
      status = message(error);
    }
  }
</script>

<section class="assets">
  <div class="toolbar">
    <div class="segmented" role="group" aria-label="Asset source">
      <button
        type="button"
        class:active={source === 'browser'}
        aria-pressed={source === 'browser'}
        onclick={() => {
          source = 'browser';
          page = 0;
        }}>This browser</button
      >
      {#if personalAssets && personalPanel}
        <button
          type="button"
          class:active={source === 'personal'}
          aria-pressed={source === 'personal'}
          onclick={() => {
            if (source !== 'personal') toUpload = undefined;
            source = 'personal';
          }}>{personalAssets.label}</button
        >
      {/if}
      <button
        type="button"
        class:active={source === 'service'}
        aria-pressed={source === 'service'}
        disabled={!resourceProvider}
        onclick={() => {
          source = 'service';
        }}>{resourceProvider?.displayName ?? 'External resources'}</button
      >
    </div>
  </div>
  {#if source === 'personal' && personalAssets && personalPanel}
    {@render personalPanel(personalContext)}
  {:else}
    {@render cataloguePanel()}
  {/if}
</section>

{#snippet cataloguePanel()}
  <div class="toolbar">
    {#if source === 'service'}
      <div class="segmented" role="group" aria-label="Asset kind">
        <button
          type="button"
          class:active={remoteKind === 'assets'}
          aria-pressed={remoteKind === 'assets'}
          onclick={() => {
            remoteKind = 'assets';
            filters.service.category = '';
          }}>Graphics</button
        >
        <button
          type="button"
          class:active={remoteKind === 'fonts'}
          aria-pressed={remoteKind === 'fonts'}
          onclick={() => {
            remoteKind = 'fonts';
            filters.service.category = '';
          }}>Fonts</button
        >
      </div>
    {/if}
    <div class="search-row">
      <input
        type="search"
        bind:value={filter.query}
        oninput={() => (page = 0)}
        placeholder={source === 'service' ? `Search ${remoteKind}` : 'Search this browser'}
        aria-label="Search assets"
      />
      <button
        type="button"
        class="favorites-toggle"
        class:active={onlyFavorites}
        aria-pressed={onlyFavorites}
        aria-label="Show favourites only"
        title="Show favourites only"
        onclick={() => {
          onlyFavorites = !onlyFavorites;
          page = 0;
        }}>★<span class="count">{favoriteCount}</span></button
      >
    </div>
    {#if source === 'service' && queries.facetProviders.length > 1}
      <select bind:value={providerFilter} aria-label="Provider"
        ><option value="">All providers</option>{#each queries.facetProviders as item}<option value={item.value}
            >{item.value} ({item.count})</option
          >{/each}</select
      >
    {/if}
  </div>
  {#if chips.length}
    <div class="chips" role="group" aria-label="Categories">
      <button
        type="button"
        class="chip"
        class:active={!filter.category}
        aria-pressed={!filter.category}
        onclick={() => {
          filter.category = '';
          page = 0;
        }}>All</button
      >
      {#each chips as item (item.value)}<button
          type="button"
          class="chip"
          class:active={filter.category === item.value}
          aria-pressed={filter.category === item.value}
          onclick={() => toggleCategory(item.value)}>{item.value}<span class="count">{item.count}</span></button
        >{/each}
    </div>
  {/if}
  <p class="status" aria-live="polite">
    {status ||
      (queries.remoteLoading
        ? `Searching ${resourceProvider?.displayName ?? 'external resources'}…`
        : source === 'service'
          ? queries.searchStatus
          : '')}
  </p>

  {#if selected}
    <div class="detail" class:font={selected.kind === 'font'} aria-label="Selected asset">
      <span class="preview">
        {#if selected.kind === 'local'}
          {@const src = imageURL(selected.item)}
          {#if src}<img alt="" {src} />
          {:else}<span class="glyph" aria-hidden="true">{selected.item.kind === 'font' ? 'Aa' : '▧'}</span>{/if}
        {:else if selected.kind === 'font' && resourceProvider}{#key selected.item.id}<RemoteAssetPreview
              provider={resourceProvider}
              path={fontSample(selected.item, 'The quick brown fox jumps over 0123', 48)}
              alt=""
            />{/key}
        {:else if resourceProvider}{#key selected.item.id}<RemoteAssetPreview
              provider={resourceProvider}
              path={selected.item.previewUrl}
              alt=""
            />{/key}{/if}
      </span>
      <div class="meta">
        <strong
          >{selected.kind === 'font'
            ? selected.item.family
            : selected.kind === 'asset'
              ? selected.item.title
              : selected.item.name}</strong
        >
        {#if selected.kind === 'local'}<small
            >{selected.item.kind} · {selected.item.category} · {selected.item.license}</small
          >
        {:else if selected.kind === 'asset'}<small
            >{selected.item.provider} · {selected.item.category} · {selected.item.kinds.join(', ')}</small
          >
        {:else}<small
            >{selected.item.provider} · {selected.item.category} · {selected.item.availability} · {selected.item
              .license}</small
          ><small>{selected.item.variants.length} variants</small>{/if}
        {#if selected.kind !== 'font' && !(selected.kind === 'local' && selected.item.kind === 'font')}
          <label class="render-profile"
            >Image rendering<select bind:value={imageProfile}
              ><option value="photo">Photo · smooth tones</option><option value="logo">Logo · crisp ordered dots</option
              ><option value="line-art">Line art · solid black/white</option></select
            ></label
          >
        {/if}
        <div class="detail-actions">
          <button type="button" class="primary" onclick={placeSelected}
            >{selected.kind === 'font' || (selected.kind === 'local' && selected.item.kind === 'font')
              ? 'Add font'
              : 'Place on label'}</button
          >
          <button
            type="button"
            aria-pressed={isFavoriteEntry(selected)}
            onclick={() => {
              if (selected) toggleFavoriteFor(selected);
            }}>{isFavoriteEntry(selected) ? '★ Favourite' : '☆ Favourite'}</button
          >
          {#if selected.kind === 'local' && selected.item.dataBase64}
            {@const item = selected.item}
            {#if personalAssets && personalPanel}
              <button
                type="button"
                onclick={() => {
                  toUpload = item;
                  source = 'personal';
                }}>{personalAssets.saveLabel}</button
              >
            {/if}
            {#if item.visibility === 'private' && item.id.startsWith('local-copy-')}
              <button type="button" onclick={() => removeLocalCopy(item.id)}>Remove local copy</button>
            {/if}
          {/if}
          <button type="button" onclick={() => (selected = undefined)}>Close</button>
        </div>
      </div>
    </div>
  {:else}
    <p class="hint">Click a tile for details, double-click to place it, or drag it onto the label.</p>
  {/if}
  <div class="bundled" role="group" aria-label="Bundled fonts">
    <h3>Bundled fonts<small>Embedded into the label, so it prints anywhere</small></h3>
    <div class="bundled-row">
      {#each bundledFonts as item (item.id)}
        <button
          type="button"
          class="bundled-font"
          title={`${bundledName(item)} · ${item.license} · ${Math.round(item.bytes / 1024)} kB`}
          onclick={() => useBundledFont(item)}
        >
          <span class="glyph" aria-hidden="true">Aa</span>
          <span class="name">{bundledName(item)}</span>
        </button>
      {/each}
    </div>
  </div>
  {#if source === 'service' && resourceProvider}
    {#if queries.searchError}<p class="search-error" role="alert">
        <span>{queries.searchError}</span>
        <button type="button" onclick={() => void queries.searchRemote(queries.remotePage)}>Retry</button>
      </p>{/if}
    <div
      class="grid"
      class:font-list={remoteKind === 'fonts'}
      class:busy={queries.remoteLoading}
      role="group"
      aria-label="Catalogue results"
    >
      {#each shownAssets as item (item.id)}
        <div class="tile-wrap">
          <button
            type="button"
            class="tile"
            class:active={isSelected('asset', item.id)}
            aria-pressed={isSelected('asset', item.id)}
            title={`${item.title} · ${item.provider} · ${item.category}`}
            onclick={() => (selected = { kind: 'asset', item })}
            ondblclick={() => useRemoteAsset(item)}
            draggable="true"
            ondragstart={(event) => dragTile(event, item.title, (at) => useRemoteAsset(item, at))}
            ondragend={endDrag}
          >
            <span class="thumb"><RemoteAssetPreview provider={resourceProvider} path={item.previewUrl} alt="" /></span>
            <span class="name">{item.title}</span>
            <span class="sub">{item.category}</span>
          </button>
          <button
            type="button"
            class="star"
            aria-label={`Favourite ${item.title}`}
            aria-pressed={isRemoteFavorite('asset', item.id)}
            class:on={isRemoteFavorite('asset', item.id)}
            onclick={() => void favoriteRemote('asset', item)}>★</button
          >
        </div>
      {/each}
      {#each shownFonts as item (item.id)}
        <div class="tile-wrap">
          <button
            type="button"
            class="font-row"
            class:active={isSelected('font', item.id)}
            aria-pressed={isSelected('font', item.id)}
            title={`${item.family} · ${item.provider} · ${item.category}`}
            onclick={() => (selected = { kind: 'font', item })}
            ondblclick={() => useRemoteFont(item)}
            draggable="true"
            ondragstart={(event) => dragTile(event, item.family, () => useRemoteFont(item))}
            ondragend={endDrag}
          >
            <span class="font-sample"
              >{#key item.id}<RemoteAssetPreview
                  provider={resourceProvider}
                  path={fontSample(item)}
                  alt={item.family}
                />{/key}</span
            >
            <span class="font-meta"
              ><span class="name">{item.family}</span><span class="sub"
                >{item.category} · {item.variants.length}
                {item.variants.length === 1 ? 'style' : 'styles'}{item.availability === 'remote'
                  ? ' · download'
                  : ''}</span
              ></span
            >
          </button>
          <button
            type="button"
            class="star"
            aria-label={`Favourite ${item.family}`}
            aria-pressed={isRemoteFavorite('font', item.id)}
            class:on={isRemoteFavorite('font', item.id)}
            onclick={() => void favoriteRemote('font', item)}>★</button
          >
        </div>
      {/each}
    </div>
    {#if onlyFavorites && !shownAssets.length && !shownFonts.length}<p class="mb-empty">
        No favourite {remoteKind} yet. Star a tile to keep it here.
      </p>
    {:else if !onlyFavorites && !queries.remoteLoading && queries.remoteTotal === 0}<p class="mb-empty">
        No matching {remoteKind}.
      </p>{/if}
    {#if !onlyFavorites}<nav class="pager">
        <button
          type="button"
          onclick={() => queries.searchRemote(queries.remotePage - 1)}
          disabled={queries.remoteLoading || queries.remotePage <= 1}>Previous</button
        ><span
          >Page {queries.remotePage} of {queries.remotePages}{queries.remoteTotal
            ? ` · ${queries.remoteTotal} ${remoteKind}`
            : ''}</span
        ><button
          type="button"
          onclick={() => queries.searchRemote(queries.remotePage + 1)}
          disabled={queries.remoteLoading || queries.remotePage >= queries.remotePages}>Next</button
        >
      </nav>{/if}
  {:else}
    <div class="grid" role="group" aria-label="Browser assets">
      {#each results as item (item.id)}
        {@const src = imageURL(item)}
        <div class="tile-wrap">
          <button
            type="button"
            class="tile"
            class:active={isSelected('local', item.id)}
            aria-pressed={isSelected('local', item.id)}
            title={`${item.name} · ${item.kind} · ${item.category}`}
            onclick={() => (selected = { kind: 'local', item })}
            ondblclick={() => use(item)}
            draggable="true"
            ondragstart={(event) => dragTile(event, item.name, (at) => use(item, at))}
            ondragend={endDrag}
          >
            <span class="thumb"
              >{#if src}<img alt="" {src} />{:else}<span class="glyph" aria-hidden="true"
                  >{item.kind === 'font' ? 'Aa' : item.kind === 'template' ? '▤' : '▧'}</span
                >{/if}</span
            >
            <span class="name">{item.name}</span>
            <span class="sub">{item.category}</span>
          </button>
          <button
            type="button"
            class="star"
            aria-label={`Favourite ${item.name}`}
            aria-pressed={favorites.has(item.id)}
            class:on={favorites.has(item.id)}
            onclick={() => void favorite(item.id)}>★</button
          >
        </div>
      {/each}
    </div>
    {#if !all.length}<p class="mb-empty">
        {onlyFavorites
          ? 'No favourites match. Star a tile to keep it here.'
          : 'Nothing in this browser matches. Import a file below or switch to the catalogue.'}
      </p>{/if}
    <nav class="pager">
      <button type="button" onclick={() => page--} disabled={page === 0}>Previous</button><span
        >Page {page + 1} of {pages}{all.length ? ` · ${all.length} assets` : ''}</span
      ><button type="button" onclick={() => page++} disabled={page + 1 >= pages}>Next</button>
    </nav>
  {/if}

  <details class="import" bind:open={importOpen}>
    <summary>Import files</summary>
    <div class="actions">
      <label class="upload"
        >Image/SVG/PDF<input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,image/avif,image/svg+xml,.svg,.webp,application/pdf"
          onchange={asset}
        /></label
      >
      <label class="upload">Font<input type="file" accept=".woff,.woff2,.ttf,.otf,.ttc" onchange={font} /></label>
      <label class="upload"
        >Private .mb-assets<input type="file" accept=".mb-assets,application/json" onchange={collection} /></label
      >
      <button type="button" onclick={exportCollection} disabled={!privateAssets.length}
        >Export private collection</button
      >
    </div>
    <label class="render-profile"
      >Image rendering for imports<select bind:value={imageProfile}
        ><option value="photo">Photo · smooth tones</option><option value="logo">Logo · crisp ordered dots</option
        ><option value="line-art">Line art · solid black/white</option></select
      ><small
        >The original stays intact. Rendering happens at the selected printer's {editor.document.media.dpi} dpi and can be
        changed later in Properties.</small
      ></label
    >
  </details>
{/snippet}

<style>
  .assets {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.7rem 0.75rem;
    font-size: var(--mble-text-small);
  }
  .toolbar {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .segmented {
    display: flex;
    border: 1px solid var(--mble-border-strong);
    border-radius: var(--mble-radius-sm);
    overflow: hidden;
  }
  .segmented button {
    flex: 1;
    padding: 0.3rem 0.4rem;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
    font-weight: 600;
    cursor: pointer;
  }
  .segmented button + button {
    border-left: 1px solid var(--mble-border-strong);
  }
  .segmented button.active {
    background: var(--mble-primary);
    color: var(--mble-primary-text);
  }
  .segmented button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .toolbar input[type='search'] {
    box-sizing: border-box;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.25rem;
  }
  .chip {
    padding: 0.15rem 0.5rem;
    border: 1px solid var(--mble-border);
    border-radius: 999px;
    background: var(--mble-surface);
    color: var(--mble-text);
    font-size: var(--mble-text-micro);
    cursor: pointer;
  }
  .chip.active {
    background: var(--mble-text);
    border-color: var(--mble-text);
    color: var(--mble-surface);
  }
  .chip .count {
    margin-left: 0.3rem;
    opacity: 0.65;
  }
  .status {
    min-height: 1em;
    margin: 0;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(5.2rem, 1fr));
    gap: 0.4rem;
  }
  .grid.busy {
    opacity: 0.55;
  }
  .grid.font-list {
    grid-template-columns: 1fr;
    gap: 0.3rem;
  }
  .font-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    position: relative;
    padding: 0.35rem 2rem 0.35rem 0.5rem;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-paper);
    color: var(--mble-ink);
    cursor: grab;
    text-align: left;
  }
  .font-row:hover {
    border-color: var(--mble-border-strong);
  }
  .font-row.active {
    border-color: var(--mble-primary);
    box-shadow: 0 0 0 1px var(--mble-primary);
  }
  .font-sample {
    display: flex;
    align-items: center;
    flex: 1;
    min-width: 0;
    height: 2.1rem;
    overflow: hidden;
  }
  .font-sample :global(img) {
    display: block;
    height: 100%;
    width: auto;
    max-width: none;
    pointer-events: none;
  }
  .font-sample :global(.preview) {
    width: 100%;
    height: 100%;
  }
  .font-meta {
    display: flex;
    flex-direction: column;
    flex: none;
    max-width: 40%;
    min-width: 0;
  }
  .font-meta .name {
    color: var(--mble-ink);
  }
  .font-meta .sub {
    color: var(--mble-text-muted);
  }
  .detail.font {
    grid-template-columns: 1fr;
  }
  .detail.font .preview {
    aspect-ratio: auto;
    height: 3.6rem;
    padding: 0.3rem 0.5rem;
    justify-items: start;
  }
  .detail.font .preview :global(img) {
    width: auto;
    max-width: 100%;
    height: 100%;
    object-fit: contain;
    object-position: left center;
  }
  .tile {
    position: relative;
    cursor: grab;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 0.3rem;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface);
    color: inherit;
    cursor: pointer;
    text-align: left;
  }
  .tile:hover {
    border-color: var(--mble-border-strong);
  }
  .tile:active {
    cursor: grabbing;
  }
  .tile.active {
    border-color: var(--mble-primary);
    box-shadow: 0 0 0 1px var(--mble-primary);
  }
  .bundled {
    padding: 0 0.1rem 0.4rem;
  }
  .bundled h3 {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    margin: 0.2rem 0 0.35rem;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
    font-weight: 600;
  }
  .bundled h3 small {
    font-weight: 400;
  }
  .bundled-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .bundled-font {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.25rem 0.45rem;
    border: 1px solid var(--mble-border);
    border-radius: 3px;
    background: var(--mble-surface);
    font: inherit;
    font-size: var(--mble-text-small);
    cursor: pointer;
  }
  .bundled-font:hover {
    border-color: var(--mble-border-strong);
  }
  .bundled-font .glyph {
    font-size: var(--mble-text-body);
  }
  .thumb {
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    background: var(--mble-paper);
    border-radius: 3px;
    overflow: hidden;
  }
  .thumb :global(img) {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
    pointer-events: none;
  }
  .thumb :global(.preview) {
    width: 100%;
    height: 100%;
  }
  .glyph {
    font-size: var(--mble-text-h4);
    color: var(--mble-text-muted);
  }
  .name {
    overflow: hidden;
    font-size: var(--mble-text-micro);
    line-height: 1.25;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .sub {
    overflow: hidden;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
    line-height: 1.2;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .tile-wrap {
    position: relative;
    display: flex;
    min-width: 0;
  }
  .tile-wrap > .tile,
  .tile-wrap > .font-row {
    flex: 1;
    min-width: 0;
    box-sizing: border-box;
  }
  .search-error {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    justify-content: space-between;
    margin: 0 0 0.5rem;
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--mble-danger);
    border-radius: var(--mble-radius-sm);
    color: var(--mble-danger);
    font-size: var(--mble-text-small);
  }
  .star {
    position: absolute;
    top: 0.15rem;
    right: 0.2rem;
    display: grid;
    place-items: center;
    width: 1.3rem;
    height: 1.3rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--mble-surface) 85%, transparent);
    color: var(--mble-border-strong);
    font-size: var(--mble-text-body);
    line-height: 1;
    opacity: 0;
    transition: opacity var(--mble-dur-fast);
  }
  .tile-wrap:hover .star,
  .tile-wrap:focus-within .star,
  .star.on {
    opacity: 1;
  }
  @media (hover: none) {
    .star {
      opacity: 1;
    }
  }
  .star.on {
    color: var(--mble-primary);
  }
  .search-row {
    display: flex;
    gap: 0.3rem;
  }
  .search-row input {
    flex: 1;
    min-width: 0;
  }
  .favorites-toggle {
    flex: none;
    padding: 0.2rem 0.45rem;
    border: 1px solid var(--mble-border-strong);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface);
    color: var(--mble-text-muted);
    cursor: pointer;
  }
  .favorites-toggle .count {
    margin-left: 0.25rem;
    font-size: var(--mble-text-micro);
  }
  .favorites-toggle.active {
    background: var(--mble-primary);
    border-color: var(--mble-primary);
    color: var(--mble-primary-text);
  }
  .pager {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.3rem;
    font-size: var(--mble-text-micro);
    color: var(--mble-text-muted);
  }
  .detail {
    display: grid;
    grid-template-columns: 5.5rem minmax(0, 1fr);
    gap: 0.6rem;
    padding: 0.5rem;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-background);
  }
  .preview {
    display: grid;
    place-items: center;
    aspect-ratio: 1;
    background: var(--mble-paper);
    border-radius: 3px;
    overflow: hidden;
  }
  .preview :global(img) {
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .meta {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    min-width: 0;
  }
  .meta strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta small {
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
  }
  .detail-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin-top: 0.2rem;
  }
  .render-profile {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: var(--mble-text-micro);
  }
  .render-profile small {
    line-height: 1.35;
    color: var(--mble-text-muted);
  }
  .import summary {
    cursor: pointer;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
    font-weight: 600;
  }
  .import .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin: 0.4rem 0;
  }
  .upload {
    /* Keep file picker focus inside the scrolled panel so it can't scroll the whole editor. */
    position: relative;
    border: 1px solid var(--mble-border-strong);
    padding: 0.3rem;
    border-radius: var(--mble-radius-sm);
    cursor: pointer;
  }
  .upload input {
    position: absolute;
    inset: 0;
    opacity: 0;
    width: 1px;
    height: 1px;
  }
  .upload:has(input:focus-visible) {
    outline: 2px solid var(--mble-focus);
    outline-offset: 1px;
  }
</style>
