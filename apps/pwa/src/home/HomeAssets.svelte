<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { Snippet } from 'svelte';
  import {
    AssetChooser,
    type AssetInsertRequest,
    type AssetKind,
    type AssetSourceRegistry,
  } from '@makersbrain/studio-editor';

  /** The Assets chooser as a page of its own, opened from Home. Choosing an asset starts a design with it. */
  interface Props {
    brand: Snippet;
    registry: AssetSourceRegistry;
    kind: AssetKind;
    onInsert: (request: AssetInsertRequest) => Promise<string | void> | string | void;
    onClose: () => void;
    onSettings?: () => void;
    revision?: number;
  }
  let { brand, registry, kind = $bindable(), onInsert, onClose, onSettings, revision = 0 }: Props = $props();
</script>

<div class="home-assets mb-label-editor">
  <header class="home-bar">
    <div class="brand">{@render brand()}</div>
    <h1>Assets</h1>
  </header>
  <main class="home-assets-main" aria-label="Assets">
    <AssetChooser
      {registry}
      bind:kind
      autofocus
      target="Home"
      insertLabels={{ graphic: 'Start a design', font: 'Start a design' }}
      {onInsert}
      {onClose}
      {onSettings}
      {revision}
      closeLabel="Back to Home"
    />
  </main>
</div>

<style>
  .home-assets {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    color: var(--mble-text);
    background: var(--mble-background);
    font-family: var(--mble-font-ui);
  }
  .home-bar {
    display: flex;
    gap: 0.75rem;
    align-items: center;
    min-height: 3rem;
    padding: calc(0.3rem + env(safe-area-inset-top, 0px)) calc(0.75rem + env(safe-area-inset-right, 0px)) 0.3rem
      calc(0.75rem + env(safe-area-inset-left, 0px));
    border-bottom: 1px solid var(--mble-border);
  }
  h1 {
    margin: 0;
    font-size: var(--mble-text-h4);
  }
  .home-assets-main {
    flex: 1;
    min-height: 0;
    padding: 0.75rem calc(0.75rem + env(safe-area-inset-right, 0px)) calc(0.75rem + env(safe-area-inset-bottom, 0px))
      calc(0.75rem + env(safe-area-inset-left, 0px));
  }
</style>
