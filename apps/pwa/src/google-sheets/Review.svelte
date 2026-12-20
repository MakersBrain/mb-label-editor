<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { language, tr } from '../locale.js';
  import { labels, copies, summary } from './counts.js';
  import { onDestroy, onMount, untrack } from 'svelte';
  import PrintPanel from './PrintPanel.svelte';
  import workshop from '../../../../integrations/google-sheets/example-label.json?raw';
  import {
    EditorDatabase,
    DataGrid,
    Modal,
    downloadBytes,
    emptyLayout,
    exportBatchPdf,
    resolveRecord,
    withThermalFallback,
    type LabelDocument,
    type DataTable,
    type RasterPreview,
  } from '@makersbrain/studio-editor';
  import { loadPrinterSdk } from '../sdk.js';
  import { configuredDrive, driveMessage } from '../google-drive/index.js';
  import type { Snapshot, InventoryRow } from './handoff.js';
  import { mappedLayout, readLayout } from './templates.js';
  import { ceramics, reviewInventory, reviewMapped } from './inventory.js';
  import {
    invalidMediaMessage,
    maxTemplateBytes,
    mediaSize,
    preparePreviews,
    validMedia,
    type Preview,
  } from './preview.js';
  import { sheetRenderer } from './thermal.js';
  import { reviewDraft, startDraft, type SheetDraft } from './editing.js';

  let {
    snapshot,
    editing,
    onEdit,
  }: {
    snapshot: Snapshot;
    editing: boolean;
    onEdit: (draft: SheetDraft, apply: (draft: SheetDraft) => void) => void;
  } = $props();
  const database = new EditorDatabase();
  const drive = configuredDrive();
  let generation = 0;
  let drivePending = $state(false);
  let library = $state.raw<LabelDocument[]>([]);
  let local = $state.raw<LabelDocument>();
  let templateId = $state('');
  let loading = $state(false);
  let libraryMessage = $state('');
  let fileInput = $state<HTMLInputElement>();
  const printing = untrack(() => !snapshot.type.endsWith('.preview'));
  const addon = untrack(() => snapshot.type.startsWith('labels.'));
  const ref = untrack(() => (snapshot.version === 2 ? snapshot.template : undefined));
  let edited = $state.raw<SheetDraft>();
  let choosing = $state.raw<{ draft: SheetDraft; data: DataTable }>();
  let selection = $state.raw<number[]>([]);
  const mapped = $derived(!!ref || !!edited);
  let busy = $state(false);
  let exporting = $state(false);
  let pdfMessage = $state('');
  let model = $state('m110');
  let column = $state<typeof ceramics.copies>(printing || addon ? 'labelQuantity' : ceramics.copies);
  let batch = $state('');
  let qrPrefix = $state(addon ? '' : ceramics.qrPrefix);
  let previews = $state.raw<Record<number, Preview>>({});
  let jobs = $state.raw<Preview[]>([]);
  let status = $state('');
  let error = $state('');
  const template = $derived(
    edited
      ? emptyLayout(edited.document)
      : local?.id === templateId
        ? local
        : library.find((doc) => doc.id === templateId),
  );
  const hasQr = $derived(template?.elements.some((element) => element.type === 'qr'));
  let qrSize = $state('template');
  let originalQrSize = 'template';
  const printLayout = $derived.by(() => {
    if (!template || !hasQr || qrSize === 'template') return template;
    const quietZone = qrSize === 'full' ? 0 : 1;
    return {
      ...template,
      elements: template.elements.map((element) =>
        element.type === 'qr' ? { ...element, fitToBox: true, quietZone } : element,
      ),
    };
  });
  const review = $derived(
    edited
      ? reviewDraft(edited)
      : snapshot.version === 2
        ? reviewMapped(snapshot)
        : reviewInventory(printedRows(snapshot.rows), column, batch, qrPrefix),
  );
  function printedRows(rows: InventoryRow[]) {
    if ((!printing && !addon) || column !== 'labelQuantity') return rows;
    return rows.map((row) =>
      typeof row.labelQuantity === 'string' && !row.labelQuantity.trim() ? { ...row, labelQuantity: 0 } : row,
    );
  }
  const invalid = $derived(review.items.filter((item) => item.errors.length).length);
  const skipped = $derived(review.items.filter((item) => item.count === 0).length);
  const readyJobs = $derived(invalid || error || loading || drivePending ? [] : jobs);

  function edit(pickRows = false) {
    if (!printLayout || busy || exporting || loading || drivePending) return;
    const draft = edited
      ? { ...edited, document: { ...printLayout, template: edited.document.template } }
      : startDraft(printLayout, review);
    if (!pickRows) return onEdit(draft, applyChanges);
    const { fields, records } = draft.document.template!;
    selection = records.map((_, i) => i);
    choosing = {
      draft,
      data: {
        fields,
        rows: records.map((record) => fields.map((field) => record[field] ?? '')),
        rowNumbers: review.items.map((item) => item.source.row),
      },
    };
  }
  function applyChanges(updated: SheetDraft) {
    if (!edited) originalQrSize = qrSize;
    qrSize = 'template';
    edited = updated;
  }
  function applySelection() {
    if (!choosing || !selection.length) return;
    const { draft } = choosing;
    const template = draft.document.template!;
    const records = selection.map((i) => template.records[i]);
    applyChanges({ ...draft, document: { ...draft.document, template: { ...template, records, currentRecord: 0 } } });
    choosing = undefined;
  }

  onMount(async () => {
    if (ref) {
      if (ref.source === 'library') {
        try {
          const doc = await database.get<LabelDocument>('documents', ref.id);
          if (!doc || doc.id !== ref.id) throw new Error();
          useMapped(doc);
        } catch {
          libraryMessage = tr(
            'Template unavailable in this browser. Choose it again in Sheets.',
            'Modèle indisponible sur ce navigateur. Sélectionnez-le de nouveau dans Sheets.',
          );
        }
      } else if (!drive) {
        libraryMessage = tr(
          'Drive is unavailable. Choose a local template in Sheets.',
          'Drive indisponible. Choisissez un modèle local dans Sheets.',
        );
      }
      return;
    }
    const request = generation;
    try {
      const saved = (await database.listDocuments()).filter(validMedia);
      library = saved.map(emptyLayout);
      if (printing && request === generation) {
        const preferred = localStorage.getItem('makersbrain.sheets.layout');
        const index = saved.findIndex((doc) => doc.id === preferred);
        if (index !== -1) templateId = library[index].id;
      }
    } catch {
      libraryMessage = tr(
        'Library unavailable. Open a file to preview it in memory.',
        'Bibliothèque indisponible. Ouvrez un fichier pour afficher un aperçu en mémoire.',
      );
    }
    if (printing && !templateId && request === generation) {
      await readTemplate(new File([workshop], 'workshop.json', { type: 'application/json' }), request, true);
    }
  });

  function cancelSelection() {
    generation++;
    drive?.disconnect();
    drivePending = false;
    loading = false;
    libraryMessage = '';
  }
  onDestroy(() => {
    cancelSelection();
    jobs = [];
  });

  async function downloadPdf() {
    if (busy || exporting || !readyJobs.length) return;
    const batch = readyJobs;
    exporting = true;
    pdfMessage = '';
    try {
      const data = await exportBatchPdf(await loadPrinterSdk(), batch);
      if (batch !== jobs) return;
      downloadBytes(data, { filename: 'labels.pdf', mimeType: 'application/pdf' });
      pdfMessage = tr('PDF ready.', 'PDF prêt.');
    } catch {
      if (batch === jobs)
        pdfMessage = tr(
          'Could not export the PDF. Try again or select fewer rows.',
          'Échec de l’export PDF. Réessayez ou sélectionnez moins de lignes.',
        );
    } finally {
      exporting = false;
    }
  }

  function useMapped(doc: LabelDocument) {
    if (!ref) return;
    try {
      local = mappedLayout(doc, ref);
      templateId = local.id;
    } catch (reason) {
      libraryMessage = reason instanceof Error ? reason.message : tr('Invalid template.', 'Modèle invalide.');
    }
  }

  async function openDrive() {
    if (!drive) return;
    cancelSelection();
    const request = generation;
    drivePending = true;
    try {
      await drive.connect();
      if (request !== generation) return;
      const selected = ref ? await drive.inspectFile(ref.id) : await drive.pickFile('label');
      if (request !== generation) return;
      if (!selected) {
        libraryMessage = tr(
          'Selection cancelled. You can open a local file.',
          'Sélection annulée. Vous pouvez ouvrir un fichier local.',
        );
        return;
      }
      const file = await drive.open(selected, maxTemplateBytes);
      if (request === generation) await readTemplate(file, request);
    } catch (reason) {
      if (request === generation)
        libraryMessage =
          driveMessage(reason) +
          (ref
            ? tr(
                ' Try again or choose the template again in Sheets.',
                ' Réessayez ou choisissez de nouveau le modèle dans Sheets.',
              )
            : tr(' You can open a local file.', ' Vous pouvez ouvrir un fichier local.'));
    } finally {
      if (request === generation) {
        drivePending = false;
        drive.disconnect();
      }
    }
  }
  function openTemplate() {
    const file = fileInput?.files?.[0];
    if (!file || !fileInput) return;
    fileInput.value = '';
    cancelSelection();
    return readTemplate(file, generation);
  }
  async function readTemplate(file: File, request: number, builtIn = false) {
    loading = true;
    libraryMessage = '';
    try {
      if (file.size > maxTemplateBytes) {
        libraryMessage = tr('Choose a template no larger than 8 MiB.', 'Choisissez un modèle de 8 Mio au maximum.');
        return;
      }
      const document = await readLayout(file);
      if (request !== generation) return;
      if (ref) return useMapped(document);
      if (!validMedia(document)) {
        libraryMessage = invalidMediaMessage();
        return;
      }
      // Give the layout its own Library identity. Never persist embedded data rows or the resolved label.
      local = document;
      if (builtIn) local.title = tr('Workshop template', 'Modèle d’atelier');
      templateId = local.id;
    } catch {
      if (request === generation)
        libraryMessage = tr(
          'Invalid template. Choose a v3 or v4 JSON file.',
          'Modèle invalide. Choisissez un fichier JSON v3 ou v4.',
        );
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
      libraryMessage = tr(
        'Template saved to this browser’s library.',
        'Modèle enregistré dans la bibliothèque de ce navigateur.',
      );
    } catch {
      libraryMessage = tr(
        'Could not save. The preview is still available.',
        'Enregistrement impossible. L’aperçu reste disponible.',
      );
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    const layout = printLayout;
    const input = review;
    const printer = printing ? model : null;
    previews = {};
    jobs = [];
    pdfMessage = '';
    error = input.error;
    status = '';
    if (editing || input.error || !layout) return;
    const controller = new AbortController();
    const { signal } = controller;
    status = tr('Preparing thermal previews…', 'Préparation des aperçus thermiques…');
    const timer = setTimeout(
      async () => {
        try {
          const sdk = await loadPrinterSdk();
          if (signal.aborted) return;
          const renderer = { ...sdk, renderForPrint: sheetRenderer(sdk, input.printable.length) };
          const result = await preparePreviews(layout, input, renderer, signal, printer, {
            resolve: mapped ? resolveRecord : undefined,
            prepareText: withThermalFallback,
            onPreview(preview, completed) {
              previews = { ...previews, [preview.row]: preview };
              const count = `${completed} / ${input.printable.length}`;
              status = tr(`Preparing thermal previews… ${count}`, `Préparation des aperçus thermiques… ${count}`);
            },
          });
          if (signal.aborted) return;
          // A partial preview is safe to show. Only a fully checked batch can be exported or printed.
          jobs = input.printable.map((item) => result[item.row]);
          status =
            tr('Previews ready.', 'Aperçus prêts.') +
            (printing ? '' : tr(' No labels sent.', ' Aucune étiquette envoyée.'));
        } catch (reason) {
          if (signal.aborted) return;
          status = '';
          error =
            reason instanceof Error
              ? reason.message
              : tr('Could not load the printer SDK.', 'Chargement du SDK impossible.');
        }
      },
      mapped ? 0 : 150,
    );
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
    <strong>{snapshot.tab}</strong> · {snapshot.scope === 'sheet'
      ? tr('Entire sheet', 'Feuille entière')
      : tr('Selected rows', 'Lignes sélectionnées')}
    <p class="mb-panel-subtitle">
      {#if edited}
        {tr(
          'Edited copy · Row numbers refer to the editor. Google Sheets is unchanged.',
          'Copie modifiée · Numéros de ligne de l’éditeur. Google Sheets reste inchangé.',
        )}
      {:else}
        Google Sheets · {tr('Import again to see changes.', 'Relancez l’import pour voir les modifications.')}
      {/if}
    </p>
  </div>
  <div aria-live="polite">
    <h2>{labels(review.total)}</h2>
    <p class="mb-panel-subtitle">
      {summary(review.printable.length, skipped, invalid, mapped)}
    </p>
  </div>
</div>
<fieldset class="mb-card" aria-label={tr('Preview settings', 'Réglages de l’aperçu')} disabled={busy || exporting}>
  <div class="mb-panel-head">
    <h2 class="mb-panel-title">{addon ? 'MakersBrain Labels' : tr('Ceramics', 'Céramique')}</h2>
    {#if template}
      <span>{mediaSize(template)} · {template.media.dpi} dpi</span>
    {/if}
  </div>
  <div class="controls">
    {#if mapped}
      <div class="selected-template">
        <span>{tr('Template', 'Modèle')}</span>
        <strong>{template?.title || ref?.title}</strong>
      </div>
    {/if}
    {#if printing}
      <label
        >{tr('Printer', 'Imprimante')}
        <select bind:value={model}
          ><option value="m110">Phomemo M110</option><option value="m110s">Phomemo M110S</option></select
        >
      </label>
    {/if}
    {#if mapped}
      {#if ref?.source === 'drive' && drive && !template}
        {#if drivePending}
          <button onclick={cancelSelection}>{tr('Cancel', 'Annuler')}</button>
        {:else}
          <button onclick={openDrive}>{tr('Load saved Drive template', 'Charger le modèle Drive enregistré')}</button>
        {/if}
      {/if}
    {:else}
      <label class="template"
        >{tr('Template', 'Modèle')}
        <select bind:value={templateId} disabled={loading} onchange={cancelSelection}>
          <option value="">{tr('Choose from the library', 'Choisir dans la bibliothèque')}</option>
          {#if local}<option value={local.id}>{local.title} {tr('(file)', '(fichier)')}</option>{/if}
          {#each library as doc (doc.id)}<option value={doc.id}>{doc.title}</option>{/each}
        </select>
      </label>
      <label
        >{tr('Batch', 'Lot')}
        <input placeholder={tr('Optional', 'Facultatif')} autocomplete="off" maxlength="128" bind:value={batch} />
      </label>
    {/if}
    {#if hasQr}
      <label>
        {tr('QR size', 'Taille du QR code')}
        <select bind:value={qrSize}>
          <option value="template">{tr('Use template settings', 'Réglages du modèle')}</option>
          <option value="fit">{tr('Fit with 1-module margin', 'Ajuster avec une marge de 1 module')}</option>
          <option value="full">{tr('Full size (no margin)', 'Pleine taille (sans marge)')}</option>
        </select>
      </label>
    {/if}
  </div>
  {#if hasQr && qrSize !== 'template'}
    <p class="mb-panel-subtitle">
      {tr(
        'Leave clear space around each QR code and test a printed label before printing the batch.',
        'Gardez un espace blanc autour de chaque QR code et testez une étiquette avant d’imprimer le lot.',
      )}
    </p>
  {/if}
  {#if !mapped}
    <div class="controls">
      <input hidden type="file" accept=".json,application/json" bind:this={fileInput} onchange={openTemplate} />
      <button disabled={loading} onclick={() => fileInput?.click()}>{tr('Open file', 'Ouvrir un fichier')}</button>
      {#if drive}
        {#if drivePending}
          <button onclick={cancelSelection}>{tr('Cancel Drive selection', 'Annuler la sélection Drive')}</button>
        {:else}
          <button disabled={loading} onclick={openDrive}
            >{tr('Open template from Drive', 'Ouvrir un modèle Drive')}</button
          >
        {/if}
      {/if}
      {#if local && template === local}
        <button disabled={loading || drivePending} onclick={saveTemplate}
          >{tr('Save to library', 'Enregistrer dans la bibliothèque')}</button
        >
      {/if}
      {#if !addon && snapshot.version === 1}
        <label
          >{tr('Quantity column', 'Quantité à utiliser')}
          <select bind:value={column} disabled={snapshot.type === 'inventory.requested'}>
            <option value="quantityOnHand">Quantity On Hand</option>
            {#if snapshot.rows[0].labelQuantity !== undefined}
              <option value="labelQuantity">Qté d'étiquettes</option>
            {/if}
          </select>
        </label>
      {/if}
    </div>
    {#if printing && column === 'labelQuantity'}<p class="mb-panel-subtitle">
        {tr('Blank and zero quantities are skipped.', 'Les quantités vides ou nulles sont ignorées.')}
      </p>{/if}
    <details>
      <summary>{tr('QR code settings', 'Réglages du QR code')}</summary>
      <label
        >{tr('QR code prefix', 'Préfixe du QR code')}<input
          autocomplete="off"
          maxlength="512"
          bind:value={qrPrefix}
        /></label
      >
      <p class="mb-panel-subtitle">
        {tr(
          'The reference follows this prefix. If you enter a batch number, a slash and the number are appended.',
          'La référence suit ce préfixe. Si vous indiquez un lot, une barre oblique et son numéro sont ajoutés.',
        )}
      </p>
    </details>
    {#if !template}
      <p class="mb-panel-subtitle">
        {tr(
          'Choose a template from the library or open a v3 or v4 JSON label file.',
          'Choisissez un modèle dans la bibliothèque ou ouvrez une étiquette au format JSON v3 ou v4.',
        )}
      </p>
    {/if}
  {/if}
  {#if libraryMessage}<p role="status">{libraryMessage}</p>{/if}
</fieldset>
<div class="feedback" aria-live="polite">
  {#if invalid}<p class="mb-notice bad">
      {edited
        ? tr('Fix invalid quantities in the label editor.', 'Corrigez les quantités invalides dans l’éditeur.')
        : tr(
            'Invalid rows are excluded from the total. Correct them in Sheets and import again.',
            'Les lignes invalides sont exclues du total. Corrigez la feuille dans Sheets et relancez l’import.',
          )}
    </p>{/if}
  {#if error}<p class="mb-notice warn">{error}</p>{:else if status}<p>{status}</p>{/if}
</div>
{#if addon}
  <div class="controls batch-actions">
    <button
      onclick={() => edit(true)}
      disabled={busy || exporting || !printLayout || loading || drivePending || (!mapped && !!invalid)}
    >
      {tr('Choose rows', 'Choisir les lignes')}
    </button>
    <button
      onclick={() => edit()}
      disabled={busy || exporting || !printLayout || loading || drivePending || (!mapped && !!invalid)}
    >
      {tr('Edit in Label Editor', 'Modifier dans l’éditeur')}
    </button>
    {#if edited}
      <button
        disabled={busy || exporting}
        onclick={() => {
          edited = undefined;
          qrSize = originalQrSize;
        }}
      >
        {tr('Restore original batch', 'Rétablir le lot initial')}
      </button>
    {/if}
    <button onclick={downloadPdf} disabled={busy || exporting || !readyJobs.length}>
      {exporting ? tr('Preparing PDF…', 'Préparation du PDF…') : tr('Export PDF', 'Exporter en PDF')}
    </button>
    <span class="mb-panel-subtitle">
      {tr(
        'One page per label at actual size. Print at 100%.',
        'Une page par étiquette à taille réelle. Imprimez à 100 %.',
      )}
    </span>
    <span role="status">{pdfMessage}</span>
  </div>
  <Modal
    open={!!choosing}
    title={tr('Choose rows', 'Choisir les lignes')}
    size="full"
    onClose={() => (choosing = undefined)}
  >
    {#if choosing}
      <section class="choose-rows">
        <DataGrid table={choosing.data} bind:selection french={language === 'fr'} />
        <div class="controls">
          <button onclick={() => (choosing = undefined)}>{tr('Cancel', 'Annuler')}</button>
          <button class="primary" disabled={!selection.length} onclick={applySelection}>
            {selection.length === 1
              ? tr('Use 1 row', 'Utiliser 1 ligne')
              : tr(`Use ${selection.length} rows`, `Utiliser ${selection.length} lignes`)}
          </button>
        </div>
      </section>
    {/if}
  </Modal>
{/if}
{#if printing && !editing}
  {#key jobs}
    <fieldset class="print" disabled={exporting}>
      <PrintPanel {model} onBusy={(v) => (busy = v)} jobs={readyJobs} />
    </fieldset>
  {/key}
{/if}
<ol aria-label={mapped ? tr('Sheet rows', 'Lignes de la feuille') : tr('Inventory rows', 'Lignes de stock')}>
  {#each review.items as item (item.source.row)}
    {@const row = item.source.row}
    {@const preview = previews[row]}
    <li class="mb-panel">
      <div>
        <span class="ident">{tr('Row', 'Ligne')} {row}</span>
        {#if 'values' in item.source}
          {#each Object.entries(item.record) as [field, value] (field)}
            {#if field !== edited?.quantity}
              <p><strong>{field}</strong> · <bdi>{value || '—'}</bdi></p>
            {/if}
          {/each}
        {:else}
          <h3>{item.source.name || tr('Missing name', 'Nom manquant')}</h3>
          <p>SKU <bdi class="mono">{item.source.sku || '—'}</bdi></p>
          {#if !addon && item.mismatch}
            <p class="warning">
              {tr('Quantities differ. In stock', 'Quantités différentes. En stock')}
              {String(item.source.quantityOnHand ?? '').trim() || '—'} · {tr('Labels', 'Étiquettes')}
              {String(item.source.labelQuantity ?? '').trim() || '—'}
            </p>
          {/if}
        {/if}
        {#each item.errors as issue (issue)}<p class="error">{issue}</p>{/each}
      </div>
      <div>
        {#if !mapped}<strong>{item.record.price ? item.record.price + ' €' : '—'}</strong>{/if}
        <p>{copies(item.count)}</p>
      </div>
      <div class="output">
        {#if item.errors.length}<span class="mb-badge bad">{tr('Invalid', 'Invalide')}</span>
        {:else if item.count === 0}<span class="mb-badge neutral">{tr('Skipped', 'Ignoré')}</span>
        {:else if preview}
          {#key preview}
            <canvas aria-label={tr(`Preview of row ${row}`, `Aperçu de la ligne ${row}`)} use:paint={preview.raster}
            ></canvas>
          {/key}
        {/if}
      </div>
    </li>
  {/each}
</ol>

<style>
  .choose-rows {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding: 1rem;
    height: calc(100dvh - 9rem);
    min-height: 28rem;
  }
  fieldset {
    min-width: 0;
    margin: 0;
  }
  fieldset.print {
    padding: 0;
    border: 0;
  }
  .controls {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.75rem;
  }
  .controls + .controls {
    margin-top: 0.75rem;
  }
  .controls.batch-actions {
    align-items: center;
    margin-bottom: 1rem;
  }
  label.template {
    flex-basis: 17rem;
  }
  .selected-template,
  label {
    display: grid;
    flex: 1 1 10rem;
    gap: 0.25rem;
    min-width: 0;
    font-weight: 600;
  }
  .selected-template strong {
    display: flex;
    align-items: center;
    min-height: 2.5rem;
    overflow-wrap: anywhere;
    font-weight: 400;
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
    min-width: 0;
    max-width: 100%;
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
    height: auto;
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
