// SPDX-License-Identifier: AGPL-3.0-or-later
import { addElement } from './commands.js';
import {
  uuid,
  type Bounds,
  type LabelElement,
  type PathCommand,
  type PathElement,
  type Point,
} from '../model/model.js';
import type { EditorStore } from '../ui/store.svelte.js';
import { visibleLabelArea } from './view.js';
import { box3dPathCommands, spiralPathCommands } from './geometry/canvas-geometry.js';

export const insertTypes = [
  'text',
  'rectangle',
  'ellipse',
  'triangle',
  'polygon',
  'star',
  'spiral',
  'box3d',
  'dipPen',
  'pen',
  'pencil',
  'nodes',
  'path',
  'line',
  'barcode',
  'qr',
] as const;
export type InsertType = (typeof insertTypes)[number];
/** Letter keys that arm a drawing tool from the keyboard. */
export const toolKeys: Partial<Record<InsertType, string>> = { rectangle: 'R', ellipse: 'E', text: 'T', line: 'L' };
export const toolForKey = (key: string): InsertType | undefined =>
  (Object.keys(toolKeys) as InsertType[]).find((type) => toolKeys[type] === key.toUpperCase());
export const insertLabels: Record<InsertType, string> = {
  text: 'Text',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  triangle: 'Triangle',
  polygon: 'Polygon',
  star: 'Star',
  spiral: 'Spiral',
  box3d: '3D Box',
  dipPen: 'Dip pen',
  path: 'Bezier path',
  pen: 'Pen',
  pencil: 'Pencil',
  nodes: 'Nodes',
  line: 'Line',
  barcode: 'Barcode',
  qr: 'QR',
};
/** Geometry tools arm the canvas by default; click-drag creates their geometry. */
export const drawOnlyTypes: InsertType[] = [
  'rectangle',
  'ellipse',
  'triangle',
  'polygon',
  'star',
  'spiral',
  'box3d',
  'dipPen',
  'pen',
  'pencil',
  'nodes',
  'path',
  'line',
];

/** Per-tool creation defaults: what a new shape, path or pen stroke starts with. */
export interface ToolDefaults {
  strokeWidth: number;
  fillDefault: boolean;
  fillColor: string;
  penAngleSnap: number;
  showNodeHandles: boolean;
  sides: number;
  innerRadius: number;
  rounded: number;
  randomAmount: number;
  randomSeed: number;
  shapeMode: 'polygon' | 'star';
  turns: number;
  divergence: number;
  spiralInnerRadius: number;
  spiralReverse: boolean;
  boxPerspective: 'one-point' | 'two-point';
  boxVanishingX: number;
  boxVanishingY: number;
  boxDepth: number;
  boxSecondVanishingX: number;
  boxSecondVanishingY: number;
  dipWidth: number;
  dipThinning: number;
  dipAngle: number;
  dipMass: number;
  dipFixation: number;
  pressureSensitive: boolean;
  minWidth: number;
  maxWidth: number;
  pencilSmoothing: number;
  pencilCap: 'butt' | 'round' | 'square';
}

/** The tool defaults a new editor starts with. */
export const defaultToolDefaults = (): ToolDefaults => ({
  strokeWidth: 0.3,
  fillDefault: false,
  fillColor: '#000000',
  penAngleSnap: 15,
  showNodeHandles: true,
  sides: 6,
  innerRadius: 0.45,
  rounded: 0,
  randomAmount: 0,
  randomSeed: 1,
  shapeMode: 'polygon',
  turns: 3,
  divergence: 1,
  spiralInnerRadius: 0,
  spiralReverse: false,
  boxPerspective: 'one-point',
  boxVanishingX: 0.5,
  boxVanishingY: 0.05,
  boxDepth: 1,
  boxSecondVanishingX: 1.5,
  boxSecondVanishingY: 0.5,
  dipWidth: 4,
  dipThinning: 10,
  dipAngle: 30,
  dipMass: 2,
  dipFixation: -90,
  pressureSensitive: false,
  minWidth: 0.5,
  maxWidth: 2,
  pencilSmoothing: 15,
  pencilCap: 'round',
});

export interface InsertSize {
  width: number;
  height: number;
}
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Where a new element goes: centred in the visible part of the label, and
 * cascaded by one grid step whenever an element of the same kind already sits
 * exactly there, so repeated inserts never pile up invisibly. The cascade wraps
 * back to the area's top-left when it would leave the area.
 */
export function insertPlacement(
  existing: LabelElement[],
  type: InsertType | 'svg' | 'image',
  size: InsertSize,
  area: Bounds,
  step: number,
): Point {
  const stride = step > 0 && Number.isFinite(step) ? step : 1;
  const clamp = (point: Point): Point => ({
    x: round(Math.min(Math.max(area.x, point.x), Math.max(area.x, area.x + area.width - size.width))),
    y: round(Math.min(Math.max(area.y, point.y), Math.max(area.y, area.y + area.height - size.height))),
  });
  const occupied = (point: Point) =>
    existing.some(
      (item) =>
        item.type === type &&
        Math.abs(item.transform.x - point.x) < 0.005 &&
        Math.abs(item.transform.y - point.y) < 0.005,
    );
  let at = clamp({ x: area.x + (area.width - size.width) / 2, y: area.y + (area.height - size.height) / 2 });
  for (let attempt = 0; attempt < 400 && occupied(at); attempt++) {
    const next = { x: at.x + stride, y: at.y + stride };
    const fits =
      next.x + size.width <= area.x + area.width + 0.005 && next.y + size.height <= area.y + area.height + 0.005;
    at = fits ? clamp(next) : clamp({ x: area.x + (attempt % 7) * stride, y: area.y });
  }
  return at;
}

