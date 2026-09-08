// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Command } from './commands.js';
import { selectionTransformCommand } from './selection-operations.js';
import {
  guidesEqual,
  mediaBounds,
  snapModeForModifiers,
  snapTargets,
  snapWithTargets,
  type SnapTargets,
} from './snapping.js';
import { elementRootBounds } from './zones.js';
import { screenToLabel } from './view.js';
import { insertElement } from './insert.js';
import { GestureTracker } from './gestures.js';
import {
  pointerDelta,
  pointerRotation,
  resizedBounds,
  drawnEllipsePlacement,
  drawnLinePlacement,
  drawnPathPlacement,
  drawnRadialPlacement,
  drawnPlacement,
  type ResizeHandle,
} from './canvas-geometry.js';
import type { Bounds, LabelDocument, LabelElement, Point } from './model.js';
import type { EditorStore } from './store.svelte.js';

export type CanvasPointer = Pick<
  PointerEvent,
  'pointerId' | 'clientX' | 'clientY' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'
>;
type DragBase = { at: Point; current: Point; ids: string[] };
export type CanvasDrag =
  | (DragBase & { kind: 'move'; targets?: SnapTargets })
  | (DragBase & { kind: 'resize'; bounds: Bounds; handle: ResizeHandle })
  | (DragBase & { kind: 'rotate'; element: LabelElement });
export type CanvasMarquee = { kind: 'marquee'; at: Point; current: Point };

const CLICK_TOLERANCE_PX = 4;

