<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The page's guides: the manual guides, the view's guides and the draft guide while one is dragged out
  of a ruler. The rulers belong to the Viewport, so the canvas forwards their pointer events to
  `start`, `move` and `end`.
-->
<script lang="ts">
  import { CANVAS_PX_PER_MM } from '../../../core/geometry/canvas-geometry.js';
  import { RULER_SIZE, screenToLabel } from '../../../core/view.js';
  import type { Point } from '../../../model/model.js';
  import type { EditorStore } from '../../store.svelte.js';
  interface Props {
    editor: EditorStore;
    /** The pointer's position in the viewport, in screen pixels. */
    viewportPoint: (event: Pick<PointerEvent, 'clientX' | 'clientY'>) => Point;
  }
  let { editor, viewportPoint }: Props = $props();
  const pxPerMm = CANVAS_PX_PER_MM;
  /**
   * Dragging out of a ruler adds a guide: the top ruler makes a horizontal guide, the left one a vertical guide.
   * Letting go over the rulers cancels it. The Guides dialog is the keyboard alternative.
   */
  let draftGuide: { axis: 'x' | 'y'; value: number; pointerId: number; over: boolean } | undefined = $state();
  function guidePosition(event: PointerEvent, axis: 'x' | 'y') {
    const point = viewportPoint(event);
    const label = screenToLabel(point, editor.view, editor.document.media);
    const value = Math.round((axis === 'x' ? label.x : label.y) * 10) / 10;
    const size = axis === 'x' ? editor.document.media.width : editor.document.media.height;
    const { width, height } = editor.view.viewport;
    // Only a release over the canvas, past the ruler and within the label's extent places a guide.
    const inside = point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height;
    return { value, over: inside && (axis === 'x' ? point.x : point.y) > RULER_SIZE && value >= 0 && value <= size };
  }
  export function start(event: PointerEvent, axis: 'x' | 'y') {
    if (event.button !== 0) return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    draftGuide = { axis, pointerId: event.pointerId, ...guidePosition(event, axis), over: false };
  }
  export function move(event: PointerEvent) {
    if (draftGuide?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    draftGuide = { ...draftGuide, ...guidePosition(event, draftGuide.axis) };
  }
  export function end(event: PointerEvent) {
    if (draftGuide?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const { axis, value, over } = { ...draftGuide, ...guidePosition(event, draftGuide.axis) };
    if (over && event.type === 'pointerup')
      editor.setView({ manualGuides: [...editor.view.manualGuides, { axis, value }] });
    draftGuide = undefined;
  }
</script>

{#each [...editor.view.manualGuides, ...editor.view.guides] as guide, index (index)}<div
    class="guide {guide.axis}"
    style={`${guide.axis === 'x' ? 'left' : 'top'}:${guide.value * pxPerMm}px`}
  ></div>{/each}
{#if draftGuide?.over}<div
    class="guide draft {draftGuide.axis}"
    style={`${draftGuide.axis === 'x' ? 'left' : 'top'}:${draftGuide.value * pxPerMm}px`}
  ></div>{/if}

<style>
  .guide {
    position: absolute;
    background: var(--mble-guide);
    pointer-events: none;
  }
  .guide.x {
    top: 0;
    bottom: 0;
    width: 1px;
  }
  .guide.draft {
    opacity: 0.6;
  }
  .guide.y {
    left: 0;
    right: 0;
    height: 1px;
  }
</style>