const defaultSize = (type: InsertType): InsertSize => ({
  width: type === 'text' ? 25 : 12,
  height: type === 'text' ? 7 : 12,
});

/** Adds a default element of the requested kind at `at` (or a sensible free spot) and selects it. */
export function insertElement(
  editor: EditorStore,
  type: InsertType,
  options: {
    at?: Point;
    size?: InsertSize;
    rotation?: number;
    commands?: PathCommand[];
    filled?: boolean;
    fillColor?: string;
    strokeCap?: 'butt' | 'round' | 'square';
    generator?: PathElement['generator'];
  } = {},
): LabelElement {
  if (type === 'nodes') throw new Error('Nodes is an editing tool and cannot insert an element.');
  const size = options.size ?? defaultSize(type);
  const at =
    options.at ??
    insertPlacement(
      editor.document.elements,
      type,
      size,
      visibleLabelArea(editor.view, editor.document.media),
      editor.view.gridSize,
    );
  const base = {
    id: uuid(),
    name: insertLabels[type],
    transform: { x: at.x, y: at.y, width: size.width, height: size.height, rotation: options.rotation ?? 0 },
    zIndex: editor.document.elements.length,
    visible: true,
    locked: false,
  };
  let element: LabelElement;
  if (type === 'text')
    element = {
      ...base,
      type,
      text: 'Text',
      fontFamily: 'sans-serif',
      // Millimetres: 4 mm sits inside the default 7 mm box with room for descenders.
      fontSize: 4,
      fontWeight: 400,
      horizontalAlign: 'left',
      verticalAlign: 'top',
      overflow: 'word-wrap',
    };
  else if (type === 'barcode') element = { ...base, type, value: '123456789', symbology: 'code128', showText: true };
  else if (type === 'qr') element = { ...base, type, value: 'https://makersbrain.com', errorCorrection: 'M' };
  else if (type === 'polygon')
    element = {
      ...base,
      type,
      strokeWidth: editor.toolDefaults.strokeWidth,
      filled: editor.toolDefaults.fillDefault,
      fillColor: editor.toolDefaults.fillColor,
      sides: editor.toolDefaults.sides,
      rounded: editor.toolDefaults.rounded,
      randomAmount: editor.toolDefaults.randomAmount,
      randomSeed: editor.toolDefaults.randomSeed,
    };
  else if (type === 'star')
    element = {
      ...base,
      type,
      strokeWidth: editor.toolDefaults.strokeWidth,
      filled: editor.toolDefaults.fillDefault,
      fillColor: editor.toolDefaults.fillColor,
      sides: editor.toolDefaults.sides,
      innerRadius: editor.toolDefaults.innerRadius,
      rounded: editor.toolDefaults.rounded,
      randomAmount: editor.toolDefaults.randomAmount,
      randomSeed: editor.toolDefaults.randomSeed,
    };
  else if (
    type === 'path' ||
    type === 'pen' ||
    type === 'pencil' ||
    type === 'spiral' ||
    type === 'dipPen' ||
    type === 'box3d'
  )
    element = {
      ...base,
      type: 'path',
      strokeWidth: editor.toolDefaults.strokeWidth,
      strokeCap: options.strokeCap,
      filled: options.filled ?? editor.toolDefaults.fillDefault,
      fillColor: options.fillColor ?? editor.toolDefaults.fillColor,
      commands:
        options.commands ??
        (type === 'spiral'
          ? spiralPathCommands(
              editor.toolDefaults.turns,
              editor.toolDefaults.divergence,
              editor.toolDefaults.spiralInnerRadius,
            )
          : type === 'box3d'
            ? box3dPathCommands(
                editor.toolDefaults.boxVanishingX,
                editor.toolDefaults.boxVanishingY,
                editor.toolDefaults.boxDepth,
                editor.toolDefaults.boxPerspective,
                editor.toolDefaults.boxSecondVanishingX,
                editor.toolDefaults.boxSecondVanishingY,
              )
            : [
                { kind: 'M', values: [0.05, 0.8] },
                { kind: 'C', values: [0.25, 0.05, 0.75, 0.95, 0.95, 0.2] },
              ]),
      ...(options.generator
        ? { generator: options.generator }
        : type === 'spiral'
          ? {
              generator: {
                kind: 'spiral' as const,
                turns: editor.toolDefaults.turns,
                divergence: editor.toolDefaults.divergence,
                innerRadius: editor.toolDefaults.spiralInnerRadius,
                reverse: false,
              },
            }
          : type === 'box3d'
            ? {
                generator: {
                  kind: 'box3d' as const,
                  perspective: editor.toolDefaults.boxPerspective,
                  vanishingX: editor.toolDefaults.boxVanishingX,
                  vanishingY: editor.toolDefaults.boxVanishingY,
                  depth: editor.toolDefaults.boxDepth,
                  secondVanishingX: editor.toolDefaults.boxSecondVanishingX,
                  secondVanishingY: editor.toolDefaults.boxSecondVanishingY,
                  faceFills: ['#ffffff', '#e8e8e8', '#d0d0d0', '#b8b8b8'],
                },
              }
            : type === 'dipPen'
              ? {
                  generator: {
                    kind: 'dipPen' as const,
                    widthMm: editor.toolDefaults.dipWidth,
                    thinning: editor.toolDefaults.dipThinning,
                    angle: editor.toolDefaults.dipAngle,
                    mass: editor.toolDefaults.dipMass,
                    fixation: editor.toolDefaults.dipFixation,
                  },
                }
              : {}),
    };
  else
    element = {
      ...base,
      type,
      strokeWidth: editor.toolDefaults.strokeWidth,
      filled: editor.toolDefaults.fillDefault,
      fillColor: editor.toolDefaults.fillColor,
    };
  editor.execute(addElement(element));
  editor.select([element.id]);
  return element;
}
