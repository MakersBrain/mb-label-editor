<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { type EditorStore, type PersonalAssetContext, sha256 } from '@makersbrain/studio-editor';
  import { libraryText as tr } from '../../locale.js';
  import { driveMessage, DriveError, DriveExpired } from './index.js';
  import { invalid, driveUrl, type StorageFile } from './storage.js';
  import type { DriveSession } from './session.svelte.js';
  import type { PersonalLibrary } from './library.svelte.js';
  import { directories, requireConfirmation } from './folders.js';
  import { linkFile, placeAsset, resourceFile, validateAsset, type Asset } from './assets.js';
  import DriveSetup from './DriveSetup.svelte';
  import DriveBrowser from './DriveBrowser.svelte';

  let {
    drive,
    library,
    context,
    editor,
    canInsert = true,
  }: {
    drive: DriveSession;
    library: PersonalLibrary;
    context: PersonalAssetContext;
    editor: EditorStore;
    /** False while the design is hidden, for example behind Home: nothing may change it unseen. */
    canInsert?: boolean;
  } = $props();
  let controller = $state.raw<AbortController>();
  let status = $state('');
  let error = $state(false);
  let choosing = $state(false);
  let link = $state(false);
  let title = $state('');
  let url = $state('');
  let batch = $state<Asset[]>([]);
  let subfolder = $state(false);
  let external = $state.raw<StorageFile[]>([]);
  let online = $state(navigator.onLine);
  let local = $state('');
  let picked = $state(false);
  const active = $derived(library.current);
  const user = $derived(library.account);
  const disabled = $derived(!!controller || drive.busy);
  function abort() {
    controller?.abort();
    controller = undefined;
  }
  function clear() {
    abort();
    batch = [];
    external = [];
    title = '';
    url = '';
    link = false;
    choosing = false;
    status = '';
    picked = false;
  }
  let previous = untrack(() => editor.documentSession);
  $effect(() => {
    if (previous !== editor.documentSession) {
      previous = editor.documentSession;
      untrack(clear);
    }
    if (!context.active) untrack(abort);
  });
  $effect(() => {
    if (!drive.connected) untrack(clear);
  });
  onDestroy(abort);
  const report = (message: string) => {
    status = message;
  };
  async function run(work: (signal: AbortSignal) => Promise<void>) {
    if (controller || drive.busy) return;
    const job = (controller = new AbortController());
    status = '';
    error = false;
    try {
      await work(job.signal);
    } catch (reason) {
      if (job.signal.aborted || (reason instanceof DOMException && reason.name === 'AbortError')) return;
      if (reason instanceof DriveExpired) drive.disconnect();
      error = true;
      status = driveMessage(reason);
    } finally {
      if (controller === job) controller = undefined;
    }
  }
  function connect() {
    return run(async (signal) => {
      if (!drive.connected) await drive.connect(signal);
      signal.throwIfAborted();
      if (!drive.connected)
        throw new DriveError(tr('Drive connection canceled or denied.', 'Connexion Drive annulée ou refusée.'));
      await library.locate(signal);
      choosing = !library.current;
    });
  }
  function change() {
    return run(async (signal) => {
      await library.locate(signal, false);
      choosing = true;
    });
  }
  function refresh() {
    return run(async (signal) => {
      const id = library.current!.id;
      await library.locate(signal, false);
      const refreshed = library.found?.libraries.find((item) => item.id === id);
      if (!refreshed) {
        choosing = true;
        throw invalid();
      }
      await library.activate(refreshed, signal);
    });
  }
  async function stage(files: File[], signal: AbortSignal, font?: Asset['font']) {
    const results = [];
    for (const file of files) {
      try {
        const asset = await validateAsset(file);
        signal.throwIfAborted();
        if (font && asset.font) asset.font = { ...font };
        batch.push(asset);
      } catch (reason) {
        signal.throwIfAborted();
        results.push(file.name + ' · ' + driveMessage(reason));
      }
    }
    if (results.length) {
      error = true;
      status = results.join('\n');
    }
  }
  function localAsset() {
    return run(async (signal) => {
      const selected = context.selected!;
      const file = resourceFile({
        name: selected.name,
        mimeType: selected.mediaType,
        data: selected.dataBase64!,
        sha256: selected.sha256,
        id: selected.id,
      });
      if ((await sha256(await file.arrayBuffer())) !== selected.sha256) throw invalid();
      await stage([file], signal, selected.font);
      picked = true;
    });
  }
  async function upload(signal: AbortSignal) {
    const results = [];
    for (const value of [...batch]) {
      try {
        const uploaded = await library.upload(value, subfolder, signal);
        signal.throwIfAborted();
        batch = batch.filter((item) => item !== value);
        results.push(tr('Saved to Drive', 'Enregistré dans Drive') + ' · ' + uploaded.name);
      } catch (reason) {
        signal.throwIfAborted();
        if (reason instanceof DriveExpired) throw reason;
        error = true;
        results.push(
          value.file.name +
            ' · ' +
            (reason instanceof DOMException && reason.name === 'AbortError'
              ? tr('Canceled', 'Annulé')
              : driveMessage(reason)),
        );
      }
      status = results.join('\n');
    }
    await library.refresh(signal);
  }
  function addFromDrive() {
    return run(async (signal) => {
      const selected = await library.pickAssets(signal);
      if (!selected.length) return;
      await library.refresh(signal);
      external = selected.filter((file) => !library.items.some((item) => item.id === file.id));
      if (external.length === 0) report(tr('Available in this folder.', 'Disponible dans ce dossier.'));
    });
  }
  function importPicked(file: StorageFile, copy: boolean) {
    return run(async (signal) => {
      const asset = await library.asset(file, signal, true);
      if (copy) batch.push(asset);
      else {
        if (asset.link) requireConfirmation(tr('Insert this URL?', 'Insérer cette adresse ?') + '\n' + asset.link.url);
        await placeAsset(editor, asset, signal);
      }
      external = external.filter((item) => item.id !== file.id);
    });
  }
