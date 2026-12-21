<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { TemplateData } from '../../model/model.js';
  import type { BatchPage } from '../../output/print/batch-documents.js';
  import type { QuantityReview } from '../../output/print/quantities.js';
  import type { PrinterSdk } from '../../engine/sdk-types.js';
  import ThermalPreview from './ThermalPreview.svelte';

  let {
    template,
    field,
    quantities,
    pages,
    sdk,
    busy,
    onQuantityChange,
  }: {
    template: TemplateData;
    field: string;
    quantities: QuantityReview;
    pages: BatchPage[];
    sdk: PrinterSdk;
    busy: boolean;
    onQuantityChange?: (row: number, value: string) => void;
  } = $props();

  const pageSize = 5;
  let start = $state(0);
  let selected = $state(0);
  const index = $derived(Math.min(selected, pages.length - 1));
  const preview = $derived(pages[index]);
  const fields = $derived(template.fields.filter((key) => key !== field).slice(0, 2));
  const invalid = $derived(new Set(quantities.invalid));
  const stop = $derived(Math.min(template.records.length, start + pageSize));

  function show(page: number) {
    selected = page;
    start = Math.floor(pages[page].record / pageSize) * pageSize;
  }

  function showRows(first: number) {
    start = first;
    const page = pages.findIndex((item) => item.record >= first && item.record < first + pageSize);
    if (page >= 0) selected = page;
  }
</script>

<p aria-live="polite">
  {template.records.length} selected · {quantities.skipped} skipped · {invalid.size} invalid ·
  <strong>{quantities.total} {quantities.total === 1 ? 'label' : 'labels'}</strong>
</p>
{#if quantities.error}
  <p class="invalid" role="alert">{quantities.error}</p>
  {#if invalid.size}
    <button onclick={() => (start = Math.floor(quantities.invalid[0] / pageSize) * pageSize)}
      >Show first invalid row</button
    >
  {/if}
{/if}
<div class="review">
  <div class="records">
    <table aria-label="Copies by record">
      <thead
        ><tr
          ><th>Row</th><th>{fields.map((key) => template.fieldLabels?.[key] ?? key).join(' · ') || 'Record'}</th><th
            >Copies</th
          ></tr
        ></thead
      >
      <tbody>
        {#each template.records.slice(start, stop) as record, offset (start + offset)}
          {@const row = start + offset}
          <tr class:invalid={invalid.has(row)} class:current={preview?.record === row}>
            <td>{row + 1}</td>
            <td>{fields.map((key) => record[key]).join(' · ')}</td>
            <td>
              {#if onQuantityChange}
                <input
                  aria-label={`Copies for record ${row + 1}`}
                  aria-invalid={invalid.has(row)}
                  inputmode="numeric"
                  disabled={busy}
                  value={record[field] ?? ''}
                  onfocus={() => {
                    const page = pages.findIndex((item) => item.record === row);
                    if (page >= 0) selected = page;
                  }}
                  oninput={(event) => onQuantityChange?.(row, event.currentTarget.value)}
                />
              {:else}
                {record[field] || '0'}
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    {#if template.records.length > pageSize}
      <div class="steps">
        <button disabled={!start} onclick={() => showRows(start - pageSize)}>Previous rows</button>
        <span>{start + 1}–{stop}</span>
        <button disabled={stop >= template.records.length} onclick={() => showRows(start + pageSize)}>Next rows</button>
      </div>
    {/if}
  </div>
  {#if preview}
    {@const ratio = preview.document.media.width / preview.document.media.height}
    <div class="proof">
      <div class="paper" style:aspect-ratio={ratio} style:width={`min(100%, ${ratio * 10}rem)`}>
        {#key preview.document}
          <ThermalPreview {sdk} document={preview.document} />
        {/key}
      </div>
      <div class="steps">
        <button disabled={index <= 0} onclick={() => show(index - 1)} aria-label="Previous preview">‹</button>
        <span aria-live="polite"
          >Row {preview.record + 1} · {preview.copies} {preview.copies === 1 ? 'copy' : 'copies'}</span
        >
        <button disabled={index >= pages.length - 1} onclick={() => show(index + 1)} aria-label="Next preview">›</button
        >
      </div>
    </div>
  {/if}
</div>

<style>
  .review,
  .steps {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .review {
    gap: 1rem;
    margin-bottom: 0.75rem;
  }
  .records,
  .proof {
    min-width: 0;
    flex: 1 1 17rem;
  }
  .proof {
    flex-basis: 12rem;
  }
  .paper {
    position: relative;
    margin: auto;
    background: var(--mble-paper);
    border: 1px solid var(--mble-border);
  }
  .steps {
    justify-content: center;
    margin-top: 0.5rem;
    font-size: var(--mble-text-small);
  }
  .steps button {
    min-width: 2.75rem;
    min-height: 2.75rem;
  }
  table {
    width: 100%;
    font-size: var(--mble-text-small);
    border-collapse: collapse;
  }
  th,
  td {
    padding: 0.25rem;
    text-align: left;
    border-bottom: 1px solid var(--mble-border);
    overflow-wrap: anywhere;
  }
  th:last-child,
  input {
    width: 5rem;
  }
  .current {
    font-weight: 600;
    background: color-mix(in srgb, currentColor 6%, transparent);
  }
  .invalid {
    color: var(--mble-danger);
  }
  [aria-invalid='true'] {
    border-color: var(--mble-danger);
  }
</style>
