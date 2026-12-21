<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onMount, onDestroy } from 'svelte';
  import { EditorDatabase, type LabelDocument } from '@makersbrain/studio-editor';
  import { configuredDrive, driveMessage, DriveError } from '../google-drive/index.js';
  import { tr } from '../../locale.js';
  import { describeLayout, readLayout } from './templates.js';
  import { maxTemplateBytes, mediaSize, validMedia } from './preview.js';
  import type { TemplateRef } from './handoff.js';

  let { send }: { send: (ref: TemplateRef) => void } = $props();
  const db = new EditorDatabase();
  const drive = configuredDrive();
  let library = $state.raw<LabelDocument[]>([]);
  let fileInput: HTMLInputElement;
  let choice = $state.raw<{ ref: TemplateRef; layout: LabelDocument; save?: boolean }>();
  let error = $state('');
  let busy = $state(false);
  let browserId = $state('');
  let stopped = false;

  onMount(refresh);
  onDestroy(() => {
    stopped = true;
    drive?.disconnect();
  });

  async function refresh() {
    if (browserId) {
      choice = undefined;
      browserId = '';
    }
    error = '';
    try {
      library = (await db.listDocuments()).filter(validMedia);
    } catch {
      error = tr('Browser library unavailable.', 'Bibliothèque indisponible.');
    }
  }

  async function choose(source: 'drive' | 'file' | 'library') {
    choice = undefined;
    error = '';
    busy = true;
    try {
      if (source === 'library') {
        const layout = library.find((doc) => doc.id === browserId);
        if (layout) choice = { ref: describeLayout(layout), layout };
        return;
      }
      browserId = '';
      if (source === 'drive' && drive) {
        await drive.connect();
        if (stopped) return;
        const file = await drive.pickFile('label');
        if (!file || stopped) return;
        const layout = await readLayout(await drive.open(file, maxTemplateBytes));
        choice = { ref: describeLayout(layout, file.id), layout };
      } else {
        const file = fileInput.files?.[0];
        fileInput.value = '';
        if (!file) return;
        const layout = await readLayout(file);
        choice = { ref: describeLayout(layout), layout, save: true };
      }
    } catch (reason) {
      error = reason instanceof Error && !(reason instanceof DriveError) ? reason.message : driveMessage(reason);
    } finally {
      drive?.disconnect();
      busy = false;
    }
  }

  async function confirm() {
    if (!choice || busy) return;
    busy = true;
    try {
      if (choice.save) await db.saveDocument(choice.layout);
      if (!stopped) send(choice.ref);
    } catch {
      error = tr(
        'Could not save this template to the browser library.',
        'Impossible d’enregistrer ce modèle dans la bibliothèque.',
      );
      busy = false;
    }
  }
</script>

<section class="mb-card">
  <p>
    {tr(
      'Choose a label template. Only its title, reference and field names go to Sheets.',
      'Choisissez un modèle d’étiquette. Seuls son titre, sa référence et ses noms de champs sont transmis à Sheets.',
    )}
  </p>
  <div class="sources">
    {#if drive}
      <button disabled={busy} onclick={() => choose('drive')}
        >{tr('Open template from Drive', 'Ouvrir un modèle Drive')}</button
      >
    {/if}
    <input hidden type="file" accept=".json,application/json" bind:this={fileInput} onchange={() => choose('file')} />
    <button disabled={busy} onclick={() => fileInput.click()}>{tr('Open file', 'Ouvrir un fichier')}</button>
    <select
      aria-label={tr('Browser library', 'Bibliothèque du navigateur')}
      disabled={busy}
      value={browserId}
      onchange={(event) => {
        browserId = event.currentTarget.value;
        return choose('library');
      }}
    >
      <option value="">{tr('Browser library', 'Bibliothèque du navigateur')}</option>
      {#each library as doc (doc.id)}<option value={doc.id}>{doc.title}</option>{/each}
    </select>
    <button disabled={busy} onclick={refresh}>{tr('Refresh library', 'Actualiser la bibliothèque')}</button>
  </div>
  <p>
    <a href="./" target="_blank" rel="noopener noreferrer">{tr('Create a label', 'Créer une étiquette')}</a>
    {tr('Save it to the browser and refresh this list.', 'Enregistrez-la dans le navigateur et actualisez la liste.')}
  </p>
  {#if choice}
    <h2>{choice.ref.title}</h2>
    <span>{mediaSize(choice.layout)} · {choice.layout.media.dpi} dpi</span>
    <p>
      {choice.ref.fields.join(' · ') ||
        tr(
          'No placeholders. Choose a quantity column in Sheets.',
          'Aucun champ. Choisissez une colonne de quantité dans Sheets.',
        )}
    </p>
    {#if choice.save}
      <p>
        {tr(
          'This saves a copy without data rows in this browser’s library.',
          'Une copie sans lignes de données sera enregistrée dans ce navigateur.',
        )}
      </p>
    {/if}
    <button disabled={busy} onclick={confirm}>{tr('Use this template', 'Utiliser ce modèle')}</button>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</section>

<style>
  section {
    max-width: 46rem;
    display: grid;
    gap: 1rem;
    justify-items: start;
  }
  .sources {
    display: flex;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  select {
    max-width: 18rem;
  }
</style>
