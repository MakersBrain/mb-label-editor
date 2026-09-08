import { describe, expect, it } from 'vitest';
import { defaultDocument, type LabelElement } from '../src/lib/model.js';
import { exportSvg } from '../src/lib/svg-export.js';

describe('SVG export', () => {
  it('exports physical dimensions, vector shapes, text, and embedded assets', () => {
    const document = defaultDocument();
    document.media.width = 62;
    document.media.height = 29;
    document.elements = [
      { id: 'rect', name: 'Rectangle', type: 'rectangle', transform: { x: 1, y: 2, width: 20, height: 10, rotation: 0 }, zIndex: 0, visible: true, locked: false, strokeWidth: 0.3, filled: false },
      { id: 'text', name: 'Text', type: 'text', text: 'A&B', fontFamily: 'Arial', fontSize: 4, fontWeight: 400, horizontalAlign: 'left', verticalAlign: 'top', overflow: 'clip', transform: { x: 3, y: 4, width: 20, height: 6, rotation: 15 }, zIndex: 1, visible: true, locked: false },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('width="62mm" height="29mm"');
    expect(svg).toContain('<rect');
    expect(svg).toContain('A&amp;B');
    expect(svg).toContain('rotate(15');
  });

  it('exports QR modules as a path with configurable quiet zone and metadata', () => {
    const document = defaultDocument();
    document.elements = [{ id: 'q', name: 'QR', type: 'qr', value: 'hello', errorCorrection: 'H', quietZone: 2, transform: { x: 1, y: 1, width: 20, height: 20, rotation: 0 }, zIndex: 0, visible: true, locked: false }];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('data-mb="qr"');
    expect(svg).toContain('data-mb-quiet-zone="2"');
    expect(svg).toContain('<path d="M');
    expect(svg).not.toContain('data:image');
  });

  it.each(['code128', 'ean13', 'upca', 'code39'] as const)('exports %s as vector bars', (symbology) => {
    const document = defaultDocument();
    const value = symbology === 'ean13' ? '590123412345' : symbology === 'upca' ? '03600029145' : symbology === 'code39' ? 'ABC-123' : 'ABC123';
    document.elements = [{ id: 'b', name: 'Barcode', type: 'barcode', value, symbology, showText: true, transform: { x: 1, y: 1, width: 30, height: 10, rotation: 0 }, zIndex: 0, visible: true, locked: false }];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain(`data-mb-symbology="${symbology}"`);
    expect(svg).toContain('<path d="M');
    expect(svg).toContain('<text');
  });

  it('rejects invalid EAN and UPC values and keeps template metadata', () => {
    const document = defaultDocument();
    document.elements = [{ id: 'b', name: 'Barcode', type: 'barcode', value: '1234567890123', symbology: 'ean13', showText: false, transform: { x: 1, y: 1, width: 30, height: 10, rotation: 0 }, zIndex: 0, visible: true, locked: false }];
    expect(() => exportSvg(document)).toThrow('check digit');
    (document.elements[0] as Extract<LabelElement, { type: 'barcode' }>).value = '5901234123457';
    const source = structuredClone(document);
    (source.elements[0] as Extract<LabelElement, { type: 'barcode' }>).value = '{{ean}}';
    const svg = new TextDecoder().decode(exportSvg(document, { templateSource: source }));
    expect(svg).toContain('data-mb-template="{{ean}}"');
  });
});
