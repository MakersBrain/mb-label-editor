// SPDX-License-Identifier: AGPL-3.0-or-later
// The synthetic part of the v5 corpus: editor documents built with the editor's own model types and
// geometry helpers, one per theme of the checklist in docs/stories/e1-v6-schema.md, Appendix B.
// Every id, time and byte is fixed, so a run writes the same files on every machine.
import {
  assertV4Document,
  defaultDocument,
  type BarcodeElement,
  type Constraint,
  type DitherSettings,
  type GroupElement,
  type ImageElement,
  type LabelDocument,
  type LabelElement,
  type Media,
  type PathElement,
  type QrElement,
  type Resource,
  type ShapeElement,
  type SvgElement,
  type TextElement,
  type Transform,
} from '../../packages/studio-editor/src/model/model.js';
import { assertGroupInvariants } from '../../packages/studio-editor/src/core/commands.js';
import {
  box3dPathCommands,
  dipPenPathCommands,
  spiralPathCommands,
} from '../../packages/studio-editor/src/core/geometry/canvas-geometry.js';
import type { DocumentMeasurement } from '../../packages/studio-editor/src/engine/sdk-types.js';
import { resolveContinuousDocument } from '../../packages/studio-editor/src/output/continuous-media.js';
import { demoFont, rampPng, greyPng, resource, svgBytes } from './assets.js';

export const CREATED_AT = '2026-12-21T09:00:00.000Z';
export const MODIFIED_AT = '2026-12-21T10:30:00.000Z';

const box = (x: number, y: number, width: number, height: number, rotation = 0): Transform => ({
  x,
  y,
  width,
  height,
  rotation,
});
type Common = Pick<LabelElement, 'id' | 'name' | 'transform' | 'zIndex' | 'visible' | 'locked'> &
  Partial<Pick<LabelElement, 'opacity' | 'groupId' | 'constraints'>>;
const common = (id: string, transform: Transform, zIndex: number, more: Partial<Common> = {}): Common => ({
  id,
  name: more.name ?? id,
  transform,
  zIndex,
  visible: true,
  locked: false,
  ...more,
});
const text = (c: Common, value: string, more: Partial<TextElement> = {}): TextElement => ({
  ...c,
  type: 'text',
  text: value,
  fontFamily: 'sans-serif',
  fontSize: 3,
  fontWeight: 400,
  horizontalAlign: 'left',
  verticalAlign: 'top',
  overflow: 'word-wrap',
  lineHeight: 1.2,
  ...more,
});
const shape = (c: Common, type: ShapeElement['type'], more: Partial<ShapeElement> = {}): ShapeElement => ({
  ...c,
  type,
  strokeWidth: 0.4,
  filled: false,
  ...more,
});
const path = (c: Common, commands: PathElement['commands'], more: Partial<PathElement> = {}): PathElement => ({
  ...c,
  type: 'path',
  commands,
  strokeWidth: 0.4,
  filled: false,
  ...more,
});
const image = (
  c: Common,
  resourceId: string,
  dither: DitherSettings,
  more: Partial<ImageElement> = {},
): ImageElement => {
  const fit = more.fit ?? 'contain';
  return { ...c, ...aspect(c, fit === 'contain'), type: 'image', resourceId, fit, dither, invert: false, ...more };
};
const svg = (c: Common, resourceId: string): SvgElement => ({ ...c, ...aspect(c, true), type: 'svg', resourceId });
/**
 * The editor draws SVGs and contain-fit images letterboxed and saves them with `preserveAspect`
 * (sdk-document.ts:98-111); opened again they hold an `aspect` constraint, so documents start with it.
 */
const aspect = (c: Common, contained: boolean) =>
  contained && !c.constraints ? { constraints: [{ kind: 'aspect' } as Constraint] } : {};
const barcode = (
  c: Common,
  symbology: BarcodeElement['symbology'],
  value: string,
  more: Partial<BarcodeElement> = {},
) => ({ ...c, type: 'barcode', symbology, value, showText: true, ...more }) satisfies BarcodeElement;
const qr = (c: Common, errorCorrection: QrElement['errorCorrection'], value: string, more: Partial<QrElement> = {}) =>
  ({ ...c, type: 'qr', errorCorrection, value, ...more }) satisfies QrElement;
const group = (c: Common, childIds: string[]): GroupElement => ({ ...c, type: 'group', childIds });

