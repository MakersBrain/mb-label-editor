// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import { defaultDocument, type QrElement } from '../src/lib/model.js';
import { fromSdkDocument, toSdkDocument, toThermalDocument } from '../src/lib/sdk-document.js';
import { parseDocumentStrict } from '../src/lib/files.js';

function label(settings: Partial<QrElement> = {}) {
  const document = defaultDocument();
  document.elements = [
    {
      id: 'q',
      name: 'QR',
      type: 'qr',
      value: '007',
      errorCorrection: 'M',
      transform: { x: 1, y: 1, width: 15, height: 12.5, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
      ...settings,
    },
  ];
  return document;
}

describe('QR print size', () => {
  it('leaves existing templates on the native printer renderer, including custom quiet zones', () => {
    for (const quietZone of [undefined, 0, 1, 4]) {
      const doc = label({ quietZone });
      expect(toThermalDocument(doc)).toEqual(toSdkDocument(doc));
    }
  });

  it('keeps the editable QR field in a saved file and centers its square on the shorter side at output', () => {
    const doc = label({ value: '{{qr}}', fitToBox: true, quietZone: 0 });
    const saved = toSdkDocument(doc);
    expect(saved.elements[0]).toMatchObject({ type: 'qr-code', data: '{{qr}}', quietZone: 0 });
    const restored = fromSdkDocument(saved);
    expect(restored.elements[0]).toMatchObject({ type: 'qr', fitToBox: true, quietZone: 0 });
    const output = toThermalDocument(restored);
    expect(output.elements[0]).toMatchObject({
      type: 'svg',
      transform: { width: 15000, height: 12500 },
      constraints: { preserveAspect: true },
    });
    const svg = atob(output.resources[0].dataBase64);
    expect(svg).toContain('width="100" height="100"');
    expect(svg).toContain('M0 0');
    expect(restored.resources).toHaveLength(0);
    expect(restored.elements[0]).toMatchObject({ type: 'qr', value: '{{qr}}' });
  });

  it('honors an explicit margin and correction level when importing legacy labels', async () => {
    const source = { version: 3, elements: [{ id: 'q', type: 'qr', margin: 1, errorCorrection: 'H' }] };
    const doc = await parseDocumentStrict(JSON.stringify(source), {
      importV3Canonical: async () => toSdkDocument(label()),
      validateCanonical: async () => ({ valid: true, errors: [] }),
    });
    expect(doc.elements[0]).toMatchObject({ fitToBox: true, quietZone: 1, errorCorrection: 'H' });
    expect(atob(toThermalDocument(doc).resources[0].dataBase64)).toContain('M4 4');
  });

  it('rejects undersized boxes before any modules are lost', () => {
    const doc = label({ fitToBox: true, quietZone: 0 });
    doc.elements[0].transform.width = 2;
    expect(() => toThermalDocument(doc)).toThrow('at least 21 printer dots');
  });
});

it('prints fitted QR modules solid, never dithered', () => {
  const drawing = (color: string) =>
    atob(toThermalDocument(label({ fitToBox: true, color })).resources.at(-1)!.dataBase64);
  expect(drawing('#003366')).toContain('fill="#000000"');
  expect(drawing('#c0c0c0')).toContain('fill="#ffffff"');
});
