// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How the canvas draws an element: its box and CSS paint, the clip of polygons and stars, and the
 * SVG path data of paths, including a path in label space for text set along it.
 */
import { CANVAS_PX_PER_MM } from '../../core/geometry/canvas-geometry.js';
import { shapeVertices } from '../../core/geometry/shape-geometry.js';
import { elementRootBounds } from '../../core/geometry/zones.js';
import type { LabelDocument, LabelElement, PathCommand, Point } from '../../model/model.js';

const pxPerMm = CANVAS_PX_PER_MM;
type PaintedElement = Extract<
  LabelElement,
  { type: 'line' | 'rectangle' | 'ellipse' | 'triangle' | 'polygon' | 'star' | 'path' }
>;
type PathElement = Extract<LabelElement, { type: 'path' }>;

/** `rank` is the element's dense position in paint order, so a stored zIndex can never outrank the canvas chrome. */
export const styleFor = (element: LabelElement, offset: Point, preview: Point | undefined, rank: number) => {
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
export function fillPaint(element: PaintedElement): string {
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
export function polygonClip(element: PaintedElement): string {
  if (element.type !== 'polygon' && element.type !== 'star') return 'none';
  const points = shapeVertices(element).map(([x, y]) => `${(x * 100).toFixed(2)}% ${(y * 100).toFixed(2)}%`);
  return `polygon(${points.join(',')})`;
}
export function pathD(element: PathElement): string {
  return pathDCommands(element.commands);
}
export function pathDCommands(commands: PathCommand[]): string {
  return commands.map((command) => `${command.kind}${command.values.join(' ')}`).join(' ');
}
/** The path a text element is set along, when it names one that exists. */
export function textPathFor(document: LabelDocument, element: LabelElement): PathElement | undefined {
  if (element.type !== 'text' || !element.textPathId) return undefined;
  const path = document.elements.find((item) => item.id === element.textPathId);
  return path?.type === 'path' ? path : undefined;
}
/** The path's data in label millimetres, for the text-on-path layer that spans the whole label. */
export function rootPathD(document: LabelDocument, element: PathElement): string {
  const bounds = elementRootBounds(document, element);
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