function document(
  id: string,
  title: string,
  elements: LabelElement[],
  options: {
    media?: Partial<Media>;
    resources?: Resource[];
    fonts?: LabelDocument['fonts'];
    template?: LabelDocument['template'];
    extensions?: LabelDocument['extensions'];
  } = {},
): LabelDocument {
  const doc = defaultDocument(CREATED_AT);
  const result: LabelDocument = {
    ...doc,
    id,
    title,
    media: { ...doc.media, ...options.media },
    elements,
    resources: options.resources ?? [],
    fonts: options.fonts ?? [],
    ...(options.template ? { template: options.template } : {}),
    ...(options.extensions ? { extensions: options.extensions } : {}),
    modifiedAt: MODIFIED_AT,
  };
  assertV4Document(result);
  assertGroupInvariants(result);
  return result;
}
const fullMedia = (width: number, height: number): Partial<Media> => ({
  width,
  height,
  printableBounds: { x: 0, y: 0, width, height },
  safeArea: { x: 0, y: 0, width, height },
});

const smallRamp = resource('res-ramp', 'ramp.png', 'image/png', rampPng(40, 30));
const artwork = resource(
  'res-artwork',
  'artwork.svg',
  'image/svg+xml',
  svgBytes('<rect x="1" y="1" width="18" height="8" fill="none" stroke="#000"/><circle cx="10" cy="5" r="3"/>'),
);
const demo = demoFont('font-demo', 'Corpus Demo', 400, 'normal');
const demoItalic = demoFont('font-demo-italic', 'Corpus Demo', 400, 'italic');

/** Every element type, each barcode symbology and QR level, QR codes with and without `fitToBox`, code colours. */
function elements(): LabelDocument {
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000001',
    'Every element type',
    [
      text(common('text', box(2, 2, 30, 6), 0), 'Plain text'),
      image(common('image', box(34, 2, 12, 9), 1), smallRamp.id, { algorithm: 'threshold', threshold: 160 }),
      svg(common('svg', box(48, 2, 20, 10), 2), artwork.id),
      shape(common('line', box(2, 10, 30, 1), 3), 'line', { strokeWidth: 0.5, strokeColor: '#222222' }),
      shape(common('rectangle', box(2, 13, 10, 8), 4), 'rectangle', {
        strokeDash: 'solid',
        strokeCap: 'butt',
        strokeJoin: 'bevel',
      }),
      shape(common('ellipse', box(14, 13, 10, 8), 5), 'ellipse', {
        filled: true,
        fillColor: '#000000',
        strokeColor: '#444444',
      }),
      shape(common('triangle', box(26, 13, 10, 8), 6), 'triangle', {
        filled: true,
        fillColor: '#999999',
        strokeColor: '#111111',
      }),
      shape(common('polygon', box(38, 13, 8, 8), 7), 'polygon', {
        sides: 6,
        rounded: 0,
        randomAmount: 0,
        randomSeed: 1,
      }),
      shape(common('star', box(48, 13, 8, 8), 8), 'star', {
        sides: 5,
        innerRadius: 0.45,
        rounded: 0,
        randomAmount: 0,
        randomSeed: 1,
      }),
      path(common('path', box(58, 13, 10, 8), 9), [
        { kind: 'M', values: [0.05, 0.8] },
        { kind: 'C', values: [0.25, 0.05, 0.75, 0.95, 0.95, 0.2] },
      ]),
      barcode(common('code128', box(2, 23, 30, 10), 10), 'code128', 'MB-0042', { color: '#202020' }),
      barcode(common('ean13', box(34, 23, 30, 10), 11), 'ean13', '5901234123457', { showText: false }),
      barcode(common('upca', box(2, 35, 30, 10), 12), 'upca', '036000291452'),
      barcode(common('code39', box(34, 35, 30, 10), 13), 'code39', 'MB-42'),
      qr(common('qr-l', box(66, 23, 10, 10), 14), 'L', 'https://makersbrain.com/l'),
      qr(common('qr-m', box(66, 35, 10, 10), 15), 'M', 'https://makersbrain.com/m', { color: '#1a1a1a' }),
      qr(common('qr-q-fitted', box(78, 23, 10, 10), 16), 'Q', 'https://makersbrain.com/q', { fitToBox: true }),
      qr(common('qr-h-fitted', box(78, 35, 10, 10), 17), 'H', 'https://makersbrain.com/h', {
        fitToBox: true,
        quietZone: 2,
        color: '#303030',
      }),
    ],
    { media: fullMedia(90, 48), resources: [smallRamp, artwork] },
  );
}

