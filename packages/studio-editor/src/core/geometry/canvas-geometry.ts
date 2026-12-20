// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bounds, PathCommand, Point } from '../../model/model.js';
import type { LabelElement } from '../../model/model.js';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
// Preserve the Canvas scale constant used by pointer calculations and rendering.
export const CANVAS_PX_PER_MM = 3.7795275591;

/** Generates bounded normalized spiral geometry shared by preview and commit. */
export function spiralPathCommands(turns = 3, divergence = 1, innerRadius = 0, reverse = false): PathCommand[] {
  const safeTurns = Math.max(0.25, Math.min(32, Number.isFinite(turns) ? turns : 3));
  const safeDivergence = Math.max(0.05, Math.min(8, Number.isFinite(divergence) ? divergence : 1));
  const safeInner = Math.max(0, Math.min(0.95, Number.isFinite(innerRadius) ? innerRadius : 0));
  const samples = Math.min(1024, Math.max(32, Math.ceil(safeTurns * 64)));
  const commands: PathCommand[] = [];
  for (let index = 0; index <= samples; index += 1) {
    const progress = index / samples;
    const radius = safeInner + (1 - safeInner) * progress ** safeDivergence;
    const angle = (reverse ? -1 : 1) * progress * safeTurns * Math.PI * 2 - Math.PI / 2;
    const point: [number, number] = [0.5 + Math.cos(angle) * radius * 0.5, 0.5 + Math.sin(angle) * radius * 0.5];
    commands.push({ kind: index ? 'L' : 'M', values: point });
  }
  return commands;
}

/** Connected one-point perspective box outline, normalized for ordinary path output. */
export function box3dPathCommands(
  vanishingX = 0.5,
  vanishingY = 0.05,
  depth = 1,
  perspective: 'one-point' | 'two-point' = 'one-point',
  secondVanishingX = 1.5,
  secondVanishingY = 0.5,
): PathCommand[] {
  if (perspective === 'two-point') {
    const left: [number, number] = [0.3, 0.3],
      right: [number, number] = [0.7, 0.3],
      bottomRight: [number, number] = [0.7, 0.7],
      bottomLeft: [number, number] = [0.3, 0.7];
    const lv: [number, number] = [Math.max(-1, Math.min(2, vanishingX)), Math.max(-1, Math.min(2, vanishingY))];
    const rv: [number, number] = [
      Math.max(-1, Math.min(2, secondVanishingX)),
      Math.max(-1, Math.min(2, secondVanishingY)),
    ];
    const backLeft: [number, number] = [left[0] + (lv[0] - left[0]) * depth, left[1] + (lv[1] - left[1]) * depth];
    const backRight: [number, number] = [right[0] + (rv[0] - right[0]) * depth, right[1] + (rv[1] - right[1]) * depth];
    return [
      { kind: 'M', values: left },
      { kind: 'L', values: right },
      { kind: 'L', values: bottomRight },
      { kind: 'L', values: bottomLeft },
      { kind: 'Z', values: [] },
      { kind: 'M', values: left },
      { kind: 'L', values: backLeft },
      { kind: 'L', values: backRight },
      { kind: 'L', values: right },
      { kind: 'M', values: bottomLeft },
      { kind: 'L', values: backLeft },
      { kind: 'M', values: bottomRight },
      { kind: 'L', values: backRight },
    ];
  }
  const vx = Math.max(-1, Math.min(2, vanishingX)),
    vy = Math.max(-1, Math.min(2, vanishingY));
  const d = Math.max(0.05, Math.min(2, depth));
  const leftBack: [number, number] = [0.2 + (vx - 0.2) * d, 0.25 + (vy - 0.25) * d];
  const rightBack: [number, number] = [0.8 + (vx - 0.8) * d, 0.25 + (vy - 0.25) * d];
  return [
    { kind: 'M', values: [0.2, 0.25] },
    { kind: 'L', values: [0.8, 0.25] },
    { kind: 'L', values: [0.8, 0.75] },
    { kind: 'L', values: [0.2, 0.75] },
    { kind: 'Z', values: [] },
    { kind: 'M', values: [0.2, 0.25] },
    { kind: 'L', values: leftBack },
    { kind: 'L', values: rightBack },
    { kind: 'L', values: [0.8, 0.25] },
    { kind: 'M', values: [0.8, 0.25] },
    { kind: 'L', values: rightBack },
    { kind: 'L', values: leftBack },
    { kind: 'L', values: [0.2, 0.25] },
  ];
}

