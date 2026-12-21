// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Command } from '../../core/commands.js';
import { selectionTransformCommand } from '../../core/selection-operations.js';
import {
  guidesEqual,
  mediaBounds,
  snapModeForModifiers,
  snapTargets,
  snapWithTargets,
  type SnapTargets,
} from '../../core/geometry/snapping.js';
import { screenToLabel } from '../../core/view.js';
import { elementRootBounds, elementRootOffset } from '../../core/geometry/zones.js';
import { insertElement } from '../../core/insert.js';
import { GestureTracker } from './gestures.js';
import {
  pointerDelta,
  pointerRotation,
  resizedBounds,
  drawnEllipsePlacement,
  drawnLinePlacement,
  drawnPathPlacement,
  drawnRadialPlacement,
  spiralPathCommands,
  box3dPathCommands,
  dipPenPathCommands,
  pressureOutlineCommands,
  smoothFreehandPoints,
  drawnPlacement,
  type ResizeHandle,
} from '../../core/geometry/canvas-geometry.js';
import type { Bounds, LabelDocument, LabelElement, PathCommand, Point } from '../../model/model.js';
import type { EditorStore } from '../store.svelte.js';

export type CanvasPointer = Pick<
  PointerEvent,
  'pointerId' | 'clientX' | 'clientY' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'
>;
export type CanvasPointerWithPressure = CanvasPointer & { pressure?: number };
type DragBase = { at: Point; current: Point; ids: string[] };
export type CanvasDrag =
  | (DragBase & { kind: 'move'; targets?: SnapTargets })
  | (DragBase & { kind: 'resize'; bounds: Bounds; handle: ResizeHandle })
  | (DragBase & { kind: 'rotate'; center: Point; startAngle: number; startRotation: number })
  | (DragBase & { kind: 'line-endpoint'; element: LabelElement & { type: 'line' }; endpoint: 'start' | 'end' });
export type CanvasMarquee = { kind: 'marquee'; at: Point; current: Point; intersect: boolean };
export type DraftPoint = Point & { pressure?: number; dragged?: boolean };
export type PenDraft = { points: DraftPoint[]; current?: DraftPoint };

const CLICK_TOLERANCE_PX = 4;

