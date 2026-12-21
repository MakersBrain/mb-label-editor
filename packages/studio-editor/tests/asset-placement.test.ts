// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it, vi } from 'vitest';
import { createAssetPlacement } from '../src/sources/asset-placement.js';
import { createEditorStore, defaultDocument, exportSvg, importAsset, type Resource } from '../src/index.js';

it('places resources at explicit drop coordinates with the selected image profile', () => {
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });
  const resource: Resource = { id: 'image', name: 'Image', mimeType: 'image/png', sha256: 'hash', data: 'AA==' };
  placement.place(resource, 12, 8, { x: 25, y: 15 });
  placement.place(resource, 12, 8, { x: 0, y: 0 });
  expect(editor.document.resources).toHaveLength(1);
  expect(editor.document.elements[0]).toMatchObject({
    resourceId: 'image',
    type: 'image',
    fit: 'contain',
    dither: { algorithm: 'bayer', threshold: 128 },
    transform: { x: 19, y: 11, width: 12, height: 8 },
  });
  expect(editor.document.elements[1].transform).toMatchObject({ x: 0, y: 0 });
});

it('rejects a mismatched catalogue hash before mutating or persisting', async () => {
  const editor = createEditorStore(defaultDocument());
  const library = { saveResource: vi.fn(), remember: vi.fn() };
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'photo',
    library,
    status: vi.fn(),
    refresh: vi.fn(),
  });
  await expect(
    placement.use({
      id: 'bad',
      name: 'Bad',
      kind: 'icon',
      category: '',
      tags: [],
      visibility: 'private',
      source: '',
      author: '',
      license: '',
      licenseUrl: '',
      sha256: 'wrong',
      redistributionStatus: 'private-only',
      mediaType: 'image/svg+xml',
      dataBase64: btoa('<svg/>'),
    }),
  ).rejects.toThrow('Catalogue hash mismatch');
  expect(editor.document.resources).toEqual([]);
  expect(editor.document.elements).toEqual([]);
  expect(library.saveResource).not.toHaveBeenCalled();
});

it('places a recoverable SVG path as an editable path element', async () => {
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });

  await placement.asset(
    new File(['<svg><path d="M0 0 L10 0 L10 10 Z"/></svg>'], 'mark.svg', { type: 'image/svg+xml' }),
  );

  expect(editor.document.resources).toHaveLength(1);
  expect(editor.document.elements[0]).toMatchObject({
    type: 'path',
    resourceId: editor.document.resources[0].id,
    commands: [
      { kind: 'M', values: [0, 0] },
      { kind: 'L', values: [1, 0] },
      { kind: 'L', values: [1, 1] },
      { kind: 'Z', values: [] },
    ],
  });
});

it('restores editor-generated QR metadata instead of flattening it to a path', async () => {
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });

  await placement.asset(
    new File(
      [
        '<svg><g data-mb="qr" data-mb-data="https://example.test" data-mb-error-correction="H" data-mb-quiet-zone="4"><path d="M0 0 L1 0 L1 1 Z"/></g></svg>',
      ],
      'qr.svg',
      { type: 'image/svg+xml' },
    ),
  );

  expect(editor.document.elements[0]).toMatchObject({
    type: 'qr',
    value: 'https://example.test',
    errorCorrection: 'H',
    quietZone: 4,
  });
});

it('keeps multi-path SVG artwork intact instead of dropping paths during import', async () => {
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });

  await placement.asset(
    new File(['<svg><path d="M0 0 L1 0 L1 1 Z"/><path d="M2 2 L3 2 L3 3 Z"/></svg>'], 'art.svg', {
      type: 'image/svg+xml',
    }),
  );

  expect(editor.document.elements[0]).toMatchObject({ type: 'svg', resourceId: editor.document.resources[0].id });
});

it('round-trips an isolated code once and keeps the full SVG when it includes other artwork', async () => {
  const document = defaultDocument();
  const base = {
    name: 'Code',
    transform: { x: 0, y: 0, width: 20, height: 20, rotation: 0 },
    zIndex: 0,
    visible: true,
    locked: false,
  };
  const value = 'https://example.test/shop?ref=123&tag=a&amp;b';
  document.elements.push({ ...base, id: 'qr', type: 'qr', value, errorCorrection: 'M', fitToBox: true });
  const file = () => new File([new Uint8Array(exportSvg(document))], 'shop.svg', { type: 'image/svg+xml' });
  expect((await importAsset(file())).editableElement).toMatchObject({ type: 'qr', value, fitToBox: true });
  expect((await importAsset(file(), undefined, 203, { preserveSvg: true })).editableElement).toBeUndefined();

  document.elements.push({ ...base, id: 'bars', type: 'barcode', value: 'A&B', symbology: 'code128', showText: true });
  const composite = file();
  const editor = createEditorStore(defaultDocument());
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: undefined,
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });
  await placement.asset(composite);
  expect(editor.document.elements).toMatchObject([{ type: 'svg' }]);
  expect(atob(editor.document.resources[0].data)).toBe(await composite.text());
  document.elements.shift();
  expect((await importAsset(file())).editableElement).toMatchObject({ type: 'barcode', value: 'A&B', showText: true });
});

it.each([
  '<g data-mb="qr" data-mb-data="a" data-mb-error-correction="H"><path d="M0 0L1 1"/></g><text>Shop</text>',
  '<g data-mb="barcode" data-mb-data="b" data-mb-symbology="code128"><path d="M0 0L1 1"/><circle r="1"/></g>',
  '<path fill="none" stroke="red" d="M0 0L1 1"/>',
  '<g data-mb="qr" data-mb-data="a" data-mb-error-correction="H"><path d="M0 0L1 1" fill="red"/></g>',
])('keeps composite and styled graphics intact for %s', async (graphic) => {
  const file = new File(['<svg>', graphic, '</svg>'], 'mark.svg', { type: 'image/svg+xml' });
  const asset = await importAsset(file);
  expect(asset.editableElement).toBeUndefined();
  expect(atob(asset.resource.data)).toBe(await file.text());
});

it('places a catalogue code as original artwork even when it could be edited locally', async () => {
  const editor = createEditorStore(defaultDocument());
  const svg = '<svg><g data-mb="qr" data-mb-data="a" data-mb-error-correction="H"><path d="M0 0L1 1"/></g></svg>';
  const placement = createAssetPlacement({
    editor,
    sdk: undefined,
    provider: {
      kind: 'test',
      displayName: 'Test',
      connectionId: 'test',
      searchAssets: vi.fn(),
      searchFonts: vi.fn(),
      fetchBlob: async () => new Blob([svg], { type: 'image/svg+xml' }),
    },
    profile: 'logo',
    library: { saveResource: vi.fn(), remember: vi.fn() },
    status: vi.fn(),
    refresh: vi.fn(),
  });
  await placement.useRemoteAsset({
    id: 'mark',
    title: 'mark.svg',
    category: '',
    provider: 'test',
    kinds: ['icon'],
    previewUrl: '',
    contentUrl: '',
  });
  expect(editor.document.elements).toMatchObject([{ type: 'svg' }]);
  expect(atob(editor.document.resources[0].data)).toBe(svg);
});
