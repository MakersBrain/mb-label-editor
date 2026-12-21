// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bounds, PathCommand, Point, Transform } from '../../model/model.js';

interface Contour {
  points: Point[];
  closed: boolean;
}

export interface PathGeometry {
  commands: PathCommand[];
  bounds?: Bounds;
}

/** Rebases normalized path coordinates after an edit extends beyond the old local bounds. */
export function rebasePathCommands(
  commands: PathCommand[],
  transform: Transform,
): { commands: PathCommand[]; transform: Transform } {
  const values = commands.flatMap((command) =>
    command.kind === 'M' || command.kind === 'L'
      ? command.values
      : command.kind === 'C'
        ? command.values
        : command.kind === 'Q'
          ? command.values
          : [],
  );
  if (!values.length) return { commands: structuredClone(commands), transform: structuredClone(transform) };
  const xs = values.filter((_, index) => index % 2 === 0),
    ys = values.filter((_, index) => index % 2 === 1);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  if (minX >= 0 && maxX <= 1 && minY >= 0 && maxY <= 1)
    return { commands: structuredClone(commands), transform: structuredClone(transform) };
  const rangeX = Math.max(0.000001, maxX - minX),
    rangeY = Math.max(0.000001, maxY - minY);
  const width = Math.max(0.1, transform.width * rangeX),
    height = Math.max(0.1, transform.height * rangeY);
  const localShift = {
    x: transform.width * (minX + rangeX / 2 - 0.5),
    y: transform.height * (minY + rangeY / 2 - 0.5),
  };
  const radians = (transform.rotation * Math.PI) / 180;
  const center = {
    x: transform.x + transform.width / 2 + Math.cos(radians) * localShift.x - Math.sin(radians) * localShift.y,
    y: transform.y + transform.height / 2 + Math.sin(radians) * localShift.x + Math.cos(radians) * localShift.y,
  };
  const nextTransform = { ...transform, x: center.x - width / 2, y: center.y - height / 2, width, height };
  const next = structuredClone(commands);
  for (const command of next) {
    if (command.kind === 'Z') continue;
    for (let index = 0; index < command.values.length; index += 2) {
      command.values[index] = rangeX > 0.000001 ? (command.values[index] - minX) / rangeX : 0.5;
      command.values[index + 1] = rangeY > 0.000001 ? (command.values[index + 1] - minY) / rangeY : 0.5;
    }
  }
  return { commands: next, transform: nextTransform };
}

/** Reverses every subpath while preserving line, quadratic, and cubic geometry. */
export function reversePath(commands: PathCommand[]): PathCommand[] {
  const result: PathCommand[] = [];
  let subpath: PathCommand[] = [];
  const flush = () => {
    if (!subpath.length) return;
    const start = subpath[0];
    const segments = subpath.slice(1);
    const points = segments.filter((command) => command.kind !== 'Z');
    const endpoint = (command: PathCommand): [number, number] => {
      if (command.kind === 'M' || command.kind === 'L') return [command.values[0], command.values[1]];
      if (command.kind === 'C') return [command.values[4], command.values[5]];
      if (command.kind === 'Q') return [command.values[2], command.values[3]];
      return [0, 0];
    };
    const firstPoint = endpoint(start);
    const lastPoint = points.length ? endpoint(points[points.length - 1]) : firstPoint;
    result.push({ kind: 'M', values: lastPoint });
    for (let index = points.length - 1; index >= 0; index -= 1) {
      const command = points[index];
      const current = endpoint(points[index - 1] ?? start);
      if (command.kind === 'L') result.push({ kind: 'L', values: current });
      else if (command.kind === 'C')
        result.push({
          kind: 'C',
          values: [command.values[2], command.values[3], command.values[0], command.values[1], current[0], current[1]],
        });
      else if (command.kind === 'Q')
        result.push({ kind: 'Q', values: [command.values[0], command.values[1], current[0], current[1]] });
    }
    if (subpath.some((command) => command.kind === 'Z')) result.push({ kind: 'Z', values: [] });
    subpath = [];
  };
  for (const command of commands) {
    if (command.kind === 'M' && subpath.length) flush();
    subpath.push(structuredClone(command));
    if (command.kind === 'Z') flush();
  }
  flush();
  return result;
}

