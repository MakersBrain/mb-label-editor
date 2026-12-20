// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import { defaultDocument } from '../src/model/model.js';
import { fromSdkDocument, toSdkDocument } from '../src/engine/sdk-document.js';

it('lowers editable star shapes to hashed SVG resources and restores them', () => {
  const document = defaultDocument();
  document.elements = [
    {
      id: 'star',
      name: 'Star',
      type: 'star',
      transform: { x: 2, y: 3, width: 12, height: 10, rotation: 7 },
      zIndex: 0,
      visible: true,
      locked: false,
      strokeWidth: 0.3,
      filled: true,
      fillColor: 'black',
      sides: 7,
      innerRadius: 0.35,
    },
  ];

  const sdk = toSdkDocument(document);
  expect(sdk.elements[0]).toMatchObject({ type: 'svg', resource: 'thermal-svg-star' });
  expect(sdk.resources).toHaveLength(1);
  expect(sdk.resources[0]).toMatchObject({ mediaType: 'image/svg+xml' });
  expect(sdk.resources[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  expect(atob(sdk.resources[0].dataBase64)).toContain('<polygon');

  expect(fromSdkDocument(sdk).elements[0]).toMatchObject({ type: 'star', sides: 7, innerRadius: 0.35 });
});

it('keeps editable gradients in thermal SVG fallbacks', () => {
  const document = defaultDocument();
  document.elements = [
    {
      id: 'path',
      name: 'Gradient path',
      type: 'path',
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
      strokeWidth: 0.2,
      filled: true,
      fillGradient: {
        type: 'linear',
        angle: 90,
        stops: [
          { offset: 0, color: '#111111' },
          { offset: 1, color: '#eeeeee' },
        ],
      },
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 0] },
        { kind: 'L', values: [1, 1] },
        { kind: 'Z', values: [] },
      ],
    },
  ];
  const sdk = toSdkDocument(document);
  const resource = sdk.resources.find((item) => item.id === 'thermal-svg-path');
  expect(resource).toBeDefined();
  expect(atob(resource!.dataBase64)).toContain('<linearGradient');
  expect(atob(resource!.dataBase64)).toContain('url(#gradient-path)');
});

it('renders generated box faces with separate fills in thermal SVG', () => {
  const document = defaultDocument();
  document.elements = [
    {
      id: 'box',
      name: 'Box',
      type: 'path',
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
      strokeWidth: 0.2,
      filled: true,
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 0] },
        { kind: 'Z', values: [] },
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [0.5, 0.5] },
      ],
      generator: {
        kind: 'box3d',
        perspective: 'one-point',
        vanishingX: 0.5,
        vanishingY: 0.05,
        depth: 1,
        secondVanishingX: 1.5,
        secondVanishingY: 0.5,
        faceFills: ['#111111', '#222222'],
      },
    },
  ];
  const sdk = toSdkDocument(document);
  const resource = sdk.resources.find((item) => item.id === 'thermal-svg-box');
  expect(resource).toBeDefined();
  const svg = atob(resource!.dataBase64);
  expect(svg).toContain('fill="#111111"');
  expect(svg).toContain('fill="#222222"');
});

it('restores gradients on native shape elements through SDK metadata', () => {
  const document = defaultDocument();
  document.elements = [
    {
      id: 'rectangle',
      name: 'Gradient rectangle',
      type: 'rectangle',
      transform: { x: 1, y: 2, width: 12, height: 6, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
      strokeWidth: 0.2,
      filled: true,
      fillGradient: {
        type: 'radial',
        angle: 0,
        stops: [
          { offset: 0, color: 'black' },
          { offset: 1, color: 'white' },
        ],
      },
    },
  ];
  const restored = fromSdkDocument(toSdkDocument(document));
  expect(restored.elements[0]).toMatchObject({
    fillGradient: {
      type: 'radial',
      stops: [
        { offset: 0, color: 'black' },
        { offset: 1, color: 'white' },
      ],
    },
  });
});

it('round-trips bleed, safe area, and trim-line preferences through SDK metadata', () => {
  const document = defaultDocument();
  document.media.bleedMm = 2;
  document.media.safeArea = { x: 3, y: 4, width: 44, height: 22 };
  document.media.showCutLine = true;
  const restored = fromSdkDocument(toSdkDocument(document));
  expect(restored.media).toMatchObject({
    bleedMm: 2,
    safeArea: { x: 3, y: 4, width: 44, height: 22 },
    showCutLine: true,
  });
});

it('keeps built-in patterns in thermal SVG fallbacks', () => {
  const document = defaultDocument();
  document.elements = [
    {
      id: 'path-pattern',
      name: 'Pattern path',
      type: 'path',
      transform: { x: 0, y: 0, width: 10, height: 10, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
      strokeWidth: 0.2,
      filled: true,
      fillPattern: { type: 'dots', foreground: 'black', background: 'white', scale: 2 },
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 0] },
        { kind: 'L', values: [1, 1] },
        { kind: 'Z', values: [] },
      ],
    },
  ];
  const sdk = toSdkDocument(document);
  const resource = sdk.resources.find((item) => item.id === 'thermal-svg-path-pattern');
  expect(resource).toBeDefined();
  expect(atob(resource!.dataBase64)).toContain('<pattern');
  expect(atob(resource!.dataBase64)).toContain('url(#pattern-path-pattern)');
});

it('sends shapes with paint the SDK cannot draw natively as SVG, and keeps plain ones native', () => {
  const document = defaultDocument();
  const shape = (id: string, type: 'rectangle' | 'ellipse' | 'line', extra: object) => ({
    id,
    name: id,
    type,
    transform: { x: 2, y: 2, width: 20, height: 8, rotation: 0 },
    zIndex: 0,
    visible: true,
    locked: false,
    strokeWidth: 0.4,
    filled: type !== 'line',
    ...extra,
  });
  document.elements = [
    shape('plain', 'rectangle', { fillColor: '#336699', opacity: 0.5 }),
    shape('rounded', 'rectangle', { cornerRadius: 2, fillColor: '#336699', opacity: 0.5 }),
    shape('gradient', 'ellipse', {
      fillGradient: {
        type: 'linear',
        angle: 0,
        stops: [
          { offset: 0, color: '#000000' },
          { offset: 1, color: '#ffffff' },
        ],
      },
    }),
    shape('dashed', 'line', { strokeDash: 'dashed', strokeColor: 'red' }),
  ] as typeof document.elements;

  const sdk = toSdkDocument(document);
  expect(sdk.elements[0]).toMatchObject({ type: 'rectangle', fillColor: '#336699', opacityPermille: 500 });
  expect(sdk.elements.slice(1).map((element) => element.type)).toEqual(['svg', 'svg', 'svg']);
  // The drawing carries the opacity, so the element must not apply it a second time.
  expect(sdk.elements[1]).not.toHaveProperty('opacityPermille');
  const drawing = (id: string) =>
    atob(sdk.resources.find((resource) => resource.id === `thermal-svg-${id}`)!.dataBase64);
  expect(drawing('rounded')).toMatch(/<rect [^>]*rx="2"[^>]*opacity="0.5"/);
  expect(drawing('gradient')).toContain('<linearGradient');
  expect(drawing('dashed')).toMatch(/<line [^>]*fill="none" stroke="red"[^>]*stroke-dasharray="3 2"/);
  expect(fromSdkDocument(JSON.parse(JSON.stringify(sdk))).elements).toEqual(document.elements);
});