/** Groups: nesting, empty, interleaved paint order, hidden, locked, opacity at two levels, zones. */
function groups(): LabelDocument {
  const g = (id: string) => ({ groupId: id });
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000002',
    'Groups',
    [
      shape(common('outer-rect', box(2, 2, 12, 8), 0, g('outer')), 'rectangle', { filled: true, fillColor: '#000000' }),
      shape(common('inner-ellipse', box(4, 4, 8, 6), 1, { ...g('inner'), opacity: 0.6 }), 'ellipse', {
        filled: true,
        fillColor: '#000000',
      }),
      text(common('inner-text', box(2, 11, 14, 4), 2, g('inner')), 'Nested'),
      group(common('inner', box(2, 4, 14, 11), 3, { ...g('outer'), opacity: 0.5 }), ['inner-ellipse', 'inner-text']),
      group(common('outer', box(2, 2, 14, 13), 4, { opacity: 0.8 }), ['outer-rect', 'inner']),
      shape(common('first', box(20, 2, 10, 6), 5, g('interleaved')), 'rectangle', { strokeDash: 'dashed' }),
      shape(common('between', box(22, 4, 10, 6), 6), 'ellipse', { filled: true, fillColor: '#000000' }),
      shape(common('last', box(24, 6, 10, 6), 7, g('interleaved')), 'rectangle', {
        filled: true,
        fillColor: '#000000',
      }),
      group(common('interleaved', box(20, 2, 14, 10), 8), ['first', 'last']),
      group(common('empty', box(40, 2, 5, 5), 9), []),
      shape(common('hidden-child', box(2, 18, 10, 6), 10, g('hidden')), 'rectangle'),
      text(common('hidden-hidden', box(2, 25, 14, 4), 11, { ...g('hidden'), visible: false }), 'Hidden twice'),
      qr(common('hidden-fitted-qr', box(14, 18, 10, 10), 12, g('hidden')), 'M', 'hidden', { fitToBox: true }),
      group(common('hidden', box(2, 18, 22, 11), 13, { visible: false }), [
        'hidden-child',
        'hidden-hidden',
        'hidden-fitted-qr',
      ]),
      shape(common('locked-child', box(28, 18, 10, 6), 14, g('locked')), 'ellipse'),
      text(common('locked-locked', box(28, 25, 14, 4), 15, { ...g('locked'), locked: true }), 'Locked twice'),
      group(common('locked', box(28, 18, 14, 11), 16, { locked: true }), ['locked-child', 'locked-locked']),
      text(common('zone-inherits', box(2, 32, 20, 4), 17, g('zoned')), 'Group zone'),
      text(
        common('zone-own', box(32, 32, 20, 4), 18, { ...g('zoned'), constraints: [{ kind: 'zone', value: 'right' }] }),
        'Own zone',
      ),
      group(common('zoned', box(2, 32, 50, 4), 19, { constraints: [{ kind: 'zone', value: 'left' }] }), [
        'zone-inherits',
        'zone-own',
      ]),
    ],
    {
      media: {
        ...fullMedia(60, 40),
        zones: [
          { id: 'left', name: 'left', x: 0, y: 30, width: 30, height: 10 },
          { id: 'right', name: 'right', x: 30, y: 30, width: 30, height: 10 },
        ],
      },
    },
  );
}

