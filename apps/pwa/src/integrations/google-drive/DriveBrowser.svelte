<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    importAsset,
    importFont,
    uuid,
    type PersonalAssetContext,
    type EditorStore,
    type Point,
  } from '@makersbrain/studio-editor';
  import { libraryText as tr } from '../../locale.js';
  import { directories, requireConfirmation } from './folders.js';
  import { placeAsset } from './assets.js';
  import { driveUrl } from './storage.js';
  import { DriveExpired } from './index.js';
  import type { DriveSession } from './session.svelte.js';
  import type { PersonalLibrary, LibraryFile } from './library.svelte.js';
  let {
    library,
    drive,
    context,
    editor,
    run,
    report,
    canInsert = true,
  }: {
    library: PersonalLibrary;
    drive: DriveSession;
    context: PersonalAssetContext;
    editor: EditorStore;
    run: (work: (signal: AbortSignal) => Promise<void>) => Promise<void>;
    report: (message: string) => void;
    /** False while the design is hidden, for example behind Home: nothing may change it unseen. */
    canInsert?: boolean;
  } = $props();
  let query = $state('');
  let category = $state('');
  let favorites = $state(false);
  let page = $state(0);
  let selected = $state.raw<LibraryFile>();
  onDestroy(() => context.endDrag());
  const matches = $derived(
    library.items.filter(
      (item) =>
        (!category || item.kind === category) &&
        (!favorites || library.favorites.includes(item.id)) &&
        item.name.toLowerCase().includes(query.trim().toLowerCase()),
    ),
  );
  const pages = $derived(Math.max(1, Math.ceil(matches.length / 24)));
  const index = $derived(Math.min(page, pages - 1));
  const visible = $derived(matches.slice(index * 24, index * 24 + 24));
  function reset() {
    page = 0;
    selected = undefined;
  }
  function use(file: LibraryFile, at?: Point, text = false) {
    return run(async (signal) => {
      const asset = await library.asset(file, signal);
      if (asset.link) requireConfirmation(tr('Insert this URL?', 'Insérer cette adresse ?') + '\n' + asset.link.url);
      await placeAsset(editor, asset, signal, at, text);
      report(tr('Added to label', 'Ajouté à l’étiquette') + ' · ' + file.name);
    });
  }
  function keep(file: LibraryFile) {
    return run(async (signal) => {
      requireConfirmation(
        tr(
          'Save a copy accessible to anyone using this browser profile?',
          'Enregistrer une copie accessible à tous les utilisateurs de ce profil de navigateur ?',
        ),
      );
      const asset = await library.asset(file, signal);
      const resource = asset.font
        ? await importFont(asset.file, asset.font)
        : (await importAsset(asset.file, undefined, editor.document.media.dpi, { preserveSvg: true })).resource;
      signal.throwIfAborted();
      await context.keep({
        id: 'local-copy-' + uuid(),
        name: file.name,
        kind: asset.font ? 'font' : 'icon',
        font: asset.font,
        category: directories[asset.kind],
        visibility: 'private',
        source: '',
        license: 'Private',
        licenseUrl: '',
        tags: [],
        author: '',
        sha256: resource.sha256,
        mediaType: resource.mimeType,
        redistributionStatus: 'private-only',
        dataBase64: resource.data,
      });
      report(tr('Saved in this browser', 'Enregistré dans ce navigateur'));
    });
  }
  const queue: (() => Promise<void>)[] = [];
  let loading = 0;
  function finishedPreview() {
    loading--;
    pump();
  }
  function pump() {
    while (loading < 2 && queue.length) {
      loading++;
      queue.shift()!().then(finishedPreview, finishedPreview);
    }
  }
  function preview(node: HTMLImageElement, file: LibraryFile) {
    const cancel = new AbortController();
    const signal = AbortSignal.any([cancel.signal, library.signal]);
    let url = '';
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || signal.aborted) return;
      observer.disconnect();
      queue.push(async () => {
        if (signal.aborted) return;
        try {
          const asset = await library.asset(file, signal);
          signal.throwIfAborted();
          url = URL.createObjectURL(asset.file);
          node.src = url;
        } catch (error) {
          if (error instanceof DriveExpired) drive.disconnect();
          if (!signal.aborted) node.hidden = true;
        }
      });
      pump();
    });
    observer.observe(node);
    return {
      destroy() {
        observer.disconnect();
        cancel.abort();
        if (url) URL.revokeObjectURL(url);
      },
    };
  }
  const location = (file: LibraryFile) =>
    Object.values(library.current!.folders).find((folder) => file.parents?.includes(folder.id))?.name ??
    library.current!.assets.name;
</script>

