<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { onMount } from 'svelte';
  import { BrandLockup } from '@makersbrain/ui/svelte';
  import { receiveSnapshot, type Snapshot } from './handoff.js';
  import Review from './Review.svelte';

  let snapshot = $state.raw<Snapshot>();
  let message = $state('En attente de Google Sheets…');
  let stop: (() => void) | undefined;

  onMount(() => {
    stop = receiveSnapshot(
      import.meta.env.VITE_GOOGLE_SHEETS_ORIGINS ?? '',
      (data) => (snapshot = data),
      (reason) => (message = reason),
    );
    return stop;
  });
  function discard() {
    stop?.();
    snapshot = undefined;
    message = 'Aperçu fermé. Pour vérifier d’autres lignes, recommencez depuis Google Sheets.';
  }
</script>

<svelte:head><title>Étiquettes de stock · MakersBrain</title></svelte:head>
<svelte:window onpagehide={discard} onhashchange={discard} />

<main lang="fr">
  <header>
    <BrandLockup product="Label Editor" />
    <span class="mb-badge busy"
      >{snapshot && snapshot.type !== 'inventory.preview' ? 'Préparation de l’impression' : 'Aperçu uniquement'}</span
    >
    {#if snapshot}<button onclick={discard}>Fermer l’aperçu</button>{/if}
  </header>
  <h1>Étiquettes de stock</h1>
  {#if snapshot}
    <Review {snapshot} />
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