/** Shapes the editor prints as SVG drawings (thermal-svg.ts:13-23), with every paint the editor state keeps. */
function shapesDrawn(): LabelDocument {
  const turns = 3;
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000003',
    'Shapes printed as drawings',
    [
      shape(common('linear-gradient', box(2, 2, 12, 8), 0), 'rectangle', {
        filled: true,
        fillColor: '#000000',
        fillGradient: {
          type: 'linear',
          angle: 45,
          stops: [
            { offset: 0, color: '#000000' },
            { offset: 1, color: '#ffffff', opacity: 0.5 },
          ],
        },
      }),
      shape(common('radial-gradient', box(16, 2, 12, 8), 1), 'triangle', {
        filled: true,
        fillGradient: {
          type: 'radial',
          angle: 0,
          stops: [
            { offset: 0, color: '#ffffff' },
            { offset: 0.6, color: '#808080' },
            { offset: 1, color: '#000000' },
          ],
        },
      }),
      shape(common('dots', box(30, 2, 12, 8), 2), 'ellipse', {
        filled: true,
        fillPattern: { type: 'dots', foreground: '#000000', background: '#ffffff', scale: 2 },
      }),
      shape(common('diagonal', box(44, 2, 12, 8), 3), 'rectangle', {
        filled: true,
        strokeJoin: 'round',
        fillPattern: { type: 'diagonal', foreground: '#000000', background: '#ffffff', scale: 1 },
      }),
      shape(common('grid', box(58, 2, 8, 8), 4, { opacity: 0.7 }), 'polygon', {
        filled: true,
        sides: 5,
        rounded: 0.2,
        randomAmount: 0,
        randomSeed: 1,
        strokeCap: 'butt',
        strokeJoin: 'bevel',
        fillPattern: { type: 'grid', foreground: '#000000', background: '#ffffff', scale: 3 },
      }),
      shape(common('dashed', box(2, 12, 24, 1), 5), 'line', {
        strokeWidth: 0.5,
        strokeDash: 'dashed',
        strokeColor: '#333333',
      }),
      shape(common('dotted', box(2, 15, 24, 1), 6), 'line', { strokeWidth: 0.5, strokeDash: 'dotted' }),
      shape(common('round-cap', box(2, 18, 24, 1), 7), 'line', { strokeWidth: 1, strokeCap: 'round' }),
      shape(common('square-cap', box(2, 21, 24, 1), 8), 'line', { strokeWidth: 1, strokeCap: 'square' }),
      shape(common('rounded', box(30, 12, 12, 8), 9), 'rectangle', { cornerRadius: 2, strokeJoin: 'miter' }),
      shape(common('dashed-ellipse', box(44, 12, 12, 8), 10, { visible: false }), 'ellipse', { strokeDash: 'dashed' }),
      shape(common('star', box(58, 12, 8, 8), 11), 'star', {
        filled: true,
        fillColor: '#000000',
        sides: 7,
        innerRadius: 0.4,
        rounded: 0,
        randomAmount: 0.3,
        randomSeed: 7,
        strokeDash: 'solid',
      }),
      path(common('spiral', box(2, 24, 12, 12), 12), spiralPathCommands(turns, 1, 0.1, true), {
        generator: { kind: 'spiral', turns, divergence: 1, innerRadius: 0.1, reverse: true },
      }),
      path(common('box3d-one', box(16, 24, 12, 12), 13), box3dPathCommands(0.5, 0.05, 1, 'one-point', 1.5, 0.5), {
        generator: {
          kind: 'box3d',
          perspective: 'one-point',
          vanishingX: 0.5,
          vanishingY: 0.05,
          depth: 1,
          secondVanishingX: 1.5,
          secondVanishingY: 0.5,
          faceFills: ['#ffffff', '#e8e8e8', '#d0d0d0', '#b8b8b8'],
        },
      }),
      path(common('box3d-two', box(30, 24, 12, 12), 14), box3dPathCommands(-0.5, 0.1, 0.8, 'two-point', 1.5, 0.1), {
        generator: {
          kind: 'box3d',
          perspective: 'two-point',
          vanishingX: -0.5,
          vanishingY: 0.1,
          depth: 0.8,
          secondVanishingX: 1.5,
          secondVanishingY: 0.1,
        },
      }),
      path(common('dip-pen', box(44, 24, 20, 6), 15), dipPenPathCommands(10, 30, 2, -90, true, 0.5, 2), {
        filled: true,
        fillColor: '#000000',
        strokeWidth: 0,
        generator: {
          kind: 'dipPen',
          widthMm: 4,
          thinning: 10,
          angle: 30,
          mass: 2,
          fixation: -90,
          pressureSensitive: true,
          minWidth: 0.5,
          maxWidth: 2,
        },
      }),
      path(
        common('outlined-text', box(44, 32, 12, 6), 16),
        [
          { kind: 'M', values: [0, 1] },
          { kind: 'L', values: [0.5, 0] },
          { kind: 'L', values: [1, 1] },
          { kind: 'Z', values: [] },
          { kind: 'M', values: [0.3, 0.6] },
          { kind: 'Q', values: [0.5, 0.4, 0.7, 0.6] },
          { kind: 'Z', values: [] },
        ],
        {
          filled: true,
          fillColor: '#000000',
          fillRule: 'evenodd',
          sourceText: 'A',
          sourceFontResourceId: demo.id,
        },
      ),
      path(
        common('nonzero', box(58, 32, 8, 6), 17, { locked: true }),
        [
          { kind: 'M', values: [0, 0] },
          { kind: 'L', values: [1, 0] },
          { kind: 'L', values: [1, 1] },
          { kind: 'Z', values: [] },
        ],
        { filled: true, fillRule: 'nonzero', strokeCap: 'round', strokeJoin: 'round' },
      ),
      path(common('spiral-forward', box(2, 37, 6, 3), 18), spiralPathCommands(2, 1, 0, false), {
        generator: { kind: 'spiral', turns: 2, divergence: 1, innerRadius: 0, reverse: false },
      }),
      path(common('dip-pen-plain', box(10, 37, 20, 3), 19), dipPenPathCommands(20, 45, 1, 0, false, 0.5, 2), {
        filled: true,
        fillColor: '#000000',
        strokeWidth: 0,
        generator: {
          kind: 'dipPen',
          widthMm: 2,
          thinning: 20,
          angle: 45,
          mass: 1,
          fixation: 0,
          pressureSensitive: false,
          minWidth: 0.5,
          maxWidth: 2,
        },
      }),
    ],
    { media: fullMedia(70, 40), fonts: [demo] },
  );
}

