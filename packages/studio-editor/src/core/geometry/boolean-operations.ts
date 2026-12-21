// SPDX-License-Identifier: AGPL-3.0-or-later
import { changed, type CreatedElementCommand } from '../commands.js';
import {
  uuid,
  type Bounds,
  type LabelDocument,
  type LabelElement,
  type PathCommand,
  type Point,
  type ShapeElement,
} from '../../model/model.js';

export type BooleanOperation = 'union' | 'subtract' | 'intersect';
type BooleanShape = ShapeElement | Extract<LabelElement, { type: 'path' }>;
type Contour = { points: Point[]; bounds: Bounds };

/** Boolean operations retain editable polygonal contours as a path. */
export function booleanElements(ids: Iterable<string>, operation: BooleanOperation): CreatedElementCommand {
  const selected = [...new Set(ids)];
  if (selected.length !== 2) throw new Error('Boolean operations require exactly two elements.');
  const createdId = uuid();
  return {
    label: `${operation[0].toUpperCase()}${operation.slice(1)} shapes`,
    createdId,
    apply: (document: LabelDocument) =>
      changed(document, (copy) => {
        const elements = selected.map((id) => copy.elements.find((item) => item.id === id));
        if (elements.some((item) => !item || !isBooleanShape(item)))
          throw new Error(
            'Boolean operations support rectangles, ellipses, triangles, polygons, stars, and simple paths.',
          );
        const [first, second] = elements as [BooleanShape, BooleanShape];
        if (first.groupId || second.groupId) throw new Error('Ungroup shapes before using a boolean operation.');
        const a = contourOf(first);
        const b = contourOf(second);
        const bounds =
          operation === 'union'
            ? unionBounds(a.bounds, b.bounds)
            : operation === 'intersect'
              ? intersectionBounds(a.bounds, b.bounds)
              : a.bounds;
        if (!bounds || bounds.width <= 0 || bounds.height <= 0)
          throw new Error('Boolean operation has no visible area.');
        let contours: Point[][];
        if (operation === 'union') contours = [a.points, b.points];
        else if (operation === 'subtract') {
          if (!b.points.every((point) => pointInPolygon(point, a.points)))
            throw new Error('Subtract requires the second shape to be inside the first.');
          contours = [a.points, b.points];
        } else {
          if (!isConvex(b.points)) throw new Error('Intersect requires the second shape to be convex.');
          const clipped = clipPolygon(a.points, b.points);
          if (clipped.length < 3) throw new Error('Boolean operation has no visible area.');
          contours = [clipped];
        }
        const commands = contours.flatMap((points) => contourCommands(points, bounds));
        copy.elements = copy.elements.filter((item) => !selected.includes(item.id));
        copy.elements.push({
          id: createdId,
          name: `${operation[0].toUpperCase()}${operation.slice(1)} path`,
          type: 'path',
          commands,
          strokeWidth: first.strokeWidth,
          strokeColor: first.strokeColor,
          strokeDash: first.strokeDash,
          strokeCap: first.strokeCap,
          strokeJoin: first.strokeJoin,
          fillColor: first.fillColor,
          filled: true,
          fillRule: operation === 'subtract' ? 'evenodd' : 'nonzero',
          transform: { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, rotation: 0 },
          zIndex: Math.max(first.zIndex, second.zIndex),
          visible: first.visible && second.visible,
          locked: false,
        });
      }),
  };
}

export function isBooleanShape(element: LabelElement): element is BooleanShape {
  return (
    element.type === 'rectangle' ||
    element.type === 'ellipse' ||
    element.type === 'triangle' ||
    element.type === 'polygon' ||
    element.type === 'star' ||
    element.type === 'path'
  );
}

