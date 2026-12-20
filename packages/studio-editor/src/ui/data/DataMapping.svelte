<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { untrack } from 'svelte';
  import { documentInputs } from '../../core/template/placeholders.js';
  import { materializeRecord } from '../../core/template/materialize.js';
  import { reviewQuantities } from '../../output/print/quantities.js';
  import { exportSvg } from '../../formats/svg-export.js';
  import type { LabelDocument } from '../../model/model.js';
  import type { DataTable } from '../../data/source.js';
  import {
    prepareDraft,
    recordsFor,
    starterBindings,
    suggestMapping,
    type DataDraft,
    type FieldMapping,
  } from '../../data/mapping.js';

  let {
    layout,
    table,
    ids,
    saved,
    onUse,
    onBack,
    onExclude,
    allowRemember,
  }: {
    layout: LabelDocument;
    table: DataTable;
    ids: number[];
    saved?: FieldMapping;
    onUse: (draft: DataDraft, mapping: FieldMapping, remember: boolean) => void;
    onBack: (mapping: FieldMapping) => void;
    onExclude: (ids: number[]) => void;
    allowRemember: boolean;
  } = $props();
  const blank = $derived(!layout.elements.length);
  const free = $derived(!documentInputs(layout).fields.length);
  const columns = $derived(starterBindings(table.fields, layout));
  const mapping = $state<FieldMapping>(untrack(() => suggestMapping(layout, table.fields, saved)));
  let picked = $state<string[]>(
    untrack(() => {
      const last = saved?.bindings.map((b) => b.source).filter((s) => table.fields.includes(s));
      return last?.length ? last : table.fields.slice(0, 2);
    }),
  );
  let index = $state(0);
  let remember = $state(false);
  const bindings = $derived(free ? columns.filter((c) => picked.includes(c.source)) : mapping.bindings);
  const values = $derived<FieldMapping>({ ...mapping, bindings });
  const tooMany = $derived(ids.length * bindings.length > 500_000);
  const prepared = $derived(recordsFor(table, tooMany ? ids.slice(index, index + 1) : ids, layout, values));
  const counts = $derived(reviewQuantities(prepared.template.records, prepared.quantity));
  const invalid = $derived(counts.invalid.map((i) => ids[i]));
  const sourceRow = (id: number) => table.rowNumbers?.[id] ?? id + 1;
  const problem = $derived(
    tooMany
      ? 'Choose fewer rows or columns to stay within 500,000 mapped cells.'
      : !bindings.length
        ? 'Select at least one column.'
        : bindings.some((b) => !b.source && b.constant === undefined)
          ? 'Choose a source or a constant for every field.'
          : mapping.quantity && !table.fields.includes(mapping.quantity)
            ? 'The quantity column is missing. Choose it again.'
            : !mapping.quantity && (!Number.isInteger(mapping.fixed) || mapping.fixed < 1 || mapping.fixed > 100)
              ? 'Use a fixed count of 1 to 100.'
              : counts.error,
  );
  const draft = $derived(
    prepareDraft(layout, prepared.template, prepared.quantity, blank ? bindings.slice(0, 4).map((b) => b.name) : []),
  );
  const sample = $derived(prepared.template.records[tooMany ? 0 : index]);
  let picture = $state('');
  let warning = $state('');
  $effect(() => {
    const doc = draft.document;
    const record = sample;
    picture = '';
    warning = '';
    if (!record) return;
    try {
      const resolved = materializeRecord({ ...doc, template: { ...doc.template!, records: [record] } }, 0, {
        now: new Date(),
      });
      const url = URL.createObjectURL(new Blob([new Uint8Array(exportSvg(resolved))], { type: 'image/svg+xml' }));
      picture = url;
      return () => URL.revokeObjectURL(url);
    } catch (e) {
      warning = e instanceof Error ? e.message : String(e);
    }
  });
  function choose(index: number, option: number) {
    const binding = mapping.bindings[index];
    binding.source = table.fields[option] ?? '';
    binding.constant = option === -2 ? '' : undefined;
  }
</script>

