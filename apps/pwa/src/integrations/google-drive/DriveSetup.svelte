<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { uuid } from '@makersbrain/studio-editor';
  import { libraryText as tr } from '../../locale.js';
  import { driveUrl, type StorageFile } from './storage.js';
  import { sharing, type Setup } from './folders.js';
  import type { PersonalLibrary } from './library.svelte.js';
  let {
    library,
    run,
    close,
  }: {
    library: PersonalLibrary;
    run: (work: (signal: AbortSignal) => Promise<void>) => Promise<void>;
    close: () => void;
  } = $props();
  let proposal = $state.raw<Setup>();
  let mode = $state<Setup['mode']>('create');
  const found = $derived(library.found);
  const existing = $derived(
    proposal && found?.libraries.find((lib) => lib.id === proposal?.folder.appProperties?.mbLibraryId),
  );
  function select(top = false, asChild = false) {
    return run(async (signal) => {
      const folder = await library.pickFolder(top, signal);
      if (!folder || signal.aborted) return;
      if (asChild && proposal) proposal = { ...proposal, child: folder };
      else proposal = { id: uuid(), mode, folder };
    });
  }
  function finish(setup: Setup) {
    return run(async (signal) => {
      await library.setup(setup, signal, (resume) => {
        mode = resume.mode;
        proposal = resume;
      });
      close();
    });
  }
  function open(id: string) {
    return run(async (signal) => {
      const libraryInfo = found?.libraries.find((lib) => lib.id === id);
      if (!libraryInfo) return;
      await library.activate(libraryInfo, signal);
      close();
    });
  }
</script>

{#snippet show(folder: StorageFile)}
  <a href={driveUrl(folder)} target="_blank" rel="noopener noreferrer"
    >{folder.name} · {tr('Show in Drive', 'Afficher dans Drive')}</a
  >
{/snippet}
<h3>{tr('Choose a destination', 'Choisir une destination')}</h3>
{#if found?.problems.length}
  <p role="alert">
    {tr(
      'Check moved, duplicate or inaccessible folders in Drive.',
      'Vérifiez les dossiers déplacés, en double ou inaccessibles dans Drive.',
    )}
    {found.problems.join(' / ')}
  </p>
{/if}
{#each found?.libraries ?? [] as lib (lib.id)}
  <div class="location">
    {@render show(lib.root ?? lib.assets)}
    <button onclick={() => open(lib.id)}>{tr('Use library', 'Utiliser')} · {lib.assets.name}</button>
  </div>
{/each}
{#each found?.unfinished ?? [] as plan (plan.id)}
  <button
    onclick={() => {
      mode = 'root';
      proposal = plan;
    }}>{tr('Finish setup', 'Terminer la configuration')} · {plan.folder.name}</button
  >
{/each}
<label
  >{tr('Folder layout', 'Organisation des dossiers')}
  <select bind:value={mode} onchange={() => (proposal = undefined)}>
    <option value="create">{tr('Create MakersBrain folder', 'Créer un dossier MakersBrain')}</option>
    <option value="root">{tr('Use this folder as the library', 'Utiliser ce dossier comme bibliothèque')}</option>
    <option value="assets">{tr('Use this folder for assets only', 'Ressources directement dans ce dossier')}</option>
  </select>
</label>
<div class="row">
  <button onclick={() => select()}
    >{mode === 'create'
      ? tr('Choose parent folder', 'Choisir le dossier parent')
      : tr('Choose folder', 'Choisir un dossier')}</button
  >
  {#if mode === 'create'}<button onclick={() => select(true)}>{tr('Top of My Drive', 'Racine de Mon Drive')}</button
    >{/if}
</div>
{#if proposal}
  {@const plan = proposal}
  <div class="location">
    {@render show(plan.folder)}
    {#if existing}
      <button onclick={() => open(existing!.id)}>{tr('Open existing library', 'Ouvrir cette bibliothèque')}</button>
    {:else}
      <strong
        >{plan.folder.name}/{mode === 'create'
          ? 'MakersBrain/Assets/'
          : mode === 'root'
            ? (plan.child?.name ?? 'Assets') + '/'
            : ''}</strong
      >
      {#if mode === 'root'}
        <button onclick={() => select(false, true)}
          >{tr('Choose existing Assets subfolder', 'Choisir un sous-dossier existant')}</button
        >
        {#if plan.child}{@render show(plan.child)}{/if}
      {/if}
      <small
        >{mode === 'assets'
          ? tr(
              'The editor will mark this folder and save assets directly here. Choose separate destinations for labels and templates when saving.',
              'Le dossier sera marqué. Les ressources seront enregistrées ici. Choisissez les dossiers des étiquettes et modèles lors de l’enregistrement.',
            )
          : tr(
              'The editor will mark the library and its folders. Labels and Templates are created on first use. Same-named folders may already exist.',
              'La bibliothèque et ses dossiers seront marqués. Labels et Templates seront créés à la première utilisation. Des dossiers du même nom peuvent déjà exister.',
            )}</small
      >
      <small
        >{tr(
          'Uploads use your Drive quota. Shared folders can give others access.',
          'Les envois utilisent votre quota Drive. Les dossiers partagés peuvent donner accès à d’autres personnes.',
        )}
        {sharing(plan.child ?? plan.folder)}</small
      >
      <button class="primary" onclick={() => finish(plan)}
        >{tr('Confirm destination', 'Confirmer la destination')}</button
      >
    {/if}
  </div>
{/if}
<button onclick={close}>{tr('Cancel', 'Annuler')}</button>

<style>
  h3 {
    margin: 0;
    font-size: inherit;
  }
  .location,
  label {
    display: grid;
    gap: 0.45rem;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .location {
    border: 1px solid var(--mble-border);
    padding: 0.65rem;
    border-radius: var(--mble-radius-sm);
  }
  select,
  button {
    max-width: 100%;
    white-space: normal;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  a {
    color: inherit;
  }
  small {
    color: var(--mble-text-muted);
  }
</style>