export function joinPathSubpaths(commands: PathCommand[]): PathCommand[] {
  const result: PathCommand[] = [];
  let hasSubpath = false;
  for (const command of commands) {
    if (command.kind === 'M' && hasSubpath) {
      if (result.at(-1)?.kind === 'Z') result.pop();
      result.push({ kind: 'L', values: [command.values[0], command.values[1]] });
      continue;
    }
    if (command.kind === 'M') hasSubpath = true;
    result.push(structuredClone(command));
  }
  return result;
}

export function closePathSubpaths(commands: PathCommand[]): PathCommand[] {
  const result: PathCommand[] = [];
  for (let index = 0; index < commands.length; index += 1) {
    const command = commands[index];
    if (command.kind === 'M' && result.length && result.at(-1)?.kind !== 'Z') result.push({ kind: 'Z', values: [] });
    result.push(structuredClone(command));
  }
  if (result.length && result.at(-1)?.kind !== 'Z') result.push({ kind: 'Z', values: [] });
  return result;
}

export function openPathSubpaths(commands: PathCommand[]): PathCommand[] {
  return commands.filter((command) => command.kind !== 'Z').map((command) => structuredClone(command));
}

export function breakPathAt(commands: PathCommand[], commandIndex: number): PathCommand[] {
  const index = Math.round(commandIndex);
  const command = commands[index];
  if (!command || command.kind === 'M' || command.kind === 'Z')
    throw new Error('Break requires an anchor node, not a subpath start.');
  const endpoint =
    command.kind === 'L'
      ? [command.values[0], command.values[1]]
      : command.kind === 'C'
        ? [command.values[4], command.values[5]]
        : [command.values[2], command.values[3]];
  const result = structuredClone(commands);
  const closing = result.findIndex((item, itemIndex) => itemIndex > index && item.kind === 'Z');
  if (closing >= 0) result.splice(closing, 1);
  result.splice(index + 1, 0, { kind: 'M', values: endpoint as [number, number] });
  return result;
}

export function setPathNodeKind(
  commands: PathCommand[],
  commandIndex: number,
  kind: 'corner' | 'smooth' | 'symmetric',
): PathCommand[] {
  const index = Math.round(commandIndex);
  const command = commands[index];
  if (!command || command.kind === 'M' || command.kind === 'Z')
    throw new Error('Node conversion requires an anchor node.');
  const endpoint: [number, number] =
    command.kind === 'L'
      ? [command.values[0]!, command.values[1]!]
      : command.kind === 'C'
        ? [command.values[4]!, command.values[5]!]
        : [command.values[2]!, command.values[3]!];
  const previous = previousAnchor(commands, index);
  const next = nextAnchor(commands, index);
  const result = structuredClone(commands);
  if (kind === 'corner') {
    result[index] = { kind: 'L', values: endpoint as [number, number] };
    const outgoing = result[index + 1];
    if (outgoing && outgoing.kind === 'C') {
      outgoing.values[0] = endpoint[0];
      outgoing.values[1] = endpoint[1];
    }
    if (outgoing && outgoing.kind === 'Q') {
      outgoing.values[0] = endpoint[0];
      outgoing.values[1] = endpoint[1];
    }
    return result;
  }
  const incoming =
    command.kind === 'C'
      ? command.values
      : command.kind === 'Q'
        ? [
            previous[0] + ((command.values[0] - previous[0]) * 2) / 3,
            previous[1] + ((command.values[1] - previous[1]) * 2) / 3,
            endpoint[0] + ((command.values[0] - endpoint[0]) * 2) / 3,
            endpoint[1] + ((command.values[1] - endpoint[1]) * 2) / 3,
            endpoint[0],
            endpoint[1],
          ]
        : [
            previous[0] + (endpoint[0] - previous[0]) / 3,
            previous[1] + (endpoint[1] - previous[1]) / 3,
            endpoint[0] - (next[0] - endpoint[0]) / 3,
            endpoint[1] - (next[1] - endpoint[1]) / 3,
            endpoint[0],
            endpoint[1],
          ];
  result[index] = { kind: 'C', values: incoming as [number, number, number, number, number, number] };
  const outgoing = result[index + 1];
  if (outgoing && outgoing.kind === 'C') {
    if (kind === 'symmetric') {
      const vx = endpoint[0] - incoming[0],
        vy = endpoint[1] - incoming[1];
      outgoing.values[0] = endpoint[0] - vx;
      outgoing.values[1] = endpoint[1] - vy;
    } else {
      outgoing.values[0] = endpoint[0] + (next[0] - endpoint[0]) / 3;
      outgoing.values[1] = endpoint[1] + (next[1] - endpoint[1]) / 3;
    }
  } else if (outgoing && outgoing.kind === 'Q') {
    outgoing.values[0] = endpoint[0] + (next[0] - endpoint[0]) / 3;
    outgoing.values[1] = endpoint[1] + (next[1] - endpoint[1]) / 3;
  }
  return result;
}

