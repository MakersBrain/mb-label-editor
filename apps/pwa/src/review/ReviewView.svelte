<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script module lang="ts">
  export type ReviewTab = 'print' | 'sheet' | 'laposte' | 'export';
</script>

<script lang="ts">
  import { onMount, tick, type Snippet } from 'svelte';
  import { SvelteSet } from 'svelte/reactivity';

  interface Props {
    brand: Snippet;
    workspace: Snippet;
    title: string;
    active: ReviewTab;
    onSelect: (tab: ReviewTab) => void;
    onBack: () => void;
    print: Snippet;
    sheet: Snippet;
    laposte: Snippet;
    output: Snippet;
  }
  let { brand, workspace, title, active, onSelect, onBack, print, sheet, laposte, output }: Props = $props();

  /** Review gathers every way out of the design: printing, sheets of labels and file exports. */
  const tabs: [ReviewTab, string][] = [
    ['print', 'Print labels'],
    ['sheet', 'Label sheet'],
    ['laposte', 'La Poste sheets'],
    ['export', 'Export'],
  ];
  const panels: Record<ReviewTab, Snippet> = $derived({ print, sheet, laposte, export: output });
  /**
   * A panel mounts the first time its tab opens and then stays, hidden, so switching tabs never stops a running
   * print or drops its settings.
   */
  const visited = new SvelteSet<ReviewTab>();
  $effect.pre(() => {
    visited.add(active);
  });
  let heading: HTMLHeadingElement | undefined = $state();
  /** Review replaces the editor, so focus starts on its heading instead of falling to the page. */
  onMount(() => heading?.focus());
  async function keys(event: KeyboardEvent) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const index = tabs.findIndex(([id]) => id === active);
    const [next] = tabs[(index + (event.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
    onSelect(next);
    await tick();
    document.getElementById(`review-tab-${next}`)?.focus();
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    const target = event.target as HTMLElement;
    // Fields keep Escape, and a dialog opened from a panel closes on its own first.
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.closest('[role="dialog"]')) return;
    event.preventDefault();
    onBack();
  }
</script>

<div class="review-view mb-label-editor" role="presentation" onkeydown={escape}>
  <header class="review-bar">
    <div class="brand">{@render brand()}</div>
    <h1 tabindex="-1" bind:this={heading}>Review <span class="doc">{title}</span></h1>
    {@render workspace()}
    <button type="button" class="back" onclick={onBack}>Back to Design</button>
  </header>
  <main class="review-body" aria-label="Review">
    <div class="tabs mb-tabs" role="tablist" aria-label="Output">
      {#each tabs as [id, label] (id)}
        <button
          type="button"
          role="tab"
          class="mb-tab"
          id={`review-tab-${id}`}
          aria-selected={active === id}
          aria-controls={`review-panel-${id}`}
          tabindex={active === id ? 0 : -1}
          onclick={() => onSelect(id)}
          onkeydown={keys}>{label}</button
        >
      {/each}
    </div>
    {#each tabs as [id] (id)}
      <div
        id={`review-panel-${id}`}
        class="panel"
        role="tabpanel"
        aria-labelledby={`review-tab-${id}`}
        hidden={active !== id}
      >
        {#if visited.has(id) || active === id}{@render panels[id]()}{/if}
      </div>
    {/each}
  </main>
</div>

<style>
  .review-view {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    color: var(--mble-text);
    background: var(--mble-background);
    font-family: var(--mble-font-ui);
  }
  .review-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    align-items: center;
    flex: none;
    padding: calc(0.3rem + env(safe-area-inset-top, 0px)) calc(0.5rem + env(safe-area-inset-right, 0px)) 0.3rem
      calc(0.5rem + env(safe-area-inset-left, 0px));
    border-bottom: 1px solid var(--mble-border);
  }
  .brand {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  h1 {
    margin: 0;
    font-size: var(--mble-text-body);
  }
  h1:focus {
    outline: none;
  }
  .doc {
    margin-left: 0.35rem;
    color: var(--mble-text-muted);
    font-weight: 400;
  }
  .back {
    margin-left: auto;
  }
  .review-body {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }
  .tabs {
    display: flex;
    flex: none;
    overflow-x: auto;
    border-bottom: 1px solid var(--mble-border);
  }
  .tabs [role='tab'] {
    padding-inline: 0.9rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .panel {
    flex: 1;
    min-height: 0;
    overflow: auto;
    box-sizing: border-box;
    width: 100%;
    max-width: 72rem;
    margin: 0 auto;
    padding: 1rem;
  }
  .panel[hidden] {
    display: none;
  }
  @media (pointer: coarse) {
    .tabs [role='tab'],
    .back {
      min-height: 2.75rem;
    }
  }
</style>
