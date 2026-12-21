<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script module lang="ts">
  import type { AssetContent, AssetItem, AssetKind, AssetSource } from '../../sources/types.js';
  import type { Point } from '../../model/model.js';

  /** How a raster graphic is prepared for the thermal printer. */
  export type ImageProfile = 'photo' | 'logo' | 'line-art';

  export interface AssetInsertRequest {
    item: AssetItem;
    source: AssetSource;
    content: AssetContent;
    /** Where on the label a dragged graphic was dropped, in millimetres. */
    at?: Point;
    /** The rendering chosen for a graphic; photos default to smooth tones, everything else to a crisp logo. */
    profile?: ImageProfile;
  }

  /** Photos (by Drive category, file type or name) render as photos; other graphics as logos. */
  export function defaultImageProfile(item: AssetItem): ImageProfile {
    const text = `${item.detail ?? ''} ${item.title}`.toLowerCase();
    return /\bphotos?\b|image\/jpe?g|\.jpe?g\b|\.webp\b/.test(text) ? 'photo' : 'logo';
  }
</script>

<script lang="ts">
  import { onMount, tick, untrack, type Snippet } from 'svelte';
  import type { AssetSourceRegistry } from '../../sources/types.js';
  import { assetDrag, ASSET_DRAG_TYPE } from '../assets/asset-drag.svelte.js';
  import {
    appendHits,
    assetKindLabels,
    createSearchRunner,
    forgetUnreachable,
    isAbort,
    isUnreachable,
    itemActions,
    markUnreachable,
    unreachableReason,
    resultSummary,
    searchAssetSources,
    searchPlaceholders,
    skippedNote,
    sourceFilterOptions,
    type AssetHit,
    type AssetSearchResult,
    type SourceFailure,
    type SourceFilter,
  } from '../../sources/asset-chooser.js';

  interface Props {
    registry: AssetSourceRegistry;
    /** The open tab; the host may set it, for example to Templates from the Template card. */
    kind?: AssetKind;
    /** False while the chooser sits in a hidden page, so it does not search in the background. */
    active?: boolean;
    /** Moves focus to the search field when the chooser opens. */
    autofocus?: boolean;
    pageSize?: number;
    /** Shown after "for", such as the design title or Home. */
    target?: string;
    /** Primary button text per kind, such as "Start a design" from Home. */
    insertLabels?: Partial<Record<AssetKind, string>>;
    /** Inserts loaded content. A returned string replaces the default status message. */
    onInsert: (request: AssetInsertRequest) => Promise<string | void> | string | void;
    /** Shows a close button and handles Escape. Without it, Escape is left to the surrounding page. */
    onClose?: () => void;
    closeLabel?: string;
    /** Opens the template manager, for saving, starring and folders. */
    onManageTemplates?: () => void;
    /** Opens the host's Storage and sync settings, such as the catalog server and My Drive. */
    onSettings?: () => void;
    /** Changing it searches again with the same terms, for example after the host imported a file. */
    revision?: number;
    /** Shown under the results, such as file import. */
    footer?: Snippet;
    /** Graphics can be dragged onto the label, which drops them where they land. */
    dragToLabel?: boolean;
    /** Offers the photo, logo and line art rendering for graphics. */
    renderingChoice?: boolean;
    /** Milliseconds a source may take before it counts as unreachable. */
    sourceTimeout?: number;
  }
  let {
    registry,
    kind = $bindable('graphic'),
    active = true,
    autofocus = false,
    pageSize = 24,
    target = '',
    insertLabels = {},
    onInsert,
    onClose,
    closeLabel = 'Close assets',
    onManageTemplates,
    onSettings,
    revision: hostRevision = 0,
    footer,
    dragToLabel = false,
    renderingChoice = false,
    sourceTimeout = 8000,
  }: Props = $props();

  const kinds: AssetKind[] = ['graphic', 'font', 'template'];
  const uid = `asset-chooser-${Math.random().toString(36).slice(2, 8)}`;
  let filter = $state<SourceFilter>('all');
  let query = $state('');
  /** The query the results belong to; typing settles for a moment before searching. */
  let applied = $state('');
  let hits = $state.raw<AssetHit[]>([]);
  let skipped = $state.raw<AssetSource[]>([]);
  /** Sources this search could not reach, including ones that failed earlier in the session. */
  let unreachable = $state.raw<AssetSource[]>([]);
  let pending = $state.raw<AssetSource[]>([]);
  let onlyFavorites = $state(false);
  let profile = $state<ImageProfile>('logo');
  let profileFor = '';
  let next = $state.raw<Record<string, string>>({});
  let total = $state<number | undefined>();
  let loading = $state(false);
  let loadingMore = $state(false);
  let pickedKey = $state('');
  let busy = $state(false);
  let status = $state('');
  let notice = $state('');
  /** Bumped after connecting, saving or removing, to search again with the same terms. */
  let revision = $state(0);
  /** Source states read by connected() are not reactive; re-read them with each search. */
  let options = $state.raw(untrack(() => sourceFilterOptions(registry.sources())));
  let search: HTMLInputElement | undefined = $state();
  let grid: HTMLDivElement | undefined = $state();
  const runner = createSearchRunner();
  const loader = createSearchRunner();
  const inserter = createSearchRunner();
  let debounce: ReturnType<typeof setTimeout> | undefined;

  const shown = $derived(onlyFavorites ? hits.filter((hit) => hit.item.favorite) : hits);
  const picked = $derived(shown.find((hit) => hit.item.key === pickedKey));
  const pickedActions = $derived(picked ? itemActions(picked) : undefined);
  const connectable = $derived(skipped.filter((source) => source.connect));
  const hasMore = $derived(Object.keys(next).length > 0);
  const insertLabel = $derived(
    insertLabels[kind] ?? (kind === 'template' ? 'Use template' : kind === 'font' ? 'Use font' : 'Insert'),
  );

  const fail = (error: unknown) => {
    notice = error instanceof Error ? error.message : String(error);
  };
  const focusSearch = () => {
    tick().then(() => search?.focus({ preventScroll: true }), fail);
  };
  function typed(value: string) {
    query = value;
    clearTimeout(debounce);
    debounce = setTimeout(() => (applied = query), 200);
  }

  $effect(() => {
    // Every input the search depends on; reading them here makes the effect rerun when they change.
    const request = { kind, query: applied, filter, revision, hostRevision, registry };
    if (!active) return;
    untrack(() => {
      run(request).catch(fail);
    });
  });

  /** Failed sources are remembered for the session; the list names every candidate this search did not reach. */
  function noteFailures(result: { failed: SourceFailure[]; excluded: AssetSource[] }) {
    for (const failure of result.failed) markUnreachable(failure.source, failure.message);
    return [...new Set([...result.excluded, ...result.failed.map((failure) => failure.source)])];
  }
  function show(result: AssetSearchResult) {
    hits = result.hits;
    skipped = result.skipped;
    unreachable = noteFailures(result);
    pending = result.pending;
    next = result.next;
    total = result.total;
  }
  async function run(request: { kind: AssetKind; query: string; filter: SourceFilter }) {
    const signal = runner.start();
    loader.cancel();
    loading = true;
    loadingMore = false;
    try {
      const result = await searchAssetSources(registry, {
        ...request,
        pageSize,
        signal,
        timeout: sourceTimeout,
        exclude: isUnreachable,
        onProgress: (partial) => {
          if (!signal.aborted) show(partial);
        },
      });
      show(result);
      if (!result.hits.some((hit) => hit.item.key === pickedKey)) pickedKey = '';
    } catch (error) {
      if (isAbort(error)) return;
      hits = [];
      unreachable = [];
      pending = [];
      notice = error instanceof Error ? error.message : String(error);
    } finally {
      if (!signal.aborted) {
        loading = false;
        options = sourceFilterOptions(registry.sources());
      }
    }
  }

  async function loadMore() {
    const signal = loader.start();
    loadingMore = true;
    try {
      const result = await searchAssetSources(registry, {
        kind,
        query: applied,
        filter,
        pageSize,
        cursors: next,
        signal,
        timeout: sourceTimeout,
        exclude: isUnreachable,
      });
      hits = appendHits(hits, result.hits);
      next = result.next;
      for (const failure of result.failed) markUnreachable(failure.source, failure.message);
      unreachable = [...new Set([...unreachable, ...result.failed.map((failure) => failure.source)])];
      await tick();
      grid?.querySelector<HTMLElement>('.card:last-child button')?.focus({ preventScroll: true });
    } catch (error) {
      if (!isAbort(error)) notice = error instanceof Error ? error.message : String(error);
    } finally {
      if (!signal.aborted) loadingMore = false;
    }
  }

  /** Arrow keys, Home and End move between the kind tabs and open the one reached. */
  function tabKeys(event: KeyboardEvent) {
    const index = kinds.indexOf(kind);
    const to =
      event.key === 'ArrowRight'
        ? (index + 1) % kinds.length
        : event.key === 'ArrowLeft'
          ? (index + kinds.length - 1) % kinds.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? kinds.length - 1
              : -1;
    if (to < 0) return;
    event.preventDefault();
    chooseKind(kinds[to]);
    (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]')[to]?.focus();
  }
  function chooseKind(value: AssetKind) {
    if (value === kind) return;
    kind = value;
    pickedKey = '';
    status = '';
    notice = '';
  }
  function chooseFilter(value: SourceFilter) {
    filter = value;
    pickedKey = '';
    notice = '';
  }

  /** Asks the unreachable sources again. */
  function retry(sources: readonly AssetSource[] = unreachable) {
    forgetUnreachable(sources);
    unreachable = [];
    revision++;
  }
  async function connect(source: AssetSource) {
    notice = '';
    try {
      await source.connect?.();
      status = `Connected ${source.label}.`;
      revision++;
    } catch (error) {
      notice = `Could not connect ${source.label}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  async function insert(hit: AssetHit | undefined = picked, at?: Point) {
    if (!hit || busy || !itemActions(hit).insert) return;
    busy = true;
    notice = '';
    status = `Loading ${hit.item.title}…`;
    // Closing the chooser cancels the load, and a load that finishes after that is dropped.
    const signal = inserter.start();
    try {
      const content = await hit.source.load(hit.item, signal);
      if (signal.aborted) return;
      const chosen = hit.item.key === profileFor ? profile : defaultImageProfile(hit.item);
      const message = await onInsert({
        item: hit.item,
        source: hit.source,
        content,
        ...(at ? { at } : {}),
        ...(content.kind === 'graphic' ? { profile: chosen } : {}),
      });
      status = message || `Inserted ${hit.item.title} from ${hit.source.label}.`;
    } catch (error) {
      if (signal.aborted) return;
      status = '';
      notice = `Could not insert ${hit.item.title}: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      busy = false;
    }
  }
  /** The rendering follows the picked item until the user changes it. */
  $effect(() => {
    const item = picked?.item;
    if (!item || item.key === profileFor) return;
    untrack(() => {
      profileFor = item.key;
      profile = defaultImageProfile(item);
    });
  });

  async function saveOffline(hit: AssetHit) {
    try {
      await hit.source.saveOffline?.(hit.item);
      status = `${hit.item.title} is saved in this browser.`;
      revision++;
    } catch (error) {
      notice = `Could not save ${hit.item.title}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  async function favorite(hit: AssetHit) {
    try {
      await hit.source.favorite?.(hit.item);
      status = hit.item.favorite ? `${hit.item.title} is no longer a favourite.` : `${hit.item.title} is a favourite.`;
      revision++;
    } catch (error) {
      notice = `Could not star ${hit.item.title}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  async function remove(hit: AssetHit) {
    if (!confirm(`Remove ${hit.item.title} from ${hit.source.label}? This cannot be undone.`)) return;
    try {
      await hit.source.remove?.(hit.item);
      status = `${hit.item.title} removed from ${hit.source.label}.`;
      pickedKey = '';
      revision++;
    } catch (error) {
      notice = `Could not remove ${hit.item.title}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  /** Loads a preview through its source when the preview needs credentials, such as a catalog token. */
  function sourcePreview(node: HTMLImageElement, hit: AssetHit) {
    const controller = new AbortController();
    let url = '';
    hit.source.preview?.(hit.item, controller.signal).then(
      (blob) => {
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        node.src = url;
      },
      () => {
        if (!controller.signal.aborted) node.hidden = true;
      },
    );
    return {
      destroy() {
        controller.abort();
        if (url) URL.revokeObjectURL(url);
      },
    };
  }

  /** Hands the canvas a graphic to place where it is dropped. */
  function dragStart(event: DragEvent, hit: AssetHit) {
    event.dataTransfer?.setData(ASSET_DRAG_TYPE, hit.item.title);
    event.dataTransfer?.setData('text/plain', hit.item.title);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy';
    assetDrag.current = { label: hit.item.title, place: (at) => insert(hit, at) };
  }
  function dragEnd() {
    assetDrag.current = undefined;
  }

  /** Click picks; pressing Enter or Space on the picked card inserts it, and so does a double click. */
  function cardClick(event: MouseEvent, hit: AssetHit) {
    if (pickedKey === hit.item.key && event.detail === 0) insert(hit).catch(fail);
    else pickedKey = hit.item.key;
  }

  /** Arrow keys move between cards, row by row as the grid lays them out. */
  function gridKeys(event: KeyboardEvent) {
    const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
    if (!keys.includes(event.key) || !grid) return;
    const cards = [...grid.querySelectorAll<HTMLButtonElement>('.card > button')];
    const index = cards.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    const columns = Math.max(1, getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length);
    const step: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -columns,
      ArrowDown: columns,
      Home: -index,
      End: cards.length - 1 - index,
    };
    const to = Math.min(cards.length - 1, Math.max(0, index + step[event.key]));
    event.preventDefault();
    cards[to]?.focus();
  }

  function keys(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    if (event.target === search && query) {
      event.preventDefault();
      event.stopPropagation();
      typed('');
      applied = '';
      return;
    }
    if (pickedKey && (event.target as HTMLElement)?.closest?.('.results')) {
      event.preventDefault();
      event.stopPropagation();
      pickedKey = '';
      return;
    }
    if (!onClose) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }

  $effect(() => {
    if (active && autofocus) untrack(focusSearch);
  });
  let wasActive = untrack(() => active);
  $effect(() => {
    // Reopening the page puts focus in the search field; the first render leaves focus where the host has it.
    if (active && !wasActive) untrack(focusSearch);
    wasActive = active;
  });
  onMount(() => () => {
    clearTimeout(debounce);
    runner.cancel();
    loader.cancel();
    inserter.cancel();
  });
  /** Back online: every source gets another chance. */
  function backOnline() {
    forgetUnreachable();
    unreachable = [];
    if (active) revision++;
  }
</script>

<svelte:window ononline={backOnline} />
<!-- svelte-ignore a11y_no_static_element_interactions -->
<div class="asset-chooser" onkeydown={keys}>
  <div class="chooser-head">
    <div class="kinds" role="tablist" aria-label="Asset kind" tabindex="-1" onkeydown={tabKeys}>
      {#each kinds as value (value)}
        <button
          type="button"
          role="tab"
          id={`${uid}-tab-${value}`}
          aria-selected={kind === value}
          aria-controls={`${uid}-panel`}
          tabindex={kind === value ? 0 : -1}
          onclick={() => chooseKind(value)}>{assetKindLabels[value]}</button
        >
      {/each}
    </div>
    {#if target}<span class="target">for {target}</span>{/if}
    {#if onClose}
      <button type="button" class="close" aria-label={closeLabel} title={closeLabel} onclick={onClose}
        ><span aria-hidden="true">×</span></button
      >
    {/if}
  </div>
  <div class="chooser-body">
    <nav class="sources" aria-label="Asset sources">
      {#each options as option (option.id)}
        <button type="button" aria-pressed={filter === option.id} onclick={() => chooseFilter(option.id)}
          ><span>{option.label}</span>{#if option.state}<small>{option.state}</small>{/if}</button
        >
      {/each}
    </nav>
    <div class="view" role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-tab-${kind}`}>
      <div class="controls">
        <input
          bind:this={search}
          type="search"
          aria-label={`Search ${assetKindLabels[kind].toLowerCase()}`}
          placeholder={searchPlaceholders[kind]}
          maxlength="64"
          autocomplete="off"
          value={query}
          oninput={(event) => typed(event.currentTarget.value)}
        />
        <select
          class="source-select"
          aria-label="Asset source"
          value={filter}
          onchange={(event) => chooseFilter(event.currentTarget.value as SourceFilter)}
        >
          {#each options as option (option.id)}
            <option value={option.id}>{option.label}{option.state ? ` (${option.state})` : ''}</option>
          {/each}
        </select>
        <button
          type="button"
          class="favorites"
          aria-pressed={onlyFavorites}
          onclick={() => {
            onlyFavorites = !onlyFavorites;
            pickedKey = '';
          }}>Favourites only</button
        >
        {#if onSettings}
          <button type="button" class="settings" onclick={onSettings}>Storage and sync</button>
        {/if}
      </div>
      {#if kind === 'template' && onManageTemplates}
        <div class="intro">
          <span>Save, star and organise templates in the template manager.</span>
          <button type="button" onclick={onManageTemplates}>Manage templates</button>
        </div>
      {/if}
      <div class="results" aria-busy={loading}>
        <p class="summary" role="status" id={`${uid}-summary`}>
          {#if loading && !hits.length}Searching…{:else}{resultSummary(
              shown.length,
              applied,
              filter,
              onlyFavorites ? undefined : total,
            )}
            {skippedNote(skipped)}{#if pending.length}
              Still searching {pending.map((source) => source.label).join(', ')}.{/if}{/if}
        </p>
        {#if connectable.length}
          <div class="connect">
            {#each connectable as source (source.id + ':' + source.account)}
              <button type="button" class="primary" onclick={() => connect(source)}>Connect {source.label}</button>
            {/each}
          </div>
        {/if}
        {#if unreachable.length}
          <p class="unreachable" role="status">
            <span
              >Not reachable: {unreachable
                .map((source) => {
                  const reason = unreachableReason(source);
                  return reason ? `${source.label} (${reason})` : source.label;
                })
                .join(', ')}.</span
            >
            <button type="button" onclick={() => retry()}>Retry</button>
          </p>
        {/if}
        {#if notice}<p class="failure" role="alert">{notice}</p>{/if}
        {#if shown.length}
          <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
          <div
            class="grid"
            class:fonts={kind === 'font'}
            role="list"
            aria-label={`${assetKindLabels[kind]} results`}
            aria-describedby={`${uid}-summary`}
            bind:this={grid}
            onkeydown={gridKeys}
          >
            {#each shown as hit (hit.item.key)}
              <div class="card" role="listitem" class:picked={hit.item.key === pickedKey}>
                <button
                  type="button"
                  aria-pressed={hit.item.key === pickedKey}
                  aria-label={`${hit.item.title}, ${hit.source.label}${hit.item.offline ? ', available offline' : ''}`}
                  data-key={hit.item.key}
                  onclick={(event) => cardClick(event, hit)}
                  ondblclick={() => insert(hit).catch(fail)}
                  draggable={dragToLabel && kind === 'graphic' ? 'true' : undefined}
                  ondragstart={dragToLabel && kind === 'graphic' ? (event) => dragStart(event, hit) : undefined}
                  ondragend={dragToLabel && kind === 'graphic' ? dragEnd : undefined}
                >
                  <span class="art" aria-hidden="true">
                    {#if hit.item.previewUrl && hit.source.preview}<img
                        use:sourcePreview={hit}
                        alt=""
                      />{:else if hit.item.previewUrl}<img
                        src={hit.item.previewUrl}
                        alt=""
                        loading="lazy"
                      />{:else if kind === 'font'}<span class="sample">Aa</span>{:else}<span class="placeholder"
                        >{assetKindLabels[kind].slice(0, -1)}</span
                      >{/if}
                  </span>
                  <span class="name"
                    ><strong>{hit.item.title}</strong><small
                      >{hit.source.label}{hit.item.offline ? ' · Offline' : ''}</small
                    ></span
                  >
                </button>
              </div>
            {/each}
          </div>
        {:else if !loading}
          <div class="empty">
            <strong
              >{onlyFavorites && hits.length ? 'No favourites' : applied ? 'No matches' : 'Nothing here yet'}</strong
            >
            <span
              >{onlyFavorites && hits.length
                ? 'Star an item to keep it here.'
                : skipped.length && !hits.length
                  ? 'Connect a source to browse it.'
                  : applied
                    ? 'Try another name or source.'
                    : 'Import a file or browse another source.'}</span
            >
          </div>
        {/if}
        {#if hasMore}
          <button type="button" class="more" disabled={loadingMore} onclick={loadMore}
            >{loadingMore ? 'Loading…' : 'Load more'}</button
          >
        {/if}
      </div>
      {#if picked && pickedActions}
        <div class="picked" aria-label="Chosen asset" role="group">
          <span class="details"
            ><strong>{picked.item.title}</strong><small
              >{picked.source.label}{picked.item.detail ? ` · ${picked.item.detail}` : ''}</small
            ><small class="key" title="Source, account and item ID">{picked.item.key}</small></span
          >
          <span class="actions">
            {#if renderingChoice && kind === 'graphic' && pickedActions.insert}<label class="rendering"
                >Image rendering<select bind:value={profile}
                  ><option value="photo">Photo · smooth tones</option><option value="logo"
                    >Logo · crisp ordered dots</option
                  ><option value="line-art">Line art · solid black/white</option></select
                ></label
              >{/if}
            {#if pickedActions.saveOffline}<button type="button" onclick={() => saveOffline(picked)}
                >Save offline</button
              >{/if}
            {#if pickedActions.favorite}<button
                type="button"
                aria-pressed={!!picked.item.favorite}
                onclick={() => favorite(picked)}>{picked.item.favorite ? 'Favourite' : 'Add to favourites'}</button
              >{/if}
            {#if pickedActions.remove}<button type="button" onclick={() => remove(picked)}>Remove</button>{/if}
            {#if pickedActions.insert}<button type="button" class="primary" disabled={busy} onclick={() => insert()}
                >{insertLabel}</button
              >{/if}
          </span>
        </div>
      {/if}
      {#if status}<p class="status" role="status">{status}</p>{/if}
      {#if footer}{@render footer()}{/if}
    </div>
  </div>
</div>

<style>
  .asset-chooser {
    container: asset-chooser / inline-size;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-height: 0;
    height: 100%;
  }
  .chooser-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  .kinds {
    display: flex;
    gap: 0.15rem;
    padding: 0.15rem;
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface-muted);
  }
  .kinds button {
    padding: 0.25rem 0.6rem;
    border: 0;
    border-radius: var(--mble-radius-sm);
    background: transparent;
    color: var(--mble-text-muted);
    font-weight: 600;
    cursor: pointer;
  }
  .kinds button[aria-selected='true'] {
    background: var(--mble-surface);
    color: var(--mble-text);
    box-shadow: var(--mble-shadow-sm);
  }
  .target {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .close {
    margin-left: auto;
    padding: 0.2rem 0.5rem;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface);
    font-size: var(--mble-text-h4);
    line-height: 1;
    cursor: pointer;
  }
  .chooser-body {
    display: flex;
    gap: 1rem;
    flex: 1;
    min-height: 0;
  }
  .sources {
    display: none;
    flex-direction: column;
    gap: 0.15rem;
    flex: none;
    width: 12rem;
  }
  .sources button {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 0.4rem 0.6rem;
    border: 0;
    border-radius: var(--mble-radius-sm);
    background: transparent;
    text-align: left;
    cursor: pointer;
  }
  .sources button[aria-pressed='true'] {
    background: var(--mble-primary-tint);
    color: var(--mble-text);
    font-weight: 600;
  }
  .sources small {
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
    font-weight: 400;
  }
  .view {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    flex: 1;
    min-width: 0;
    min-height: 0;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .controls input {
    flex: 1 1 10rem;
    min-width: 0;
  }
  .source-select {
    flex: 1 1 8rem;
    min-width: 0;
  }
  .intro {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0.6rem;
    border-radius: var(--mble-radius-sm);
    background: var(--mble-surface-muted);
    font-size: var(--mble-text-small);
  }
  .intro span {
    flex: 1 1 10rem;
    color: var(--mble-text-muted);
  }
  .results {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    flex: 1;
    min-height: 0;
    overflow-y: auto;
  }
  .summary {
    margin: 0;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
  }
  .connect {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .unreachable {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin: 0;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
  }
  .rendering {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    font-size: var(--mble-text-small);
  }
  .failure {
    margin: 0;
    padding: 0.4rem 0.5rem;
    border: 1px solid var(--mble-danger);
    border-radius: var(--mble-radius-sm);
    background: var(--mble-danger-tint);
    color: var(--mble-danger);
    font-size: var(--mble-text-small);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(7.5rem, 1fr));
    gap: 0.5rem;
  }
  .card {
    min-width: 0;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-md);
    background: var(--mble-surface);
    overflow: hidden;
  }
  .card.picked {
    border-color: var(--mble-primary);
    box-shadow: 0 0 0 1px var(--mble-primary);
  }
  .card > button {
    display: flex;
    flex-direction: column;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    text-align: left;
    cursor: pointer;
  }
  .card > button:focus-visible {
    outline: 2px solid var(--mble-focus);
    outline-offset: -2px;
  }
  .art {
    display: grid;
    place-items: center;
    aspect-ratio: 4 / 3;
    padding: 0.6rem;
    border-bottom: 1px solid var(--mble-border);
    background: var(--mble-paper);
    color: var(--mble-ink);
  }
  .art img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .sample {
    font-size: var(--mble-text-view-title);
    line-height: 1;
  }
  .placeholder {
    color: var(--mble-text-subtle);
    font-size: var(--mble-text-small);
  }
  .name {
    display: flex;
    flex-direction: column;
    min-width: 0;
    padding: 0.35rem 0.5rem;
  }
  .name strong,
  .name small {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .name small {
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
    font-weight: 400;
  }
  .empty {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 1rem;
    border: 1px dashed var(--mble-border-strong);
    border-radius: var(--mble-radius-md);
    color: var(--mble-text-muted);
    text-align: center;
  }
  .more {
    align-self: center;
  }
  .picked {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.5rem;
    border-top: 1px solid var(--mble-border);
    background: var(--mble-surface);
  }
  .details {
    display: flex;
    flex-direction: column;
    flex: 1 1 8rem;
    min-width: 0;
  }
  .details strong,
  .details small {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .details small {
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
  }
  .details .key {
    display: none;
    font-family: var(--mble-font-mono);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    margin-left: auto;
  }
  .primary {
    border-color: var(--mble-primary);
    background: var(--mble-primary);
    color: var(--mble-primary-text);
  }
  .primary:hover:not(:disabled) {
    background: var(--mble-primary-hover);
  }
  .status {
    margin: 0;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-small);
  }
  /* Wide hosts, such as the page opened from Home, list the sources beside the results. */
  @container asset-chooser (min-width: 40rem) {
    .sources {
      display: flex;
    }
    .source-select {
      display: none;
    }
    .details .key {
      display: block;
    }
    .grid {
      grid-template-columns: repeat(auto-fill, minmax(9.25rem, 1fr));
    }
  }
</style>