function contourOf(element: BooleanShape): Contour {
  if (Math.abs(element.transform.rotation) > 0.0001)
    throw new Error('Rotate shapes back to zero before using a boolean operation.');
  const { x, y, width, height } = element.transform;
  let local: Point[];
  if (element.type === 'ellipse') {
    local = Array.from({ length: 32 }, (_, index) => {
      const angle = (index * Math.PI * 2) / 32;
      return { x: width / 2 + (Math.cos(angle) * width) / 2, y: height / 2 + (Math.sin(angle) * height) / 2 };
    });
  } else if (element.type === 'triangle')
    local = [
      { x: width / 2, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ];
  else if (element.type === 'polygon' || element.type === 'star') {
    const sides = Math.max(3, Math.min(24, Math.round(element.sides ?? (element.type === 'star' ? 5 : 6))));
    const count = sides * (element.type === 'star' ? 2 : 1);
    local = Array.from({ length: count }, (_, index) => {
      const radius =
        element.type === 'star' && index % 2 ? Math.max(0.1, Math.min(0.9, element.innerRadius ?? 0.45)) : 1;
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / count;
      return {
        x: width / 2 + (Math.cos(angle) * radius * width) / 2,
        y: height / 2 + (Math.sin(angle) * radius * height) / 2,
      };
    });
  } else if (element.type === 'path') local = pathContour(element.commands, width, height);
  else
    local = [
      { x: 0, y: 0 },
      { x: width, y: 0 },
      { x: width, y: height },
      { x: 0, y: height },
    ];
  const points = local.map((point) => ({ x: x + point.x, y: y + point.y }));
  return { points, bounds: pointsBounds(points) };
}

function pathContour(commands: PathCommand[], width: number, height: number): Point[] {
  const points: Point[] = [];
  let current: Point | undefined;
  let start: Point | undefined;
  for (const command of commands) {
    if (command.kind === 'Z') {
      if (start) current = start;
      continue;
    }
    if (command.kind === 'M' || command.kind === 'L') {
      current = { x: command.values[0] * width, y: command.values[1] * height };
      if (command.kind === 'M') start = current;
      points.push(current);
    } else if (command.kind === 'C' && current) {
      const [x1, y1, x2, y2, x, y] = command.values.map((value, index) => value * (index % 2 ? height : width));
      for (let step = 1; step <= 8; step++) {
        const t = step / 8,
          inverse = 1 - t;
        points.push({
          x: inverse ** 3 * current.x + 3 * inverse ** 2 * t * x1 + 3 * inverse * t ** 2 * x2 + t ** 3 * x,
          y: inverse ** 3 * current.y + 3 * inverse ** 2 * t * y1 + 3 * inverse * t ** 2 * y2 + t ** 3 * y,
        });
      }
      current = { x, y };
    } else if (command.kind === 'Q' && current) {
      const [cx, cy, x, y] = command.values.map((value, index) => value * (index % 2 ? height : width));
      for (let step = 1; step <= 8; step++) {
        const t = step / 8,
          inverse = 1 - t;
        points.push({
          x: inverse ** 2 * current.x + 2 * inverse * t * cx + t ** 2 * x,
          y: inverse ** 2 * current.y + 2 * inverse * t * cy + t ** 2 * y,
        });
      }
      current = { x, y };
    }
  }
  if (points.length < 3) throw new Error('Boolean paths must contain at least three points.');
  return points;
}

function pointsBounds(points: Point[]): Bounds {
  const x = Math.min(...points.map((point) => point.x)),
    y = Math.min(...points.map((point) => point.y));
  return {
    x,
    y,
    width: Math.max(...points.map((point) => point.x)) - x,
    height: Math.max(...points.map((point) => point.y)) - y,
  };
}
function unionBounds(a: Bounds, b: Bounds): Bounds {
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}
function intersectionBounds(a: Bounds, b: Bounds): Bounds | undefined {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y),
    right = Math.min(a.x + a.width, b.x + b.width),
    bottom = Math.min(a.y + a.height, b.y + b.height);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : undefined;
}
function contourCommands(points: Point[], container: Bounds): PathCommand[] {
  const point = (value: Point): [number, number] => [
    (value.x - container.x) / container.width,
    (value.y - container.y) / container.height,
  ];
  return points
    .map((value, index) => ({ kind: index ? 'L' : 'M', values: point(value) }) as PathCommand)
    .concat([{ kind: 'Z', values: [] }]);
}
function signedArea(points: Point[]): number {
  return (
    points.reduce((sum, point, index) => {
      const next = points[(index + 1) % points.length];
      return sum + point.x * next.y - next.x * point.y;
    }, 0) / 2
  );
}
function isConvex(points: Point[]): boolean {
  const signs = points
    .map((_, index) => {
      const a = points[index],
        b = points[(index + 1) % points.length],
        c = points[(index + 2) % points.length];
      return Math.sign((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x));
    })
    .filter(Boolean);
  return signs.every((sign) => sign === signs[0]);
}
function pointInPolygon(point: Point, polygon: Point[]): boolean {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const a = polygon[index],
      b = polygon[previous];
    if (a.y > point.y !== b.y > point.y && point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside;
  }
  return inside;
}
function clipPolygon(subject: Point[], clip: Point[]): Point[] {
  const orientation = signedArea(clip) >= 0 ? 1 : -1;
  let output = subject;
  for (let index = 0; index < clip.length; index++) {
    const edgeStart = clip[index],
      edgeEnd = clip[(index + 1) % clip.length],
      input = output;
    output = [];
    if (!input.length) break;
    const inside = (point: Point) =>
      orientation *
        ((edgeEnd.x - edgeStart.x) * (point.y - edgeStart.y) - (edgeEnd.y - edgeStart.y) * (point.x - edgeStart.x)) >=
      -1e-9;
    const intersection = (start: Point, end: Point): Point => {
      const dx = end.x - start.x,
        dy = end.y - start.y,
        ex = edgeEnd.x - edgeStart.x,
        ey = edgeEnd.y - edgeStart.y;
      const denominator = dx * ey - dy * ex;
      if (Math.abs(denominator) < 1e-9) return end;
      const t = ((edgeStart.x - start.x) * ey - (edgeStart.y - start.y) * ex) / denominator;
      return { x: start.x + t * dx, y: start.y + t * dy };
    };
    for (let pointIndex = 0; pointIndex < input.length; pointIndex++) {
      const current = input[pointIndex],
        previous = input[(pointIndex + input.length - 1) % input.length];
      if (inside(current)) {
        if (!inside(previous)) output.push(intersection(previous, current));
        output.push(current);
      } else if (inside(previous)) output.push(intersection(previous, current));
    }
  }
  return output;
}
