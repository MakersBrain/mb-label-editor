<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onMount } from 'svelte';
  import {
    EditorDatabase,
    openDocument,
    uuid,
    type LabelDocument,
    type RasterPreview,
  } from '@makersbrain/label-editor';
  import { loadPrinterSdk } from '../sdk.js';
  import type { Snapshot } from './handoff.js';
  import { ceramics, reviewInventory } from './inventory.js';
  import { maxTemplateBytes, preparePreviews, stockMatches, type Preview } from './preview.js';

  let { snapshot }: { snapshot: Snapshot } = $props();
  const database = new EditorDatabase();
  let library = $state.raw<LabelDocument[]>([]);
  let local = $state.raw<LabelDocument>();
  let templateId = $state('');
  let loading = $state(false);
  let libraryMessage = $state('');
  let fileInput: HTMLInputElement;
  let column = $state(ceramics.copies);
  let batch = $state('');
  let qrPrefix = $state(ceramics.qrPrefix);
  let previews = $state.raw<Record<number, Preview>>({});
  let status = $state('');
  let error = $state('');
  const template = $derived(local?.id === templateId ? local : library.find((doc) => doc.id === templateId));
  const review = $derived(reviewInventory(snapshot.rows, column, batch, qrPrefix));
  const invalid = $derived(review.items.filter((item) => item.errors.length).length);
  const skipped = $derived(review.items.filter((item) => item.count === 0).length);

  onMount(async () => {
    try {
      library = (await database.listDocuments()).filter(stockMatches);
    } catch {
      libraryMessage = 'Library unavailable. Open a template file to preview labels in memory.';
    }
  });

  async function openTemplate() {
    const file = fileInput.files?.[0];
    if (!file) return;
    fileInput.value = '';
    templateId = '';
    loading = true;
    libraryMessage = '';
    try {
      if (file.size > maxTemplateBytes) {
        libraryMessage = 'Select a template file up to 8 MiB.';
        return;
      }
      const { document } = await openDocument(file, await loadPrinterSdk());
      if (!stockMatches(document)) {
        libraryMessage = 'Choose a rectangular 30 × 20 mm template at 203 dpi.';
        return;
      }
      // Give the layout its own Library identity. Never persist embedded data rows or the resolved label.
      document.id = uuid();
      if (document.template) document.template = { ...document.template, records: [], currentRecord: 0 };
      local = document;
      templateId = document.id;
    } catch {
      libraryMessage = 'Could not open this template. Choose a valid v3 or v4 label JSON file.';
    } finally {
      loading = false;
    }
  }
  async function saveTemplate() {
    if (!local || template !== local || loading) return;
    loading = true;
    try {
      await database.saveDocument(local);
      library = [local, ...library];
      local = undefined;
      libraryMessage = 'Template saved in this browser’s Library.';
    } catch {
      libraryMessage = 'The template could not be saved. You can still preview it here.';
    } finally {
      loading = false;
    }
  }

  $effect(() => {
    const layout = template;
    const input = review;
    previews = {};
    error = input.error;
    status = '';
    if (input.error || !layout) return;
    const controller = new AbortController();
    const { signal } = controller;
    status = 'Preparing thermal previews…';
    const timer = setTimeout(async () => {
      try {
        const sdk = await loadPrinterSdk();
        if (signal.aborted) return;
        const result = await preparePreviews(layout, input, sdk, signal);
        if (signal.aborted) return;
        previews = result;
        status = 'M110 previews ready. No labels have been sent.';
      } catch (reason) {
        if (signal.aborted) return;
        status = '';
        error = reason instanceof Error ? reason.message : 'Could not load the printer SDK.';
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
    <strong>{snapshot.tab}</strong> · {snapshot.scope === 'sheet' ? 'Entire tab' : 'Selected rows'}
    <p class="mb-panel-subtitle">Google Sheets · Start a new import to see edits.</p>
  </div>
  <div aria-live="polite">
    <h2>{review.total} {review.total === 1 ? 'label' : 'labels'}</h2>
    <p class="mb-panel-subtitle">
      {review.printable.length} ready for preview · {skipped} skipped · {invalid} invalid
    </p>
  </div>
</div>
<section class="mb-card" aria-label="Preview settings">
  <div class="mb-panel-head">
    <h2 class="mb-panel-title">Ceramics</h2>
    <span>Phomemo M110 · 30 × 20 mm · 203 dpi</span>
  </div>
  <div class="controls">
    <label
      >Template
      <select bind:value={templateId} disabled={loading}>
        <option value="">Choose from Library</option>
        {#if local}<option value={local.id}>{local.title} (file)</option>{/if}
        {#each library as doc (doc.id)}<option value={doc.id}>{doc.title}</option>{/each}
      </select>
    </label>
    <input hidden type="file" accept=".json,application/json" bind:this={fileInput} onchange={openTemplate} />
    <button disabled={loading} onclick={() => fileInput.click()}>Open template</button>
    {#if local && template === local}
      <button disabled={loading} onclick={saveTemplate}>Save to Library</button>
    {/if}
    <label
      >Copies from
      <select bind:value={column}>
        <option value="quantityOnHand">Quantity On Hand</option>
        {#if snapshot.rows[0].labelQuantity !== undefined}
          <option value="labelQuantity">Qté d'étiquettes</option>
        {/if}
      </select>
    </label>
    <label
      >Batch
      <input placeholder="Optional" autocomplete="off" maxlength="128" bind:value={batch} />
    </label>
  </div>
  <details>
    <summary>QR settings</summary>
    <label>QR prefix<input autocomplete="off" maxlength="512" bind:value={qrPrefix} /></label>
    <p class="mb-panel-subtitle">The SKU follows this prefix. A batch adds a slash and the batch value.</p>
  </details>
  {#if !template}
    <p class="mb-panel-subtitle">
      Choose a matching Library label or open your v3 or v4 label JSON to see each preview.
    </p>
  {/if}
  {#if libraryMessage}<p role="status">{libraryMessage}</p>{/if}
</section>
<div class="feedback" aria-live="polite">
  {#if invalid}<p class="mb-notice bad">
      Invalid rows are excluded from the total. Fix them in Sheets and import again.
    </p>{/if}
  {#if error}<p class="mb-notice warn">{error}</p>{:else if status}<p>{status}</p>{/if}
</div>
<ol aria-label="Inventory rows">
  {#each review.items as item (item.source.row)}
    {@const row = item.source.row}
    {@const preview = previews[row]}
    <li class="mb-panel">
      <div>
        <span class="ident">Row {row}</span>
        <h3>{item.source.name || 'Missing name'}</h3>
        <p>SKU <bdi class="mono">{item.source.sku || '—'}</bdi></p>
        {#if item.mismatch}
          <p class="warning">
            Counts differ. On hand {String(item.source.quantityOnHand ?? '').trim() || '—'} · Label quantity {String(
              item.source.labelQuantity ?? '',
            ).trim() || '—'}
          </p>
        {/if}
        {#each item.errors as issue (issue)}<p class="error">{issue}</p>{/each}
      </div>
      <div>
        <strong>{item.record.price ? item.record.price + ' €' : '—'}</strong>
        <p>{item.count ?? '—'} {item.count === 1 ? 'copy' : 'copies'}</p>
      </div>
      <div class="output">
        {#if item.errors.length}<span class="mb-badge bad">Invalid</span>
        {:else if item.count === 0}<span class="mb-badge neutral">Skipped</span>
        {:else if preview}
          {#key preview}
            <canvas aria-label={`Label preview for row ${row}`} use:paint={preview.raster}></canvas>
          {/key}
        {/if}
      </div>
    </li>
  {/each}
</ol>

<style>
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