export function createCanvasInteractions(options: {
  readonly editor: EditorStore;
  readonly displayHeight: number;
  viewportPoint(event: CanvasPointer): Point;
  mediaOrigin(): Point | undefined;
  requestFrame?: (callback: FrameRequestCallback) => number;
  cancelFrame?: (id: number) => void;
}) {
  type Interaction =
    | CanvasDrag
    | CanvasMarquee
    | { kind: 'draw'; at: Point; current: Point }
    | { kind: 'pen' | 'pencil'; draft: PenDraft };
  let interaction = $state.raw<Interaction | undefined>();
  const drag = $derived(
    interaction &&
      (interaction.kind === 'move' ||
        interaction.kind === 'resize' ||
        interaction.kind === 'rotate' ||
        interaction.kind === 'line-endpoint')
      ? interaction
      : undefined,
  );
  const draw = $derived(interaction?.kind === 'draw' ? interaction : undefined);
  const marquee = $derived(interaction?.kind === 'marquee' ? interaction : undefined);
  const pen = $derived(interaction?.kind === 'pen' ? interaction.draft : undefined);
  const pencil = $derived(interaction?.kind === 'pencil' ? interaction.draft : undefined);
  let drewJustNow = false;
  let penUndo: PenDraft[] = [];
  let penRedo: PenDraft[] = [];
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
    if (pen || pencil) {
      const draft = pen ?? pencil!;
      const current = options.viewportPoint(event);
      const coalesced =
        pencil && typeof (event as PointerEvent).getCoalescedEvents === 'function'
          ? (event as PointerEvent).getCoalescedEvents()
          : [event as PointerEvent];
      const points = pencil ? [...draft.points] : draft.points;
      let accepted = false;
      let sampled = {
        ...current,
        pressure:
          (event as CanvasPointerWithPressure).pressure && (event as CanvasPointerWithPressure).pressure! > 0
            ? (event as CanvasPointerWithPressure).pressure
            : 0.5,
        dragged: !!pen,
      };
      for (const sample of coalesced) {
        const next = options.viewportPoint(sample);
        if (pencil && Math.hypot(next.x - (points.at(-1)?.x ?? next.x), next.y - (points.at(-1)?.y ?? next.y)) < 1.5)
          continue;
        sampled = { ...next, pressure: sample.pressure && sample.pressure > 0 ? sample.pressure : 0.5, dragged: !!pen };
        accepted = true;
        if (pencil) points.push(sampled);
      }
      if (pencil && !accepted) return;
      interaction = { kind: pen ? 'pen' : 'pencil', draft: { ...draft, points, current: sampled } };
      return;
    }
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
        bounds: resizedBounds(drag.bounds, raw, preserve, drag.handle),
      });
    }
    if (drag.kind === 'line-endpoint') {
      const media = { width: options.editor.document.media.width, height: options.displayHeight };
      const point = screenToLabel(options.viewportPoint(event), options.editor.view, media);
      const offset = elementRootOffset(options.editor.document, drag.element);
      const line = drag.element.transform;
      const radians = (line.rotation * Math.PI) / 180;
      const center = { x: line.x + offset.x + line.width / 2, y: line.y + offset.y + line.height / 2 };
      const start = {
        x: center.x - (Math.cos(radians) * line.width) / 2,
        y: center.y - (Math.sin(radians) * line.width) / 2,
      };
      const end = {
        x: center.x + (Math.cos(radians) * line.width) / 2,
        y: center.y + (Math.sin(radians) * line.width) / 2,
      };
      const fixed = drag.endpoint === 'start' ? end : start;
      const width = Math.max(0.1, Math.hypot(point.x - fixed.x, point.y - fixed.y));
      const angle = (Math.atan2(point.y - fixed.y, point.x - fixed.x) * 180) / Math.PI;
      const nextCenter = { x: (point.x + fixed.x) / 2, y: (point.y + fixed.y) / 2 };
      return {
        label: 'Edit line endpoint',
        coalesceKey: `line-endpoint:${drag.element.id}`,
        apply: (doc) => {
          const copy = structuredClone(doc);
          const target = copy.elements.find((item) => item.id === drag.element.id);
          if (!target || target.type !== 'line') return copy;
          const targetOffset = elementRootOffset(copy, target);
          target.transform = {
            ...target.transform,
            x: nextCenter.x - width / 2 - targetOffset.x,
            y: nextCenter.y - target.transform.height / 2 - targetOffset.y,
            width,
            rotation: angle,
          };
          return copy;
        },
      };
    }
    if (drag.kind === 'rotate') {
      const page = options.mediaOrigin();
      if (!page) return;
      const currentAngle = pointerRotation(
        { x: event.clientX, y: event.clientY },
        page,
        drag.center,
        options.editor.view.zoom,
        false,
      );
      const rawDegrees = drag.ids.length === 1 ? currentAngle : drag.startRotation + currentAngle - drag.startAngle;
      const degrees = event.shiftKey ? Math.round(rawDegrees / 15) * 15 : rawDegrees;
      return selectionTransformCommand({
        kind: 'rotate',
        ids: drag.ids,
        center: drag.center,
        degrees: degrees - drag.startRotation,
      });
    }
    return;
  }
  /** Turns the rubber band into an element. Line, path and ellipse tools require a real draw gesture. */
  function finishDraw() {
    const band = draw;
    let tool = options.editor.tool;
    if (tool === 'polygon' && options.editor.toolDefaults.shapeMode === 'star') tool = 'star';
    interaction = undefined;
    if (!band || !tool) return;
    const media = { width: options.editor.document.media.width, height: options.displayHeight };
    const a = screenToLabel(band.at, options.editor.view, media);
    const b = screenToLabel(band.current, options.editor.view, media);
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    if (
      (tool === 'line' ||
        tool === 'path' ||
        tool === 'ellipse' ||
        tool === 'polygon' ||
        tool === 'star' ||
        tool === 'spiral' ||
        tool === 'dipPen' ||
        tool === 'box3d') &&
      distance < 0.5
    )
      return;
    const placement =
      tool === 'line'
        ? drawnLinePlacement(a, b)
        : tool === 'ellipse'
          ? drawnEllipsePlacement(a, b)
          : tool === 'path'
            ? drawnPathPlacement(a, b)
            : tool === 'polygon' || tool === 'star' || tool === 'spiral' || tool === 'dipPen'
              ? drawnRadialPlacement(a, b)
              : drawnPlacement(a, b);
    const dipPlacement =
      tool === 'dipPen'
        ? {
            ...placement,
            at: { x: placement.at.x, y: (a.y + b.y) / 2 - options.editor.toolDefaults.dipWidth / 2 },
            size: {
              width: placement.size?.width ?? Math.max(0.5, distance),
              height: options.editor.toolDefaults.dipWidth,
            },
          }
        : placement;
    const pressureThinning = options.editor.toolDefaults.dipThinning;
    insertElement(
      options.editor,
      tool,
      tool === 'spiral'
        ? {
            ...placement,
            commands: spiralPathCommands(
              options.editor.toolDefaults.turns,
              options.editor.toolDefaults.divergence,
              options.editor.toolDefaults.spiralInnerRadius,
              options.editor.toolDefaults.spiralReverse,
            ),
            generator: {
              kind: 'spiral',
              turns: options.editor.toolDefaults.turns,
              divergence: options.editor.toolDefaults.divergence,
              innerRadius: options.editor.toolDefaults.spiralInnerRadius,
              reverse: options.editor.toolDefaults.spiralReverse,
            },
          }
        : tool === 'box3d'
          ? {
              ...placement,
              commands: box3dPathCommands(
                options.editor.toolDefaults.boxVanishingX,
                options.editor.toolDefaults.boxVanishingY,
                options.editor.toolDefaults.boxDepth,
                options.editor.toolDefaults.boxPerspective,
                options.editor.toolDefaults.boxSecondVanishingX,
                options.editor.toolDefaults.boxSecondVanishingY,
              ),
              generator: {
                kind: 'box3d',
                perspective: options.editor.toolDefaults.boxPerspective,
                vanishingX: options.editor.toolDefaults.boxVanishingX,
                vanishingY: options.editor.toolDefaults.boxVanishingY,
                depth: options.editor.toolDefaults.boxDepth,
                secondVanishingX: options.editor.toolDefaults.boxSecondVanishingX,
                secondVanishingY: options.editor.toolDefaults.boxSecondVanishingY,
                faceFills: ['#ffffff', '#e8e8e8', '#d0d0d0', '#b8b8b8'],
              },
            }
          : tool === 'dipPen'
            ? {
                ...dipPlacement,
                commands: dipPenPathCommands(
                  pressureThinning,
                  options.editor.toolDefaults.dipAngle,
                  options.editor.toolDefaults.dipMass,
                  options.editor.toolDefaults.dipFixation,
                  options.editor.toolDefaults.pressureSensitive,
                  options.editor.toolDefaults.minWidth,
                  options.editor.toolDefaults.maxWidth,
                ),
                filled: true,
                generator: {
                  kind: 'dipPen',
                  widthMm: options.editor.toolDefaults.dipWidth,
                  thinning: pressureThinning,
                  angle: options.editor.toolDefaults.dipAngle,
                  mass: options.editor.toolDefaults.dipMass,
                  fixation: options.editor.toolDefaults.dipFixation,
                  pressureSensitive: options.editor.toolDefaults.pressureSensitive,
                  minWidth: options.editor.toolDefaults.minWidth,
                  maxWidth: options.editor.toolDefaults.maxWidth,
                },
              }
            : placement,
    );
    drewJustNow = true;
  }
  function recordPenStep() {
    if (!pen) return;
    penUndo.push(structuredClone(pen));
    if (penUndo.length > 100) penUndo.shift();
    penRedo = [];
  }
  function commitPointDraft(draft: PenDraft, close = false) {
    const points =
      draft.current &&
      (!draft.points.length ||
        Math.hypot(draft.current.x - draft.points.at(-1)!.x, draft.current.y - draft.points.at(-1)!.y) > 0.01)
        ? [...draft.points, draft.current]
        : draft.points;
    if (!draft || points.length < 2) {
      interaction = undefined;
      return;
    }
    const media = { width: options.editor.document.media.width, height: options.displayHeight };
    const sampledPoints =
      pencil === draft ? smoothFreehandPoints(points, options.editor.toolDefaults.pencilSmoothing) : points;
    const labelPoints = sampledPoints.map((point) => ({
      ...screenToLabel(point, options.editor.view, media),
      pressure: point.pressure,
      dragged: point.dragged,
    }));
    if (pen === draft && options.editor.toolDefaults.penAngleSnap > 0) {
      for (let index = 1; index < labelPoints.length; index += 1) {
        const previous = labelPoints[index - 1],
          point = labelPoints[index];
        const length = Math.hypot(point.x - previous.x, point.y - previous.y);
        if (!length) continue;
        const step = (options.editor.toolDefaults.penAngleSnap * Math.PI) / 180;
        const angle = Math.atan2(point.y - previous.y, point.x - previous.x);
        const snapped = Math.round(angle / step) * step;
        point.x = previous.x + Math.cos(snapped) * length;
        point.y = previous.y + Math.sin(snapped) * length;
      }
    }
    const left = Math.min(...labelPoints.map((point) => point.x)),
      top = Math.min(...labelPoints.map((point) => point.y));
    const width = Math.max(0.5, Math.max(...labelPoints.map((point) => point.x)) - left);
    const height = Math.max(0.5, Math.max(...labelPoints.map((point) => point.y)) - top);
    const pressure = options.editor.toolDefaults.pressureSensitive && pencil === draft;
    const commands: PathCommand[] = pressure
      ? pressureOutlineCommands(
          labelPoints,
          width,
          height,
          options.editor.toolDefaults.minWidth,
          options.editor.toolDefaults.maxWidth,
        )
      : labelPoints.flatMap<PathCommand>((point, index) => {
          const x = (point.x - left) / width,
            y = (point.y - top) / height;
          if (!index) return [{ kind: 'M' as const, values: [x, y] as [number, number] }];
          if (!points[index].dragged) return [{ kind: 'L' as const, values: [x, y] as [number, number] }];
          const previous = labelPoints[index - 1];
          const dx = point.x - previous.x,
            dy = point.y - previous.y;
          const bend = Math.min(0.35, Math.hypot(dx, dy) * 0.15);
          return [
            {
              kind: 'C' as const,
              values: [
                (previous.x + dx * 0.28 - dy * bend - left) / width,
                (previous.y + dy * 0.28 + dx * bend - top) / height,
                (point.x - dx * 0.28 - dy * bend - left) / width,
                (point.y - dy * 0.28 + dx * bend - top) / height,
                x,
                y,
              ] as [number, number, number, number, number, number],
            },
          ];
        });
    if (close) commands.push({ kind: 'Z', values: [] });
    insertElement(options.editor, 'path', {
      at: { x: left, y: top },
      size: { width, height },
      commands,
      filled: pressure,
      strokeCap: pencil === draft ? options.editor.toolDefaults.pencilCap : undefined,
    });
    interaction = undefined;
    penUndo = [];
    penRedo = [];
    drewJustNow = true;
  }
  function finishPen(close = false) {
    if (pen) commitPointDraft(pen, close);
  }
  function finishPencil() {
    if (pencil) commitPointDraft(pencil);
  }
  function finishMarquee(event: CanvasPointer) {
    const band = marquee;
    if (!band) return;
    const media = { width: options.editor.document.media.width, height: options.displayHeight };
    const a = screenToLabel(band.at, options.editor.view, media);
    const b = screenToLabel(band.current, options.editor.view, media);
    const left = Math.min(a.x, b.x),
      right = Math.max(a.x, b.x),
      top = Math.min(a.y, b.y),
      bottom = Math.max(a.y, b.y);
    const ids = options.editor.document.elements
      .filter((item) => item.type !== 'group' && item.visible && !item.locked)
      .filter((item) => {
        const bounds = elementRootBounds(options.editor.document, item);
        return band.intersect
          ? bounds.x < right && bounds.x + bounds.width > left && bounds.y < bottom && bounds.y + bounds.height > top
          : bounds.x >= left &&
              bounds.y >= top &&
              bounds.x + bounds.width <= right &&
              bounds.y + bounds.height <= bottom;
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
    get pen() {
      return pen;
    },
    get pencil() {
      return pencil;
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
    beginLineEndpoint(event: CanvasPointer, element: LabelElement & { type: 'line' }, endpoint: 'start' | 'end') {
      interaction = {
        kind: 'line-endpoint',
        at: { x: event.clientX, y: event.clientY },
        current: { x: event.clientX, y: event.clientY },
        ids: [element.id],
        element: structuredClone(element),
        endpoint,
      };
    },
    beginRotate(event: CanvasPointer, idsOrElement: string[] | LabelElement, center?: Point, startRotation?: number) {
      const page = options.mediaOrigin();
      if (!page) return;
      const element = Array.isArray(idsOrElement) ? undefined : idsOrElement;
      const ids = Array.isArray(idsOrElement) ? idsOrElement : [idsOrElement.id];
      const rotationCenter =
        center ??
        (() => {
          const root = elementRootBounds(options.editor.document, element!);
          return { x: root.x + root.width / 2, y: root.y + root.height / 2 };
        })();
      const initialRotation = startRotation ?? element?.transform.rotation ?? 0;
      interaction = {
        kind: 'rotate',
        at: { x: event.clientX, y: event.clientY },
        current: { x: event.clientX, y: event.clientY },
        ids,
        center: rotationCenter,
        startRotation: initialRotation,
        startAngle: pointerRotation(
          { x: event.clientX, y: event.clientY },
          page,
          rotationCenter,
          options.editor.view.zoom,
          false,
        ),
      };
    },
    gestureStart(event: CanvasPointer, canDraw = false) {
      if (options.editor.tool === 'nodes') return;
      if ((options.editor.tool === 'pen' || options.editor.tool === 'pencil') && canDraw) {
        const point = {
          ...options.viewportPoint(event),
          pressure:
            (event as CanvasPointerWithPressure).pressure && (event as CanvasPointerWithPressure).pressure! > 0
              ? (event as CanvasPointerWithPressure).pressure
              : 0.5,
        };
        if (options.editor.tool === 'pen' && pen) {
          if (
            pen.points.length >= 1 &&
            pen.current &&
            Math.hypot(pen.current.x - pen.points[0].x, pen.current.y - pen.points[0].y) > 0.01 &&
            Math.hypot(point.x - pen.points[0].x, point.y - pen.points[0].y) <= 8
          ) {
            finishPen(true);
            return;
          }
          recordPenStep();
          const points =
            pen.current &&
            (!pen.points.length ||
              Math.hypot(pen.current.x - pen.points.at(-1)!.x, pen.current.y - pen.points.at(-1)!.y) > 0.01)
              ? [...pen.points, pen.current]
              : pen.points;
          interaction = { kind: 'pen', draft: { points, current: point } };
        } else if (options.editor.tool === 'pencil')
          interaction = { kind: 'pencil', draft: { points: [point], current: point } };
        else {
          penUndo = [];
          penRedo = [];
          interaction = { kind: 'pen', draft: { points: [point], current: point } };
        }
        return;
      }
      if (options.editor.tool && canDraw) {
        const at = options.viewportPoint(event);
        interaction = { kind: 'draw', at, current: at };
        return;
      }
      if (!options.editor.tool && canDraw) {
        const at = options.viewportPoint(event);
        interaction = { kind: 'marquee', at, current: at, intersect: event.shiftKey };
        return;
      }
      gestures.start(event.pointerId, { x: event.clientX, y: event.clientY });
    },
    gestureEnd(event: CanvasPointer) {
      if (draw) finishDraw();
      else if (pencil) finishPencil();
      else if (marquee) finishMarquee(event);
      gestures.end(event.pointerId);
    },
    move: moveDrag,
    finishDrag,
    cancel(event: CanvasPointer) {
      if (draw || pen || pencil) interaction = undefined;
      penUndo = [];
      penRedo = [];
      gestures.end(event.pointerId);
      abandonDrag();
    },
    consumeDrawClick() {
      if (!drewJustNow) return false;
      drewJustNow = false;
      return true;
    },
    finishPen,
    finishPencil,
    removePenPoint() {
      if (!pen) return;
      recordPenStep();
      if (pen.points.length <= 1) interaction = undefined;
      else interaction = { kind: 'pen', draft: { points: pen.points.slice(0, -1), current: pen.points.at(-2) } };
    },
    undoDraft() {
      if (!pen) return false;
      const previous = penUndo.pop();
      if (!previous) return true;
      penRedo.push(structuredClone(pen));
      interaction = { kind: 'pen', draft: previous };
      return true;
    },
    redoDraft() {
      if (!pen) return false;
      const next = penRedo.pop();
      if (!next) return true;
      penUndo.push(structuredClone(pen));
      interaction = { kind: 'pen', draft: next };
      return true;
    },
    dispose: cancelPendingMove,
  };
}
/** The controller a canvas creates, as its layers and overlays receive it. */
export type CanvasInteractions = ReturnType<typeof createCanvasInteractions>;