export function createCanvasInteractions(options: {
  readonly editor: EditorStore;
  readonly displayHeight: number;
  viewportPoint(event: CanvasPointer): Point;
  mediaOrigin(): Point | undefined;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
}) {
  type Interaction = CanvasDrag | CanvasMarquee | { kind: 'draw'; at: Point; current: Point };
  let interaction = $state.raw<Interaction | undefined>();
  const drag = $derived(interaction && interaction.kind !== 'draw' ? interaction : undefined);
  const draw = $derived(interaction?.kind === 'draw' ? interaction : undefined);
  const marquee = $derived(interaction?.kind === 'marquee' ? interaction : undefined);
  let drewJustNow = false;
  let dragPreviewDelta = $state.raw<Point>({ x: 0, y: 0 });
  let dragPreview = $state.raw<LabelDocument | undefined>();
  let pendingMove: CanvasPointer | undefined;
  let moveFrame: number | undefined;
  const gestures = new GestureTracker();
  const requestFrame = options.requestFrame ?? ((callback: FrameRequestCallback) => requestAnimationFrame(callback));
  const cancelFrame = options.cancelFrame ?? ((id: number) => cancelAnimationFrame(id));
  const dragDelta = (event: CanvasPointer) =>
    pointerDelta(drag!.at, { x: event.clientX, y: event.clientY }, options.editor.view.zoom);
  function beginMove(event: CanvasPointer, ids: string[]) {
    gestures.start(event.pointerId, { x: event.clientX, y: event.clientY });
    if (gestures.active >= 2) {
      interaction = undefined;
      return;
    }
    dragPreviewDelta = { x: 0, y: 0 };
    const targets = options.editor.view.snapping
      ? snapTargets(
          options.editor.document.elements,
          new Set(ids),
          mediaBounds(options.editor.document),
          { guides: options.editor.view.manualGuides, zones: options.editor.document.media.zones },
          options.editor.document,
        )
      : undefined;
    interaction = {
      kind: 'move',
      at: { x: event.clientX, y: event.clientY },
      current: { x: event.clientX, y: event.clientY },
      ids,
      targets,
    };
  }
  function moveDrag(event: CanvasPointer) {
    trackPointer(event);
    if (draw) {
      interaction = { ...draw, current: options.viewportPoint(event) };
      return;
    }
    if (marquee) {
      interaction = { ...marquee, current: options.viewportPoint(event) };
      return;
    }
    if (drag && gestures.active >= 2) {
      abandonDrag();
    }
    if (!drag) {
      const update = gestures.move(event.pointerId, { x: event.clientX, y: event.clientY });
      if (update)
        options.editor.setView({
          pan: { x: options.editor.view.pan.x + update.panDelta.x, y: options.editor.view.pan.y + update.panDelta.y },
          zoomMode: 'manual',
        });
      if (update && update.zoomFactor !== 1) options.editor.setZoom(options.editor.view.zoom * update.zoomFactor);
      return;
    }
    gestures.move(event.pointerId, { x: event.clientX, y: event.clientY });
    pendingMove = event;
    interaction = { ...drag, current: { x: event.clientX, y: event.clientY } };
    moveFrame ??= requestFrame(applyPendingMove);
  }
  function applyPendingMove() {
    moveFrame = undefined;
    const event = pendingMove;
    pendingMove = undefined;
    if (!event || !drag) return;
    if (drag.kind === 'move') {
      const result = snappedDelta(event);
      dragPreviewDelta = result.delta;
      if (!guidesEqual(result.guides, options.editor.view.guides)) options.editor.setView({ guides: result.guides });
    } else {
      const command = transformCommand(event);
      dragPreview = command ? command.apply(options.editor.document) : undefined;
    }
  }
  function snappedDelta(event: CanvasPointer) {
    const raw = dragDelta(event);
    return drag?.kind === 'move' && drag.targets
      ? snapWithTargets(drag.targets, raw, snapOptions(event))
      : { delta: raw, guides: [] };
  }
  function cancelPendingMove() {
    if (moveFrame !== undefined) cancelFrame(moveFrame);
    moveFrame = undefined;
    pendingMove = undefined;
  }
  /** A second finger turns a single-pointer drag into a pan or pinch gesture. */
  function abandonDrag() {
    cancelPendingMove();
    if (drag?.kind === 'move' && options.editor.view.guides.length) options.editor.setView({ guides: [] });
    interaction = undefined;
    dragPreviewDelta = { x: 0, y: 0 };
    dragPreview = undefined;
  }
  function finishDrag(event: CanvasPointer) {
    gestures.end(event.pointerId);
    if (!drag) return;
    cancelPendingMove();
    if (drag.kind === 'move') {
      if (Math.hypot(event.clientX - drag.at.x, event.clientY - drag.at.y) <= CLICK_TOLERANCE_PX) {
        if (options.editor.view.guides.length) options.editor.setView({ guides: [] });
        interaction = undefined;
        dragPreviewDelta = { x: 0, y: 0 };
        dragPreview = undefined;
        return;
      }
      const snapped = snappedDelta(event);
      if (snapped.delta.x || snapped.delta.y)
        options.editor.execute(selectionTransformCommand({ kind: 'move', ids: drag.ids, delta: snapped.delta }));
      if (options.editor.view.guides.length) options.editor.setView({ guides: [] });
    } else {
      const command = transformCommand(event);
      if (command) options.editor.execute(command);
    }
    interaction = undefined;
    dragPreviewDelta = { x: 0, y: 0 };
    dragPreview = undefined;
  }
  const snapOptions = (event: CanvasPointer) => ({
    grid: options.editor.view.gridSize,
    gridEnabled: options.editor.view.showGrid,
    threshold: 1.25 / options.editor.view.zoom,
    mode: snapModeForModifiers(event),
  });
  /** Resize or rotation command for the current pointer position, shared by the live preview and the final commit. */
  function transformCommand(event: CanvasPointer): Command | undefined {
    if (!drag) return;
    const raw = dragDelta(event);
    if (drag.kind === 'resize' && drag.bounds && drag.handle) {
      const selected = options.editor.document.elements.filter((item) => drag?.ids.includes(item.id));
      const constrained = selected.some((item) => item.constraints?.some((value) => value.kind === 'aspect'));
      const preserve = event.shiftKey ? !constrained : constrained;
      return selectionTransformCommand({
        kind: 'resize',
        ids: drag.ids,
        bounds: resizedBounds(drag.bounds, raw, preserve, drag.handle, event.altKey),
      });
    }
    if (drag.kind === 'rotate') {
      const page = options.mediaOrigin();
      if (!page) return;
      const root = elementRootBounds(options.editor.document, drag.element);
      const center = { x: root.x + root.width / 2, y: root.y + root.height / 2 };
      return selectionTransformCommand({
        kind: 'rotate',
        ids: [drag.element.id],
        degrees: pointerRotation(
          { x: event.clientX, y: event.clientY },
          page,
          center,
          options.editor.view.zoom,
          event.shiftKey,
        ),
      });
    }
    return;
  }
  /** Turns the rubber band into an element. Line, path and ellipse tools require a real draw gesture. */
  function finishDraw() {
    const band = draw;
    const tool = options.editor.tool;
    interaction = undefined;
    if (!band || !tool) return;
    const media = { width: options.editor.document.media.width, height: options.displayHeight };
    const a = screenToLabel(band.at, options.editor.view, media);
    const b = screenToLabel(band.current, options.editor.view, media);
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    if ((tool === 'line' || tool === 'path' || tool === 'ellipse' || tool === 'polygon' || tool === 'star') && distance < 0.5) return;
    const placement =
      tool === 'line'
        ? drawnLinePlacement(a, b)
        : tool === 'ellipse'
          ? drawnEllipsePlacement(a, b)
          : tool === 'path'
            ? drawnPathPlacement(a, b)
            : tool === 'polygon' || tool === 'star'
              ? drawnRadialPlacement(a, b)
          : drawnPlacement(a, b);
    insertElement(options.editor, tool, placement);
    options.editor.setTool(undefined);
    drewJustNow = true;
  }
  function finishMarquee(event: CanvasPointer) {
    const band = marquee;
    if (!band) return;
    const media = { width: options.editor.document.media.width, height: options.displayHeight };
    const a = screenToLabel(band.at, options.editor.view, media);
    const b = screenToLabel(band.current, options.editor.view, media);
    const left = Math.min(a.x, b.x), right = Math.max(a.x, b.x), top = Math.min(a.y, b.y), bottom = Math.max(a.y, b.y);
    const ids = options.editor.document.elements
      .filter((item) => item.type !== 'group' && item.visible && !item.locked)
      .filter((item) => {
        const bounds = elementRootBounds(options.editor.document, item);
        return bounds.x < right && bounds.x + bounds.width > left && bounds.y < bottom && bounds.y + bounds.height > top;
      })
      .map((item) => item.id);
    options.editor.select(ids, event.shiftKey);
    interaction = undefined;
  }
  /** The status bar reads the pointer in label millimetres; a tenth of a millimetre is what the rulers resolve. */
  function trackPointer(event: CanvasPointer) {
    const point = screenToLabel(options.viewportPoint(event), options.editor.view, {
      width: options.editor.document.media.width,
      height: options.displayHeight,
    });
    options.editor.pointer = { x: Math.round(point.x * 10) / 10, y: Math.round(point.y * 10) / 10 };
  }
  return {
    get draw() {
      return draw;
    },
    get marquee() {
      return marquee;
    },
    get drag() {
      return drag;
    },
    get dragPreview() {
      return dragPreview;
    },
    get dragPreviewDelta() {
      return dragPreviewDelta;
    },
    beginMove,
    beginResize(event: CanvasPointer, bounds: Bounds, handle: ResizeHandle) {
      interaction = {
        kind: 'resize',
        at: { x: event.clientX, y: event.clientY },
        current: { x: event.clientX, y: event.clientY },
        ids: [...options.editor.selection],
        bounds: structuredClone(bounds),
        handle,
      };
    },
    beginRotate(event: CanvasPointer, element: LabelElement) {
      interaction = {
        kind: 'rotate',
        at: { x: event.clientX, y: event.clientY },
        current: { x: event.clientX, y: event.clientY },
        ids: [element.id],
        element: structuredClone(element),
      };
    },
    gestureStart(event: CanvasPointer, canDraw = false) {
      if (options.editor.tool && canDraw) {
        const at = options.viewportPoint(event);
        interaction = { kind: 'draw', at, current: at };
        return;
      }
      if (event.shiftKey && canDraw) {
        const at = options.viewportPoint(event);
        interaction = { kind: 'marquee', at, current: at };
        return;
      }
      gestures.start(event.pointerId, { x: event.clientX, y: event.clientY });
    },
    gestureEnd(event: CanvasPointer) {
      if (draw) finishDraw();
      else if (marquee) finishMarquee(event);
      gestures.end(event.pointerId);
    },
    move: moveDrag,
    finishDrag,
    cancel(event: CanvasPointer) {
      if (draw) interaction = undefined;
      gestures.end(event.pointerId);
      abandonDrag();
    },
    consumeDrawClick() {
      if (!drewJustNow) return false;
      drewJustNow = false;
      return true;
    },
    dispose: cancelPendingMove,
  };
}
