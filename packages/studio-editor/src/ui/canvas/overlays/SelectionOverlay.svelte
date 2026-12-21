<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!--
  The selection box over the page: its resize and rotate handles, the ends of a selected line, the
  centre mark of an ellipse and the mover that is a group's only grab surface. Each handle starts
  its gesture on the canvas interactions.
-->
<script lang="ts">
  import { CANVAS_PX_PER_MM, type ResizeHandle } from '../../../core/geometry/canvas-geometry.js';
  import { selectionBounds as rootSelectionBounds } from '../../../core/geometry/zones.js';
  import type { Bounds, LabelDocument, LabelElement, Point } from '../../../model/model.js';
  import { isEffectivelyLocked } from '../../../model/model.js';
  import type { EditorStore } from '../../store.svelte.js';
  import type { CanvasInteractions } from '../interaction.svelte.js';
  interface Props {
    editor: EditorStore;
    /** The document as drawn: the drag preview while elements move, the editor's document otherwise. */
    displayDocument: LabelDocument;
    interactions: CanvasInteractions;
  }
  let { editor, displayDocument, interactions }: Props = $props();
  const pxPerMm = CANVAS_PX_PER_MM;
  const resizeHandles: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const drag = $derived(interactions.drag);
  const dragPreviewDelta = $derived(interactions.dragPreviewDelta);
  /** The selection box is the only grab surface a group has, so dragging its interior moves the whole selection. */
  function startSelectionDrag(event: PointerEvent) {
    if (event.button !== 0) return;
    const ids = editor.selectedElements
      .filter((item) => !isEffectivelyLocked(editor.document, item))
      .map((item) => item.id);
    if (!ids.length) return;
    // Native dragging of a browser selection cancels our captured pointer.
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    interactions.beginMove(event, ids);
    event.stopPropagation();
  }
  function enterUnderPointer(event: MouseEvent) {
    const hit = document
      .elementsFromPoint(event.clientX, event.clientY)
      .find((node) => node.classList.contains('element')) as HTMLElement | undefined;
    const id = hit?.dataset.id;
    if (id) {
      editor.select([id]);
      event.stopPropagation();
    }
  }
  const selectionHasGroup = $derived(editor.selectedElements.some((item) => item.type === 'group'));
  const selectionHasEllipse = $derived(
    editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'ellipse',
  );
  function startResize(event: PointerEvent, handle: ResizeHandle) {
    if (!selectionBounds) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    interactions.beginResize(event, selectionBounds, handle);
    event.stopPropagation();
  }
  function startLineEndpoint(event: PointerEvent, endpoint: 'start' | 'end') {
    const line = activeLine as Extract<LabelElement, { type: 'line' }> | undefined;
    if (!line || isEffectivelyLocked(editor.document, line)) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    interactions.beginLineEndpoint(event, line, endpoint);
    event.stopPropagation();
  }
  function startRotate(event: PointerEvent) {
    if (!selectionBounds) return;
    const elements = editor.selectedElements.filter(
      (item) => item.type !== 'group' && !isEffectivelyLocked(editor.document, item),
    );
    if (!elements.length) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    interactions.beginRotate(
      event,
      elements.map((item) => item.id),
      { x: selectionBounds.x + selectionBounds.width / 2, y: selectionBounds.y + selectionBounds.height / 2 },
      elements[0].transform.rotation,
    );
    event.stopPropagation();
  }
  const activeLine = $derived(
    editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'line'
      ? editor.selectedElements[0]
      : undefined,
  );
  const boundsStyle = (bounds: Bounds, preview: Point | undefined) => {
    const delta = preview ?? { x: 0, y: 0 };
    return `left:${(bounds.x + delta.x) * pxPerMm}px;top:${(bounds.y + delta.y) * pxPerMm}px;width:${bounds.width * pxPerMm}px;height:${bounds.height * pxPerMm}px`;
  };
  const selectionBounds = $derived(
    rootSelectionBounds(
      displayDocument,
      displayDocument.elements
        .filter((item) => editor.selection.has(item.id) && !isEffectivelyLocked(displayDocument, item))
        .map((item) => item.id),
    ),
  );
  const rotateSelection = $derived(
    editor.selectedElements.some((item) => item.type !== 'group' && !isEffectivelyLocked(editor.document, item)),
  );
</script>

