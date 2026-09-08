// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bounds, Point } from './model.js';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
// Preserve the Canvas scale constant used by pointer calculations and rendering.
export const CANVAS_PX_PER_MM = 3.7795275591;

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
  return {
    at: { x: round(a.x), y: round(a.y) },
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
  return {
    at: { x: round(Math.min(a.x, b.x)), y: round(Math.min(a.y, b.y)) },
    size: { width: round(Math.max(0.5, Math.abs(b.x - a.x))), height: round(Math.max(0.5, Math.abs(b.y - a.y))) },
  };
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
