<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<script lang="ts">
  import { createCanvasInteractions } from '../canvas/interaction.svelte.js';
  import {
    CANVAS_PX_PER_MM,
    box3dPathCommands,
    hitTestElement,
    pathSubpaths,
    smoothFreehandPoints,
    spiralPathCommands,
    type ResizeHandle,
  } from '../../core/geometry/canvas-geometry.js';
  import { assetDrag } from '../assets/asset-drag.svelte.js';
  import { evaluateTemplate } from '../../core/template/evaluate.js';
  import {
    elementRootBounds,
    elementRootOffset,
    selectionBounds as rootSelectionBounds,
  } from '../../core/geometry/zones.js';
  import { continuousSettings, safeAreaForResizedMedia } from '../../output/continuous-media.js';
  import { prepareDocumentForOutput } from '../../output/output-preparation.js';
  import type { DocumentMaterializer } from '../../engine/materialization.js';
  import { onDestroy, untrack } from 'svelte';
  import type { EditorStore } from '../store.svelte.js';
  import { fitToView, labelToScreen, rulerTicks, screenToLabel, PX_PER_MM, RULER_SIZE } from '../../core/view.js';
  import { fontStack } from '../../sources/fonts/fonts.js';
  import { currentResolvedRecord } from '../../core/template/derived.js';
  import { deletePathNode, insertPathNode, patchElement, updateGeneratedPath } from '../../core/commands.js';
  import ZoomControl from './ZoomControl.svelte';
  import type { PrinterDefinition, PrinterSdk } from '../../engine/sdk-types.js';
  import ThermalPreview from './ThermalPreview.svelte';
  import RichTextEditor from './RichTextEditor.svelte';
  import { elementRuns, resolveRun, runLines } from '../../core/text/text-runs.js';
  import { mergeText } from '../../core/template/materialize.js';
  import type {
    Bounds,
    FontResource,
    LabelDocument,
    LabelElement,
    Point,
    Resource,
    TextElement,
    TextRun,
  } from '../../model/model.js';
  import { elementAncestry, isEffectivelyLocked, isEffectivelyVisible } from '../../model/model.js';
  import { shapePathData, shapeVertices } from '../../core/geometry/shape-geometry.js';
  import { rebasePathCommands } from '../../core/geometry/path-operations.js';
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
  let previewGeneration = $state(0);
  const resizeHandles: ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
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
  const drag = $derived(interactions.drag);
  const dragPreview = $derived(interactions.dragPreview);
  const dragPreviewDelta = $derived(interactions.dragPreviewDelta);
  const finishDrag = interactions.finishDrag;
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
  let cycleState: { x: number; y: number; ids: string[]; index: number } | undefined;
  /** Groups are not drawn, so a click on a grouped child targets its outermost group unless the user already entered the group. */
  function dragTargetFor(element: LabelElement, deep: boolean): LabelElement {
    if (deep) return element;
    const selected = editor.selection;
    const chain = elementAncestry(editor.document, element);
    return chain.find((item) => selected.has(item.id)) ?? chain[chain.length - 1];
  }
  function startDrag(event: PointerEvent, element: LabelElement) {
    if (editor.tool === 'pen' || editor.tool === 'pencil' || editor.tool === 'nodes') return;
    const viewportRect = viewportElement?.getBoundingClientRect();
    if (viewportRect) {
      const point = screenToLabel(
        { x: event.clientX - viewportRect.left, y: event.clientY - viewportRect.top },
        editor.view,
        { width: editor.document.media.width, height: displayHeight },
      );
      const tolerance = Math.max(1.5 / editor.view.zoom, 0.35);
      if (!event.altKey && !hitTestElement(element, point, tolerance)) {
        const underlying = document
          .elementsFromPoint(event.clientX, event.clientY)
          .find((node) => node.classList.contains('element') && node !== event.currentTarget) as
          HTMLElement | undefined;
        const id = underlying?.dataset.id;
        if (!element.groupId && id && id !== element.id) {
          editor.select([id], event.shiftKey);
          return;
        }
      }
    }
    const target =
      !event.ctrlKey && !event.metaKey && element.groupId
        ? (editor.document.elements.find((item) => item.id === element.groupId) ?? element)
        : dragTargetFor(element, event.ctrlKey || event.metaKey);
    if (isEffectivelyLocked(editor.document, target)) return;
    const handle = event.currentTarget as HTMLElement;
    handle.setPointerCapture(event.pointerId);
    const current = editor.selection;
    const ids = current.has(target.id) ? [...current] : event.shiftKey ? [...current, target.id] : [target.id];
    editor.select([target.id], event.shiftKey);
    interactions.beginMove(event, ids);
    event.stopPropagation();
  }
  /** Double-clicking a grouped child enters the group and selects that child on its own. */
  function enterElement(event: MouseEvent, element: LabelElement) {
    editor.select([element.id]);
    event.stopPropagation();
  }
  function clickElement(event: MouseEvent, element: LabelElement) {
    if (event.detail > 1) return;
    let target =
      !event.ctrlKey && !event.metaKey && element.groupId
        ? (editor.document.elements.find((item) => item.id === element.groupId) ?? element)
        : dragTargetFor(element, event.ctrlKey || event.metaKey);
    if (event.altKey && viewportElement) {
      const rect = viewportElement.getBoundingClientRect();
      const point = screenToLabel({ x: event.clientX - rect.left, y: event.clientY - rect.top }, editor.view, {
        width: editor.document.media.width,
        height: displayHeight,
      });
      const candidates = sortedElements
        .filter((item) => isEffectivelyVisible(displayDocument, item) && !isEffectivelyLocked(displayDocument, item))
        .filter((item) => hitTestElement(item, point, Math.max(1.5 / editor.view.zoom, 0.35)))
        .map((item) =>
          !event.ctrlKey && !event.metaKey && item.groupId
            ? (editor.document.elements.find((candidate) => candidate.id === item.groupId) ?? item)
            : item,
        )
        .filter((item, index, items) => items.findIndex((candidate) => candidate.id === item.id) === index);
      const ids = candidates.map((item) => item.id);
      const samePoint = cycleState && Math.hypot(cycleState.x - point.x, cycleState.y - point.y) < 0.01;
      const sameCandidates =
        samePoint && cycleState?.ids.length === ids.length && cycleState.ids.every((id, index) => id === ids[index]);
      const index = sameCandidates
        ? (cycleState!.index + 1) % Math.max(ids.length, 1)
        : Math.max(0, ids.indexOf(target.id));
      if (ids.length) {
        cycleState = { x: point.x, y: point.y, ids, index };
        target = candidates[index];
      }
    } else {
      cycleState = undefined;
    }
    editor.select([target.id], event.shiftKey);
    event.stopPropagation();
  }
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
  /** Assets dragged from the browser drop at the pointer's label position. */
  function assetDragOver(event: DragEvent) {
    if (!assetDrag.current) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
  }
  function assetDrop(event: DragEvent) {
    const pending = assetDrag.current;
    if (!pending || !mediaElement) return;
    event.preventDefault();
    const rect = mediaElement.getBoundingClientRect();
    const scale = pxPerMm * editor.view.zoom;
    const at = { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale };
    assetDrag.current = undefined;
    void pending.place(at);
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
  let viewportElement: HTMLElement | undefined = $state.raw();
  $effect(() => {
    const element = viewportElement;
    if (!element) return;
    const report = () => {
      const { width, height } = element.getBoundingClientRect();
      const viewport = { width: Math.round(width), height: Math.round(height) };
      if (viewport.width !== editor.view.viewport.width || viewport.height !== editor.view.viewport.height)
        editor.setView({ viewport });
    };
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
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
  function movesWithDrag(element: LabelElement): boolean {
    return !!movedIds && elementAncestry(editor.document, element).some((item) => movedIds!.has(item.id));
  }
  /** `rank` is the element's dense position in paint order, so a stored zIndex can never outrank the canvas chrome. */
  const styleFor = (element: LabelElement, offset: Point, preview: Point | undefined, rank: number) => {
    const delta = preview ?? { x: 0, y: 0 };
    const shape =
      element.type === 'line' ||
      element.type === 'rectangle' ||
      element.type === 'ellipse' ||
      element.type === 'triangle' ||
      element.type === 'polygon' ||
      element.type === 'star' ||
      element.type === 'path'
        ? element
        : undefined;
    const visual = shape
      ? `--mb-fill:${shape.filled ? fillPaint(shape) : 'transparent'};--mb-stroke:${shape.strokeColor ?? 'black'};--mb-stroke-width:${shape.strokeWidth}px;--mb-stroke-style:${shape.strokeDash === 'dashed' ? 'dashed' : shape.strokeDash === 'dotted' ? 'dotted' : 'solid'};--mb-stroke-cap:${shape.strokeCap ?? 'butt'};--mb-stroke-join:${shape.strokeJoin ?? 'miter'};--mb-radius:${Math.max(0, ('cornerRadius' in shape ? shape.cornerRadius : 0) ?? 0) * pxPerMm}px;--mb-polygon:${polygonClip(shape)};`
      : '';
    return `${visual}left:${(element.transform.x + offset.x + delta.x) * pxPerMm}px;top:${(element.transform.y + offset.y + delta.y) * pxPerMm}px;width:${element.transform.width * pxPerMm}px;height:${element.transform.height * pxPerMm}px;transform:rotate(${element.transform.rotation}deg);opacity:${element.opacity ?? 1};z-index:${rank}${element.type === 'line' ? ';height:1px;transform-origin:50% 50%' : ''}`;
  };
  function fillPaint(
    element: Extract<
      LabelElement,
      { type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'path' }
    >,
  ): string {
    const pattern = element.fillPattern;
    if (pattern) {
      const scale = Math.max(0.5, Math.min(20, pattern.scale)) * pxPerMm;
      if (pattern.type === 'dots')
        return `radial-gradient(circle,${pattern.foreground} 0 ${Math.max(1, scale * 0.12)}px,transparent ${Math.max(1, scale * 0.13)}px) 0 0 / ${scale}px ${scale}px,${pattern.background}`;
      if (pattern.type === 'diagonal')
        return `repeating-linear-gradient(45deg,${pattern.background} 0 ${scale * 0.4}px,${pattern.foreground} ${scale * 0.4}px ${scale * 0.6}px)`;
      return `repeating-linear-gradient(0deg,transparent 0 ${scale * 0.9}px,${pattern.foreground} ${scale * 0.9}px ${scale}px),repeating-linear-gradient(90deg,${pattern.background} 0 ${scale * 0.9}px,${pattern.foreground} ${scale * 0.9}px ${scale}px)`;
    }
    const gradient = element.fillGradient;
    if (!gradient || gradient.stops.length < 2) return element.fillColor ?? 'black';
    const stops = gradient.stops
      .map((stop) => `${stop.color} ${Math.max(0, Math.min(100, stop.offset * 100))}%`)
      .join(',');
    return gradient.type === 'radial'
      ? `radial-gradient(circle,${stops})`
      : `linear-gradient(${gradient.angle}deg,${stops})`;
  }
  function polygonClip(
    element: Extract<
      LabelElement,
      { type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'path' }
    >,
  ): string {
    if (element.type !== 'polygon' && element.type !== 'star') return 'none';
    const points = shapeVertices(element).map(([x, y]) => `${(x * 100).toFixed(2)}% ${(y * 100).toFixed(2)}%`);
    return `polygon(${points.join(',')})`;
  }
  function pathD(element: Extract<LabelElement, { type: 'path' }>): string {
    return element.commands.map((command) => `${command.kind}${command.values.join(' ')}`).join(' ');
  }
  function pathDCommands(commands: import('../../model/model.js').PathCommand[]): string {
    return commands.map((command) => `${command.kind}${command.values.join(' ')}`).join(' ');
  }
  function textPathFor(element: LabelElement): Extract<LabelElement, { type: 'path' }> | undefined {
    if (element.type !== 'text' || !element.textPathId) return undefined;
    const path = displayDocument.elements.find((item) => item.id === element.textPathId);
    return path?.type === 'path' ? path : undefined;
  }
  function rootPathD(element: Extract<LabelElement, { type: 'path' }>): string {
    const bounds = elementRootBounds(displayDocument, element);
    return element.commands
      .map((command) => {
        if (command.kind === 'Z') return 'Z';
        const values = command.values.map((value, index) =>
          String((index % 2 ? bounds.y : bounds.x) + value * (index % 2 ? bounds.height : bounds.width)),
        );
        return `${command.kind}${values.join(' ')}`;
      })
      .join(' ');
  }
  type PathNode = { key: string; commandIndex: number; valueOffset: number; x: number; y: number; control: boolean };
  type PathHandle = {
    key: string;
    commandIndex: number;
    valueOffset: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  };
  function pathNodes(element: Extract<LabelElement, { type: 'path' }>): PathNode[] {
    const nodes: PathNode[] = [];
    element.commands.forEach((command, commandIndex) => {
      if (command.kind === 'M' || command.kind === 'L')
        nodes.push({
          key: `${commandIndex}:0`,
          commandIndex,
          valueOffset: 0,
          x: command.values[0],
          y: command.values[1],
          control: false,
        });
      else if (command.kind === 'C') {
        nodes.push({
          key: `${commandIndex}:0`,
          commandIndex,
          valueOffset: 0,
          x: command.values[0],
          y: command.values[1],
          control: true,
        });
        nodes.push({
          key: `${commandIndex}:2`,
          commandIndex,
          valueOffset: 2,
          x: command.values[2],
          y: command.values[3],
          control: true,
        });
        nodes.push({
          key: `${commandIndex}:4`,
          commandIndex,
          valueOffset: 4,
          x: command.values[4],
          y: command.values[5],
          control: false,
        });
      } else if (command.kind === 'Q') {
        nodes.push({
          key: `${commandIndex}:0`,
          commandIndex,
          valueOffset: 0,
          x: command.values[0],
          y: command.values[1],
          control: true,
        });
        nodes.push({
          key: `${commandIndex}:2`,
          commandIndex,
          valueOffset: 2,
          x: command.values[2],
          y: command.values[3],
          control: false,
        });
      }
    });
    return nodes;
  }
  function pathHandles(element: Extract<LabelElement, { type: 'path' }>): PathHandle[] {
    const handles: PathHandle[] = [];
    let previous: Point | undefined;
    element.commands.forEach((command, commandIndex) => {
      if (command.kind === 'M' || command.kind === 'L') previous = { x: command.values[0], y: command.values[1] };
      else if (command.kind === 'C') {
        const [x1, y1, x2, y2, x, y] = command.values;
        if (previous)
          handles.push({
            key: `${commandIndex}:a`,
            commandIndex,
            valueOffset: 0,
            x1: previous.x,
            y1: previous.y,
            x2: x1,
            y2: y1,
          });
        handles.push({ key: `${commandIndex}:b`, commandIndex, valueOffset: 2, x1: x2, y1: y2, x2: x, y2: y });
        previous = { x, y };
      } else if (command.kind === 'Q') {
        const [cx, cy, x, y] = command.values;
        if (previous)
          handles.push({
            key: `${commandIndex}:q`,
            commandIndex,
            valueOffset: 0,
            x1: previous.x,
            y1: previous.y,
            x2: cx,
            y2: cy,
          });
        previous = { x, y };
      }
    });
    return handles;
  }
  const activePath = $derived(
    (editor.tool === 'nodes' || editor.tool === 'box3d') &&
      editor.selectedElements.length === 1 &&
      editor.selectedElements[0].type === 'path' &&
      (editor.tool === 'nodes' || editor.selectedElements[0].generator?.kind === 'box3d')
      ? editor.selectedElements[0]
      : undefined,
  );
  let selectedNodeKeys = $state<Set<string>>(new Set());
  let selectedNodePathId = $state<string | undefined>();
  $effect(() => {
    const pathId = activePath?.id;
    if (pathId === selectedNodePathId) return;
    selectedNodePathId = pathId;
    selectedNodeKeys = new Set();
    editor.clearNodeSelection();
  });
  const activeLine = $derived(
    editor.selectedElements.length === 1 && editor.selectedElements[0].type === 'line'
      ? editor.selectedElements[0]
      : undefined,
  );
  const pathEditorStyle = (element: Extract<LabelElement, { type: 'path' }>) => {
    const bounds = elementRootBounds(editor.document, element);
    const origin = labelToScreen({ x: bounds.x, y: bounds.y }, editor.view, {
      width: editor.document.media.width,
      height: displayHeight,
    });
    return `left:${origin.x}px;top:${origin.y}px;width:${element.transform.width * pxPerMm * editor.view.zoom}px;height:${element.transform.height * pxPerMm * editor.view.zoom}px;transform:rotate(${element.transform.rotation}deg)`;
  };
  const nodeRadius = (element: Extract<LabelElement, { type: 'path' }>, pixels: number) =>
    Math.min(
      0.025,
      pixels / Math.max(1, Math.max(element.transform.width, element.transform.height) * pxPerMm * editor.view.zoom),
    );
  function pathPoint(event: PointerEvent, element: Extract<LabelElement, { type: 'path' }>): Point {
    const rect = mediaElement?.getBoundingClientRect();
    const scale = pxPerMm * editor.view.zoom;
    const offset = elementRootOffset(editor.document, element);
    const raw = {
      x: (event.clientX - (rect?.left ?? 0)) / scale - offset.x - element.transform.x,
      y: (event.clientY - (rect?.top ?? 0)) / scale - offset.y - element.transform.y,
    };
    const angle = (element.transform.rotation * Math.PI) / 180;
    const dx = raw.x - element.transform.width / 2;
    const dy = raw.y - element.transform.height / 2;
    return {
      x:
        (Math.cos(angle) * dx + Math.sin(angle) * dy + element.transform.width / 2) /
        Math.max(0.1, element.transform.width),
      y:
        (-Math.sin(angle) * dx + Math.cos(angle) * dy + element.transform.height / 2) /
        Math.max(0.1, element.transform.height),
    };
  }
  function pointLineDistance(point: Point, start: Point, end: Point): number {
    const dx = end.x - start.x,
      dy = end.y - start.y;
    if (!dx && !dy) return Math.hypot(point.x - start.x, point.y - start.y);
    const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(point.x - start.x - t * dx, point.y - start.y - t * dy);
  }
  function insertPathNodeAt(event: MouseEvent, element: Extract<LabelElement, { type: 'path' }>) {
    if (editor.tool !== 'nodes') return;
    event.stopPropagation();
    const point = pathPoint(event as unknown as PointerEvent, element);
    let previous: Point | undefined;
    let previousIndex = -1;
    let nearest = Number.POSITIVE_INFINITY;
    let segment = -1;
    for (let index = 0; index < element.commands.length; index += 1) {
      const command = element.commands[index];
      if (command.kind === 'M') {
        previous = { x: command.values[0], y: command.values[1] };
        previousIndex = index;
      } else if (command.kind === 'L' && previous) {
        const next = { x: command.values[0], y: command.values[1] };
        const distance = pointLineDistance(point, previous, next);
        if (distance < nearest) {
          nearest = distance;
          segment = previousIndex;
        }
        previous = next;
        previousIndex = index;
      } else if (command.kind === 'C' && previous) {
        const [x1, y1, x2, y2, x3, y3] = command.values;
        let cursor = previous;
        for (let step = 1; step <= 20; step += 1) {
          const t = step / 20,
            inverse = 1 - t;
          const next = {
            x: inverse ** 3 * previous.x + 3 * inverse ** 2 * t * x1 + 3 * inverse * t ** 2 * x2 + t ** 3 * x3,
            y: inverse ** 3 * previous.y + 3 * inverse ** 2 * t * y1 + 3 * inverse * t ** 2 * y2 + t ** 3 * y3,
          };
          const distance = pointLineDistance(point, cursor, next);
          if (distance < nearest) {
            nearest = distance;
            segment = index;
          }
          cursor = next;
        }
        previous = { x: x3, y: y3 };
        previousIndex = index;
      }
    }
    if (segment >= 0 && nearest < 0.08) editor.execute(insertPathNode(element.id, segment, point));
  }
  let pathDrag: { elementId: string; commandIndex: number; valueOffset: number; pointerId: number } | undefined;
  let handleDrag: { elementId: string; commandIndex: number; valueOffset: number; pointerId: number } | undefined;
  let nodeMarquee = $state<{ start: Point; current: Point; pointerId: number; additive: boolean } | undefined>();
  let pathEditorElement = $state.raw<HTMLElement | undefined>();
  let boxHandleDrag: { elementId: string; which: 'primary' | 'secondary'; pointerId: number } | undefined;
  function beginBoxHandle(event: PointerEvent, which: 'primary' | 'secondary') {
    if (!activePath?.generator || activePath.generator.kind !== 'box3d') return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    boxHandleDrag = { elementId: activePath.id, which, pointerId: event.pointerId };
  }
  function moveBoxHandle(event: PointerEvent) {
    if (!boxHandleDrag || boxHandleDrag.pointerId !== event.pointerId) return;
    const element = editor.document.elements.find((item) => item.id === boxHandleDrag!.elementId);
    if (!element || element.type !== 'path' || element.generator?.kind !== 'box3d') return;
    const point = pathPoint(event, element);
    const generator = {
      ...element.generator,
      ...(boxHandleDrag.which === 'primary'
        ? { vanishingX: Math.max(-1, Math.min(2, point.x)), vanishingY: Math.max(-1, Math.min(2, point.y)) }
        : {
            secondVanishingX: Math.max(-1, Math.min(2, point.x)),
            secondVanishingY: Math.max(-1, Math.min(2, point.y)),
          }),
    };
    editor.execute(updateGeneratedPath(element.id, generator));
  }
  function finishBoxHandle(event: PointerEvent) {
    if (boxHandleDrag?.pointerId === event.pointerId) boxHandleDrag = undefined;
  }
  function beginPathNode(event: PointerEvent, node: PathNode) {
    if (!activePath || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.shiftKey) {
      const next = new Set(selectedNodeKeys);
      if (next.has(node.key)) next.delete(node.key);
      else next.add(node.key);
      selectedNodeKeys = next;
      editor.setNodeSelection(activePath.id, next);
      return;
    }
    selectedNodeKeys = new Set([node.key]);
    editor.setNodeSelection(activePath.id, selectedNodeKeys);
    if (event.altKey && !node.control) {
      editor.execute(deletePathNode(activePath.id, node.commandIndex));
      return;
    }
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    pathDrag = {
      elementId: activePath.id,
      commandIndex: node.commandIndex,
      valueOffset: node.valueOffset,
      pointerId: event.pointerId,
    };
  }
  function movePathNode(event: PointerEvent) {
    if (!pathDrag || event.pointerId !== pathDrag.pointerId) return;
    event.stopPropagation();
    const element = editor.document.elements.find((item) => item.id === pathDrag!.elementId);
    if (!element || element.type !== 'path') return;
    const point = pathPoint(event, element);
    const commands = structuredClone(element.commands);
    const command = commands[pathDrag.commandIndex];
    if (!command || command.kind === 'Z') return;
    command.values[pathDrag.valueOffset] = point.x;
    command.values[pathDrag.valueOffset + 1] = point.y;
    const rebased = rebasePathCommands(commands, element.transform);
    editor.execute(patchElement(element.id, { commands: rebased.commands, transform: rebased.transform }));
  }
  function finishPathNode(event: PointerEvent) {
    event.stopPropagation();
    if (pathDrag?.pointerId === event.pointerId) pathDrag = undefined;
  }
  function beginPathHandle(event: PointerEvent, handle: PathHandle) {
    if (!activePath || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    handleDrag = {
      elementId: activePath.id,
      commandIndex: handle.commandIndex,
      valueOffset: handle.valueOffset,
      pointerId: event.pointerId,
    };
  }
  function movePathHandle(event: PointerEvent) {
    if (!handleDrag || handleDrag.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const element = editor.document.elements.find((item) => item.id === handleDrag!.elementId);
    if (!element || element.type !== 'path') return;
    const point = pathPoint(event, element);
    const commands = structuredClone(element.commands);
    const command = commands[handleDrag.commandIndex];
    if (!command || command.kind === 'L' || command.kind === 'M' || command.kind === 'Z') return;
    command.values[handleDrag.valueOffset] = point.x;
    command.values[handleDrag.valueOffset + 1] = point.y;
    const rebased = rebasePathCommands(commands, element.transform);
    editor.execute(patchElement(element.id, { commands: rebased.commands, transform: rebased.transform }));
  }
  function finishPathHandle(event: PointerEvent) {
    if (handleDrag?.pointerId === event.pointerId) handleDrag = undefined;
  }
  function beginNodeMarquee(event: PointerEvent) {
    if (editor.tool !== 'nodes' || !activePath || event.button !== 0 || (event.target as Element).closest('circle'))
      return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    nodeMarquee = {
      start: { x: event.clientX, y: event.clientY },
      current: { x: event.clientX, y: event.clientY },
      pointerId: event.pointerId,
      additive: event.shiftKey,
    };
  }
  function moveNodeMarquee(event: PointerEvent) {
    if (!nodeMarquee || event.pointerId !== nodeMarquee.pointerId) return;
    nodeMarquee.current = { x: event.clientX, y: event.clientY };
  }
  function finishNodeMarquee(event: PointerEvent) {
    if (!nodeMarquee || event.pointerId !== nodeMarquee.pointerId || !activePath) return;
    const rect = (event.currentTarget as Element).getBoundingClientRect();
    const left = Math.min(nodeMarquee.start.x, nodeMarquee.current.x),
      right = Math.max(nodeMarquee.start.x, nodeMarquee.current.x);
    const top = Math.min(nodeMarquee.start.y, nodeMarquee.current.y),
      bottom = Math.max(nodeMarquee.start.y, nodeMarquee.current.y);
    const keys = pathNodes(activePath)
      .filter((node) => {
        const x = rect.left + node.x * rect.width,
          y = rect.top + node.y * rect.height;
        return x >= left && x <= right && y >= top && y <= bottom;
      })
      .map((node) => node.key);
    const next = nodeMarquee.additive ? new Set([...selectedNodeKeys, ...keys]) : new Set(keys);
    selectedNodeKeys = next;
    editor.setNodeSelection(activePath.id, next);
    nodeMarquee = undefined;
  }
  const boundsStyle = (bounds: Bounds, preview: Point | undefined) => {
    const delta = preview ?? { x: 0, y: 0 };
    return `left:${(bounds.x + delta.x) * pxPerMm}px;top:${(bounds.y + delta.y) * pxPerMm}px;width:${bounds.width * pxPerMm}px;height:${bounds.height * pxPerMm}px`;
  };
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
  const resourcesById = $derived(new Map(editor.document.resources.map((item) => [item.id, item])));
  /** Data URLs are built once per resource object; rebuilding a base64 string per render made every element re-render pay for embedded images. */
  const resourceUrls = new WeakMap<Resource, string>();
  function resourceUrl(resource: Resource): string {
    let url = resourceUrls.get(resource);
    if (!url) {
      url = `data:${resource.mimeType};base64,${resource.data}`;
      resourceUrls.set(resource, url);
    }
    return url;
  }
  const sortedElements = $derived([...displayDocument.elements].sort((a, b) => a.zIndex - b.zIndex));
  const movedIds = $derived(drag?.kind === 'move' ? new Set(drag.ids) : undefined);
  const currentRecord = $derived(currentResolvedRecord(editor.document.template));
  /** Text on the canvas shows the selected record's values; the raw expression stays editable in Properties. */
  function merged(source: string): string {
    if (!currentRecord || !source.includes('{{')) return source;
    try {
      return evaluateTemplate(source, { record: currentRecord, locale: globalThis.navigator?.language });
    } catch {
      return source;
    }
  }
  const verticalPlacement: Record<string, string> = { top: 'flex-start', middle: 'center', bottom: 'flex-end' };
  // Plain variable: it is created lazily from template expressions, where state writes are forbidden.
  let measurer: CanvasRenderingContext2D | null | undefined;
  /** Width in pixels of the widest line, at the element's own face and size. */
  /** Widest line of a text run, memoised by font and text; cleared when an embedded face registers because its metrics change. */
  const lineWidths = new Map<string, number>();
  function lineWidth(element: Extract<LabelElement, { type: 'text' }>, text: string, size: number): number {
    if (measurer === undefined)
      measurer = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!measurer || !text) return 0;
    const font = `${element.fontWeight} ${size * pxPerMm}px ${element.fontFamily}`;
    const key = `${font}\u0000${text}`;
    const cached = lineWidths.get(key);
    if (cached !== undefined) return cached;
    if (lineWidths.size > 2000) lineWidths.clear();
    measurer.font = font;
    const width = Math.max(...text.split('\n').map((line) => measurer!.measureText(line).width));
    lineWidths.set(key, width);
    return width;
  }
  /** The runs the canvas shows: the selected record's values merged in, each keeping its run's style. */
  function displayRuns(element: TextElement): TextRun[] {
    if (!currentRecord || !element.text.includes('{{')) return elementRuns(element);
    try {
      const merged = mergeText(element, { record: currentRecord, locale: globalThis.navigator?.language });
      return elementRuns({ ...element, ...merged });
    } catch {
      return elementRuns(element);
    }
  }
  /** Widest line of styled runs in pixels, each run measured in its own face and size. */
  function runsWidth(element: TextElement, runs: TextRun[]): number {
    if (measurer === undefined)
      measurer = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
    if (!measurer) return 0;
    let widest = 0;
    for (const line of runLines(element, runs)) {
      let width = 0;
      for (const run of line) {
        const style = resolveRun(element, run);
        measurer.font = `${style.fontStyle === 'italic' ? 'italic ' : ''}${style.fontWeight} ${style.fontSize * pxPerMm}px ${style.fontFamily}`;
        width += measurer.measureText(run.text).width + style.letterSpacing * pxPerMm * [...run.text].length;
      }
      widest = Math.max(widest, width);
    }
    return widest;
  }
  /** Shrink-to-fit scales every run alike, as the SDK does: the factor for the largest run. */
  /**
   * The body of styled text has no size of its own: with a line height in proportion, each line
   * is then as tall as its largest run, as the printer lays it out, and never the box's size. Nor
   * an underline: one on the body would run under every run, whatever the run says.
   */
  const RUNS_BODY = ';font-size:0;text-decoration:none';
  /** `generation` changes when an embedded face finishes loading, so the fit is measured again. */
  function runsFit(element: TextElement, runs: TextRun[], generation = 0): number {
    void generation;
    if (element.overflow !== 'shrink-to-fit') return 1;
    const widest = runsWidth(element, runs);
    const tallest = Math.max(...runs.map((run) => resolveRun(element, run).fontSize));
    return Math.min(1, widest ? (element.transform.width * pxPerMm) / widest : 1, element.transform.height / tallest);
  }
  /** Each run's own settings as CSS, at the fitted scale. */
  function runStyle(element: TextElement, run: TextRun, fit: number): string {
    const style = resolveRun(element, run);
    return `font-family:${fontStack(style.fontFamily)};font-weight:${style.fontWeight};font-size:${style.fontSize * fit * pxPerMm}px;letter-spacing:${style.letterSpacing * fit * pxPerMm}px;font-style:${style.fontStyle};text-decoration:${style.underline ? 'underline' : 'none'}${style.color ? `;color:${style.color}` : ''}`;
  }
  /** Mirrors the SDK's shrink-to-fit: one linear scale down to whichever of the box's width or height binds first. */
  function fittedFontSize(element: Extract<LabelElement, { type: 'text' }>, text: string): number {
    const widest = lineWidth(element, text, element.fontSize);
    return (
      element.fontSize *
      Math.min(
        1,
        widest ? (element.transform.width * pxPerMm) / widest : 1,
        element.transform.height / element.fontSize,
      )
    );
  }
  /** Vertical placement lives on the box; the line itself is a block so an over-long line clips from its trailing edge, the way the printer truncates it. */
  const textBoxStyle = (element: Extract<LabelElement, { type: 'text' }>): string =>
    `display:flex;align-items:${verticalPlacement[element.verticalAlign] ?? 'center'};overflow:${element.overflow === 'auto-height' ? 'visible' : 'hidden'}`;
  /** The SDK owns the printed layout, so the canvas honours the same overflow rules instead of always wrapping and clipping. */
  function textStyle(element: Extract<LabelElement, { type: 'text' }>, _generation = 0): string {
    const text = merged(element.text);
    const wraps = element.overflow === 'word-wrap' || element.overflow === 'auto-height';
    const styled = element.runs?.length ? displayRuns(element) : undefined;
    const fit = styled ? runsFit(element, styled) : 1;
    const size = styled
      ? element.fontSize * fit
      : element.overflow === 'shrink-to-fit'
        ? fittedFontSize(element, text)
        : element.fontSize;
    const width = styled ? runsWidth(element, styled) * fit : lineWidth(element, text, size);
    // The printer truncates a long line from its tail, so an overflowing line is pinned to the start rather than centred.
    const align = !wraps && width > element.transform.width * pxPerMm ? 'left' : element.horizontalAlign;
    return `font-family:${fontStack(element.fontFamily)};font-weight:${element.fontWeight};font-size:${size * pxPerMm}px;letter-spacing:${(element.letterSpacing ?? 0) * pxPerMm}px;line-height:${element.lineHeight ?? 1.2};text-align:${align};white-space:${wraps ? 'pre-wrap' : 'pre'};overflow-wrap:${wraps ? 'anywhere' : 'normal'}${element.color ? `;color:${element.color}` : ''}${element.fontStyle === 'italic' ? ';font-style:italic' : ''}${element.underline ? ';text-decoration:underline' : ''}`;
  }
  const registeredFonts = new Set<string>();
  /** An embedded face is only a byte array until it is registered, so the canvas would otherwise preview every label in the fallback font. */
  async function registerFonts(fonts: FontResource[]) {
    if (typeof FontFace !== 'function' || typeof document === 'undefined') return;
    for (const font of fonts) {
      if (registeredFonts.has(font.id)) continue;
      registeredFonts.add(font.id);
      try {
        const face = new FontFace(font.family, `url(data:${font.mimeType};base64,${font.data})`, {
          weight: String(font.weight),
          style: font.style,
        });
        document.fonts.add(await face.load());
        fontGeneration += 1;
        lineWidths.clear();
      } catch {
        registeredFonts.delete(font.id);
      }
    }
  }
  let fontGeneration = $state(0);
  $effect(() => {
    const fonts = editor.document.fonts;
    untrack(() => registerFonts(fonts)).catch(() => {});
  });
  const selectionBounds = $derived(
    rootSelectionBounds(
      displayDocument,
      displayDocument.elements
        .filter((item) => editor.selection.has(item.id) && !isEffectivelyLocked(displayDocument, item))
        .map((item) => item.id),
    ),
  );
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
  const rotateSelection = $derived(
    editor.selectedElements.some((item) => item.type !== 'group' && !isEffectivelyLocked(editor.document, item)),
  );
  const rollSettings = $derived(continuousSettings(editor.document));
  // The SDK preview depends on the document, printer and SDK only; selection, pan and zoom must not re-run it.
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let previewInputs: [LabelDocument, string | undefined, PrinterSdk | undefined] | undefined;
  $effect(() => {
    const document = editor.document;
    const printerId = printer?.id;
    const currentSdk = sdk;
    untrack(() => schedulePreview(document, printerId, currentSdk));
  });
  function schedulePreview(document: LabelDocument, printerId: string | undefined, currentSdk: PrinterSdk | undefined) {
    if (
      previewInputs &&
      previewInputs[0] === document &&
      previewInputs[1] === printerId &&
      previewInputs[2] === currentSdk
    )
      return;
    previewInputs = [document, printerId, currentSdk];
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      previewTimer = undefined;
      void preparePreview();
    }, 120);
  }
  onDestroy(() => {
    if (previewTimer) clearTimeout(previewTimer);
    interactions.dispose();
  });
  const displayHeight = $derived(previewDocument?.media.height ?? editor.document.media.height);
  const mediaSafeArea = $derived(
    safeAreaForResizedMedia(editor.document.media, editor.document.media.width, displayHeight),
  );
  /** Ruler ticks follow the pan and zoom so the scale stays honest; the label origin is where the media's top-left lands on screen. */
  const rulerOrigin = $derived(
    labelToScreen({ x: 0, y: 0 }, editor.view, { width: editor.document.media.width, height: displayHeight }),
  );
  const horizontalTicks = $derived(
    rulerTicks(editor.view.zoom, rulerOrigin.x - RULER_SIZE, Math.max(0, editor.view.viewport.width - RULER_SIZE)),
  );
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
  function startTextEdit(element: LabelElement) {
    if (element.type !== 'text') return;
    editingText = element.id;
    editor.select([element.id]);
  }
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
  /** Double-click edits a text element that is already selectable on its own; inside a group it first selects the child. */
  function activateElement(event: MouseEvent, element: LabelElement) {
    if (element.type === 'text' && (!element.groupId || editor.selection.has(element.id))) {
      event.stopPropagation();
      startTextEdit(element);
    } else enterElement(event, element);
  }
  /** Screen anchors for the informational chrome, which is not scaled with the label. */
  const chromeAt = $derived((point: { x: number; y: number }) =>
    labelToScreen(point, editor.view, { width: editor.document.media.width, height: displayHeight }),
  );
  const verticalTicks = $derived(
    rulerTicks(editor.view.zoom, rulerOrigin.y - RULER_SIZE, Math.max(0, editor.view.viewport.height - RULER_SIZE)),
  );
  async function preparePreview() {
    const generation = ++previewGeneration;
    if (!sdk) {
      previewDocument = undefined;
      previewError = '';
      previewWarning = '';
      return;
    }
    try {
      const continuous = printer?.continuousMedia;
      const prepared = await prepareDocumentForOutput(
        editor.document,
        {
          materializer,
          measurer: sdk.measure ? (sdk as import('../../output/continuous-media.js').DocumentMeasurer) : undefined,
        },
        {
          limits: printer
            ? {
                minimumLengthMm: continuous?.minimumLengthMm ?? printer.media.minHeight,
                maximumLengthMm: continuous?.maximumLengthMm ?? printer.media.maxHeight,
                source: 'printer',
                printerModel: printer.id,
              }
            : undefined,
        },
      );
      if (generation === previewGeneration) {
        previewDocument = prepared.document;
        previewError = '';
        const warnings = prepared.warnings.filter((item) => item.severity === 'warning').map((item) => item.message);
        if (
          rollSettings.lengthMode === 'fixed' &&
          prepared.contentBounds &&
          prepared.contentBounds.y + prepared.contentBounds.height > prepared.resolvedLengthMm &&
          !warnings.some((item) => item.includes('fixed cut line'))
        )
          warnings.push('Visible content extends past the fixed cut line.');
        previewWarning = warnings.join(' ');
      }
    } catch (error) {
      if (generation === previewGeneration) {
        previewDocument = undefined;
        previewWarning = '';
        previewError = error instanceof Error ? error.message : String(error);
        console.error('Label preview failed', error);
      }
    }
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions, a11y_no_noninteractive_tabindex -->
<div
  bind:this={viewportElement}
  class="viewport"
  class:thermal-mode={previewMode === 'thermal'}
  class:with-rulers={editor.view.showRulers}
  class:armed={!!editor.tool}
  onclick={clearSelection}
  onwheel={wheel}
  onpointerdown={gestureStart}
  onpointermove={moveDrag}
  onpointerleave={() => (editor.pointer = undefined)}
  onpointerup={gestureEnd}
  onpointercancel={cancelInteraction}
  onkeydown={canvasKeydown}
  tabindex="0"
  role="application"
  aria-label="Label canvas"
>
  {#if editor.view.showRulers}
    <div
      class="ruler horizontal"
      aria-hidden="true"
      title="Drag onto the label to add a horizontal guide"
      onpointerdown={(event) => startGuide(event, 'y')}
      onpointermove={moveGuide}
      onpointerup={endGuide}
      onpointercancel={endGuide}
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
      onpointerdown={(event) => startGuide(event, 'x')}
      onpointermove={moveGuide}
      onpointerup={endGuide}
      onpointercancel={endGuide}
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
    <!-- Painted before the label so it sits behind it without a negative z-index. -->
    {#if editor.document.media.shape === 'continuous'}<div
        class="roll-continuation"
        style={`top:${displayHeight * pxPerMm}px;width:${editor.document.media.width * pxPerMm}px`}
        aria-hidden="true"
      >
        <span>continuous roll</span>
      </div>{/if}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      bind:this={mediaElement}
      class:drop-target={!!assetDrag.current}
      ondragover={assetDragOver}
      ondrop={assetDrop}
      class:grid={editor.view.showGrid}
      class:continuous={editor.document.media.shape === 'continuous'}
      class:round={editor.document.media.shape === 'round'}
      class:has-bleed={(editor.document.media.bleedMm ?? 0) > 0}
      class="media"
      style={`width:${editor.document.media.width * pxPerMm}px;height:${displayHeight * pxPerMm}px;--grid:${editor.view.gridSize * pxPerMm}px;--bleed-size:${(editor.document.media.bleedMm ?? 0) * pxPerMm}px`}
      style:background={editor.document.media.background ?? editor.document.media.paperColor}
    >
      {#if (editor.document.media.bleedMm ?? 0) > 0}<div
          class="bleed-boundary"
          style={`inset:-${(editor.document.media.bleedMm ?? 0) * pxPerMm}px`}
          aria-label={`Bleed ${editor.document.media.bleedMm} mm`}
        ></div>{/if}
      {#if editor.document.media.showCutLine}<div class="trim-boundary" aria-label="Trim line"></div>{/if}
      <div
        class="safe-area-boundary"
        style={`left:${mediaSafeArea.x * pxPerMm}px;top:${mediaSafeArea.y * pxPerMm}px;width:${mediaSafeArea.width * pxPerMm}px;height:${mediaSafeArea.height * pxPerMm}px`}
        aria-label="Safe area"
      ></div>
      {#if editor.document.media.shape === 'continuous'}<div
          class="safe-margin leading"
          style={`height:${rollSettings.leadingMarginMm * pxPerMm}px`}
        ></div>
        <div class="safe-margin trailing" style={`height:${rollSettings.trailingMarginMm * pxPerMm}px`}></div>
        <div class="cut-line"><span class="visually-hidden">Cut at {displayHeight.toFixed(2)} mm</span></div>{/if}
      {#if previewMode === 'thermal' && sdk && previewDocument}<ThermalPreview
          {sdk}
          document={previewDocument}
          zoom={editor.view.zoom}
        />{/if}
      {#if previewMode === 'thermal' && !sdk}<div class="thermal-empty">
          Select a printer to load its thermal preview.
        </div>{/if}
      <div class="elements">
        {#each sortedElements as element, rank (element.id)}
          {#if element.type !== 'group' && isEffectivelyVisible(displayDocument, element)}
            <button
              type="button"
              class:selected={editor.selection.has(element.id)}
              class:locked={isEffectivelyLocked(displayDocument, element)}
              class:exact={previewMode === 'thermal' && !!sdk}
              class="element {element.type}"
              data-id={element.id}
              data-group-id={element.groupId}
              style={styleFor(
                element,
                elementRootOffset(displayDocument, element),
                movesWithDrag(element) ? dragPreviewDelta : undefined,
                rank,
              )}
              onpointerdown={(event) => startDrag(event, element)}
              onpointermove={moveDrag}
              onpointerup={finishDrag}
              onclick={(event) => clickElement(event, element)}
              ondblclick={(event) => activateElement(event, element)}
              aria-label={element.name}
            >
              {#if element.type === 'text' && !textPathFor(element)}<span
                  style={textBoxStyle(element)}
                  style:visibility={editingText === element.id ? 'hidden' : undefined}
                  ><span
                    class="text-body"
                    style={textStyle(element, fontGeneration) + (element.runs?.length ? RUNS_BODY : '')}
                    >{#if element.runs?.length}{@const runs = displayRuns(element)}{@const fit = runsFit(
                        element,
                        runs,
                        fontGeneration,
                      )}{#each runs as run, index (index)}<span style={runStyle(element, run, fit)}>{run.text}</span
                        >{/each}{:else}{merged(element.text)}{/if}</span
                  ></span
                >
              {:else if element.type === 'barcode'}<span class="placeholder" style:color={element.color}
                  >▥ {merged(element.value)}</span
                >
              {:else if element.type === 'qr'}<span class="placeholder" style:color={element.color}>▦</span>
              {:else if element.type === 'rectangle'}<span class="shape-preview rectangle-preview"></span>
              {:else if element.type === 'ellipse'}<span class="shape-preview ellipse-preview"></span>
              {:else if element.type === 'triangle' || element.type === 'polygon' || element.type === 'star'}
                <span class="shape-preview {element.type}-preview"></span><svg
                  class="shape-outline"
                  viewBox="0 0 1 1"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  ><path
                    d={shapePathData(element)}
                    fill={element.filled ? (element.fillColor ?? 'black') : 'none'}
                    stroke={element.strokeColor ?? 'black'}
                    stroke-width={element.strokeWidth / Math.max(element.transform.width, element.transform.height)}
                    stroke-linecap={element.strokeCap ?? 'butt'}
                    stroke-linejoin={element.strokeJoin ?? 'miter'}
                  /></svg
                >
              {:else if element.type === 'line'}<span class="shape-preview line-preview"></span>
              {:else if element.type === 'path'}<svg class="path-preview" viewBox="0 0 1 1" preserveAspectRatio="none"
                  ><defs
                    >{#if element.fillGradient}<linearGradient
                        id={`gradient-${element.id}`}
                        x1="0"
                        y1="0"
                        x2="1"
                        y2="0"
                        gradientTransform={`rotate(${element.fillGradient.angle} .5 .5)`}
                        >{#each element.fillGradient.stops as stop}<stop
                            offset={stop.offset}
                            stop-color={stop.color}
                            stop-opacity={stop.opacity ?? 1}
                          />{/each}</linearGradient
                      >{/if}</defs
                  >{#if element.generator?.kind === 'box3d' && element.generator.faceFills?.length}{#each pathSubpaths(element.commands) as face, faceIndex}<path
                        d={pathDCommands(face)}
                        fill={element.generator.faceFills[faceIndex] ?? 'none'}
                        stroke="none"
                      />{/each}{/if}<path
                    d={pathD(element)}
                    fill={element.generator?.kind === 'box3d' && element.generator.faceFills?.length
                      ? 'none'
                      : element.filled
                        ? element.fillGradient
                          ? `url(#gradient-${element.id})`
                          : (element.fillColor ?? 'black')
                        : 'none'}
                    fill-rule={element.fillRule ?? 'nonzero'}
                    stroke={element.strokeColor ?? 'black'}
                    stroke-width={element.strokeWidth / Math.max(element.transform.width, element.transform.height)}
                    stroke-linecap={element.strokeCap ?? 'butt'}
                    stroke-linejoin={element.strokeJoin ?? 'miter'}
                    ondblclick={(event) => insertPathNodeAt(event, element)}
                  /></svg
                >
              {:else if element.type === 'image' || element.type === 'svg'}
                {@const resource = resourcesById.get(element.resourceId)}
                {#if resource}<img
                    class="asset"
                    style={`object-fit:${element.type === 'image' && element.fit === 'stretch' ? 'fill' : element.type === 'image' && element.fit === 'cover' ? 'cover' : 'contain'};filter:${element.type === 'image' && element.invert ? 'invert(1)' : 'none'}`}
                    alt={element.name}
                    src={resourceUrl(resource)}
                  />{:else}<span class="placeholder">Missing asset</span>{/if}
              {:else}<span class="placeholder">{element.type}</span>{/if}
            </button>
          {/if}
        {/each}
      </div>
      <svg class="text-path-layer" viewBox={`0 0 ${editor.document.media.width} ${displayHeight}`} aria-hidden="true">
        <defs
          >{#each sortedElements as pathOwner (pathOwner.id)}{#if pathOwner.type === 'text'}{@const path =
                textPathFor(pathOwner)}{#if path}<path
                  id={`canvas-text-path-${path.id}`}
                  d={rootPathD(path)}
                  fill="none"
                  transform={`rotate(${path.transform.rotation} ${elementRootBounds(displayDocument, path).x + elementRootBounds(displayDocument, path).width / 2} ${elementRootBounds(displayDocument, path).y + elementRootBounds(displayDocument, path).height / 2})`}
                />{/if}{/if}{/each}</defs
        >
        {#each sortedElements as pathOwner (pathOwner.id)}{#if pathOwner.type === 'text' && isEffectivelyVisible(displayDocument, pathOwner)}{@const path =
              textPathFor(pathOwner)}{#if path}<text
                font-family={fontStack(pathOwner.fontFamily)}
                font-size={pathOwner.fontSize}
                font-weight={pathOwner.fontWeight}
                letter-spacing={pathOwner.letterSpacing ?? 0}
                fill={pathOwner.color ?? 'black'}
                font-style={pathOwner.fontStyle ?? 'normal'}
                text-decoration={pathOwner.underline ? 'underline' : undefined}
                opacity={pathOwner.opacity ?? 1}
                ><textPath href={`#canvas-text-path-${path.id}`} startOffset={`${pathOwner.textPathOffset ?? 0}%`}
                  >{merged(pathOwner.text)}</textPath
                ></text
              >{/if}{/if}{/each}
      </svg>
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
              onpointerup={finishDrag}
              ondblclick={enterUnderPointer}
            ></div>{/if}{#if activeLine}<i
              class="handle line-endpoint line-start"
              role="presentation"
              title="Drag to edit the line start"
              onpointerdown={(event) => startLineEndpoint(event, 'start')}
              onpointerup={finishDrag}
            ></i><i
              class="handle line-endpoint line-end"
              role="presentation"
              title="Drag to edit the line end"
              onpointerdown={(event) => startLineEndpoint(event, 'end')}
              onpointerup={finishDrag}
            ></i>{:else}{#each resizeHandles as handle}<i
                class="handle resize {handle}"
                role="presentation"
                title={`Resize ${handle}; Shift toggles aspect ratio`}
                onpointerdown={(event) => startResize(event, handle)}
                onpointermove={moveDrag}
                onpointerup={finishDrag}
              ></i>{/each}{/if}{#if rotateSelection && !activeLine}<i
              class="handle rotate"
              role="presentation"
              title="Rotate; hold Shift for 15° increments"
              onpointerdown={startRotate}
              onpointerup={finishDrag}>↻</i
            >{/if}
        </div>{/if}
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
    </div>
  </div>
  <div class="chrome" aria-live="polite">
    {#if activePath}<div
        bind:this={pathEditorElement}
        class="path-editor"
        class:node-active={editor.tool === 'nodes'}
        style={pathEditorStyle(activePath)}
        role="group"
        aria-label="Path nodes"
        onpointerdown={beginNodeMarquee}
        onpointermove={moveNodeMarquee}
        onpointerup={finishNodeMarquee}
        onpointercancel={() => (nodeMarquee = undefined)}
      >
        <svg viewBox="0 0 1 1" preserveAspectRatio="none">
          {#if editor.tool === 'nodes'}{#if editor.toolDefaults.showNodeHandles}{#each pathHandles(activePath) as handle (handle.key)}<line
                  class="path-handle"
                  x1={handle.x1}
                  y1={handle.y1}
                  x2={handle.x2}
                  y2={handle.y2}
                /><circle
                  class="path-handle-point control-handle"
                  cx={handle.x2}
                  cy={handle.y2}
                  r={nodeRadius(activePath, 5)}
                  role="button"
                  tabindex="0"
                  aria-label={`Control handle ${handle.key}`}
                  onpointerdown={(event) => beginPathHandle(event, handle)}
                  onpointermove={movePathHandle}
                  onpointerup={finishPathHandle}
                  onpointercancel={finishPathHandle}
                />{/each}{/if}
            {#each pathNodes(activePath) as node (node.key)}<circle
                class:control={node.control}
                class:anchor={!node.control}
                class:selected={selectedNodeKeys.has(node.key)}
                cx={node.x}
                cy={node.y}
                r={nodeRadius(activePath, node.control ? 5 : 7)}
                role="button"
                tabindex="0"
                aria-label={`${node.control ? 'Control' : 'Anchor'} point ${node.key}`}
                onpointerdown={(event) => beginPathNode(event, node)}
                onpointermove={movePathNode}
                onpointerup={finishPathNode}
                onpointercancel={finishPathNode}
                onclick={(event) => event.stopPropagation()}
              />{/each}{/if}
          {#if editor.tool === 'box3d' && activePath.generator?.kind === 'box3d'}
            <line
              class="box-guide"
              x1="0.2"
              y1="0.25"
              x2={activePath.generator.vanishingX}
              y2={activePath.generator.vanishingY}
            />
            <line
              class="box-guide"
              x1="0.8"
              y1="0.25"
              x2={activePath.generator.vanishingX}
              y2={activePath.generator.vanishingY}
            />
            {#if activePath.generator.perspective === 'two-point'}<line
                class="box-guide secondary"
                x1="0.2"
                y1="0.25"
                x2={activePath.generator.secondVanishingX}
                y2={activePath.generator.secondVanishingY}
              /><line
                class="box-guide secondary"
                x1="0.2"
                y1="0.75"
                x2={activePath.generator.secondVanishingX}
                y2={activePath.generator.secondVanishingY}
              />{/if}
          {/if}
          {#if activePath.generator?.kind === 'box3d'}
            <circle
              class="box-handle"
              cx={activePath.generator.vanishingX}
              cy={activePath.generator.vanishingY}
              r="0.035"
              role="button"
              tabindex="0"
              aria-label="Primary vanishing point"
              onpointerdown={(event) => beginBoxHandle(event, 'primary')}
              onpointermove={moveBoxHandle}
              onpointerup={finishBoxHandle}
              onpointercancel={finishBoxHandle}
            />
            {#if activePath.generator.perspective === 'two-point'}<circle
                class="box-handle secondary"
                cx={activePath.generator.secondVanishingX}
                cy={activePath.generator.secondVanishingY}
                r="0.035"
                role="button"
                tabindex="0"
                aria-label="Secondary vanishing point"
                onpointerdown={(event) => beginBoxHandle(event, 'secondary')}
                onpointermove={moveBoxHandle}
                onpointerup={finishBoxHandle}
                onpointercancel={finishBoxHandle}
              />{/if}
          {/if}
        </svg>
        {#if nodeMarquee}<span
            class="node-marquee"
            style={`left:${Math.min(nodeMarquee.start.x, nodeMarquee.current.x) - (pathEditorElement?.getBoundingClientRect().left ?? 0)}px;top:${Math.min(nodeMarquee.start.y, nodeMarquee.current.y) - (pathEditorElement?.getBoundingClientRect().top ?? 0)}px;width:${Math.abs(nodeMarquee.current.x - nodeMarquee.start.x)}px;height:${Math.abs(nodeMarquee.current.y - nodeMarquee.start.y)}px`}
          ></span>{/if}
      </div>{/if}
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
  .viewport.thermal-mode .ruler,
  .viewport.thermal-mode .chrome,
  .viewport.thermal-mode .selection-box,
  .viewport.thermal-mode .elements,
  .viewport.thermal-mode .text-path-layer,
  .viewport.thermal-mode .safe-area-boundary,
  .viewport.thermal-mode .bleed-boundary,
  .viewport.thermal-mode .trim-boundary,
  .viewport.thermal-mode .safe-margin,
  .viewport.thermal-mode .cut-line,
  .viewport.thermal-mode .roll-continuation {
    display: none;
  }
  .thermal-empty {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 1rem;
    color: var(--mble-text-muted);
    text-align: center;
    pointer-events: none;
  }
  .pan {
    position: absolute;
    left: 50%;
    top: 50%;
    transform-origin: center;
  }
  .media {
    position: relative;
    isolation: isolate;
    border-radius: 0;
    background: var(--mble-paper);
    overflow: hidden;
  }
  .media.has-bleed {
    overflow: visible;
    outline: 3px dashed var(--mble-warning);
    outline-offset: var(--bleed-size);
    box-shadow: 0 0 0 var(--bleed-size) color-mix(in srgb, var(--mble-warning) 28%, transparent);
  }
  .media.grid {
    background-image:
      linear-gradient(var(--grid-line) 1px, transparent 1px),
      linear-gradient(90deg, var(--grid-line) 1px, transparent 1px);
    --grid-line: color-mix(in srgb, var(--mble-guide) 14%, transparent);
    background-size: var(--grid) var(--grid);
  }
  /* Elements stack among themselves only; the wrapper lets pointer events reach the label behind them. */
  .elements {
    position: absolute;
    inset: 0;
    z-index: 1;
    isolation: isolate;
    pointer-events: none;
  }
  .element {
    position: absolute;
    pointer-events: auto;
    margin: 0;
    padding: 0;
    overflow: visible;
    border: 1px dashed transparent;
    border-radius: 0;
    background: transparent;
    color: var(--mble-ink);
    transform-origin: center;
    cursor: move;
  }
  .element:hover {
    background: transparent;
  }
  .element:not(.selected):hover {
    border-color: var(--mble-border-strong);
  }
  .element.selected {
    border-color: transparent;
    outline: 0;
  }
  .element.locked {
    cursor: not-allowed;
  }
  .element span {
    display: flex;
    width: 100%;
    height: 100%;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .element span.text-body {
    display: block;
    width: 100%;
    min-width: 0;
    height: auto;
    /* A font's strokes can extend past its line height. Only the outer text box should clip them. */
    overflow: visible;
    color: var(--mble-ink);
    position: relative;
    z-index: 1;
  }
  .element span.shape-preview {
    box-sizing: border-box;
    display: block;
    border-width: var(--mb-stroke-width, 1px);
    border-style: var(--mb-stroke-style, solid);
    border-color: var(--mb-stroke, var(--mble-ink));
    background: var(--mb-fill, transparent);
  }
  .rectangle-preview {
    border-radius: var(--mb-radius, 0);
  }
  .ellipse-preview {
    border-radius: 50%;
  }
  .triangle-preview {
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
  }
  .polygon-preview,
  .star-preview {
    clip-path: var(--mb-polygon);
  }
  .element span.triangle-preview,
  .element span.polygon-preview,
  .element span.star-preview {
    border: 0;
  }
  .shape-outline {
    position: absolute;
    inset: 0;
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
  }
  .element span.line-preview {
    height: var(--mb-stroke-width, 1px);
    margin-top: calc(50% - var(--mb-stroke-width, 1px) / 2);
    border: 0;
  }
  .path-preview {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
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
  .text-path-layer {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
    pointer-events: none;
    z-index: 1;
  }
  .bleed-boundary,
  .trim-boundary,
  .safe-area-boundary {
    position: absolute;
    pointer-events: none;
    z-index: calc(var(--mble-z-canvas-chrome) - 1);
  }
  .bleed-boundary {
    border: 2px dashed var(--mble-warning);
    opacity: 0.9;
    background: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--mble-warning) 20%, transparent) 0 5px,
      color-mix(in srgb, var(--mble-warning) 5%, transparent) 5px 10px
    );
  }
  .trim-boundary {
    inset: 0;
    border: 1px solid var(--mble-warning);
  }
  .safe-area-boundary {
    border: 1px dashed var(--mble-guide);
    opacity: 0.75;
  }
  .selection-box {
    position: absolute;
    box-sizing: border-box;
    border: 1px solid color-mix(in srgb, var(--mble-primary) 72%, transparent);
    outline: 0;
    pointer-events: none;
    z-index: var(--mble-z-canvas-chrome);
  }
  .marquee {
    position: absolute;
    box-sizing: border-box;
    border: 1px solid var(--mble-primary);
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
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
  .rectangle,
  .ellipse,
  .triangle {
    border: 1px solid var(--mble-ink);
  }
  .rectangle {
    border-radius: 0;
  }
  .ellipse {
    border-radius: 50%;
  }
  .triangle {
    clip-path: polygon(50% 0, 100% 100%, 0 100%);
    background: var(--mble-ink);
  }
  .line {
    background: var(--mble-ink);
  }
  .placeholder {
    font-size: var(--mble-text-micro);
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
  .ruler.horizontal {
    cursor: row-resize;
  }
  .ruler.vertical {
    cursor: col-resize;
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
  /* With the exact printer raster on the label, the browser's own rendering stays hidden even when selected: the selection box marks the element and the inline editor takes over for text edits. */
  .element.exact span,
  .element.exact .asset {
    visibility: hidden;
  }
  .asset {
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .media.drop-target {
    outline: 2px dashed var(--mble-primary);
    outline-offset: 2px;
  }
  .media.round {
    border-radius: 50%;
  }
  .media.continuous {
    border-radius: 3px 3px 0 0;
  }
  .safe-margin {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 2;
    pointer-events: none;
    background: repeating-linear-gradient(
      135deg,
      color-mix(in srgb, var(--mble-guide) 7%, transparent) 0 4px,
      color-mix(in srgb, var(--mble-guide) 16%, transparent) 4px 5px
    );
  }
  .safe-margin.leading {
    top: 0;
    border-bottom: 1px dotted var(--mble-guide);
  }
  .safe-margin.trailing {
    bottom: 0;
    border-top: 1px dotted var(--mble-guide);
  }
  .cut-line {
    position: absolute;
    left: 0;
    right: 0;
    bottom: -1px;
    z-index: var(--mble-z-canvas-chrome);
    border-bottom: 2px dashed var(--mble-danger);
    pointer-events: none;
  }
  .roll-continuation {
    position: absolute;
    left: 0;
    height: 56px;
    border: 1px solid var(--mble-border-strong);
    border-top: 0;
    background:
      linear-gradient(
        color-mix(in srgb, var(--mble-paper) 80%, transparent),
        color-mix(in srgb, var(--mble-paper) 25%, transparent)
      ),
      repeating-linear-gradient(90deg, transparent 0 8px, color-mix(in srgb, var(--mble-ink) 9%, transparent) 8px 9px);
    box-sizing: border-box;
    box-shadow: var(--mble-shadow);
    color: var(--mble-text-muted);
    text-align: center;
    font-size: var(--mble-text-micro);
    pointer-events: none;
  }
  .roll-continuation span {
    display: block;
    margin-top: 30px;
    opacity: 0.65;
  }
  .chrome {
    position: absolute;
    inset: 0;
    z-index: calc(var(--mble-z-canvas-chrome) + 1);
    pointer-events: none;
    font-size: var(--mble-text-micro);
  }
  .path-editor {
    position: absolute;
    transform-origin: center;
    pointer-events: none;
    z-index: calc(var(--mble-z-canvas-chrome) + 2);
  }
  .path-editor.node-active {
    pointer-events: auto;
  }
  .node-marquee {
    position: absolute;
    border: 1px dashed var(--mble-primary);
    background: color-mix(in srgb, var(--mble-primary) 12%, transparent);
    pointer-events: none;
  }
  .path-editor svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  .path-handle {
    stroke: var(--mble-accent);
    stroke-width: 0.006;
    stroke-dasharray: 0.015 0.01;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
  }
  .path-handle-point {
    fill: var(--mble-accent);
    stroke: var(--mble-paper);
    stroke-width: 0.01;
    cursor: grab;
    pointer-events: auto;
  }
  .box-guide {
    stroke: var(--mble-warning);
    stroke-width: 0.004;
    stroke-dasharray: 0.02 0.015;
    vector-effect: non-scaling-stroke;
    pointer-events: none;
    opacity: 0.75;
  }
  .box-guide.secondary {
    stroke: var(--mble-accent);
  }
  .path-editor circle {
    fill: var(--mble-paper);
    stroke: var(--mble-primary);
    stroke-width: 0.008;
    vector-effect: non-scaling-stroke;
    pointer-events: auto;
    cursor: grab;
  }
  .path-editor circle.anchor {
    fill: var(--mble-primary);
    stroke: var(--mble-paper);
    stroke-width: 0.012;
  }
  .path-editor circle.control {
    fill: color-mix(in srgb, var(--mble-primary) 25%, var(--mble-paper));
  }
  .path-editor circle.selected {
    fill: var(--mble-primary);
    stroke: var(--mble-paper);
    stroke-width: 0.008;
  }
  .path-editor circle.box-handle {
    fill: var(--mble-warning);
    stroke: var(--mble-paper);
    stroke-width: 0.01;
    cursor: grab;
  }
  .path-editor circle.box-handle.secondary {
    fill: var(--mble-accent);
  }
  .path-editor circle:active {
    cursor: grabbing;
  }
  .viewport.armed {
    cursor: crosshair;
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