/** Text: runs, faces, alignments, overflow modes, line height absent and set, text paths. */
function textDocument(): LabelDocument {
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000004',
    'Text',
    [
      text(common('top-left', box(2, 2, 24, 6), 0), 'Top left, no wrap', {
        overflow: 'no-wrap',
        lineHeight: undefined,
      }),
      text(common('middle-center', box(28, 2, 24, 8), 1), 'Middle centre with word wrap', {
        horizontalAlign: 'center',
        verticalAlign: 'middle',
        overflow: 'word-wrap',
        lineHeight: 1.5,
      }),
      text(common('bottom-right', box(54, 2, 24, 6), 2), 'Bottom right clipped', {
        horizontalAlign: 'right',
        verticalAlign: 'bottom',
        overflow: 'clip',
        color: '#404040',
      }),
      text(common('shrink', box(2, 10, 20, 5), 3), 'Shrink to fit a long line of text', {
        overflow: 'shrink-to-fit',
        fontStyle: 'italic',
        underline: true,
        runs: [{ text: 'Shrink to fit ' }, { text: 'a long line of text', underline: false }],
      }),
      text(common('auto-height', box(24, 10, 20, 5), 4), 'Auto height grows with its text', {
        overflow: 'auto-height',
        letterSpacing: 0.25,
        fontWeight: 700,
      }),
      text(common('embedded', box(46, 10, 30, 8), 5), 'AAA AA', {
        fontFamily: demo.family,
        fontResourceId: demo.id,
        fontSize: 5,
      }),
      text(common('runs', box(2, 20, 76, 8), 6), 'AA plain AA', {
        fontFamily: demo.family,
        fontResourceId: demo.id,
        fontSize: 4,
        runs: [
          { text: 'AA', fontSize: 6, color: '#333333' },
          { text: ' plain ', fontFamily: 'sans-serif', fontWeight: 400 },
          { text: 'AA', fontStyle: 'italic', underline: true, letterSpacing: 0.3 },
        ],
      }),
      text(common('runs-shared-face', box(2, 30, 76, 8), 7), 'AA and AA', {
        fontSize: 4,
        runs: [
          { text: 'AA', fontFamily: demo.family, fontWeight: 400, fontResourceId: demoItalic.id, fontStyle: 'italic' },
          { text: ' and ' },
          {
            text: 'AA',
            fontFamily: demo.family,
            fontWeight: 400,
            fontResourceId: demoItalic.id,
            fontSize: 5,
            fontStyle: 'italic',
          },
        ],
      }),
      path(common('baseline', box(2, 40, 40, 6), 8), [
        { kind: 'M', values: [0, 1] },
        { kind: 'Q', values: [0.5, 0, 1, 1] },
      ]),
      text(common('on-path', box(2, 40, 40, 6), 9), 'Text on a path', { textPathId: 'baseline', textPathOffset: 25 }),
      shape(common('frame', box(46, 40, 30, 6), 10), 'rectangle'),
      text(common('on-rectangle', box(46, 40, 30, 6), 11), 'Path target is a rectangle', {
        textPathId: 'frame',
        textPathOffset: 0,
      }),
      text(common('italic-normal-run', box(2, 47, 40, 3), 12), 'Italic upright', {
        fontStyle: 'italic',
        runs: [{ text: 'Italic ' }, { text: 'upright', fontStyle: 'normal' }],
      }),
    ],
    { media: fullMedia(80, 50), fonts: [demo, demoItalic] },
  );
}

const KINDS = ['text', 'image', 'svg', 'line', 'rectangle', 'ellipse', 'triangle', 'barcode', 'qr', 'group'] as const;

/**
 * Fields every element has, for each of the ten v5 element kinds: inside a group, with a zone and without
 * one, with opacity and rotation; plus a long name, an id the v6 pattern refuses, a long title and another
 * program's extension.
 */
