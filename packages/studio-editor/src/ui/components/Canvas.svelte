<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { createCanvasInteractions } from '../canvas/interaction.svelte.js';
  import {
    CANVAS_PX_PER_MM,
    box3dPathCommands,
    smoothFreehandPoints,
    spiralPathCommands,
  } from '../../core/geometry/canvas-geometry.js';
  import { elementRootBounds } from '../../core/geometry/zones.js';
  import type { DocumentMaterializer } from '../../engine/materialization.js';
  import { onDestroy } from 'svelte';
  import type { EditorStore } from '../store.svelte.js';
  import { labelToScreen, screenToLabel, PX_PER_MM, RULER_SIZE } from '../../core/view.js';
  import { patchElement } from '../../core/commands.js';
  import Viewport from '../canvas/Viewport.svelte';
  import PageView from '../canvas/PageView.svelte';
  import ProofPreview from '../canvas/ProofPreview.svelte';
  import ElementLayer from '../canvas/ElementLayer.svelte';
  import SelectionOverlay from '../canvas/overlays/SelectionOverlay.svelte';
  import NodeEditor from '../canvas/overlays/NodeEditor.svelte';
  import { insertPathNodeAt } from '../canvas/overlays/path-nodes.js';
  import type { PrinterDefinition, PrinterSdk } from '../../engine/sdk-types.js';
  import RichTextEditor from './RichTextEditor.svelte';
  import type { LabelDocument, LabelElement, Point, TextElement } from '../../model/model.js';
  import { shapeVertices } from '../../core/geometry/shape-geometry.js';
  import type { InsertType } from '../../core/insert.js';
  interface Props {
    editor: EditorStore;
    sdk?: PrinterSdk;
    printer?: PrinterDefinition;
    materializer?: Pick<DocumentMaterializer, 'materializeRecord'>;
    /** Folds the selection bar's alignment tools into a menu on narrow screens. */
    compact?: boolean;
    previewMode?: 'svg' | 'thermal';
  }
  let { editor, sdk, printer, materializer, compact: _compact = false, previewMode = 'svg' }: Props = $props();
  let previewDocument = $state.raw<LabelDocument | undefined>();
  let previewError = $state('');
  let previewWarning = $state('');
  const interactions = createCanvasInteractions({
    get editor() {
      return editor;
    },
    get displayHeight() {
      return displayHeight;
    },
    viewportPoint,
    mediaOrigin: () => {
      const rect = mediaElement?.getBoundingClientRect();
      return rect ? { x: rect.left, y: rect.top } : undefined;
    },
  });
  const dragPreview = $derived(interactions.dragPreview);
  let mediaElement = $state.raw<HTMLElement | undefined>();
  const draw = $derived(interactions.draw);
  const marquee = $derived(interactions.marquee);
  const pen = $derived(interactions.pen);
  const pencil = $derived(interactions.pencil);
  let previousTool = $state<InsertType | undefined>();
  $effect(() => {
    const tool = editor.tool;
    if (tool !== previousTool && (draw || pen || pencil)) {
      interactions.cancel({
        pointerId: -1,
        clientX: 0,
        clientY: 0,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
      });
    }
    previousTool = tool;
  });
  const pxPerMm = CANVAS_PX_PER_MM;
  function gestureStart(event: PointerEvent) {
    if (event.target !== event.currentTarget && !(event.target as HTMLElement).classList.contains('media')) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    interactions.gestureStart(event, !!viewportElement);
  }
  function viewportPoint(event: Pick<PointerEvent, 'clientX' | 'clientY'>): Point {
    const rect = viewportElement?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  }
  const moveDrag = interactions.move;
  const gestureEnd = interactions.gestureEnd;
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
  function startGuide(event: PointerEvent, axis: 'x' | 'y') {
    if (event.button !== 0) return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    draftGuide = { axis, pointerId: event.pointerId, ...guidePosition(event, axis), over: false };
  }
  function moveGuide(event: PointerEvent) {
    if (draftGuide?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    draftGuide = { ...draftGuide, ...guidePosition(event, draftGuide.axis) };
  }
  function endGuide(event: PointerEvent) {
    if (draftGuide?.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const { axis, value, over } = { ...draftGuide, ...guidePosition(event, draftGuide.axis) };
    if (over && event.type === 'pointerup')
      editor.setView({ manualGuides: [...editor.view.manualGuides, { axis, value }] });
    draftGuide = undefined;
  }
  function cancelInteraction(event: PointerEvent) {
    interactions.cancel(event);
  }
  function clearSelection(event: MouseEvent) {
    if (interactions.consumeDrawClick()) return;
    // Clicks on canvas chrome (the selection bar, zoom control and rulers) are not clicks on empty label space.
    if (!(event.target as Element).closest('.element,.selection-box,.selection-bar,.zoom-control,.ruler'))
      editor.clearSelection();
  }
  function canvasKeydown(event: KeyboardEvent) {
    if (editor.tool !== 'pen' && editor.tool !== 'pencil') return;
    if (editor.tool === 'pen' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.stopPropagation();
      if (event.shiftKey) interactions.redoDraft();
      else interactions.undoDraft();
      return;
    }
    if (editor.tool === 'pen' && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
      event.preventDefault();
      event.stopPropagation();
      interactions.redoDraft();
      return;
    }
    if (event.key === 'Enter' && editor.tool === 'pen') {
      event.preventDefault();
      interactions.finishPen(event.shiftKey);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      interactions.cancel({
        pointerId: -1,
        clientX: 0,
        clientY: 0,
        shiftKey: false,
        ctrlKey: false,
        metaKey: false,
        altKey: false,
      });
    } else if (event.key === 'Backspace') {
      event.preventDefault();
      interactions.removePenPoint();
    }
  }
  /** Bound from the Viewport: pointer positions convert to label space from its box. */
  let viewportElement: HTMLElement | undefined = $state.raw();
  function drawPreviewStyle(band: { at: Point; current: Point }, tool: string | undefined): string {
    const dx = band.current.x - band.at.x;
    const dy = band.current.y - band.at.y;
    if (tool === 'ellipse') {
      const radiusX = Math.max(1, Math.abs(dx));
      const radiusY = Math.max(1, Math.abs(dy));
      return `left:${band.at.x - radiusX}px;top:${band.at.y - radiusY}px;width:${radiusX * 2}px;height:${radiusY * 2}px`;
    }
    if (tool === 'polygon' || tool === 'star' || tool === 'spiral' || tool === 'dipPen') {
      const radius = Math.max(1, Math.hypot(dx, dy));
      return `left:${band.at.x - radius}px;top:${band.at.y - radius}px;width:${radius * 2}px;height:${radius * 2}px`;
    }
    if (tool === 'line')
      return `left:${band.at.x}px;top:${band.at.y}px;width:${Math.max(1, Math.hypot(dx, dy))}px;transform:rotate(${(Math.atan2(dy, dx) * 180) / Math.PI}deg);transform-origin:0 50%`;
    return `left:${Math.min(band.at.x, band.current.x)}px;top:${Math.min(band.at.y, band.current.y)}px;width:${Math.max(1, Math.abs(dx))}px;height:${Math.max(1, Math.abs(dy))}px`;
  }
  function drawPreviewPath(band: { at: Point; current: Point }): string {
    const minX = Math.min(band.at.x, band.current.x);
    const minY = Math.min(band.at.y, band.current.y);
    const width = Math.max(0.5, Math.abs(band.current.x - band.at.x));
    const height = Math.max(0.5, Math.abs(band.current.y - band.at.y));
    const start = { x: ((band.at.x - minX) / width) * 100, y: ((band.at.y - minY) / height) * 100 };
    const end = { x: ((band.current.x - minX) / width) * 100, y: ((band.current.y - minY) / height) * 100 };
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const clamp = (value: number) => Math.max(0, Math.min(100, value));
    const c1 = { x: clamp(start.x + dx * 0.33 - dy * 0.2), y: clamp(start.y + dy * 0.33 + dx * 0.2) };
    const c2 = { x: clamp(start.x + dx * 0.67 - dy * 0.2), y: clamp(start.y + dy * 0.67 + dx * 0.2) };
    return `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`;
  }
  function drawSpiralPreviewPath(): string {
    return spiralPathCommands(
      editor.toolDefaults.turns,
      editor.toolDefaults.divergence,
      editor.toolDefaults.spiralInnerRadius,
      editor.toolDefaults.spiralReverse,
    )
      .map((command) => {
        const [x, y] = command.values as [number, number];
        return `${command.kind === 'M' ? 'M' : 'L'} ${x * 100} ${y * 100}`;
      })
      .join(' ');
  }
  function drawBox3dPreviewPath(): string {
    return box3dPathCommands(
      editor.toolDefaults.boxVanishingX,
      editor.toolDefaults.boxVanishingY,
      editor.toolDefaults.boxDepth,
      editor.toolDefaults.boxPerspective,
      editor.toolDefaults.boxSecondVanishingX,
      editor.toolDefaults.boxSecondVanishingY,
    )
      .map((command) =>
        command.kind === 'Z'
          ? 'Z'
          : `${command.kind} ${(command.values as [number, number])[0] * 100} ${(command.values as [number, number])[1] * 100}`,
      )
      .join(' ');
  }
  function drawShapePreviewPoints(tool: 'polygon' | 'star'): string {
    return shapeVertices({
      type: tool,
      sides: editor.toolDefaults.sides,
      innerRadius: editor.toolDefaults.innerRadius,
      rounded: editor.toolDefaults.rounded,
      randomAmount: editor.toolDefaults.randomAmount,
      randomSeed: editor.toolDefaults.randomSeed,
    })
      .map(([x, y]) => `${x * 100},${y * 100}`)
      .join(' ');
  }
  function pencilPreviewPoints(draft: { points: { x: number; y: number }[] }): string {
    return smoothFreehandPoints(draft.points, editor.toolDefaults.pencilSmoothing)
      .map((point) => `${point.x},${point.y}`)
      .join(' ');
  }
  const displayDocument = $derived(dragPreview ?? editor.document);
  /** Gaps from the selection's outer bounds to each trim edge; bleed is outside the trim and never counted. */
  const measured = $derived.by(() => {
    if (!editor.view.showMeasure || !editor.selection.size || previewMode === 'thermal') return undefined;
    // Rotated elements count by the box around their visible corners, as the rotation is drawn about the centre.
    const boxes = displayDocument.elements
      .filter((item) => editor.selection.has(item.id))
      .map((item) => {
        const box = elementRootBounds(displayDocument, item);
        const turn = ((item.transform.rotation ?? 0) * Math.PI) / 180;
        if (!turn) return box;
        const cos = Math.abs(Math.cos(turn));
        const sin = Math.abs(Math.sin(turn));
        const width = box.width * cos + box.height * sin;
        const height = box.width * sin + box.height * cos;
        return {
          x: box.x + box.width / 2 - width / 2,
          y: box.y + box.height / 2 - height / 2,
          width,
          height,
        };
      });
    if (!boxes.length) return undefined;
    const left0 = Math.min(...boxes.map((box) => box.x));
    const top0 = Math.min(...boxes.map((box) => box.y));
    const bounds = {
      x: left0,
      y: top0,
      width: Math.max(...boxes.map((box) => box.x + box.width)) - left0,
      height: Math.max(...boxes.map((box) => box.y + box.height)) - top0,
    };
    const { width, height } = displayDocument.media;
    const midX = bounds.x + bounds.width / 2;
    const midY = bounds.y + bounds.height / 2;
    const mm = (value: number) => `${(Math.round(value * 10) / 10).toFixed(1)} mm`;
    const left = bounds.x;
    const right = width - bounds.x - bounds.width;
    const top = bounds.y;
    const bottom = height - bounds.y - bounds.height;
    return [
      { side: 'left', x: 0, y: midY, width: Math.max(0, left), height: 0, label: mm(left) },
      { side: 'right', x: bounds.x + bounds.width, y: midY, width: Math.max(0, right), height: 0, label: mm(right) },
      { side: 'top', x: midX, y: 0, width: 0, height: Math.max(0, top), label: mm(top) },
      {
        side: 'bottom',
        x: midX,
        y: bounds.y + bounds.height,
        width: 0,
        height: Math.max(0, bottom),
        label: mm(bottom),
      },
    ];
  });
  onDestroy(() => {
    interactions.dispose();
  });
  const displayHeight = $derived(previewDocument?.media.height ?? editor.document.media.height);
  /** Text element being edited in place, with its draft. The textarea lives in the unscaled chrome layer over the element. */
  let editingText = $state<string | undefined>();
  const editingElement = $derived(
    editingText
      ? (editor.document.elements.find((item) => item.id === editingText && item.type === 'text') as
          Extract<LabelElement, { type: 'text' }> | undefined)
      : undefined,
  );
  const editingRect = $derived.by(() => {
    const element = editingElement;
    if (!element) return undefined;
    const media = { width: editor.document.media.width, height: displayHeight };
    const root = elementRootBounds(editor.document, element);
    const origin = labelToScreen({ x: root.x, y: root.y }, editor.view, media);
    return {
      left: origin.x,
      top: origin.y,
      width: root.width * PX_PER_MM * editor.view.zoom,
      height: root.height * PX_PER_MM * editor.view.zoom,
    };
  });
  /** The fields in-place editing changes: the text, its runs and the box's character settings. */
  const editedFields = [
    'text',
    'runs',
    'fontFamily',
    'fontWeight',
    'fontResourceId',
    'fontSize',
    'color',
    'fontStyle',
    'underline',
    'letterSpacing',
  ] as const;
  function commitTextEdit(draft: TextElement) {
    const element = editor.document.elements.find((item) => item.id === draft.id);
    if (element?.type !== 'text') return;
    const patch: Partial<TextElement> = {};
    for (const field of editedFields)
      if (JSON.stringify(draft[field]) !== JSON.stringify(element[field]))
        (patch as Record<string, unknown>)[field] = structuredClone($state.snapshot(draft[field]));
    // The draft's runs go with its text, so the command keeps them as typed.
    if ('text' in patch) patch.runs = structuredClone($state.snapshot(draft.runs));
    if (Object.keys(patch).length) editor.execute(patchElement(draft.id, patch));
  }
  // Editing ends when the element stops being the only selection (a click elsewhere, Escape, delete).
  $effect(() => {
    if (editingText && !(editor.selection.size === 1 && editor.selection.has(editingText))) editingText = undefined;
  });
  /** Screen anchors for the informational chrome, which is not scaled with the label. */
  const chromeAt = $derived((point: { x: number; y: number }) =>
    labelToScreen(point, editor.view, { width: editor.document.media.width, height: displayHeight }),
  );
</script>

<Viewport
  {editor}
  {displayHeight}
  {previewMode}
  bind:element={viewportElement}
  onclick={clearSelection}
  onpointerdown={gestureStart}
  onpointermove={moveDrag}
  onpointerup={gestureEnd}
  onpointercancel={cancelInteraction}
  onkeydown={canvasKeydown}
  onguidestart={startGuide}
  onguidemove={moveGuide}
  onguideend={endGuide}
>
  <PageView {editor} {displayHeight} bind:element={mediaElement}>
    <ProofPreview
      {editor}
      {sdk}
      {printer}
      {materializer}
      {previewMode}
      bind:previewDocument
      bind:previewError
      bind:previewWarning
    />
    <ElementLayer
      {editor}
      {displayDocument}
      {displayHeight}
      {interactions}
      viewport={viewportElement}
      exact={previewMode === 'thermal' && !!sdk}
      bind:editingText
      onpathdblclick={(event, element) => insertPathNodeAt(editor, mediaElement, event, element)}
    />
    <SelectionOverlay {editor} {displayDocument} {interactions} />
    {#each [...editor.view.manualGuides, ...editor.view.guides] as guide, index (index)}<div
        class="guide {guide.axis}"
        style={`${guide.axis === 'x' ? 'left' : 'top'}:${guide.value * pxPerMm}px`}
      ></div>{/each}
    {#if draftGuide?.over}<div
        class="guide draft {draftGuide.axis}"
        style={`${draftGuide.axis === 'x' ? 'left' : 'top'}:${draftGuide.value * pxPerMm}px`}
      ></div>{/if}
    {#if measured}
      <div class="measure" aria-label="Measurements" role="group">
        {#each measured as line (line.side)}<div
            class="measure-line {line.side}"
            style={`left:${line.x * pxPerMm}px;top:${line.y * pxPerMm}px;width:${line.width * pxPerMm}px;height:${line.height * pxPerMm}px`}
          >
            <span class="measure-value" style={`transform:scale(${1 / editor.view.zoom})`}>{line.label}</span>
          </div>{/each}
      </div>
    {/if}
  </PageView>
  {#snippet chrome()}
    <div class="chrome" aria-live="polite">
      <NodeEditor {editor} {displayHeight} media={mediaElement} />
      {#if marquee}<span
          class="marquee"
          style={`left:${Math.min(marquee.at.x, marquee.current.x)}px;top:${Math.min(marquee.at.y, marquee.current.y)}px;width:${Math.abs(marquee.current.x - marquee.at.x)}px;height:${Math.abs(marquee.current.y - marquee.at.y)}px`}
        ></span>{/if}
      {#if draw}
        {#if editor.tool === 'path'}
          <svg
            class="draw-preview path"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={drawPreviewStyle(draw, editor.tool)}
            aria-hidden="true"
          >
            <path d={drawPreviewPath(draw)} />
          </svg>
        {:else if editor.tool === 'spiral'}
          <svg
            class="draw-preview path"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={drawPreviewStyle(draw, editor.tool)}
            aria-hidden="true"
          >
            <path d={drawSpiralPreviewPath()} />
          </svg>
        {:else if editor.tool === 'dipPen'}
          <span class="draw-preview dip-pen" style={drawPreviewStyle(draw, editor.tool)}></span>
        {:else if editor.tool === 'box3d'}
          <svg
            class="draw-preview path"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={drawPreviewStyle(draw, editor.tool)}
            aria-hidden="true"
          >
            <path d={drawBox3dPreviewPath()} />
          </svg>
        {:else if editor.tool === 'polygon' || editor.tool === 'star'}
          <svg
            class="draw-preview shape-draft"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            style={drawPreviewStyle(draw, editor.tool)}
            aria-hidden="true"
          >
            <polygon
              points={drawShapePreviewPoints(editor.tool === 'polygon' ? editor.toolDefaults.shapeMode : 'star')}
            />
          </svg>
        {:else}
          <span
            class="draw-preview"
            class:line={editor.tool === 'line'}
            class:ellipse={editor.tool === 'ellipse'}
            class:radial={editor.tool === 'triangle'}
            style={drawPreviewStyle(draw, editor.tool)}
          ></span>
        {/if}
      {/if}
      {#if pen}
        <svg
          class="draw-preview path pen"
          viewBox={`0 0 ${editor.view.viewport.width} ${editor.view.viewport.height}`}
          aria-label="Pen draft preview"
        >
          <polyline points={pen.points.map((point) => `${point.x},${point.y}`).join(' ')} />
          {#each pen.points as point, index}<circle
              class="pen-node"
              cx={point.x}
              cy={point.y}
              r={index === 0 ? 7 : 5}
              aria-label={`Pen node ${index + 1}`}
            />{/each}
          {#if pen.current}<circle cx={pen.current.x} cy={pen.current.y} r="5" />{/if}
        </svg>
      {:else if pencil}
        <svg
          class="draw-preview path pen"
          viewBox={`0 0 ${editor.view.viewport.width} ${editor.view.viewport.height}`}
          aria-label="Pencil draft preview"
        >
          <polyline points={pencilPreviewPoints(pencil)} />
          {#if pencil.current}<circle cx={pencil.current.x} cy={pencil.current.y} r="5" />{/if}
        </svg>
      {/if}
      {#if editor.document.media.shape === 'continuous'}
        {@const cut = chromeAt({ x: editor.document.media.width, y: displayHeight })}
        <span class="cut-label" style={`left:${cut.x}px;top:${cut.y}px`}>Cut at {displayHeight.toFixed(2)} mm</span>
      {/if}
      {#if editor.document.template?.records.length}
        {@const origin = chromeAt({ x: 0, y: 0 })}
        <span
          class="record-badge mb-badge busy"
          role="status"
          style={`left:${origin.x + 6}px;top:${origin.y + 6}px`}
          title="Values from this record are shown; pick another row in the Data tab"
          >Record {editor.document.template.currentRecord + 1} of {editor.document.template.records.length}</span
        >
      {/if}
      {#if previewWarning}
        {@const corner = chromeAt({ x: 0, y: displayHeight })}
        <span
          class="preview-warning"
          role="status"
          style={`left:${corner.x + 6}px;top:${corner.y - 6}px`}
          title={previewWarning}>{previewWarning}</span
        >
      {/if}
      {#if previewError && !previewDocument}
        {@const corner = chromeAt({ x: editor.document.media.width, y: displayHeight })}
        <span
          class="preview-error"
          role="alert"
          style={`left:${corner.x - 6}px;top:${corner.y - 6}px`}
          title={previewError}
          >Fit preview unavailable: {previewError.length > 90 ? `${previewError.slice(0, 89)}…` : previewError}</span
        >
      {/if}
      {#if !editor.document.elements.length}
        <p class="empty-hint">Add text or a shape from the tools on the left, or drop an asset here.</p>
      {/if}
      {#if editingRect && editingElement}
        {#key editingText}
          <RichTextEditor
            {editor}
            element={editingElement}
            rect={editingRect}
            scale={PX_PER_MM * editor.view.zoom}
            oncommit={commitTextEdit}
            onclose={() => (editingText = undefined)}
          />
        {/key}
      {/if}
    </div>
  {/snippet}
</Viewport>

<style>
  /* The thermal preview hides the editing layers; the viewport (in Viewport.svelte) carries the mode. */
  :global(.viewport.thermal-mode) .chrome {
    display: none;
  }
  .shape-draft {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  .shape-draft polygon {
    fill: color-mix(in srgb, var(--mble-primary) 12%, transparent);
    stroke: var(--mble-primary);
    stroke-width: 1.5;
    vector-effect: non-scaling-stroke;
  }
  .marquee {
    position: absolute;
    box-sizing: border-box;
    border: 1px solid var(--mble-primary);
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
    pointer-events: none;
    z-index: var(--mble-z-canvas-chrome);
  }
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
  .measure {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  .measure-line {
    position: absolute;
    box-sizing: border-box;
    border-color: var(--mble-primary);
    border-style: dashed;
    border-width: 0;
  }
  .measure-line.left,
  .measure-line.right {
    border-top-width: 1px;
  }
  .measure-line.top,
  .measure-line.bottom {
    border-left-width: 1px;
  }
  .measure-value {
    position: absolute;
    left: 50%;
    top: 50%;
    padding: 0 0.25rem;
    border-radius: var(--mble-radius-sm);
    background: var(--mble-primary);
    color: var(--mble-primary-text);
    font-size: var(--mble-text-micro);
    line-height: 1.4;
    white-space: nowrap;
    translate: -50% -50%;
    transform-origin: center;
  }
  .guide.y {
    left: 0;
    right: 0;
    height: 1px;
  }
  .chrome {
    position: absolute;
    inset: 0;
    z-index: calc(var(--mble-z-canvas-chrome) + 1);
    pointer-events: none;
    font-size: var(--mble-text-micro);
  }
  .draw-preview {
    box-sizing: border-box;
    border: 1px dashed var(--mble-primary);
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
  }
  .draw-preview.line {
    height: 3px;
    border: 0;
    background: var(--mble-primary);
  }
  .draw-preview.ellipse,
  .draw-preview.radial {
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
  }
  .draw-preview.ellipse {
    border-radius: 50%;
  }
  .draw-preview.radial {
    border-radius: 50%;
  }
  .draw-preview.dip-pen {
    background: color-mix(in srgb, var(--mble-primary) 28%, transparent);
  }
  .draw-preview.path {
    position: absolute;
    overflow: visible;
    border: 0;
    background: transparent;
  }
  .draw-preview.path path {
    fill: none;
    stroke: var(--mble-primary);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
    stroke-dasharray: 5 3;
  }
  .draw-preview.path.pen {
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .draw-preview.path.pen polyline {
    fill: none;
    stroke: var(--mble-primary);
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  .draw-preview.path.pen circle {
    fill: var(--mble-primary);
  }
  .chrome > span {
    position: absolute;
    max-width: 40%;
    padding: 2px 5px;
    border-radius: var(--mble-radius-sm);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cut-label {
    transform: translate(-100%, -100%);
    background: var(--mble-surface);
    color: var(--mble-danger);
  }
  .preview-warning {
    transform: translateY(-100%);
    background: var(--mble-warning-tint);
    color: var(--mble-danger);
  }
  .preview-error {
    transform: translate(-100%, -100%);
    max-width: min(32rem, 90%);
    background: var(--mble-surface);
    color: var(--mble-danger);
    white-space: normal;
  }
  .empty-hint {
    position: absolute;
    left: 50%;
    top: 50%;
    max-width: 18rem;
    margin: 0;
    transform: translate(-50%, -50%);
    text-align: center;
    color: var(--mble-text-muted);
    font-size: var(--mble-text-body);
  }
</style>