</script>

<svelte:window ononline={() => (online = true)} onoffline={() => (online = false)} />
<section aria-label={tr('Personal Drive library', 'Bibliothèque Drive personnelle')}>
  <div class="row heading">
    <strong>{user?.emailAddress || user?.displayName || tr('My Drive', 'Mon Drive')}</strong>
    {#if drive.connected}<button
        onclick={() => {
          clear();
          drive.disconnect();
        }}>{tr('Disconnect Drive', 'Déconnecter Drive')}</button
      >{/if}
  </div>
  {#if controller}
    <div class="row">
      <span role="status">{tr('Working…', 'En cours…')}</span><button onclick={abort}>{tr('Cancel', 'Annuler')}</button>
    </div>
  {/if}
  {#if status}<p role={error ? 'alert' : 'status'} class:error>{status}</p>{/if}
  {#if !online}<small
      >{tr('Offline copies may be out of date.', 'Les copies hors connexion peuvent être obsolètes.')}</small
    >{/if}
  <fieldset {disabled}>
    {#if !user}
      <p>
        {tr(
          'Choose a folder for reusable artwork, fonts and links. Your files stay in your own Drive.',
          'Choisissez un dossier pour vos images, polices et liens. Les fichiers restent dans votre Drive.',
        )}
      </p>
      <button class="primary" disabled={!online} onclick={connect}
        >{tr('Set up My Drive', 'Configurer Mon Drive')}</button
      >
      <button onclick={context.useBrowser}>{tr('Keep using this browser', 'Continuer dans ce navigateur')}</button>
    {:else if choosing || !active}
      <DriveSetup
        {library}
        {run}
        close={() => {
          choosing = false;
          if (!library.current) context.useBrowser();
        }}
      />
    {:else}
      <div class="location">
        <a href={driveUrl(active.assets)} target="_blank" rel="noopener noreferrer"
          >{active.root ? active.root.name + '/' : ''}{active.assets.name}</a
        >
        <div class="row">
          <button disabled={!online} onclick={change}>{tr('Change folder', 'Changer de dossier')}</button>
          <button disabled={!online} onclick={refresh}>{tr('Refresh', 'Actualiser')}</button>
        </div>
      </div>
      <div class="row">
        <label class="upload" class:offline={!online}
          >{tr('Upload from device', 'Importer un fichier')}
          <input
            type="file"
            aria-label={tr('Upload from device', 'Importer un fichier')}
            multiple
            accept=".svg,.png,.jpeg,.jpg,.ttf,.otf,.woff,.woff2,.ttc,.json"
            disabled={!online}
            onchange={(e) => {
              const files = Array.from(e.currentTarget.files ?? []);
              e.currentTarget.value = '';
              return run((signal) => stage(files, signal));
            }}
          />
        </label>
        <button disabled={!online} onclick={addFromDrive}>{tr('Add from Drive', 'Ajouter depuis Drive')}</button>
        <button disabled={!online} onclick={() => (link = !link)}>{tr('New link', 'Nouveau lien')}</button>
      </div>
      {#if context.selected && !picked}
        <button onclick={localAsset}
          >{tr('Save to My Drive', 'Enregistrer dans Mon Drive')} · {context.selected.name}</button
        >
      {/if}
      {#if context.saved.length}
        <div class="row">
          <select aria-label={tr('Local asset', 'Ressource locale')} bind:value={local}>
            <option value="">{tr('Local asset', 'Ressource locale')}</option>
            {#each context.saved as resource (resource.sha256)}<option value={resource.sha256}>{resource.name}</option
              >{/each}
          </select>
          <button
            disabled={!local}
            onclick={() =>
              run((signal) => stage([resourceFile(context.saved.find((item) => item.sha256 === local)!)], signal))}
            >{tr('Save to My Drive', 'Enregistrer dans Mon Drive')}</button
          >
        </div>
      {/if}
      {#if link}
        <label>{tr('Title', 'Titre')}<input maxlength="128" bind:value={title} /></label>
        <label>URL<input type="url" bind:value={url} placeholder="https://" /></label>
        <button
          disabled={!title.trim() || !url.trim()}
          onclick={() =>
            run(async (signal) => {
              await stage([linkFile(title, url)], signal);
              if (!error) {
                title = '';
                url = '';
                link = false;
              }
            })}>{tr('Review link', 'Vérifier le lien')}</button
        >
      {/if}
      {#each external as file (file.id)}
        <div class="location">
          <strong>{file.name}</strong>
          <small
            >{tr(
              'Outside the library. Your original stays in place.',
              'Hors de la bibliothèque. L’original restera en place.',
            )}</small
          >
          <div class="row">
            {#if canInsert}<button onclick={() => importPicked(file, false)}
                >{tr('Use once', 'Utiliser une fois')}</button
              >{/if}
            <button onclick={() => importPicked(file, true)}>{tr('Save a copy to Assets', 'Copier dans Assets')}</button
            >
            <button onclick={() => (external = external.filter((item) => item.id !== file.id))}
              >{tr('Cancel', 'Annuler')}</button
            >
          </div>
        </div>
      {/each}
      {#if batch.length}
        <div class="location">
          <strong>{tr('Review upload', 'Vérifier l’envoi')}</strong>
          <label class="row"
            ><input type="checkbox" bind:checked={subfolder} />{tr(
              'Use category subfolders',
              'Utiliser les sous-dossiers de catégorie',
            )}</label
          >
          {#each batch as item, i (item)}
            <div class="file">
              <strong>{item.file.name}</strong><small
                >{item.file.size.toLocaleString()} B · {active.assets.name}/{subfolder
                  ? (active.folders[item.kind]?.name ?? directories[item.kind]) + '/'
                  : ''}</small
              >
              {#if item.link}<span>{item.link.url}</span>
              {:else if item.font}
                <label>{tr('Font family', 'Famille')}<input bind:value={item.font.family} /></label>
                <label
                  >{tr('Weight', 'Graisse')}<input
                    type="number"
                    min="1"
                    max="1000"
                    bind:value={item.font.weight}
                  /></label
                >
                <select aria-label="Style" bind:value={item.font.style}
                  ><option value="normal">Normal</option><option value="italic">{tr('Italic', 'Italique')}</option
                  ></select
                >
                <small
                  >{tr(
                    'Confirm you may store and embed this font.',
                    'Confirmez vos droits de stockage et d’incorporation de la police.',
                  )}</small
                >
              {:else}
                <select aria-label={tr('Asset category', 'Catégorie de ressource')} bind:value={item.kind}>
                  <option value="logos">Logos</option><option value="photos">Photos</option><option value="icons"
                    >{tr('Icons', 'Icônes')}</option
                  >
                </select>
              {/if}
              <button onclick={() => batch.splice(i, 1)}>{tr('Remove from upload', 'Retirer de l’envoi')}</button>
            </div>
          {/each}
          <button class="primary" disabled={!online || library.partial} onclick={() => run(upload)}
            >{tr('Upload to Drive', 'Envoyer dans Drive')} · {batch.length}</button
          >
          <button onclick={() => (batch = [])}>{tr('Cancel upload', 'Annuler l’envoi')}</button>
        </div>
      {/if}
      {#key library.signal}
        <DriveBrowser {library} {context} {editor} {drive} {run} {report} {canInsert} />
      {/key}
      <button
        onclick={() =>
          run(async () => {
            await library.clearCache();
            report(tr('Drive cache cleared.', 'Cache Drive effacé.'));
          })}>{tr('Clear cached Drive files', 'Vider le cache Drive')}</button
      >
    {/if}
  </fieldset>
</section>

<style>
  section,
  fieldset,
  .location,
  .file,
  label {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0.5rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
    align-items: center;
  }
  .heading {
    justify-content: space-between;
  }
  .location {
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-sm);
    padding: 0.6rem;
  }
  .file {
    border-top: 1px solid var(--mble-border);
    padding-top: 0.5rem;
  }
  .upload {
    position: relative;
    cursor: pointer;
    overflow: hidden;
    padding: 0.4rem 0.5rem;
    border-radius: var(--mble-radius-sm);
    background: var(--mble-primary);
    color: var(--mble-primary-text);
  }
  .upload input {
    position: absolute;
    inset: 0;
    opacity: 0;
    width: 100%;
    cursor: pointer;
  }
  .upload:focus-within {
    outline: 2px solid currentColor;
    outline-offset: 2px;
  }
  .offline {
    opacity: 0.6;
  }
  a {
    color: inherit;
    font-weight: 600;
  }
  button,
  input,
  select {
    min-width: 0;
    max-width: 100%;
    white-space: normal;
  }
  p,
  small {
    color: var(--mble-text-muted);
    line-height: 1.45;
    margin: 0;
    white-space: pre-line;
  }
  p.error {
    color: var(--mble-danger);
  }
</style>