function commonDocument(): LabelDocument {
  const elements: LabelElement[] = [];
  const children: string[] = [];
  let z = 0;
  const make = (kind: (typeof KINDS)[number], id: string, c: Common): LabelElement[] => {
    switch (kind) {
      case 'text':
        return [text(c, 'Common')];
      case 'image':
        return [image(c, smallRamp.id, { algorithm: 'auto', threshold: 128 }, { fit: 'stretch' })];
      case 'svg':
        return [svg(c, artwork.id)];
      case 'line':
      case 'rectangle':
      case 'ellipse':
      case 'triangle':
        return [shape(c, kind)];
      case 'barcode':
        return [barcode(c, 'code128', '42')];
      case 'qr':
        return [qr(c, 'M', 'common')];
      case 'group': {
        const child = shape(common(`${id}-child`, c.transform, c.zIndex, { groupId: id }), 'rectangle');
        return [child, group({ ...c, zIndex: c.zIndex + 1 }, [child.id])];
      }
    }
  };
  KINDS.forEach((kind, index) => {
    for (const variant of ['zone', 'aspect'] as const) {
      const id = `${kind}-${variant}`;
      const x = 2 + (index % 5) * 14;
      const y = 2 + Math.floor(index / 5) * 20 + (variant === 'zone' ? 0 : 10);
      const constraints: Constraint[] =
        variant === 'zone'
          ? [{ kind: 'zone', value: index % 2 ? 'right' : 'left' }, { kind: 'inside-media' }]
          : [{ kind: 'aspect' }, { kind: 'min-size', value: 2 }];
      const made = make(
        kind,
        id,
        common(id, box(x, y, 12, 8, variant === 'zone' ? 0 : 15), z, {
          groupId: 'all',
          opacity: 0.7,
          constraints,
          // Each kind also hidden once and locked once, so both values of `visible` and `locked` appear.
          ...(variant === 'zone' ? { locked: true } : { visible: false }),
        }),
      );
      z += made.length;
      elements.push(...made);
      children.push(id);
    }
  });
  elements.push(
    group(common('all', box(2, 2, 68, 38), z++), children),
    shape(
      common('élément 1', box(2, 42, 20, 4), z++, {
        name: `A name longer than 256 characters: ${'long name '.repeat(26)}end`,
      }),
      'rectangle',
    ),
    shape(
      common('drawn-constrained', box(24, 42, 6, 6), z++, {
        constraints: [
          { kind: 'aspect' },
          { kind: 'zone', value: 'left' },
          { kind: 'min-size', value: 1.5 },
          { kind: 'inside-media' },
        ],
      }),
      'star',
      { sides: 5, innerRadius: 0.5, rounded: 0, randomAmount: 0, randomSeed: 1, filled: true },
    ),
  );
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000005',
    `A title longer than 256 characters: ${'long title '.repeat(24)}end`,
    elements,
    {
      media: {
        ...fullMedia(72, 50),
        zones: [
          { id: 'left', name: 'left', x: 0, y: 0, width: 36, height: 50 },
          { id: 'right', name: 'right', x: 36, y: 0, width: 36, height: 50 },
        ],
      },
      resources: [smallRamp, artwork],
      extensions: { 'acme.labeller:origin': { tool: 'Acme Labeller', version: 3 } },
    },
  );
}

const tinyRamp = (id: string, name: string, shade: number) =>
  resource(
    id,
    name,
    'image/png',
    greyPng(8, 8, (x, y) => (x + y) * 8 + shade),
  );

/** A rectangle label with every media setting: bleed, safe area, paper, background, marks, cut line, zones. */
function mediaRectangle(): LabelDocument {
  const logo = tinyRamp('res-media', 'media.png', 40);
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000006',
    'Rectangle media',
    [
      text(common('in-zone', box(2, 2, 26, 6), 0, { constraints: [{ kind: 'zone', value: 'front' }] }), 'Front'),
      image(common('media-image', box(4, 10, 20, 20), 1), logo.id, { algorithm: 'atkinson', threshold: 128 }),
    ],
    {
      media: {
        width: 60,
        height: 40,
        printableBounds: { x: 2, y: 1, width: 56, height: 38 },
        safeArea: { x: 3, y: 3, width: 54, height: 34 },
        bleedMm: 2,
        paperColor: '#f5f0e6',
        background: '#eeeeee',
        registrationMarks: true,
        showCutLine: true,
        orientation: 'landscape',
        zones: [
          { id: 'front', name: 'front', x: 0, y: 0, width: 30, height: 40 },
          { id: 'back', name: 'back', x: 30, y: 0, width: 30, height: 40, cloneOf: 'front' },
        ],
      },
      resources: [logo],
    },
  );
}

function mediaRound(): LabelDocument {
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000007',
    'Round media',
    [
      shape(common('rim', box(1, 1, 38, 38), 0), 'ellipse', { strokeWidth: 0.8 }),
      text(common('centre', box(5, 15, 30, 10), 1), 'Round', {
        horizontalAlign: 'center',
        verticalAlign: 'middle',
        fontSize: 5,
      }),
    ],
    {
      media: {
        ...fullMedia(40, 40),
        shape: 'round',
        orientation: 'portrait',
        showCutLine: false,
        registrationMarks: false,
        bleedMm: 0,
      },
    },
  );
}

function mediaContinuousFixed(): LabelDocument {
  const logo = tinyRamp('res-roll', 'roll.png', 80);
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000008',
    'Continuous, fixed length',
    [
      text(common('roll-text', box(2, 2, 46, 6), 0), 'Fixed cut length'),
      image(common('roll-image', box(2, 10, 20, 20), 1), logo.id, { algorithm: 'bayer', threshold: 128 }),
    ],
    {
      media: {
        ...fullMedia(50, 40),
        shape: 'continuous',
        continuousSettings: {
          version: 1,
          lengthMode: 'fixed',
          fixedLengthMm: 40,
          leadingMarginMm: 2,
          trailingMarginMm: 3,
          preferredMinimumLengthMm: 20,
          preferredMaximumLengthMm: 100,
          batchLengthMode: 'per-record',
        },
      },
      resources: [logo],
    },
  );
}

