<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte';
  import PrintPanel from './PrintPanel.svelte';
  import workshop from '../../../../integrations/google-sheets/example-label.json?raw';
  import { EditorDatabase, openDocument, type LabelDocument, type RasterPreview } from '@makersbrain/label-editor';
  import { loadPrinterSdk } from '../sdk.js';
  import { emptyLayout } from '../document-files.js';
  import { configuredDrive, driveMessage } from '../google-drive/index.js';
  import type { Snapshot } from './handoff.js';
  import { ceramics, reviewInventory } from './inventory.js';
  import { maxTemplateBytes, preparePreviews, stockMatches, type Preview } from './preview.js';

  let { snapshot }: { snapshot: Snapshot } = $props();
  const database = new EditorDatabase();
  const drive = configuredDrive();
  let generation = 0;
  let drivePending = $state(false);
  let library = $state.raw<LabelDocument[]>([]);
  let local = $state.raw<LabelDocument>();
  let templateId = $state('');
  let loading = $state(false);
  let libraryMessage = $state('');
  let fileInput: HTMLInputElement;
  const printing = untrack(() => snapshot.type !== 'inventory.preview');
  let busy = $state(false);
  let model = $state('m110');
  let column = $state<typeof ceramics.copies>(printing ? 'labelQuantity' : ceramics.copies);
  let batch = $state('');
  let qrPrefix = $state(ceramics.qrPrefix);
  let previews = $state.raw<Record<number, Preview>>({});
  let status = $state('');
  let error = $state('');
  const template = $derived(local?.id === templateId ? local : library.find((doc) => doc.id === templateId));
  const review = $derived(reviewInventory(printedRows(), column, batch, qrPrefix));
  function printedRows() {
    if (!printing || column !== 'labelQuantity') return snapshot.rows;
    return snapshot.rows.map((row) =>
      typeof row.labelQuantity === 'string' && !row.labelQuantity.trim() ? { ...row, labelQuantity: 0 } : row,
    );
  }
  const invalid = $derived(review.items.filter((item) => item.errors.length).length);
  const skipped = $derived(review.items.filter((item) => item.count === 0).length);

  onMount(async () => {
    const request = generation;
    try {
      const saved = (await database.listDocuments()).filter(stockMatches);
      library = saved.map(emptyLayout);
      if (printing && request === generation) {
        const preferred = localStorage.getItem('makersbrain.sheets.layout');
        const index = saved.findIndex((doc) => doc.id === preferred);
        if (index !== -1) templateId = library[index].id;
      }
    } catch {
      libraryMessage = 'Bibliothèque indisponible. Ouvrez un fichier pour afficher un aperçu en mémoire.';
    }
    if (printing && !templateId && request === generation) {
      await readTemplate(new File([workshop], 'Céramique.json', { type: 'application/json' }), request);
    }
  });

  function cancelSelection() {
    generation++;
    drive?.disconnect();
    drivePending = false;
    loading = false;
    libraryMessage = '';
  }
  onDestroy(cancelSelection);

  async function openDrive() {
    if (!drive) return;
    cancelSelection();
    const request = generation;
    drivePending = true;
    try {
      await drive.connect();
      if (request !== generation) return;
      const selected = await drive.pickFile('label');
      if (request !== generation) return;
      if (!selected) {
        libraryMessage = 'Sélection annulée. Vous pouvez ouvrir un fichier local.';
        return;
      }
      const file = await drive.open(selected, maxTemplateBytes);
      if (request === generation) await readTemplate(file, request);
    } catch (reason) {
      if (request === generation) libraryMessage = driveMessage(reason) + ' Vous pouvez ouvrir un fichier local.';
    } finally {
      if (request === generation) {
        drivePending = false;
        drive.disconnect();
      }
    }
  }
  function openTemplate() {
    const file = fileInput.files?.[0];
    if (!file) return;
    fileInput.value = '';
    cancelSelection();
    return readTemplate(file, generation);
  }
  async function readTemplate(file: File, request: number) {
    loading = true;
    libraryMessage = '';
    try {
      if (file.size > maxTemplateBytes) {
        libraryMessage = 'Choisissez un modèle de 8 Mio au maximum.';
        return;
      }
      const { document } = await openDocument(file, await loadPrinterSdk());
      if (request !== generation) return;
      if (!stockMatches(document)) {
        libraryMessage = 'Choisissez un modèle rectangulaire de 30 × 20 mm à 203 dpi.';
        return;
      }
      // Give the layout its own Library identity. Never persist embedded data rows or the resolved label.
      local = emptyLayout(document);
      templateId = local.id;
    } catch {
      if (request === generation) libraryMessage = 'Modèle invalide. Choisissez un fichier JSON v3 ou v4.';
    } finally {
      if (request === generation) loading = false;
    }
  }
  async function saveTemplate() {
    if (!local || template !== local || loading) return;
    loading = true;
    try {
      await database.saveDocument(local);
      if (printing) {
        try {
          localStorage.setItem('makersbrain.sheets.layout', local.id);
        } catch {
          /* Optional preference. */
        }
      }
      library = [local, ...library];
      local = undefined;
      libraryMessage = 'Modèle enregistré dans la bibliothèque de ce navigateur.';
    } catch {
      libraryMessage = 'Enregistrement impossible. L’aperçu reste disponible.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    const layout = template;
    const input = review;
    const printer = model;
    previews = {};
    error = input.error;
    status = '';
    if (input.error || !layout) return;
    const controller = new AbortController();
    const { signal } = controller;
    status = 'Préparation des aperçus thermiques…';
    const timer = setTimeout(async () => {
      try {
        const sdk = await loadPrinterSdk();
        if (signal.aborted) return;
        const result = await preparePreviews(layout, input, sdk, signal, printer);
        if (signal.aborted) return;
        previews = result;
        status = 'Aperçus ' + printer.toUpperCase() + ' prêts.' + (printing ? '' : ' Aucune étiquette envoyée.');
      } catch (reason) {
        if (signal.aborted) return;
        status = '';
        error = reason instanceof Error ? reason.message : 'Chargement du SDK impossible.';
      }
    }, 150);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  });

  function paint(canvas: HTMLCanvasElement, { width, height, rgba }: RasterPreview) {
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  }
</script>

