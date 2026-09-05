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