/**
 * The editor only saves a fit-content label after resolving its length from the SDK's measurement. Here
 * the measurement is the elements' own boxes, which is what the SDK reports for unrotated shapes.
 */
export function boxMeasurement(document: LabelDocument): DocumentMeasurement {
  return {
    layoutVersion: 'corpus-element-boxes',
    elements: document.elements
      .filter((element) => element.type !== 'group')
      .map((element) => ({
        instanceId: element.id,
        sourceElementId: element.id,
        bounds: {
          x: element.transform.x,
          y: element.transform.y,
          width: element.transform.width,
          height: element.transform.height,
        },
      })),
  };
}
function mediaContinuousFit(): LabelDocument {
  const source = document(
    '9b0c2f0e-1111-4c6e-9a51-000000000009',
    'Continuous, fit to content',
    [
      text(common('fit-text', box(2, 2, 46, 6), 0), 'Fit to content'),
      shape(common('fit-rule', box(2, 20, 46, 1), 1), 'line'),
    ],
    {
      media: {
        ...fullMedia(50, 60),
        shape: 'continuous',
        continuousSettings: {
          version: 1,
          lengthMode: 'fit-content',
          fixedLengthMm: 60,
          leadingMarginMm: 1,
          trailingMarginMm: 2,
          batchLengthMode: 'uniform-longest',
        },
      },
    },
  );
  return resolveContinuousDocument(source, boxMeasurement(source)).document;
}

/** Image fits, crops on a 1,000-pixel side and on others, per-image dithers, invert. */
function images(): LabelDocument {
  const wide = resource('res-1000', 'ramp-1000.png', 'image/png', rampPng(1000, 8));
  const wider = resource('res-1200', 'ramp-1200.png', 'image/png', rampPng(1200, 4));
  const copy = { ...smallRamp, id: 'res-ramp-copy', name: 'ramp copy.png' };
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000010',
    'Images',
    [
      image(common('contain', box(2, 2, 18, 12), 0), smallRamp.id, { algorithm: 'floyd-steinberg', threshold: 128 }),
      image(
        common('cover', box(22, 2, 18, 12), 1),
        copy.id,
        { algorithm: 'floyd-steinberg', threshold: 128 },
        { fit: 'cover' },
      ),
      image(
        common('stretch', box(42, 2, 18, 12), 2),
        smallRamp.id,
        { algorithm: 'atkinson', threshold: 100 },
        { fit: 'stretch' },
      ),
      image(
        common('crop-1000', box(2, 16, 28, 6), 3),
        wide.id,
        { algorithm: 'bayer', threshold: 128 },
        { fit: 'stretch', crop: { x: 0.2, y: 0, width: 0.5, height: 1 } },
      ),
      image(
        common('crop-1200', box(32, 16, 18, 6), 4),
        wider.id,
        { algorithm: 'threshold', threshold: 90 },
        { fit: 'stretch', crop: { x: 0.2, y: 0, width: 0.5, height: 1 } },
      ),
      image(
        common('crop-whole-1200', box(2, 24, 28, 4), 5),
        wider.id,
        { algorithm: 'auto', threshold: 128 },
        { fit: 'stretch', crop: { x: 0, y: 0, width: 1, height: 1 } },
      ),
      image(
        common('inverted', box(52, 16, 18, 12), 6),
        smallRamp.id,
        { algorithm: 'floyd-steinberg', threshold: 128 },
        { invert: true },
      ),
    ],
    { media: fullMedia(72, 30), resources: [smallRamp, copy, wide, wider] },
  );
}

/**
 * A partial crop of an image smaller than the crop's numbers: v5 reads them as pixels (decision 4 of the
 * stories), so the crop starts past the image and today's renderer refuses the label. Its own file, so
 * the other images still record their dots.
 */
function imageCropSmall(): LabelDocument {
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000014',
    'Crop of a small image',
    [
      image(
        common('crop-small', box(2, 2, 18, 12), 0),
        smallRamp.id,
        { algorithm: 'auto', threshold: 128 },
        { crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } },
      ),
    ],
    { media: fullMedia(22, 16), resources: [smallRamp] },
  );
}

/** Template data: labelled fields, a derived column, a quantity field, records and the current record. */
function template(): LabelDocument {
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000011',
    'Template',
    [
      text(common('name', box(2, 2, 36, 6), 0), '{{name}}', { fontSize: 4 }),
      text(common('price', box(2, 9, 36, 5), 1), '{{price}} EUR'),
      text(common('caption', box(2, 15, 36, 5), 2), '{{caption}}'),
      qr(common('record-qr', box(40, 2, 16, 16), 3), 'M', '{{name}}', { fitToBox: true }),
    ],
    {
      media: fullMedia(60, 22),
      template: {
        fields: ['name', 'price', 'qty'],
        fieldLabels: { name: 'Product', price: 'Price', qty: 'Copies', caption: 'Caption' },
        quantityField: 'qty',
        derived: [{ name: 'caption', expression: '{{name}} at {{price}}' }],
        records: [
          { name: 'Alpha', price: '1.00', qty: '2' },
          { name: 'Beta', price: '2.50', qty: '1' },
        ],
        currentRecord: 1,
      },
    },
  );
}

