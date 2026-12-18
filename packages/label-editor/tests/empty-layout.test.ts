// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, it } from 'vitest';
import fixture from './fixtures/sdk-v4-text.mb-label.json';
import {
  emptyLayout,
  fromSdkDocument,
  parseDocument,
  removeElements,
  serializeDocument,
  type FontResource,
} from '../src/index.js';

function font(id: string): FontResource {
  return {
    id,
    name: id,
    family: id,
    weight: 400,
    style: 'normal',
    mimeType: 'font/ttf',
    sha256: 'hash',
    data: btoa(id),
  };
}

it('drops deleted art, unused fonts, extension caches and row values only from the reusable template', () => {
  const document = fromSdkDocument(fixture);
  const data = {
    fields: ['name', 'copies'],
    fieldLabels: { name: 'Customer name', removed: 'private-label' },
    quantityField: 'copies',
    derived: [{ name: 'greeting', expression: 'Hello {{name}}', sample: 'private-preview' }],
    currentRecord: 1,
    records: [{ name: 'private-row' }, { name: 'private-row-2' }],
    cache: 'private-rows',
  };
  document.template = data;
  document.extensions = {
    'vendor:source': { rows: data.records },
    'makersbrain:legacy-v3': { dotsPerMm: 8, extra: 'private-source' },
    'makersbrain.render:dither': { algorithm: 'threshold', threshold: 119, extra: 'private-source' },
  };
  document.fonts = [font('unused-font')];
  for (const id of ['kept', 'removed']) {
    document.resources.push({ id, name: id, mimeType: 'image/svg+xml', sha256: 'hash', data: btoa(id) });
    document.elements.push({
      type: 'svg',
      id,
      name: id,
      resourceId: id,
      transform: document.elements[0].transform,
      visible: true,
      locked: false,
      zIndex: 1,
    });
  }
  const source = removeElements(['removed']).apply(document);
  const before = serializeDocument(source);
  const layout = emptyLayout(source);
  const encoded = serializeDocument(layout);
  for (const value of ['private-', 'vendor:source', 'removed', btoa('removed'), 'unused-font', btoa('unused-font')]) {
    expect(before).toContain(value);
    expect(JSON.stringify(layout)).not.toContain(value);
    expect(encoded).not.toContain(value);
  }
  expect(serializeDocument(source)).toBe(before);
  expect(layout.id).not.toBe(source.id);
  expect(layout.extensions).toEqual({
    'makersbrain:legacy-v3': { dotsPerMm: 8 },
    'makersbrain.render:dither': { algorithm: 'threshold', threshold: 119 },
  });
  const reopened = parseDocument(encoded);
  expect(reopened.resources.map((item) => item.id)).toEqual(['kept']);
  expect(reopened.elements[0]).toMatchObject({ text: 'Hello {{name}}' });
  expect(reopened.template).toMatchObject({
    fields: ['name', 'copies'],
    fieldLabels: { name: 'Customer name' },
    quantityField: 'copies',
    derived: [{ name: 'greeting', expression: 'Hello {{name}}' }],
    records: [],
    currentRecord: 0,
  });
});

it('keeps canonical, implicit and outlined font references and regenerates vector fallbacks once', () => {
  const doc = fromSdkDocument(fixture);
  const text = doc.elements[0];
  if (text.type !== 'text') throw new Error('Expected text fixture');
  text.fontResourceId = 'explicit';
  doc.resources = [font('explicit')];
  doc.fonts = [font('implicit'), font('outline'), font('unused')];
  doc.elements.push(
    { ...text, id: 'hidden', visible: false, fontFamily: 'implicit', fontResourceId: undefined },
    {
      type: 'path',
      id: 'vector',
      name: 'Vector',
      sourceFontResourceId: 'outline',
      transform: text.transform,
      visible: true,
      locked: false,
      zIndex: 2,
      strokeWidth: 0.1,
      filled: false,
      commands: [
        { kind: 'M', values: [0, 0] },
        { kind: 'L', values: [1, 1] },
      ],
    },
  );
  const input = JSON.parse(serializeDocument(doc));
  const state = input.extensions['makersbrain.editor:state'];
  state.fonts[0].rowCache = 'private-font-cache';
  state.elements.vector.fallback.rowCache = 'private-path-cache';
  state.elements.vector.fallback.commands[0].sample = 'private-command-cache';
  const source = parseDocument(JSON.stringify(input));
  expect(serializeDocument(source)).toContain('private-path-cache');
  const layout = emptyLayout(source);
  expect(serializeDocument(layout)).not.toContain('private-');
  expect(layout.fonts.map((item) => item.id)).toEqual(['implicit', 'outline']);
  const encoded = JSON.parse(serializeDocument(layout));
  expect(encoded.elements[0].fontResource).toBe('explicit');
  expect(encoded.elements[1].fontResource).toBe('implicit');
  expect(encoded.resources.map((r: { id: string }) => r.id)).toEqual([
    'explicit',
    'implicit',
    'outline',
    'thermal-svg-vector',
  ]);
});
