import { describe, expect, it } from 'vitest';
import { defaultDocument, type LabelElement } from '../src/model/model.js';
import { exportSvg } from '../src/formats/svg-export.js';
import { machineReadableWarnings } from '../src/core/codes/machine-readable.js';

describe('SVG export', () => {
  it('reports advisory machine-readable production warnings without blocking export', () => {
    expect(
      machineReadableWarnings({
        id: 'b',
        name: 'Barcode',
        type: 'barcode',
        value: 'bad',
        symbology: 'ean13',
        showText: false,
        transform: { x: 0, y: 0, width: 10, height: 4, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
      }),
    ).toEqual(
      expect.arrayContaining([
        expect.stringContaining('check digit'),
        expect.stringContaining('height'),
        expect.stringContaining('width'),
      ]),
    );
    expect(
      machineReadableWarnings({
        id: 'q',
        name: 'QR',
        type: 'qr',
        value: 'ok',
        errorCorrection: 'M',
        quietZone: 1,
        transform: { x: 0, y: 0, width: 8, height: 8, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
      }),
    ).toEqual(expect.arrayContaining([expect.stringContaining('under 10 mm'), expect.stringContaining('quiet zone')]));
  });
  it('exports physical dimensions, vector shapes, text, and embedded assets', () => {
    const document = defaultDocument();
    document.media.width = 62;
    document.media.height = 29;
    document.elements = [
      {
        id: 'rect',
        name: 'Rectangle',
        type: 'rectangle',
        transform: { x: 1, y: 2, width: 20, height: 10, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
        strokeWidth: 0.3,
        filled: false,
      },
      {
        id: 'text',
        name: 'Text',
        type: 'text',
        text: 'A&B',
        fontFamily: 'Arial',
        fontSize: 4,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
        letterSpacing: 0.2,
        lineHeight: 1.4,
        transform: { x: 3, y: 4, width: 20, height: 6, rotation: 15 },
        zIndex: 1,
        visible: true,
        locked: false,
      },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('width="62mm" height="29mm"');
    expect(svg).toContain('<rect');
    expect(svg).toContain('A&amp;B');
    expect(svg).toContain('rotate(15');
    expect(svg).toContain('letter-spacing="0.2"');
  });

  it('exports generated box faces with independent fills', () => {
    const document = defaultDocument();
    document.elements = [
      {
        id: 'box',
        name: 'Box',
        type: 'path',
        transform: { x: 1, y: 1, width: 20, height: 20, rotation: 0 },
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
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('fill="#111111"');
    expect(svg).toContain('fill="#222222"');
  });

  it('exports linear and radial fills as reusable SVG gradients', () => {
    const document = defaultDocument();
    document.elements = [
      {
        id: 'linear',
        name: 'Linear',
        type: 'rectangle',
        transform: { x: 1, y: 1, width: 10, height: 5, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
        strokeWidth: 0.2,
        filled: true,
        fillGradient: {
          type: 'linear',
          angle: 45,
          stops: [
            { offset: 0, color: '#000000' },
            { offset: 1, color: '#ffffff' },
          ],
        },
      },
      {
        id: 'radial',
        name: 'Radial',
        type: 'ellipse',
        transform: { x: 12, y: 1, width: 10, height: 5, rotation: 0 },
        zIndex: 1,
        visible: true,
        locked: false,
        strokeWidth: 0.2,
        filled: true,
        fillGradient: {
          type: 'radial',
          angle: 0,
          stops: [
            { offset: 0, color: '#ff0000', opacity: 0.8 },
            { offset: 1, color: '#0000ff' },
          ],
        },
      },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('<linearGradient id="mb-gradient-linear"');
    expect(svg).toContain('gradientTransform="rotate(45');
    expect(svg).toContain('<radialGradient id="mb-gradient-radial"');
    expect(svg).toContain('stop-opacity="0.8"');
    expect(svg).toContain('fill="url(#mb-gradient-linear)"');
  });

  it('exports deterministic built-in pattern fills', () => {
    const document = defaultDocument();
    document.elements = [
      {
        id: 'pattern',
        name: 'Pattern',
        type: 'rectangle',
        transform: { x: 1, y: 1, width: 10, height: 5, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
        strokeWidth: 0.2,
        filled: true,
        fillPattern: { type: 'grid', foreground: 'black', background: 'white', scale: 2 },
      },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('<pattern id="mb-pattern-pattern"');
    expect(svg).toContain('fill="url(#mb-pattern-pattern)"');
    expect(svg).toContain('patternUnits="userSpaceOnUse"');
  });

  it('exports optional registration marks outside the editable element list', () => {
    const document = defaultDocument();
    document.media.registrationMarks = true;
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('data-mb="registration-marks"');
    expect(svg).toContain('M0 1.2V0H1.2');
  });

  it('keeps runs of spaces in exported text', () => {
    const document = defaultDocument();
    document.elements = [
      {
        id: 'text',
        name: 'Line item',
        type: 'text',
        text: 'Deposit          400€',
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'word-wrap',
        transform: { x: 0, y: 0, width: 40, height: 5, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
      },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toMatch(/<text [^>]*xml:space="preserve"[^>]*style="white-space:pre"/);
    expect(svg).toContain('>Deposit          400€</tspan>');
  });

  it('exports italic, underlined and coloured text', () => {
    const document = defaultDocument();
    document.elements = [
      {
        id: 'text',
        name: 'Note',
        type: 'text',
        text: 'Handmade',
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
        color: '#7b4c2d',
        fontStyle: 'italic',
        underline: true,
        transform: { x: 0, y: 0, width: 40, height: 5, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
      },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toMatch(/<text [^>]*font-style="italic" text-decoration="underline" fill="#7b4c2d"/);
  });

  it('exports text assigned to an editable path with a textPath reference', () => {
    const document = defaultDocument();
    document.elements = [
      {
        id: 'path',
        name: 'Curve',
        type: 'path',
        transform: { x: 2, y: 2, width: 20, height: 8, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
        strokeWidth: 0.2,
        filled: false,
        commands: [
          { kind: 'M', values: [0, 0.5] },
          { kind: 'C', values: [0.25, 0, 0.75, 1, 1, 0.5] },
        ],
      },
      {
        id: 'text',
        name: 'Curved text',
        type: 'text',
        text: 'Along the curve',
        fontFamily: 'sans-serif',
        fontSize: 4,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
        textPathId: 'path',
        textPathOffset: 12,
        transform: { x: 0, y: 0, width: 20, height: 5, rotation: 0 },
        zIndex: 1,
        visible: true,
        locked: false,
      },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('id="mb-text-path-path"');
    expect(svg).toContain('href="#mb-text-path-path"');
    expect(svg).toContain('startOffset="12%"');
  });

  it('exports QR modules as a path with configurable quiet zone and metadata', () => {
    const document = defaultDocument();
    document.elements = [
      {
        id: 'q',
        name: 'QR',
        type: 'qr',
        value: 'hello',
        errorCorrection: 'H',
        quietZone: 2,
        transform: { x: 1, y: 1, width: 20, height: 20, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
      },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain('data-mb="qr"');
    expect(svg).toContain('data-mb-quiet-zone="2"');
    expect(svg).toContain('<path d="M');
    expect(svg).not.toContain('data:image');
  });

  it.each(['code128', 'ean13', 'upca', 'code39'] as const)('exports %s as vector bars', (symbology) => {
    const document = defaultDocument();
    const value =
      symbology === 'ean13'
        ? '590123412345'
        : symbology === 'upca'
          ? '03600029145'
          : symbology === 'code39'
            ? 'ABC-123'
            : 'ABC123';
    document.elements = [
      {
        id: 'b',
        name: 'Barcode',
        type: 'barcode',
        value,
        symbology,
        showText: true,
        transform: { x: 1, y: 1, width: 30, height: 10, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
      },
    ];
    const svg = new TextDecoder().decode(exportSvg(document));
    expect(svg).toContain(`data-mb-symbology="${symbology}"`);
    expect(svg).toContain('<path d="M');
    expect(svg).toContain('<text');
  });

  it('rejects invalid EAN and UPC values and keeps template metadata', () => {
    const document = defaultDocument();
    document.elements = [
      {
        id: 'b',
        name: 'Barcode',
        type: 'barcode',
        value: '1234567890123',
        symbology: 'ean13',
        showText: false,
        transform: { x: 1, y: 1, width: 30, height: 10, rotation: 0 },
        zIndex: 0,
        visible: true,
        locked: false,
      },
    ];
    expect(() => exportSvg(document)).toThrow('check digit');
    (document.elements[0] as Extract<LabelElement, { type: 'barcode' }>).value = '5901234123457';
    const source = structuredClone(document);
    (source.elements[0] as Extract<LabelElement, { type: 'barcode' }>).value = '{{ean}}';
    const svg = new TextDecoder().decode(exportSvg(document, { templateSource: source }));
    expect(svg).toContain('data-mb-template="{{ean}}"');
  });
});
