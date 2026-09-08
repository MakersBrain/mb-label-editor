// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it, vi } from 'vitest';
import { createAssetPlacement } from '../src/lib/asset-placement.js';
import { createEditorStore, defaultDocument, type Resource } from '../src/index.js';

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

  await placement.asset(new File(['<svg><path d="M0 0 L10 0 L10 10 Z"/></svg>'], 'mark.svg', { type: 'image/svg+xml' }));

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
      ['<svg><g data-mb="qr" data-mb-data="https://example.test" data-mb-error-correction="H" data-mb-quiet-zone="4"><path d="M0 0 L1 0 L1 1 Z"/></g></svg>'],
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
    new File(['<svg><path d="M0 0 L1 0 L1 1 Z"/><path d="M2 2 L3 2 L3 3 Z"/></svg>'], 'art.svg', { type: 'image/svg+xml' }),
  );

  expect(editor.document.elements[0]).toMatchObject({ type: 'svg', resourceId: editor.document.resources[0].id });
});