/** Resource origins of every source kind and an unknown one, two ids with the same bytes, a shared font. */
function resources(): LabelDocument {
  const sources = ['browser', 'drive', 'library', 'external', 'team', 'mystery'];
  const items: Resource[] = sources.map((source, index) => ({
    ...tinyRamp(`res-${source}`, `${source}.png`, index * 30),
    origin: { key: `${source}::item-${index + 1}`, source },
  }));
  const { origin: _origin, ...first } = items[0]!;
  const twin: Resource = { ...first, id: 'res-browser-twin', name: 'browser twin.png' };
  const font = demoFont('font-library', 'Corpus Demo', 400, 'normal', {
    key: 'library::corpus-demo',
    source: 'library',
  });
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000012',
    'Resources',
    [
      ...[...items, twin].map((item, index) =>
        image(common(`image-${item.id}`, box(2 + index * 9, 2, 8, 8), index), item.id, {
          algorithm: 'auto',
          threshold: 128,
        }),
      ),
      text(common('shared-face', box(2, 12, 60, 8), 7), 'AA, AA', {
        fontFamily: 'sans-serif',
        fontSize: 4,
        runs: [
          { text: 'AA', fontFamily: font.family, fontWeight: 400, fontResourceId: font.id, fontSize: 5 },
          { text: ', ' },
          { text: 'AA', fontFamily: font.family, fontWeight: 400, fontResourceId: font.id, fontSize: 6 },
        ],
      }),
    ],
    { media: fullMedia(66, 22), resources: [...items, twin], fonts: [font] },
  );
}

/** Colours in every form the editor keeps: named, rgb(), rgba(), short hex, hex with alpha, transparent, unparseable. */
function colours(): LabelDocument {
  const forms = ['navy', 'rgb(10, 20, 30)', 'rgba(200, 0, 0, 0.5)', '#c63', '#33669980', 'transparent', 'not-a-colour'];
  return document(
    '9b0c2f0e-1111-4c6e-9a51-000000000013',
    'Colours',
    [
      ...forms.map((colour, index) =>
        shape(common(`fill-${index + 1}`, box(2 + index * 9, 2, 8, 8), index), 'rectangle', {
          filled: true,
          fillColor: colour,
          strokeColor: forms[(index + 1) % forms.length],
        }),
      ),
      shape(common('stroke-line', box(2, 12, 60, 1), 7), 'line', { strokeColor: 'rebeccapurple', strokeWidth: 0.6 }),
      text(common('run-colours', box(2, 15, 60, 8), 8), 'navy rgba short', {
        color: '#101010',
        runs: [
          { text: 'navy', color: 'navy' },
          { text: ' rgba ', color: 'rgba(0, 0, 0, 0.4)' },
          { text: 'short', color: '#333' },
        ],
      }),
    ],
    { media: { ...fullMedia(66, 25), paperColor: 'rgb(250, 248, 240)', background: '#ffffff' } },
  );
}

export interface SyntheticEntry {
  name: string;
  document: LabelDocument;
}
export function syntheticCorpus(): SyntheticEntry[] {
  return [
    { name: 'elements', document: elements() },
    { name: 'groups', document: groups() },
    { name: 'shapes-drawn', document: shapesDrawn() },
    { name: 'text', document: textDocument() },
    { name: 'common', document: commonDocument() },
    { name: 'media-rectangle', document: mediaRectangle() },
    { name: 'media-round', document: mediaRound() },
    { name: 'media-continuous-fixed', document: mediaContinuousFixed() },
    { name: 'media-continuous-fit', document: mediaContinuousFit() },
    { name: 'images', document: images() },
    { name: 'image-crop-small', document: imageCropSmall() },
    { name: 'template', document: template() },
    { name: 'resources', document: resources() },
    { name: 'colours', document: colours() },
  ];
}

/** The four v5 files of Appendix A, copied as they are, under the corpus name each gets. */
export const KNOWN_FILES = [
  { name: 'atelier-products', path: 'integrations/google-sheets/atelier-products.mbs.json' },
  { name: 'example-label', path: 'integrations/google-sheets/example-label.json' },
  { name: 'product-label', path: 'tests/fixtures/product-label.mbs.json' },
  { name: 'sdk-v5-text', path: 'packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json' },
] as const;