/** Splits a compound path into its M-delimited subpaths for independent face styling. */
export function pathSubpaths(commands: PathCommand[]): PathCommand[][] {
  const result: PathCommand[][] = [];
  let current: PathCommand[] = [];
  for (const command of commands) {
    if (command.kind === 'M' && current.length) {
      result.push(current);
      current = [];
    }
    current.push(structuredClone(command));
  }
  if (current.length) result.push(current);
  return result;
}

/** Filled dip-pen outline; thinning changes the nib width along the stroke. */
export function dipPenPathCommands(
  thinning = 10,
  angle = 30,
  mass = 2,
  fixation = -90,
  pressureSensitive = false,
  minWidth = 0.5,
  maxWidth = 2,
): PathCommand[] {
  const taper = Math.max(0, Math.min(0.45, ((Number.isFinite(thinning) ? thinning : 10) / 100) * 0.5));
  const skew = Math.max(-0.8, Math.min(0.8, Math.tan(((Number.isFinite(angle) ? angle : 30) * Math.PI) / 180) * 0.08));
  const massFactor = Math.max(0.2, Math.min(3, (Number.isFinite(mass) ? mass : 2) / 2));
  const fixationShift = Math.max(-0.35, Math.min(0.35, ((Number.isFinite(fixation) ? fixation : -90) / 180) * 0.08));
  const pressureFactor = pressureSensitive
    ? Math.max(
        0.25,
        Math.min(
          4,
          (Number.isFinite(maxWidth) ? maxWidth : 2) / Math.max(0.05, Number.isFinite(minWidth) ? minWidth : 0.5),
        ),
      )
    : 1;
  return [
    { kind: 'M', values: [0, 0.5 - taper * massFactor * pressureFactor + fixationShift] },
    { kind: 'L', values: [1, 0.5 - taper * 0.3 * massFactor + skew + fixationShift] },
    { kind: 'L', values: [1, 0.5 + taper * 0.3 * massFactor + skew + fixationShift] },
    { kind: 'L', values: [0, 0.5 + taper * massFactor * pressureFactor + fixationShift] },
    { kind: 'Z', values: [] },
  ];
}

/** Converts sampled centerline points and pressure into a finite filled outline. */
export function pressureOutlineCommands(
  points: (Point & { pressure?: number })[],
  width: number,
  height: number,
  minWidthMm: number,
  maxWidthMm: number,
): PathCommand[] {
  if (points.length < 2) return [];
  const left: [number, number][] = [],
    right: [number, number][] = [];
  const safeWidth = Math.max(0.1, width),
    safeHeight = Math.max(0.1, height);
  points.forEach((point, index) => {
    const previous = points[Math.max(0, index - 1)],
      next = points[Math.min(points.length - 1, index + 1)];
    const dx = (next.x - previous.x) / safeWidth,
      dy = (next.y - previous.y) / safeHeight;
    const length = Math.hypot(dx, dy) || 1;
    const pressure = Math.max(0, Math.min(1, Number.isFinite(point.pressure) ? point.pressure! : 0.5));
    const widthMm = Math.max(0.05, minWidthMm + (maxWidthMm - minWidthMm) * pressure);
    const nx = ((-dy / length) * widthMm) / safeWidth / 2,
      ny = ((dx / length) * widthMm) / safeHeight / 2;
    const x = point.x / safeWidth,
      y = point.y / safeHeight;
    left.push([x + nx, y + ny]);
    right.push([x - nx, y - ny]);
  });
  const commands: PathCommand[] = [...left, ...right.reverse()].map((point, index) => ({
    kind: index ? ('L' as const) : ('M' as const),
    values: point,
  }));
  commands.push({ kind: 'Z', values: [] });
  return commands;
}

/** Smooths sampled freehand points while retaining the endpoints and intentional path extent. */
export function smoothFreehandPoints<T extends Point & { pressure?: number }>(points: T[], smoothing = 15): T[] {
  if (points.length < 3) return points;
  const amount = Math.max(0, Math.min(1, (Number.isFinite(smoothing) ? smoothing : 15) / 100));
  return [
    points[0],
    ...points.slice(1, -1).map((point, index) => {
      const previous = points[index];
      const next = points[index + 2];
      return {
        ...point,
        x: point.x * (1 - amount) + ((previous.x + next.x) / 2) * amount,
        y: point.y * (1 - amount) + ((previous.y + next.y) / 2) * amount,
      };
    }),
    points.at(-1)!,
  ] as T[];
}