{#if selectionBounds && editor.tool !== 'nodes'}<div
    class="selection-box"
    style={`${boundsStyle(selectionBounds, drag?.kind === 'move' ? dragPreviewDelta : undefined)};${activeLine ? `transform:rotate(${activeLine.transform.rotation}deg);transform-origin:center` : ''};--inverse-zoom:${1 / editor.view.zoom}`}
  >
    {#if selectionHasEllipse}<span class="ellipse-center" aria-label="Ellipse center" title="Ellipse center"
      ></span>{/if}
    {#if selectionHasGroup}<div
        class="selection-move"
        role="presentation"
        title="Drag to move the group; double-click a child to edit it alone"
        onpointerdown={startSelectionDrag}
        onpointerup={interactions.finishDrag}
        ondblclick={enterUnderPointer}
      ></div>{/if}{#if activeLine}<i
        class="handle line-endpoint line-start"
        role="presentation"
        title="Drag to edit the line start"
        onpointerdown={(event) => startLineEndpoint(event, 'start')}
        onpointerup={interactions.finishDrag}
      ></i><i
        class="handle line-endpoint line-end"
        role="presentation"
        title="Drag to edit the line end"
        onpointerdown={(event) => startLineEndpoint(event, 'end')}
        onpointerup={interactions.finishDrag}
      ></i>{:else}{#each resizeHandles as handle}<i
          class="handle resize {handle}"
          role="presentation"
          title={`Resize ${handle}; Shift toggles aspect ratio`}
          onpointerdown={(event) => startResize(event, handle)}
          onpointermove={interactions.move}
          onpointerup={interactions.finishDrag}
        ></i>{/each}{/if}{#if rotateSelection && !activeLine}<i
        class="handle rotate"
        role="presentation"
        title="Rotate; hold Shift for 15° increments"
        onpointerdown={startRotate}
        onpointerup={interactions.finishDrag}>↻</i
      >{/if}
  </div>{/if}

<style>
  /* The thermal preview hides the editing layers; the viewport (in Viewport.svelte) carries the mode. */
  :global(.viewport.thermal-mode) .selection-box {
    display: none;
  }
  .selection-box {
    position: absolute;
    box-sizing: border-box;
    border: 1px solid color-mix(in srgb, var(--mble-primary) 72%, transparent);
    outline: 0;
    pointer-events: none;
    z-index: var(--mble-z-canvas-chrome);
  }
  .ellipse-center {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 9px;
    height: 9px;
    box-sizing: border-box;
    transform: translate(-50%, -50%);
    border: 1px solid var(--mble-primary);
    border-radius: 50%;
    background: var(--mble-paper);
    pointer-events: none;
  }
  .ellipse-center::before,
  .ellipse-center::after {
    content: '';
    position: absolute;
    background: var(--mble-primary);
  }
  .ellipse-center::before {
    left: 3px;
    top: -3px;
    width: 1px;
    height: 13px;
  }
  .ellipse-center::after {
    left: -3px;
    top: 3px;
    width: 13px;
    height: 1px;
  }
  .selection-move {
    position: absolute;
    inset: 0;
    pointer-events: auto;
    cursor: move;
  }
  .handle {
    position: absolute;
    display: block;
    box-sizing: content-box;
    width: 8px;
    height: 8px;
    background: var(--mble-paper);
    border: 1px solid var(--mble-primary);
    pointer-events: auto;
    z-index: 1;
    /* Handles keep their screen size at any zoom and carry a hit area larger than they look. */
    transform: scale(var(--inverse-zoom, 1));
  }
  .handle::before {
    content: '';
    position: absolute;
    inset: -4px;
  }
  @media (pointer: coarse) {
    .handle::before {
      inset: -12px;
    }
  }
  .handle.resize.nw {
    left: -5px;
    top: -5px;
    cursor: nwse-resize;
  }
  .handle.resize.n {
    left: calc(50% - 5px);
    top: -5px;
    cursor: ns-resize;
  }
  .handle.resize.ne {
    right: -5px;
    top: -5px;
    cursor: nesw-resize;
  }
  .handle.resize.e {
    right: -5px;
    top: calc(50% - 5px);
    cursor: ew-resize;
  }
  .handle.resize.se {
    right: -5px;
    bottom: -5px;
    cursor: nwse-resize;
  }
  .handle.resize.s {
    left: calc(50% - 5px);
    bottom: -5px;
    cursor: ns-resize;
  }
  .handle.resize.sw {
    left: -5px;
    bottom: -5px;
    cursor: nesw-resize;
  }
  .handle.resize.w {
    left: -5px;
    top: calc(50% - 5px);
    cursor: ew-resize;
  }
  .handle.rotate {
    top: calc(50% - 9px);
    left: -26px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    cursor: grab;
    font-size: var(--mble-text-handle);
    line-height: 16px;
    text-align: center;
    color: var(--mble-primary);
  }
  .handle.line-endpoint {
    top: calc(50% - 8px);
    width: 14px;
    height: 14px;
    border-radius: 50%;
    cursor: crosshair;
  }
  .handle.line-start {
    left: -8px;
  }
  .handle.line-end {
    right: -8px;
  }
</style>