<div class="mapping">
  <div class="body">
    <section>
      <h2>{layout.title}</h2>
      {#if free}
        <p>
          {blank
            ? 'Choose columns for your label. The first four appear on the canvas.'
            : 'This layout has no placeholders. Choose columns to make available in Design.'}
        </p>
        <div class="choices">
          {#each columns as col (col.source)}
            <label
              ><input type="checkbox" bind:group={picked} value={col.source} />
              {col.source} <small>{table.rows[ids[index]]?.[table.fields.indexOf(col.source)]}</small></label
            >
          {/each}
        </div>
      {:else}
        <h3>Map label fields</h3>
        {#each mapping.bindings as binding, i (binding.name)}
          <div class="binding">
            <label
              >{binding.name}
              <select
                aria-label={`Source for ${binding.name}`}
                value={binding.constant !== undefined ? -2 : table.fields.indexOf(binding.source)}
                onchange={(e) => choose(i, +e.currentTarget.value)}
              >
                <option value={-1}>Choose column</option>
                <option value={-2}>Constant or blank</option>
                {#each table.fields as field, j (field)}<option value={j}>{field}</option>{/each}
              </select>
            </label>
            {#if binding.constant !== undefined}
              <input
                aria-label={`Constant for ${binding.name}`}
                placeholder="Leave blank or type a value"
                bind:value={binding.constant}
              />
            {:else}<span>{sample?.[binding.name] ?? ''}</span>{/if}
          </div>
        {/each}
      {/if}
      <h3>Labels per row</h3>
      <div class="binding">
        <select aria-label="Quantity column" bind:value={mapping.quantity}>
          <option value="">Fixed count</option>
          {#each table.fields as field (field)}<option>{field}</option>{/each}
        </select>
        {#if !mapping.quantity}
          <input type="number" aria-label="Fixed count" min="1" max="100" step="1" bind:value={mapping.fixed} />
        {:else}
          <span>{sample?.[prepared.quantity] || '0'} for this row</span>
        {/if}
      </div>
      <p>Blank and zero quantities skip a row. Up to 100 copies per row and 1,000 labels per batch.</p>
      {#if invalid.length && !tooMany}
        <p role="alert">
          Check source rows {invalid.slice(0, 10).map(sourceRow).join(', ')}{invalid.length > 10 ? '…' : ''}.
        </p>
        <button
          class="outline"
          onclick={() => {
            index = 0;
            onExclude(invalid);
          }}>Exclude {invalid.length} invalid rows</button
        >
      {/if}
      {#if allowRemember}
        <label class="remember"><input type="checkbox" bind:checked={remember} /> Remember source on this device</label>
        {#if remember}<p>
            Saves the file name, Drive ID if available, range, query, mapping and constants in this browser. Rows are
            excluded.
          </p>{/if}
      {/if}
    </section>
    <aside>
      <h3>Label preview</h3>
      <div class="paper">
        {#if picture}<img
            src={picture}
            style:aspect-ratio={layout.media.width / layout.media.height}
            alt="Mapped label"
          />{:else}<span>{warning || 'Preview unavailable'}</span>{/if}
      </div>
      <p>{layout.media.width} × {layout.media.height} mm · Source row {sourceRow(ids[index])}</p>
      <div class="pager">
        <button disabled={!index} onclick={() => index--}>Previous</button>
        <span>{index + 1} / {ids.length}</span>
        <button disabled={index >= ids.length - 1} onclick={() => index++}>Next</button>
      </div>
    </aside>
  </div>
  <div class="bottom">
    <button class="outline" onclick={() => onBack($state.snapshot(values))}>Back to rows</button>
    <div aria-live="polite">
      {#if !tooMany}<strong>{counts.total} {counts.total === 1 ? 'label' : 'labels'}</strong> · {counts.skipped} skipped ·
        {invalid.length} invalid{/if}
      {#if problem}<div role="alert">{problem}</div>{/if}
    </div>
    <button class="primary" disabled={!!problem} onclick={() => onUse(draft, $state.snapshot(values), remember)}
      >Use {ids.length} {ids.length === 1 ? 'row' : 'rows'}</button
    >
  </div>
</div>

<style>
  .mapping {
    min-height: 0;
    display: flex;
    flex-direction: column;
    flex: 1;
  }
  .body {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr);
    gap: clamp(1rem, 4vw, 4rem);
    flex: 1;
    min-height: 0;
    overflow: auto;
    align-items: start;
    padding: 1rem 0;
  }
  h2,
  h3 {
    margin: 0 0 0.75rem;
    overflow-wrap: anywhere;
  }
  h2 {
    font-size: var(--mble-text-h4);
  }
  h3 {
    font-size: var(--mble-text-h4);
    margin-top: 1.25rem;
  }
  p,
  small {
    color: var(--mble-text-muted);
    line-height: 1.5;
  }
  .binding {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    align-items: end;
    gap: 1rem;
    margin-bottom: 0.6rem;
    overflow-wrap: anywhere;
  }
  .binding label {
    display: grid;
    gap: 0.3rem;
  }
  .binding span {
    align-self: end;
    padding: 0.4rem 0;
  }
  .choices {
    max-height: 28dvh;
    overflow: auto;
    border: 1px solid var(--mble-border);
    border-radius: var(--mble-radius-md);
  }
  .choices label,
  .remember {
    display: flex;
    gap: 0.6rem;
    align-items: center;
    padding: 0.5rem;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .choices label:hover {
    background: var(--mble-surface-muted);
  }
  small {
    margin-left: auto;
  }
  input[type='checkbox'] {
    accent-color: var(--mble-primary);
  }
  aside {
    position: sticky;
    top: 0;
    text-align: center;
    padding: 1rem;
    background: var(--mble-surface-muted);
    border-radius: var(--mble-radius-md);
    overflow-wrap: anywhere;
  }
  aside h3 {
    margin-top: 0;
  }
  .paper {
    display: grid;
    place-items: center;
    min-height: 10rem;
    padding: 1rem;
  }
  img {
    width: 100%;
    max-width: 22rem;
    max-height: 35dvh;
    object-fit: contain;
    background: var(--mble-paper);
    box-shadow: var(--mble-shadow-sm);
  }
  .pager,
  .bottom {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
  .bottom {
    justify-content: space-between;
    border-top: 1px solid var(--mble-border);
    padding-top: 0.8rem;
  }
  button.outline {
    border-color: var(--mble-border);
  }
  [role='alert'] {
    color: var(--mble-danger);
  }
  @media (max-width: 48rem) {
    .body {
      grid-template-columns: minmax(0, 1fr);
    }
    aside {
      position: static;
    }
    .bottom div {
      order: -1;
      width: 100%;
    }
  }
</style>