/** Converts one segment while preserving its endpoints and, for curves, its shape as far as the target kind permits. */
export function setPathSegmentKind(
  commands: PathCommand[],
  commandIndex: number,
  kind: 'line' | 'curve',
): PathCommand[] {
  const index = Math.round(commandIndex);
  const command = commands[index];
  if (!command || (command.kind !== 'L' && command.kind !== 'C' && command.kind !== 'Q'))
    throw new Error('Segment conversion requires a line or curve segment.');
  const result = structuredClone(commands);
  if (kind === 'line') {
    const endpoint: [number, number] =
      command.kind === 'L'
        ? [command.values[0]!, command.values[1]!]
        : command.kind === 'C'
          ? [command.values[4]!, command.values[5]!]
          : [command.values[2]!, command.values[3]!];
    result[index] = { kind: 'L', values: endpoint };
    return result;
  }
  if (command.kind === 'C') return result;
  const previous = previousAnchor(commands, index);
  const endpoint: [number, number] =
    command.kind === 'L' ? [command.values[0]!, command.values[1]!] : [command.values[2]!, command.values[3]!];
  const control: [number, number] =
    command.kind === 'Q'
      ? [command.values[0]!, command.values[1]!]
      : [previous[0] + (endpoint[0] - previous[0]) / 3, previous[1] + (endpoint[1] - previous[1]) / 3];
  const second: [number, number] =
    command.kind === 'Q'
      ? [endpoint[0] + ((control[0] - endpoint[0]) * 2) / 3, endpoint[1] + ((control[1] - endpoint[1]) * 2) / 3]
      : [previous[0] + ((endpoint[0] - previous[0]) * 2) / 3, previous[1] + ((endpoint[1] - previous[1]) * 2) / 3];
  result[index] = { kind: 'C', values: [control[0], control[1], second[0], second[1], endpoint[0], endpoint[1]] };
  return result;
}

function previousAnchor(commands: PathCommand[], index: number): [number, number] {
  for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
    const command = commands[cursor];
    if (command.kind === 'M' || command.kind === 'L') return [command.values[0], command.values[1]];
    if (command.kind === 'C') return [command.values[4], command.values[5]];
    if (command.kind === 'Q') return [command.values[2], command.values[3]];
  }
  return [0, 0];
}
function nextAnchor(commands: PathCommand[], index: number): [number, number] {
  for (let cursor = index + 1; cursor < commands.length; cursor += 1) {
    const command = commands[cursor];
    if (command.kind === 'M' || command.kind === 'L') return [command.values[0], command.values[1]];
    if (command.kind === 'C') return [command.values[4], command.values[5]];
    if (command.kind === 'Q') return [command.values[2], command.values[3]];
  }
  return previousAnchor(commands, index);
}

