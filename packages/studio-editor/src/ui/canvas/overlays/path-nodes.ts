// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The editable points of a path: its anchors and control points, the handle lines between them,
 * pointer positions in the path's unit box and node insertion on a double-click. Used by the
 * node editor, which inserts a node when its overlay over the selected path is double-clicked, and
 * by Canvas, which wires node insertion to the element layer's path outlines.
 */
import { CANVAS_PX_PER_MM } from '../../../core/geometry/canvas-geometry.js';
import { elementRootOffset } from '../../../core/geometry/zones.js';
import { insertPathNode } from '../../../core/commands.js';
import type { LabelElement, Point } from '../../../model/model.js';
import type { EditorStore } from '../../store.svelte.js';

const pxPerMm = CANVAS_PX_PER_MM;
type PathElement = Extract<LabelElement, { type: 'path' }>;
export type PathNode = {
  key: string;
  commandIndex: number;
  valueOffset: number;
  x: number;
  y: number;
  control: boolean;
};
export type PathHandle = {
  key: string;
  commandIndex: number;
  valueOffset: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
};
export function pathNodes(element: PathElement): PathNode[] {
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
export function pathHandles(element: PathElement): PathHandle[] {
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
/** The pointer in the path's own unit box, undoing its rotation. `media` is the page element the path is drawn on. */
export function pathPoint(
  editor: EditorStore,
  media: HTMLElement | undefined,
  event: Pick<PointerEvent, 'clientX' | 'clientY'>,
  element: PathElement,
): Point {
  const rect = media?.getBoundingClientRect();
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
/** A double-click on a path's outline with the Nodes tool inserts a node on the nearest segment. */
export function insertPathNodeAt(
  editor: EditorStore,
  media: HTMLElement | undefined,
  event: MouseEvent,
  element: PathElement,
) {
  if (editor.tool !== 'nodes') return;
  event.stopPropagation();
  const point = pathPoint(editor, media, event, element);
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