<div class="filters">
  <input
    type="search"
    aria-label={tr('Search My Drive', 'Rechercher dans Mon Drive')}
    placeholder={tr('Search My Drive', 'Rechercher dans Mon Drive')}
    bind:value={query}
    oninput={reset}
  />
  <div class="row">
    <select aria-label={tr('Category', 'Catégorie')} bind:value={category} onchange={reset}>
      <option value="">{tr('All categories', 'Toutes les catégories')}</option>
      {#each Object.entries(directories) as [key, title] (key)}
        <option value={key}>{title}</option>
      {/each}
    </select>
    <button
      aria-pressed={favorites}
      onclick={() => {
        favorites = !favorites;
        reset();
      }}>{tr('Favorites', 'Favoris')} · {library.favorites.length}</button
    >
  </div>
</div>
{#if library.partial}<small
    >{tr('Partial results. Refresh to complete.', 'Résultats partiels. Actualisez pour terminer.')}</small
  >{/if}
{#if selected && visible.includes(selected)}
  {@const file = selected}
  {@const starred = library.favorites.includes(file.id)}
  <div class="detail">
    <strong>{file.name}</strong>
    <small>{location(file)} · {file.mimeType} · {Number(file.size ?? 0).toLocaleString()} B</small>
    <div class="row">
      {#if !canInsert}
        <small
          >{tr(
            'Open a design to insert from My Drive, or use Assets.',
            'Ouvrez un design pour insérer depuis Mon Drive, ou utilisez Assets.',
          )}</small
        >
      {:else if file.kind === 'labels' || file.kind === 'templates'}
        {#if file.kind === 'labels'}<button
            class="primary"
            onclick={() => run((signal) => drive.openLibrary(file, false, signal))}
            >{tr('Open label', 'Ouvrir l’étiquette')}</button
          >{/if}
        <button onclick={() => run((signal) => drive.openLibrary(file, true, signal))}
          >{tr('Use template', 'Utiliser le modèle')}</button
        >
      {:else}
        <button class="primary" onclick={() => use(file)}
          >{file.kind === 'fonts'
            ? tr('Add font', 'Ajouter la police')
            : file.kind === 'links'
              ? tr('Insert QR', 'Insérer un QR')
              : tr('Insert', 'Insérer')}</button
        >
        {#if file.kind === 'links'}<button onclick={() => use(file, undefined, true)}
            >{tr('Insert text', 'Insérer le texte')}</button
          >
        {:else}<button onclick={() => keep(file)}>{tr('Keep a local copy', 'Conserver une copie locale')}</button>{/if}
      {/if}
      <button
        aria-pressed={starred}
        onclick={() =>
          run(async () =>
            library.setFavorites(
              starred ? library.favorites.filter((id) => id !== file.id) : [...library.favorites, file.id],
            ),
          )}>{starred ? tr('Remove favorite', 'Retirer des favoris') : tr('Favorite', 'Ajouter aux favoris')}</button
      >
      <button
        onclick={() =>
          run(async () => {
            await navigator.clipboard.writeText(driveUrl(file));
            report(tr('Link copied', 'Lien copié'));
          })}>{tr('Copy Drive link', 'Copier le lien Drive')}</button
      >
      <a target="_blank" rel="noopener noreferrer" href={driveUrl(file)}>{tr('Show in Drive', 'Afficher dans Drive')}</a
      >
    </div>
  </div>
{/if}
{#if visible.length}
  <div class="tiles" role="group" aria-label={tr('Drive assets', 'Ressources Drive')}>
    {#each visible as file (file.id + ':' + file.version)}
      {@const draggable = canInsert && file.kind !== 'labels' && file.kind !== 'templates' && file.kind !== 'fonts'}
      <button
        class="tile"
        aria-label={file.name}
        title={file.name}
        aria-pressed={selected?.id === file.id}
        {draggable}
        ondragstart={(event) => {
          if (draggable) context.drag(event, file.name, (at) => use(file, at));
        }}
        ondragend={context.endDrag}
        onclick={() => (selected = file)}
      >
        {#if context.active && ['photos', 'logos', 'icons'].includes(file.kind)}
          <img alt="" draggable="false" use:preview={file} />
        {:else}
          <b>{file.kind === 'fonts' ? 'Aa' : file.kind === 'links' ? 'URL' : directories[file.kind]}</b>
        {/if}
        <span>{file.name}</span>
      </button>
    {/each}
  </div>
  {#if pages > 1}<div class="row">
      <button disabled={index === 0} onclick={() => (page = index - 1)}>{tr('Previous', 'Précédent')}</button>
      {index + 1} / {pages}
      <button disabled={index >= pages - 1} onclick={() => (page = index + 1)}>{tr('Next', 'Suivant')}</button>
    </div>{/if}
{:else}
  <p>
    {tr(
      'No matching files. Use Add from Drive to authorize files placed in this folder outside the editor.',
      'Aucun fichier trouvé. Utilisez Ajouter depuis Drive pour autoriser les fichiers ajoutés hors de l’éditeur.',
    )}
  </p>
{/if}

<style>
  .detail,
  .filters {
    display: grid;
    gap: 0.45rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .detail {
    padding: 0.6rem;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
  }
  input,
  select {
    min-width: 0;
    max-width: 100%;
  }
  select {
    flex: 1;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(5rem, 1fr));
    gap: 0.4rem;
  }
  .tile {
    display: grid;
    gap: 0.35rem;
    min-width: 0;
    padding: 0.4rem;
    text-align: center;
  }
  .tile img,
  .tile b {
    width: 100%;
    height: 3.6rem;
    object-fit: contain;
    display: grid;
    place-items: center;
  }
  .tile img {
    background: var(--mble-paper);
    border-radius: var(--mble-radius-sm);
  }
  .tile span {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button[aria-pressed='true'] {
    border-color: var(--mble-primary);
    box-shadow: inset 0 0 0 1px var(--mble-primary);
  }
  a {
    color: inherit;
  }
  p,
  small {
    color: var(--mble-text-muted);
    margin: 0;
  }
</style>