<div class="mb-page-header">
  <div>
    <strong>{snapshot.tab}</strong> · {snapshot.scope === 'sheet' ? 'Feuille entière' : 'Lignes sélectionnées'}
    <p class="mb-panel-subtitle">Google Sheets · Relancez l’import pour voir les modifications.</p>
  </div>
  <div aria-live="polite">
    <h2>{review.total} {review.total === 1 ? 'étiquette' : 'étiquettes'}</h2>
    <p class="mb-panel-subtitle">
      {review.printable.length} produits à prévisualiser · {skipped} ignorés · {invalid} invalides
    </p>
  </div>
</div>
<fieldset class="mb-card" aria-label="Réglages de l’aperçu" disabled={busy}>
  <div class="mb-panel-head">
    <h2 class="mb-panel-title">Céramique</h2>
    <span>Phomemo {model.toUpperCase()} · 30 × 20 mm · 203 dpi</span>
  </div>
  <div class="controls">
    {#if printing}
      <label
        >Imprimante
        <select bind:value={model}
          ><option value="m110">Phomemo M110</option><option value="m110s">Phomemo M110S</option></select
        >
      </label>
    {/if}
    <label
      >Modèle
      <select bind:value={templateId} disabled={loading} onchange={cancelSelection}>
        <option value="">Choisir dans la bibliothèque</option>
        {#if local}<option value={local.id}>{local.title} (fichier)</option>{/if}
        {#each library as doc (doc.id)}<option value={doc.id}>{doc.title}</option>{/each}
      </select>
    </label>
    <input hidden type="file" accept=".json,application/json" bind:this={fileInput} onchange={openTemplate} />
    <button disabled={loading} onclick={() => fileInput.click()}>Ouvrir un fichier</button>
    {#if drive}
      {#if drivePending}
        <button onclick={cancelSelection}>Annuler la sélection Drive</button>
      {:else}
        <button disabled={loading} onclick={openDrive}>Ouvrir un modèle Drive</button>
      {/if}
    {/if}
    {#if local && template === local}
      <button disabled={loading || drivePending} onclick={saveTemplate}>Enregistrer dans la bibliothèque</button>
    {/if}
    <label
      >Quantité à utiliser
      <select bind:value={column} disabled={snapshot.type === 'inventory.requested'}>
        <option value="quantityOnHand">Quantity On Hand</option>
        {#if snapshot.rows[0].labelQuantity !== undefined}
          <option value="labelQuantity">Qté d'étiquettes</option>
        {/if}
      </select>
    </label>
    <label
      >Lot
      <input placeholder="Facultatif" autocomplete="off" maxlength="128" bind:value={batch} />
    </label>
  </div>
  {#if printing && column === 'labelQuantity'}<p class="mb-panel-subtitle">
      Les quantités vides ou nulles sont ignorées.
    </p>{/if}
  <details>
    <summary>Réglages du QR code</summary>
    <label>Préfixe du QR code<input autocomplete="off" maxlength="512" bind:value={qrPrefix} /></label>
    <p class="mb-panel-subtitle">
      La référence suit ce préfixe. Si vous indiquez un lot, une barre oblique et son numéro sont ajoutés.
    </p>
  </details>
  {#if !template}
    <p class="mb-panel-subtitle">
      Choisissez un modèle dans la bibliothèque ou ouvrez une étiquette au format JSON v3 ou v4.
    </p>
  {/if}
  {#if libraryMessage}<p role="status">{libraryMessage}</p>{/if}
</fieldset>
<div class="feedback" aria-live="polite">
  {#if invalid}<p class="mb-notice bad">
      Les lignes invalides sont exclues du total. Corrigez la feuille dans Sheets et relancez l’import.
    </p>{/if}
  {#if error}<p class="mb-notice warn">{error}</p>{:else if status}<p>{status}</p>{/if}
</div>
{#if printing}
  {#key previews}
    <PrintPanel
      {model}
      onBusy={(v) => (busy = v)}
      jobs={invalid || error || loading || drivePending || Object.keys(previews).length !== review.printable.length
        ? []
        : review.printable.map((item) => previews[item.row])}
    />
  {/key}
{/if}
<ol aria-label="Lignes de stock">
  {#each review.items as item (item.source.row)}
    {@const row = item.source.row}
    {@const preview = previews[row]}
    <li class="mb-panel">
      <div>
        <span class="ident">Ligne {row}</span>
        <h3>{item.source.name || 'Nom manquant'}</h3>
        <p>SKU <bdi class="mono">{item.source.sku || '—'}</bdi></p>
        {#if item.mismatch}
          <p class="warning">
            Quantités différentes. En stock {String(item.source.quantityOnHand ?? '').trim() || '—'} · Étiquettes {String(
              item.source.labelQuantity ?? '',
            ).trim() || '—'}
          </p>
        {/if}
        {#each item.errors as issue (issue)}<p class="error">{issue}</p>{/each}
      </div>
      <div>
        <strong>{item.record.price ? item.record.price + ' €' : '—'}</strong>
        <p>{item.count ?? '—'} {item.count === 1 ? 'exemplaire' : 'exemplaires'}</p>
      </div>
      <div class="output">
        {#if item.errors.length}<span class="mb-badge bad">Invalide</span>
        {:else if item.count === 0}<span class="mb-badge neutral">Ignoré</span>
        {:else if preview}
          {#key preview}
            <canvas aria-label={`Aperçu de la ligne ${row}`} use:paint={preview.raster}></canvas>
          {/key}
        {/if}
      </div>
    </li>
  {/each}
</ol>

<style>
  fieldset {
    min-width: 0;
    margin: 0;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.75rem;
  }
  label {
    display: grid;
    flex: 1 1 10rem;
    gap: 0.25rem;
    min-width: 0;
    font-weight: 600;
  }
  details {
    margin: 0.75rem 0;
  }
  summary {
    cursor: pointer;
    color: var(--mb-accent-text);
  }
  .feedback {
    display: grid;
    gap: 0.5rem;
    margin: 1rem 0;
    color: var(--mb-text-muted);
  }
  ol {
    margin: 0;
    padding: 0;
  }
  li {
    display: grid;
    align-items: center;
    grid-template-columns: minmax(0, 1fr) 8rem 15rem;
    gap: 1rem;
    padding-bottom: 1rem;
    font-variant-numeric: tabular-nums;
  }
  .output {
    justify-self: end;
  }
  .warning {
    color: var(--mb-warning);
  }
  .error {
    color: var(--mb-danger);
  }
  canvas {
    display: block;
    max-width: 100%;
    outline: var(--mb-border);
    box-shadow: var(--mb-shadow-sm);
  }
  @media (max-width: 40rem) {
    li {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .output {
      grid-column: 1 / -1;
      justify-self: start;
    }
    .output:empty {
      display: none;
    }
  }
</style>
