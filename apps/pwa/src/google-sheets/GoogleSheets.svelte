<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { language, tr, sheetsPicker } from '../locale.js';
  import { onMount } from 'svelte';
  import { BrandLockup } from '@makersbrain/ui/svelte';
  import { connectPicker, receiveSnapshot, type Snapshot, type TemplateRef } from './handoff.js';
  import Review from './Review.svelte';
  import EditLabels from './EditLabels.svelte';
  import type { SheetDraft } from './editing.js';
  import TemplatePicker from './TemplatePicker.svelte';

  let send = $state<(ref: TemplateRef) => void>();
  let snapshot = $state.raw<Snapshot>();
  let editing = $state.raw<{ draft: SheetDraft; apply: (draft: SheetDraft) => void }>();
  let message = $state(tr('Waiting for Google Sheets…', 'En attente de Google Sheets…'));
  let stop: (() => void) | undefined;

  const title = $derived(
    sheetsPicker
      ? tr('Choose template', 'Choisir un modèle')
      : snapshot?.version === 2
        ? tr('Labels from Sheets', 'Étiquettes depuis Sheets')
        : tr('Inventory labels', 'Étiquettes de stock'),
  );
  onMount(() => {
    if (sheetsPicker) {
      stop = connectPicker(
        import.meta.env.VITE_GOOGLE_SHEETS_ADDON_ORIGINS ?? '',
        (fn) => (send = fn),
        (reason) => {
          send = undefined;
          message = reason;
        },
      );
      return stop;
    }
    stop = receiveSnapshot(
      import.meta.env.VITE_GOOGLE_SHEETS_ORIGINS ?? '',
      import.meta.env.VITE_GOOGLE_SHEETS_ADDON_ORIGINS ?? '',
      (data) => (snapshot = data),
      (reason) => (message = reason),
    );
    return stop;
  });
  function discard() {
    stop?.();
    editing = undefined;
    snapshot = undefined;
    send = undefined;
    message = tr(
      'Preview closed. To review other rows, start again from Google Sheets.',
      'Aperçu fermé. Pour vérifier d’autres lignes, recommencez depuis Google Sheets.',
    );
  }
</script>

<svelte:head><title>{title} · MakersBrain</title></svelte:head>
<svelte:window onpagehide={discard} onhashchange={discard} />

{#if editing}
  <EditLabels
    draft={editing.draft}
    onClose={(result) => {
      if (result) editing?.apply(result);
      editing = undefined;
    }}
  />
{/if}
<main lang={language} hidden={!!editing}>
  <header>
    <BrandLockup product={tr('Label Editor', 'Éditeur d’étiquettes')} />
    {#if !sheetsPicker}<span class="mb-badge busy"
        >{snapshot && !snapshot.type.endsWith('.preview')
          ? tr('Print review', 'Aperçu avant impression')
          : snapshot?.type === 'labels.preview'
            ? tr('Preview and export', 'Aperçu et export')
            : tr('Preview only', 'Aperçu uniquement')}</span
      >
    {/if}
    {#if snapshot}<button onclick={discard}>{tr('Close preview', 'Fermer l’aperçu')}</button>{/if}
  </header>
  <h1>{title}</h1>
  {#if send}
    <TemplatePicker {send} />
  {:else if snapshot}
    <Review {snapshot} editing={!!editing} onEdit={(draft, apply) => (editing = { draft, apply })} />
  {:else}
    <p class="mb-notice" role="status">{message}</p>
  {/if}
</main>

<style>
  main {
    max-width: 70rem;
    margin: auto;
    padding: 1.5rem clamp(1rem, 4vw, 3rem) 4rem;
    overflow-wrap: anywhere;
  }
  header {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 1rem;
    border-bottom: var(--mb-border);
    padding-bottom: 1rem;
    margin-bottom: 2rem;
  }
  h1 {
    margin-bottom: 0.75rem;
  }
  header button {
    margin-left: auto;
  }
  main :global(:is(button, input, select)) {
    font: inherit;
    font-weight: normal;
    color: var(--mb-text);
    background: var(--mb-surface);
    border: 1px solid var(--mb-line-strong);
    border-radius: var(--mb-radius-md);
    padding: 0.5rem 0.75rem;
    min-width: 0;
  }
  main :global(button:enabled) {
    color: var(--mb-accent-text);
    font-weight: 600;
    cursor: pointer;
  }
  main :global(button:enabled:hover) {
    background: var(--mb-accent-tint);
  }
</style>