/** Hit-tests artwork in the element's unrotated local millimetre coordinates. */
export function hitTestElement(element: LabelElement, point: Point, toleranceMm: number): boolean {
  const t = element.transform;
  const dx = point.x - (t.x + t.width / 2);
  const dy = point.y - (t.y + t.height / 2);
  const angle = (t.rotation * Math.PI) / 180;
  const local = {
    x: Math.cos(angle) * dx + Math.sin(angle) * dy + t.width / 2,
    y: -Math.sin(angle) * dx + Math.cos(angle) * dy + t.height / 2,
  };
  const inside = local.x >= 0 && local.x <= t.width && local.y >= 0 && local.y <= t.height;
  if (element.type === 'line')
    return Math.abs(local.y - t.height / 2) <= Math.max(toleranceMm, element.strokeWidth / 2);
  if (element.type === 'path') {
    const points: Point[] = [];
    let previous: Point | undefined;
    for (const command of element.commands) {
      if (command.kind === 'M' || command.kind === 'L') {
        previous = { x: command.values[0] * t.width, y: command.values[1] * t.height };
        points.push(previous);
      } else if (command.kind === 'C' && previous) {
        const end = { x: command.values[4] * t.width, y: command.values[5] * t.height };
        for (let step = 1; step <= 16; step += 1) {
          const u = step / 16,
            v = 1 - u;
          points.push({
            x:
              v ** 3 * previous.x +
              3 * v ** 2 * u * (command.values[0] * t.width) +
              3 * v * u ** 2 * (command.values[2] * t.width) +
              u ** 3 * end.x,
            y:
              v ** 3 * previous.y +
              3 * v ** 2 * u * (command.values[1] * t.height) +
              3 * v * u ** 2 * (command.values[3] * t.height) +
              u ** 3 * end.y,
          });
        }
        previous = end;
      }
    }
    const world = local;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1],
        b = points[i],
        vx = b.x - a.x,
        vy = b.y - a.y;
      const q = Math.max(0, Math.min(1, ((world.x - a.x) * vx + (world.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
      if (Math.hypot(world.x - a.x - q * vx, world.y - a.y - q * vy) <= Math.max(toleranceMm, element.strokeWidth / 2))
        return true;
    }
    return Boolean(element.filled && inside);
  }
  if ('filled' in element && !element.filled) {
    const stroke = Math.max(toleranceMm, element.strokeWidth / 2);
    if (element.type === 'rectangle')
      return local.x <= stroke || local.y <= stroke || t.width - local.x <= stroke || t.height - local.y <= stroke;
    if (element.type === 'ellipse') {
      const rx = Math.max(0.001, t.width / 2),
        ry = Math.max(0.001, t.height / 2);
      return Math.abs(Math.hypot((local.x - rx) / rx, (local.y - ry) / ry) - 1) * Math.min(rx, ry) <= stroke;
    }
    if (element.type === 'triangle' || element.type === 'polygon' || element.type === 'star') {
      const sides = element.type === 'triangle' ? 3 : Math.max(3, Math.round(element.sides ?? 5));
      const count = element.type === 'star' ? sides * 2 : sides;
      const center = { x: t.width / 2, y: t.height / 2 };
      const radius = Math.min(t.width, t.height) / 2;
      const vertices = Array.from({ length: count }, (_, index) => {
        const r =
          element.type === 'star' && index % 2
            ? radius * Math.max(0.1, Math.min(0.9, element.innerRadius ?? 0.45))
            : radius;
        const a = -Math.PI / 2 + (index * Math.PI * 2) / count;
        return { x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r };
      });
      for (let index = 0; index < vertices.length; index += 1) {
        const a = vertices[index],
          b = vertices[(index + 1) % vertices.length],
          vx = b.x - a.x,
          vy = b.y - a.y;
        const q = Math.max(0, Math.min(1, ((local.x - a.x) * vx + (local.y - a.y) * vy) / (vx * vx + vy * vy || 1)));
        if (Math.hypot(local.x - a.x - q * vx, local.y - a.y - q * vy) <= stroke) return true;
      }
    }
    return false;
  }
  return inside;
}

export function resizedBounds(
  bounds: Bounds,
  delta: Point,
  preserve: boolean,
  handle: ResizeHandle,
  fromCenter = false,
): Bounds {
  const west = handle.includes('w'),
    east = handle.includes('e'),
    north = handle.includes('n'),
    south = handle.includes('s');
  const horizontalDelta = east ? delta.x : west ? -delta.x : 0;
  const verticalDelta = south ? delta.y : north ? -delta.y : 0;
  const scale = fromCenter ? 2 : 1;
  let width = Math.max(0.1, bounds.width + horizontalDelta * scale);
  let height = Math.max(0.1, bounds.height + verticalDelta * scale);
  if (preserve) {
    const ratio = bounds.width / bounds.height;
    if ((east || west) && (north || south)) {
      if (Math.abs((width - bounds.width) / bounds.width) >= Math.abs((height - bounds.height) / bounds.height))
        height = width / ratio;
      else width = height * ratio;
    } else if (east || west) height = width / ratio;
    else if (north || south) width = height * ratio;
  }
  const x = fromCenter
    ? bounds.x + (bounds.width - width) / 2
    : west
      ? bounds.x + bounds.width - width
      : east
        ? bounds.x
        : bounds.x + (bounds.width - width) / 2;
  const y = fromCenter
    ? bounds.y + (bounds.height - height) / 2
    : north
      ? bounds.y + bounds.height - height
      : south
        ? bounds.y
        : bounds.y + (bounds.height - height) / 2;
  return { x, y, width, height };
}

export function pointerDelta(at: Point, current: Point, zoom: number): Point {
  return { x: (current.x - at.x) / CANVAS_PX_PER_MM / zoom, y: (current.y - at.y) / CANVAS_PX_PER_MM / zoom };
}
export function pointerRotation(point: Point, origin: Point, center: Point, zoom: number, snap: boolean): number {
  const degrees =
    (Math.atan2(
      point.y - origin.y - center.y * CANVAS_PX_PER_MM * zoom,
      point.x - origin.x - center.x * CANVAS_PX_PER_MM * zoom,
    ) *
      180) /
      Math.PI +
    90;
  return snap ? Math.round(degrees / 15) * 15 : degrees;
}
export function drawnPlacement(a: Point, b: Point) {
  const round = (value: number) => Math.round(value * 10) / 10;
  const width = round(Math.abs(b.x - a.x));
  const height = round(Math.abs(b.y - a.y));
  const dragged = width >= 0.5 || height >= 0.5;
  return {
    at: { x: round(Math.min(a.x, b.x)), y: round(Math.min(a.y, b.y)) },
    ...(dragged ? { size: { width: Math.max(width, 0.5), height: Math.max(height, 0.5) } } : {}),
  };
}

/** Places a line from the first pointer position to the second one. */
export function drawnLinePlacement(a: Point, b: Point) {
  const round = (value: number) => Math.round(value * 10) / 10;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.max(0.5, Math.hypot(dx, dy));
  const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  return {
    at: { x: round(center.x - length / 2), y: round(center.y - 0.25) },
    size: { width: round(length), height: 0.5 },
    rotation: (Math.atan2(dy, dx) * 180) / Math.PI,
  };
}

/** Uses the first pointer as the centre and the second as a point on the ellipse. */
export function drawnEllipsePlacement(center: Point, edge: Point) {
  const round = (value: number) => Math.round(value * 10) / 10;
  const radiusX = Math.max(0.25, Math.abs(edge.x - center.x));
  const radiusY = Math.max(0.25, Math.abs(edge.y - center.y));
  return {
    at: { x: round(center.x - radiusX), y: round(center.y - radiusY) },
    size: { width: round(radiusX * 2), height: round(radiusY * 2) },
  };
}

/** Gives a dragged Bézier path a real bounding box even when the drag is mostly horizontal or vertical. */
export function drawnPathPlacement(a: Point, b: Point) {
  const round = (value: number) => Math.round(value * 10) / 10;
  const at = { x: round(Math.min(a.x, b.x)), y: round(Math.min(a.y, b.y)) };
  const size = { width: round(Math.max(0.5, Math.abs(b.x - a.x))), height: round(Math.max(0.5, Math.abs(b.y - a.y))) };
  const start: Point = { x: (a.x - at.x) / size.width, y: (a.y - at.y) / size.height };
  const end: Point = { x: (b.x - at.x) / size.width, y: (b.y - at.y) / size.height };
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const c1: Point = {
    x: Math.max(0, Math.min(1, start.x + dx * 0.33 - dy * 0.2)),
    y: Math.max(0, Math.min(1, start.y + dy * 0.33 + dx * 0.2)),
  };
  const c2: Point = {
    x: Math.max(0, Math.min(1, start.x + dx * 0.67 - dy * 0.2)),
    y: Math.max(0, Math.min(1, start.y + dy * 0.67 + dx * 0.2)),
  };
  const commands: PathCommand[] = [
    { kind: 'M', values: [start.x, start.y] },
    { kind: 'C', values: [c1.x, c1.y, c2.x, c2.y, end.x, end.y] },
  ];
  return { at, size, commands };
}

/** Uses the first pointer as a radial shape's centre and the second as its radius/angle. */
export function drawnRadialPlacement(center: Point, edge: Point) {
  const round = (value: number) => Math.round(value * 10) / 10;
  const radius = Math.max(0.25, Math.hypot(edge.x - center.x, edge.y - center.y));
  return {
    at: { x: round(center.x - radius), y: round(center.y - radius) },
    size: { width: round(radius * 2), height: round(radius * 2) },
    rotation: (Math.atan2(edge.y - center.y, edge.x - center.x) * 180) / Math.PI + 90,
  };
}