/** Reduces a path to line segments while retaining its subpaths and closure. */
export function simplifyPath(
  commands: PathCommand[],
  width: number,
  height: number,
  toleranceMm: number,
): PathGeometry {
  const contours = flattenContours(commands, width, height);
  const tolerance = Math.max(0.001, toleranceMm);
  return {
    commands: contoursToCommands(
      contours.map((contour) => ({
        ...contour,
        points: simplifyPoints(contour.points, tolerance).map((point) => ({
          x: point.x / Math.max(0.001, width),
          y: point.y / Math.max(0.001, height),
        })),
      })),
    ),
  };
}

/** Offsets closed contours in physical millimetres and returns their new local bounds. */
export function offsetPath(commands: PathCommand[], transform: Bounds, distanceMm: number): PathGeometry {
  const contours = flattenContours(commands, transform.width, transform.height);
  if (!contours.length || contours.some((contour) => !contour.closed || contour.points.length < 3))
    throw new Error('Offset and inset require closed paths.');
  const offsetContours = contours.map((contour) => ({
    ...contour,
    points: offsetPolygon(contour.points, distanceMm),
  }));
  const points = offsetContours.flatMap((contour) => contour.points);
  const local = boundsOf(points);
  const nextBounds = {
    x: transform.x + local.x,
    y: transform.y + local.y,
    width: local.width,
    height: local.height,
  };
  return {
    commands: contoursToCommands(
      offsetContours.map((contour) => ({
        ...contour,
        points: contour.points.map((point) => ({
          x: (point.x - local.x) / Math.max(0.001, local.width),
          y: (point.y - local.y) / Math.max(0.001, local.height),
        })),
      })),
    ),
    bounds: nextBounds,
  };
}

function flattenContours(commands: PathCommand[], width: number, height: number): Contour[] {
  const contours: Contour[] = [];
  let current: Point[] | undefined;
  let cursor: Point | undefined;
  let start: Point | undefined;
  const finish = (closed: boolean) => {
    if (current && current.length >= 2) contours.push({ points: current, closed });
    current = undefined;
    cursor = undefined;
    start = undefined;
  };
  for (const command of commands) {
    if (command.kind === 'M') {
      finish(false);
      cursor = { x: command.values[0] * width, y: command.values[1] * height };
      start = cursor;
      current = [cursor];
    } else if (command.kind === 'L' && current && cursor) {
      cursor = { x: command.values[0] * width, y: command.values[1] * height };
      current.push(cursor);
    } else if (command.kind === 'C' && current && cursor) {
      const [x1, y1, x2, y2, x, y] = command.values;
      const end = { x: x * width, y: y * height };
      for (let step = 1; step <= 12; step += 1) {
        const t = step / 12;
        const inverse = 1 - t;
        current.push({
          x:
            inverse ** 3 * cursor.x +
            3 * inverse ** 2 * t * x1 * width +
            3 * inverse * t ** 2 * x2 * width +
            t ** 3 * end.x,
          y:
            inverse ** 3 * cursor.y +
            3 * inverse ** 2 * t * y1 * height +
            3 * inverse * t ** 2 * y2 * height +
            t ** 3 * end.y,
        });
      }
      cursor = end;
    } else if (command.kind === 'Q' && current && cursor) {
      const [cx, cy, x, y] = command.values;
      const end = { x: x * width, y: y * height };
      for (let step = 1; step <= 12; step += 1) {
        const t = step / 12;
        const inverse = 1 - t;
        current.push({
          x: inverse ** 2 * cursor.x + 2 * inverse * t * cx * width + t ** 2 * end.x,
          y: inverse ** 2 * cursor.y + 2 * inverse * t * cy * height + t ** 2 * end.y,
        });
      }
      cursor = end;
    } else if (command.kind === 'Z' && current && start) {
      cursor = start;
      finish(true);
    }
  }
  finish(false);
  return contours;
}

