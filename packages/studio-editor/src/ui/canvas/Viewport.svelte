<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The canvas viewport: the rulers, the pan and zoom transform the pages are drawn under, wheel zoom and
  pan, the reported viewport size, fit-to-view and the zoom control. Pointer, click and key handling
  belong to the canvas interactions and come in as callbacks.
-->
<script lang="ts">
  import { untrack, type Snippet } from 'svelte';
  import { fitToView, labelToScreen, rulerTicks, RULER_SIZE } from '../../core/view.js';
  import type { EditorStore } from '../store.svelte.js';
  import ZoomControl from '../components/ZoomControl.svelte';
  interface Props {
    editor: EditorStore;
    /** Height in mm the page is shown at: the prepared length once a continuous label's preview is ready. */
    displayHeight: number;
    previewMode?: 'svg' | 'thermal';
    /** The viewport element, bound so the canvas can convert pointer positions to label space. */
    element?: HTMLElement;
    onclick: (event: MouseEvent) => void;
    onpointerdown: (event: PointerEvent) => void;
    onpointermove: (event: PointerEvent) => void;
    onpointerup: (event: PointerEvent) => void;
    onpointercancel: (event: PointerEvent) => void;
    onkeydown: (event: KeyboardEvent) => void;
    /** Dragging out of a ruler: the top ruler starts a horizontal (`y`) guide, the left one a vertical (`x`) guide. */
    onguidestart: (event: PointerEvent, axis: 'x' | 'y') => void;
    onguidemove: (event: PointerEvent) => void;
    onguideend: (event: PointerEvent) => void;
    /** The pages, in label space under the pan and zoom transform. */
    children: Snippet;
    /** Screen-space chrome drawn over the pages, below the zoom control. */
    chrome: Snippet;
  }
  let {
    editor,
    displayHeight,
    previewMode = 'svg',
    element = $bindable(),
    onclick,
    onpointerdown,
    onpointermove,
    onpointerup,
    onpointercancel,
    onkeydown,
    onguidestart,
    onguidemove,
    onguideend,
    children,
    chrome,
  }: Props = $props();
  function wheel(event: WheelEvent) {
    event.preventDefault();
    const viewport = event.currentTarget as HTMLElement;
    const unit =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? viewport.clientHeight
          : 1;
    if (event.shiftKey) {
      const delta = (event.deltaX || event.deltaY) * unit;
      editor.setView({ pan: { x: editor.view.pan.x - delta, y: editor.view.pan.y }, zoomMode: 'manual' });
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      const delta = (event.deltaY || event.deltaX) * unit;
      editor.setView({ pan: { x: editor.view.pan.x, y: editor.view.pan.y - delta }, zoomMode: 'manual' });
      return;
    }
    const delta = (event.deltaY || event.deltaX) * unit;
    const bounds = viewport.getBoundingClientRect();
    editor.setZoom(editor.view.zoom * Math.exp(-delta * 0.0015), {
      x: event.clientX - bounds.left - bounds.width / 2,
      y: event.clientY - bounds.top - bounds.height / 2,
    });
  }
  /** The canvas reports its size so fit-to-view and screen conversions can work from view state alone. */
  $effect(() => {
    const viewportElement = element;
    if (!viewportElement) return;
    const report = () => {
      const { width, height } = viewportElement.getBoundingClientRect();
      const viewport = { width: Math.round(width), height: Math.round(height) };
      if (viewport.width !== editor.view.viewport.width || viewport.height !== editor.view.viewport.height)
        editor.setView({ viewport });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(viewportElement);
    return () => observer.disconnect();
  });
  // Fit mode follows the viewport, the media and the ruler gutters; any manual zoom or pan leaves it.
  $effect(() => {
    if (editor.view.zoomMode !== 'fit') return;
    const viewport = editor.view.viewport;
    if (!viewport.width || !viewport.height) return;
    const next = fitToView({ width: editor.document.media.width, height: displayHeight }, viewport, {
      rulerInset: editor.view.showRulers ? RULER_SIZE : 0,
    });
    untrack(() => {
      if (next.zoom !== editor.view.zoom || next.pan.x !== editor.view.pan.x || next.pan.y !== editor.view.pan.y)
        editor.setView(next);
    });
  });
  /** Ruler ticks follow the pan and zoom so the scale stays honest; the label origin is where the media's top-left lands on screen. */
  const rulerOrigin = $derived(
    labelToScreen({ x: 0, y: 0 }, editor.view, { width: editor.document.media.width, height: displayHeight }),
  );
  const horizontalTicks = $derived(
    rulerTicks(editor.view.zoom, rulerOrigin.x - RULER_SIZE, Math.max(0, editor.view.viewport.width - RULER_SIZE)),
  );
  const verticalTicks = $derived(
    rulerTicks(editor.view.zoom, rulerOrigin.y - RULER_SIZE, Math.max(0, editor.view.viewport.height - RULER_SIZE)),
  );
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  bind:this={element}
  class="viewport"
  class:thermal-mode={previewMode === 'thermal'}
  class:with-rulers={editor.view.showRulers}
  class:armed={!!editor.tool}
  {onclick}
  onwheel={wheel}
  {onpointerdown}
  {onpointermove}
  onpointerleave={() => (editor.pointer = undefined)}
  {onpointerup}
  {onpointercancel}
  {onkeydown}
  tabindex="0"
  role="application"
  aria-label="Label canvas"
>
  {#if editor.view.showRulers}
    <div
      class="ruler horizontal"
      aria-hidden="true"
      title="Drag onto the label to add a horizontal guide"
      onpointerdown={(event) => onguidestart(event, 'y')}
      onpointermove={onguidemove}
      onpointerup={onguideend}
      onpointercancel={onguideend}
    >
      <svg width="100%" height={RULER_SIZE}>
        {#each horizontalTicks as tick (tick.mm)}
          <line x1={tick.at} x2={tick.at} y1={tick.major ? 6 : 13} y2={RULER_SIZE} />
          {#if tick.label !== undefined}<text x={tick.at + 2} y={9}>{tick.label}</text>{/if}
        {/each}
      </svg>
    </div>
    <div
      class="ruler vertical"
      aria-hidden="true"
      title="Drag onto the label to add a vertical guide"
      onpointerdown={(event) => onguidestart(event, 'x')}
      onpointermove={onguidemove}
      onpointerup={onguideend}
      onpointercancel={onguideend}
    >
      <svg width={RULER_SIZE} height="100%">
        {#each verticalTicks as tick (tick.mm)}
          <line y1={tick.at} y2={tick.at} x1={tick.major ? 6 : 13} x2={RULER_SIZE} />
          {#if tick.label !== undefined}<text x={2} y={tick.at - 2} transform={`rotate(-90 2 ${tick.at - 2})`}
              >{tick.label}</text
            >{/if}
        {/each}
      </svg>
    </div>
    <div class="ruler corner" aria-hidden="true">mm</div>
  {/if}
  <div
    class="pan"
    style={`transform:translate(calc(-50% + ${editor.view.pan.x}px),calc(-50% + ${editor.view.pan.y}px)) scale(${editor.view.zoom})`}
  >
    {@render children()}
  </div>
  {@render chrome()}
  <ZoomControl {editor} />
</div>

<style>
  .viewport {
    position: absolute;
    inset: 0;
    overflow: hidden;
    min-width: 0;
    min-height: 0;
    background: var(--mble-paper);
    touch-action: none;
  }
  .viewport.thermal-mode .ruler {
    display: none;
  }
  .pan {
    position: absolute;
    left: 50%;
    top: 50%;
    transform-origin: center;
  }
  .ruler {
    position: absolute;
    background: var(--mble-surface-muted);
    z-index: var(--mble-z-canvas-chrome);
  }
  .ruler.horizontal {
    height: 20px;
    left: 20px;
    right: 0;
    border-bottom: 1px solid var(--mble-border-strong);
  }
  .ruler.vertical {
    width: 20px;
    top: 20px;
    bottom: 0;
    border-right: 1px solid var(--mble-border-strong);
  }
  .ruler.corner {
    top: 0;
    left: 0;
    width: 20px;
    height: 20px;
    display: grid;
    place-items: center;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
    border-right: 1px solid var(--mble-border-strong);
    border-bottom: 1px solid var(--mble-border-strong);
  }
  .ruler svg {
    display: block;
    overflow: visible;
  }
  .ruler line {
    stroke: var(--mble-text-muted);
    stroke-width: 1;
    shape-rendering: crispEdges;
  }
  .ruler text {
    fill: var(--mble-text-muted);
    font-size: var(--mble-text-micro);
    font-variant-numeric: tabular-nums;
  }
  .ruler.horizontal {
    cursor: row-resize;
  }
  .ruler.vertical {
    cursor: col-resize;
  }
  .viewport.armed {
    cursor: crosshair;
  }
</style>
