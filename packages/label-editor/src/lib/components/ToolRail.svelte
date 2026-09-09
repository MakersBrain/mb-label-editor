<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import type { EditorStore } from '../store.svelte.js';
  import { drawOnlyTypes, insertElement, insertLabels, insertTypes, toolKeys, type InsertType } from '../insert.js';
  import Icon from './Icon.svelte';
  /** `orientation` lays the rail out as a column beside the canvas or a row above it on narrow screens. */
  let { editor, orientation = 'vertical' }: { editor: EditorStore; orientation?: 'vertical' | 'horizontal' } = $props();
  /** Geometry tools insert a usable default and remain armed for the next draw. */
  function activate(event: MouseEvent, type: InsertType) {
    if (drawOnlyTypes.includes(type)) {
      if (event.shiftKey) editor.setTool(editor.tool === type ? undefined : type);
      else if (type === 'nodes') editor.setTool(editor.tool === type ? undefined : type);
      else {
        insertElement(editor, type);
        if (!['rectangle', 'ellipse', 'triangle', 'polygon', 'star'].includes(type)) editor.setTool(type);
      }
    }
    else insertElement(editor, type);
  }
  const hint = (type: InsertType) =>
    drawOnlyTypes.includes(type)
      ? `Draw ${insertLabels[type].toLowerCase()}${toolKeys[type] ? ` (${toolKeys[type]})` : ''}`
      : `Insert ${insertLabels[type].toLowerCase()}${toolKeys[type] ? ` (${toolKeys[type]}, ` : ' ('}Shift+click to draw)`;
  const railTypes = insertTypes.filter((type) => type !== 'line' && type !== 'path' && type !== 'star');
</script>

<nav class="rail" class:horizontal={orientation === 'horizontal'} aria-label="Drawing tools">
    {#each railTypes as type (type)}
    <button
      type="button"
      class="tool"
      class:armed={editor.tool === type}
      aria-label={type === 'polygon' ? 'Star/Polygon' : insertLabels[type]}
      aria-pressed={editor.tool === type}
      title={hint(type)}
      onclick={(event) => activate(event, type)}><Icon name={type === 'pen' || type === 'pencil' || type === 'spiral' || type === 'box3d' || type === 'dipPen' || type === 'nodes' ? 'path' : type} /></button
    >
  {/each}
</nav>

<style>
  .rail {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.4rem 0.3rem;
    background: var(--mble-background);
    border-right: 1px solid var(--mble-border);
  }
  .rail.horizontal {
    flex-direction: row;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    padding: 0.3rem 0.4rem;
    border-right: 0;
    border-bottom: 1px solid var(--mble-border);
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
  @media (pointer: coarse) {
    .tool {
      width: 2.75rem;
      height: 2.75rem;
    }
  }
</style>