function contoursToCommands(contours: Contour[]): PathCommand[] {
  return contours.flatMap((contour) => {
    if (!contour.points.length) return [];
    const commands: PathCommand[] = [{ kind: 'M', values: [contour.points[0].x, contour.points[0].y] }];
    commands.push(
      ...contour.points.slice(1).map((point) => ({ kind: 'L', values: [point.x, point.y] }) as PathCommand),
    );
    if (contour.closed) commands.push({ kind: 'Z', values: [] });
    return commands;
  });
}

function simplifyPoints(points: Point[], tolerance: number): Point[] {
  if (points.length <= 2) return points;
  const keep = new Set([0, points.length - 1]);
  simplifyRange(points, 0, points.length - 1, tolerance, keep);
  return points.filter((_, index) => keep.has(index));
}

function simplifyRange(points: Point[], first: number, last: number, tolerance: number, keep: Set<number>): void {
  let greatest = tolerance;
  let index = -1;
  for (let cursor = first + 1; cursor < last; cursor += 1) {
    const distance = pointLineDistance(points[cursor], points[first], points[last]);
    if (distance > greatest) {
      greatest = distance;
      index = cursor;
    }
  }
  if (index < 0) return;
  keep.add(index);
  simplifyRange(points, first, index, tolerance, keep);
  simplifyRange(points, index, last, tolerance, keep);
}

function pointLineDistance(point: Point, start: Point, end: Point): number {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (!dx && !dy) return Math.hypot(point.x - start.x, point.y - start.y);
  const t = Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(point.x - (start.x + t * dx), point.y - (start.y + t * dy));
}

function offsetPolygon(points: Point[], distance: number): Point[] {
  const area = signedArea(points);
  const sign = area >= 0 ? 1 : -1;
  const lines = points.map((point, index) => {
    const previous = points[(index + points.length - 1) % points.length];
    const next = points[(index + 1) % points.length];
    const normal = outwardNormal(point, next, sign);
    return {
      start: { x: point.x + normal.x * distance, y: point.y + normal.y * distance },
      direction: { x: next.x - point.x, y: next.y - point.y },
      previousStart: {
        x: previous.x + outwardNormal(previous, point, sign).x * distance,
        y: previous.y + outwardNormal(previous, point, sign).y * distance,
      },
      previousDirection: { x: point.x - previous.x, y: point.y - previous.y },
    };
  });
  return lines.map((line) => intersectLines(line.previousStart, line.previousDirection, line.start, line.direction));
}

function outwardNormal(start: Point, end: Point, sign: number): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = Math.max(0.000001, Math.hypot(dx, dy));
  return { x: (sign * dy) / length, y: (-sign * dx) / length };
}

function intersectLines(a: Point, ad: Point, b: Point, bd: Point): Point {
  const denominator = ad.x * bd.y - ad.y * bd.x;
  if (Math.abs(denominator) < 0.000001) return b;
  const t = ((b.x - a.x) * bd.y - (b.y - a.y) * bd.x) / denominator;
  return { x: a.x + t * ad.x, y: a.y + t * ad.y };
}

function signedArea(points: Point[]): number {
  return (
    points.reduce((sum, point, index) => {
      const next = points[(index + 1) % points.length];
      return sum + point.x * next.y - next.x * point.y;
    }, 0) / 2
  );
}

function boundsOf(points: Point[]): Bounds {
  const x = Math.min(...points.map((point) => point.x));
  const y = Math.min(...points.map((point) => point.y));
  return {
    x,
    y,
    width: Math.max(...points.map((point) => point.x)) - x,
    height: Math.max(...points.map((point) => point.y)) - y,
  };
}
