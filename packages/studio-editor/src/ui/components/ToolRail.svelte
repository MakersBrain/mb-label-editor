<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script module lang="ts">
  /** A rail entry that opens a page in the inspector instead of arming a canvas tool. */
  export interface RailPanel {
    id: string;
    label: string;
    icon: 'image' | 'data' | 'print';
    open: boolean;
    onOpen: () => void;
  }
</script>

<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import {
    drawOnlyTypes,
    insertElement,
    insertLabels,
    insertTypes,
    toolKeys,
    type InsertType,
  } from '../../core/insert.js';
  import Icon from './Icon.svelte';
  /** `orientation` lays the rail out as a column beside the canvas or a row above it on narrow screens. */
  let {
    editor,
    orientation = 'vertical',
    panels = [],
  }: { editor: EditorStore; orientation?: 'vertical' | 'horizontal'; panels?: RailPanel[] } = $props();
  /** Drawing tools arm the canvas; content tools retain their insertion workflow. */
  function activate(event: MouseEvent, type: InsertType) {
    if (drawOnlyTypes.includes(type)) {
      editor.setTool(editor.tool === type ? undefined : type);
    } else insertElement(editor, type);
  }
  const hint = (type: InsertType) =>
    drawOnlyTypes.includes(type)
      ? `Draw ${insertLabels[type].toLowerCase()}${toolKeys[type] ? ` (${toolKeys[type]})` : ''}`
      : `Insert ${insertLabels[type].toLowerCase()}${toolKeys[type] ? ` (${toolKeys[type]})` : ''}`;
  const railTypes = insertTypes.filter((type) => type !== 'line' && type !== 'path' && type !== 'star');
</script>

<nav class="rail" class:horizontal={orientation === 'horizontal'} aria-label="Drawing tools">
  <button
    type="button"
    class="tool"
    class:armed={!editor.tool}
    aria-label="Select"
    aria-pressed={!editor.tool}
    title="Select (S)"
    onclick={() => editor.setTool(undefined)}><span class="select-glyph" aria-hidden="true">↖</span></button
  >
  {#each railTypes as type (type)}
    <button
      type="button"
      class="tool"
      class:armed={editor.tool === type}
      aria-label={type === 'polygon' ? 'Star/Polygon' : insertLabels[type]}
      aria-pressed={editor.tool === type}
      title={hint(type)}
      onclick={(event) => activate(event, type)}><Icon name={type === 'polygon' ? 'polygon' : type} /></button
    >
  {/each}
  {#if panels.length}
    <span class="rail-spacer" aria-hidden="true"></span>
    <div class="rail-group" role="group" aria-label="Editor panels">
      {#each panels as panel (panel.id)}
        <button
          type="button"
          class="tool"
          class:open={panel.open}
          aria-label={panel.label}
          aria-pressed={panel.open}
          title={panel.label}
          onclick={panel.onOpen}><Icon name={panel.icon} /></button
        >
      {/each}
    </div>
  {/if}
</nav>

<style>
  .rail {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-height: 0;
    overflow-y: auto;
    scrollbar-width: none;
    padding: 0.4rem 0.3rem;
    background: var(--mble-background);
    border-right: 1px solid var(--mble-border);
  }
  .rail.horizontal {
    flex-direction: row;
    overflow-x: auto;
    overflow-y: hidden;
    scroll-snap-type: x mandatory;
    padding: 0.3rem 0.4rem;
    border-right: 0;
    border-bottom: 1px solid var(--mble-border);
  }
  .rail-spacer {
    flex: 1 0 0.5rem;
  }
  .rail-group {
    display: flex;
    flex-direction: inherit;
    gap: inherit;
  }
  /* The vertical rail scrolls, which clips sideways too: keep focus rings inside the buttons. */
  .tool:focus-visible {
    outline-offset: -2px;
  }
  .tool.open {
    background: var(--mble-surface-sunken);
    border-color: var(--mble-primary);
    color: var(--mble-primary);
  }
  .tool {
    display: grid;
    place-items: center;
    width: 2.1rem;
    height: 2.1rem;
    padding: 0;
    scroll-snap-align: start;
  }
  .tool.armed {
    background: var(--mble-primary);
    border-color: var(--mble-primary);
    color: var(--mble-primary-text);
  }
  .tool :global(.icon) {
    width: 18px;
    height: 18px;
  }
  .select-glyph {
    font-size: var(--mble-text-tool-glyph);
    line-height: 1;
  }
  @media (pointer: coarse) {
    .tool {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
</style>
