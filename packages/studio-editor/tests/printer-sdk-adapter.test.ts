// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPrinterSdk,
  decodePng,
  imageDocument,
  parseBuildInfo,
  pngResource,
  sdkBuildLabel,
  type PrinterSdkCall,
  type PrinterSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { toSdkDocument } from '../src/engine/sdk-document.js';
import type { LaPosteSlot, SheetDiagnostic } from '../src/engine/sdk-types.js';
import { defaultDocument, type ImageElement } from '../src/model/model.js';

/**
 * Node has no image decoding, so these stand-ins replace `createImageBitmap`, `OffscreenCanvas` and `ImageData`.
 * Their "PNG" is the width, the height and then the RGBA bytes, which keeps every pixel checkable.
 */
const fakePng = (width: number, height: number, rgba: ArrayLike<number>) =>
  Uint8Array.from([width, height, ...Array.from(rgba)]);
interface FakeBitmap {
  width: number;
  height: number;
  rgba: Uint8ClampedArray<ArrayBufferLike>;
  close: () => void;
}
const bitmaps: FakeBitmap[] = [];
class FakeImageData {
  constructor(
    readonly data: Uint8ClampedArray<ArrayBufferLike>,
    readonly width: number,
    readonly height: number,
  ) {}
}
class FakeOffscreenCanvas {
  pixels: Uint8ClampedArray<ArrayBufferLike> = new Uint8ClampedArray();
  constructor(
    readonly width: number,
    readonly height: number,
  ) {}
  getContext() {
    return {
      drawImage: (bitmap: FakeBitmap) => (this.pixels = bitmap.rgba),
      getImageData: () => ({ data: this.pixels }),
      putImageData: (image: FakeImageData) => (this.pixels = image.data),
    };
  }
  async convertToBlob() {
    return new Blob([fakePng(this.width, this.height, this.pixels)], { type: 'image/png' });
  }
}
async function fakeCreateImageBitmap(blob: Blob): Promise<FakeBitmap> {
  const [width, height, ...rgba] = new Uint8Array(await blob.arrayBuffer());
  const bitmap = { width, height, rgba: Uint8ClampedArray.from(rgba), close: vi.fn() };
  bitmaps.push(bitmap);
  return bitmap;
}

const BUILD = {
  name: 'mb-printer-wasm',
  version: '0.1.0',
  commit: '0a5cf33f9d',
  dirty: false,
  protocolSourceCommit: 'c1',
};
const RENDERED = fakePng(1, 1, [9, 8, 7, 255]);
const MEASUREMENT = {
  layoutVersion: 'layout-v1',
  elements: [{ instanceId: 'e1', sourceElementId: 'e1', bounds: { x: 1_000, y: 2_000, width: 3_000, height: 4_000 } }],
};
const SHEET_PLAN = {
  pageCount: 1,
  layout: {
    id: 'grid',
    paperWidthUm: 210_000,
    paperHeightUm: 297_000,
    slots: [{ xUm: 0, yUm: 0, widthUm: 50_000, heightUm: 30_000 }],
  },
  placements: [{ item: 0, page: 0, slot: 0 }],
};
// Ten La Poste stamps on one page, two gray pixels each; the adapter keeps the last eight.
const stamps = () =>
  Array.from({ length: 10 }, (_, slot) => ({
    page: 1,
    slot,
    widthUm: 63_500,
    heightUm: 33_900,
    rasterWidth: 2,
    rasterHeight: 1,
    pixels: [slot, 200 + slot],
  }));

/** A stand-in for the WebAssembly module: JSON in, canned JSON or bytes out. */
function fakeWasm(): PrinterSdkWasm & Record<keyof PrinterSdkWasm, ReturnType<typeof vi.fn>> {
  return {
    buildInfo: vi.fn(() => JSON.stringify(BUILD)),
    measureDocument: vi.fn(() => JSON.stringify(MEASUREMENT)),
    materializeRecord: vi.fn((document: string) => document),
    planZoneBatch: vi.fn(() => '{}'),
    materializeZoneBatch: vi.fn(() => '[]'),
    validateDocument: vi.fn(() => '[]'),
    renderPng: vi.fn(() => RENDERED),
    renderBatchPdf: vi.fn(() => new Uint8Array([37, 80, 68, 70])),
    planSheet: vi.fn(() => JSON.stringify(SHEET_PLAN)),
    buildSheetPdf: vi.fn(() => new Uint8Array([37, 80, 68, 70])),
    renderMonoPage: vi.fn(() => ({
      kind: 'mono',
      width: 8,
      height: 1,
      dpi: 203,
      pixels: new Uint8Array(1),
      media: { widthUm: 1_000, heightUm: 125, continuous: false },
    })),
    plan: vi.fn(() => JSON.stringify({ protocol: 'brother', actions: [] })),
    executePlan: vi.fn(),
    mediaPresets: vi.fn(() => '[]'),
    statusPlan: vi.fn(() => JSON.stringify({ protocol: 'brother', actions: [] })),
    parseBrotherStatus: vi.fn(() => '{}'),
    parsePhomemoStatus: vi.fn(() => '{}'),
    matchMedia: vi.fn(() => 'null'),
    printerCapabilities: vi.fn(() => '[]'),
    normalizePdf: vi.fn(() => '[]'),
    extractLaPostePdf: vi.fn(() => JSON.stringify(stamps())),
  } as unknown as PrinterSdkWasm & Record<keyof PrinterSdkWasm, ReturnType<typeof vi.fn>>;
}

beforeEach(() => {
  bitmaps.length = 0;
  vi.stubGlobal('createImageBitmap', fakeCreateImageBitmap);
  vi.stubGlobal('OffscreenCanvas', FakeOffscreenCanvas);
  vi.stubGlobal('ImageData', FakeImageData);
});
afterEach(() => vi.unstubAllGlobals());

describe('parseBuildInfo', () => {
  it('reads every field of the SDK build information', () => {
    expect(parseBuildInfo(JSON.stringify({ ...BUILD, dirty: true }))).toEqual({ ...BUILD, dirty: true });
  });

  it('reads a missing, empty or non-text field as unknown and anything but true as a clean tree', () => {
    expect(parseBuildInfo(JSON.stringify({ name: '', version: 3, dirty: 'yes' }))).toEqual({
      name: 'unknown',
      version: 'unknown',
      commit: 'unknown',
      dirty: false,
      protocolSourceCommit: 'unknown',
    });
  });
});

describe('sdkBuildLabel', () => {
  it('shows the version and the first eight characters of the commit', () => {
    expect(sdkBuildLabel(BUILD)).toBe('0.1.0+0a5cf33f');
  });

  it('marks a modified tree and leaves out an unknown commit', () => {
    expect(sdkBuildLabel({ ...BUILD, dirty: true })).toBe('0.1.0+0a5cf33f*');
    expect(sdkBuildLabel({ ...BUILD, commit: 'unknown' })).toBe('0.1.0');
  });
});

describe('createPrinterSdk', () => {
  it('calls the module it is given and reads its build information once', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm);
    expect(sdk.buildInfo).toEqual(BUILD);
    expect(wasm.buildInfo).toHaveBeenCalledTimes(1);

    const document = defaultDocument();
    expect(await sdk.render(document)).toEqual({ width: 1, height: 1, rgba: new Uint8Array([9, 8, 7, 255]) });
    expect(wasm.renderPng).toHaveBeenCalledTimes(1);
    expect(bitmaps[0].close).toHaveBeenCalled();
    expect(await sdk.measure(document)).toEqual({
      layoutVersion: 'layout-v1',
      elements: [{ instanceId: 'e1', sourceElementId: 'e1', bounds: { x: 1, y: 2, width: 3, height: 4 } }],
    });
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    expect(JSON.parse(wasm.validateDocument.mock.calls[0][0])).toEqual(
      JSON.parse(JSON.stringify(toSdkDocument(document))),
    );
  });

  it('reports each render, measurement and record materialization to the performance hook', async () => {
    const wasm = fakeWasm();
    const calls: PrinterSdkCall[] = [];
    const sdk = createPrinterSdk(wasm, { onCall: (call) => calls.push(call) });
    const document = defaultDocument();

    await sdk.render(document);
    await sdk.measure(document);
    await sdk.materializeRecord(document, { name: 'Ada' }, { locale: 'en', currentDate: '2026-01-01' });
    await sdk.render(document);
    // Exports, validation and plans are not counted.
    await sdk.exportPng(document);
    await sdk.exportPdf([document]);
    await sdk.validate(document);
    expect(calls).toEqual(['render', 'measure', 'materialize', 'render']);
    expect(JSON.parse(wasm.materializeRecord.mock.calls[0][2])).toEqual({ locale: 'en', currentDate: '2026-01-01' });
  });

  it('counts a render before refusing an unresolved continuous document', async () => {
    const wasm = fakeWasm();
    const calls: PrinterSdkCall[] = [];
    const sdk = createPrinterSdk(wasm, { onCall: (call) => calls.push(call) });
    const document = defaultDocument();
    document.media.shape = 'continuous';
    await expect(sdk.render(document)).rejects.toThrow(/Continuous labels must be prepared/);
    expect(calls).toEqual(['render']);
    expect(wasm.renderPng).not.toHaveBeenCalled();
  });

  it('works without options', async () => {
    const sdk = createPrinterSdk(fakeWasm());
    await expect(sdk.measure(defaultDocument())).resolves.toMatchObject({ layoutVersion: 'layout-v1' });
  });

  it('reports sheet plans and exports to the diagnostics callback', async () => {
    const wasm = fakeWasm();
    const events: SheetDiagnostic[] = [];
    const sdk = createPrinterSdk(wasm, { diagnostics: (event) => events.push(event) });
    const input = { itemCount: 1, labelWidthUm: 50_000, labelHeightUm: 30_000 };
    const layout = { kind: 'explicit' as const, id: 'grid', paperWidthUm: 210_000, paperHeightUm: 297_000, slots: [] };
    const options = { firstSlot: 0, dpi: 300 };

    await expect(sdk.planSheet(input, layout, options)).resolves.toEqual(SHEET_PLAN);
    wasm.buildSheetPdf.mockImplementation(() => {
      throw Object.assign(new Error('too many'), { code: 'sheet.too_many' });
    });
    await expect(sdk.exportSheetPdf([defaultDocument()], layout, options)).rejects.toThrow('too many');

    expect(events).toEqual([
      { operation: 'plan', outcome: 'completed', durationMs: expect.any(Number), pages: 1, items: 1 },
      {
        operation: 'export',
        outcome: 'failed',
        durationMs: expect.any(Number),
        items: 1,
        errorCode: 'sheet.too_many',
      },
    ]);
  });
});

describe('the La Poste stamp cache', () => {
  const pdf = new Uint8Array([37, 80, 68, 70]);
  const slot = (inspected: LaPosteSlot[], index: number) => inspected.find((item) => item.slot === index)!;
  const imagePixels = (document: Awaited<ReturnType<typeof imageDocument>>) =>
    [...Buffer.from(document.resources[0].data!, 'base64')].slice(2);

  it('shows each inspected stamp in gray and builds its document without extracting it again', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm);
    const inspected = await sdk.inspectLaPoste(pdf, 'L24A');
    expect(inspected).toHaveLength(10);
    expect(slot(inspected, 9)).toMatchObject({ id: 'L24A:1:9', sourcePage: 1, slot: 9, widthMm: 63.5, heightMm: 33.9 });
    expect([...slot(inspected, 9).preview.rgba]).toEqual([9, 9, 9, 255, 209, 209, 209, 255]);

    const document = await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 9));
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(1);
    expect(document.title).toBe('La Poste L24A page 1 slot 9');
    expect(imagePixels(document)).toEqual([9, 9, 9, 255, 209, 209, 209, 255]);
  });

  it('keeps the eight stamps used last and extracts an evicted one again', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm);
    const inspected = await sdk.inspectLaPoste(pdf, 'L24A');
    // Slots 0 and 1 were evicted; using slot 2 makes it the newest of 2..9.
    await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 2));
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(1);
    // One more stamp evicts the oldest, slot 3, and keeps slot 2.
    wasm.extractLaPostePdf.mockReturnValueOnce(JSON.stringify(stamps().slice(0, 1)));
    await sdk.inspectLaPoste(pdf, 'L12A', { pages: [1], dpi: 300 });
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(2);
    expect(wasm.extractLaPostePdf).toHaveBeenLastCalledWith('L12A', pdf, 300);
    await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 2));
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(2);

    const evicted = await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 3));
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(3);
    expect(wasm.extractLaPostePdf).toHaveBeenLastCalledWith('L24A', pdf, 203);
    expect(imagePixels(evicted)).toEqual([3, 3, 3, 255, 203, 203, 203, 255]);
    await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 0));
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(4);
  });

  it('keeps each adapter’s cache to itself', async () => {
    const first = createPrinterSdk(fakeWasm());
    const inspected = await first.inspectLaPoste(pdf, 'L24A');
    const wasm = fakeWasm();
    await createPrinterSdk(wasm).laPosteSlotDocument(pdf, 'L24A', slot(inspected, 9));
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(1);
  });

  it('fails when the slot is no longer in the PDF', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm);
    const [stamp] = await sdk.inspectLaPoste(pdf, 'L24A');
    await expect(sdk.laPosteSlotDocument(pdf, 'L24A', { ...stamp, id: 'L24A:2:0', sourcePage: 2 })).rejects.toThrow(
      'Selected La Poste slot is no longer available.',
    );
  });
});

describe('PNG helpers', () => {
  it('decodePng returns the RGBA pixels and closes the bitmap', async () => {
    const raster = await decodePng(fakePng(2, 1, [1, 2, 3, 4, 5, 6, 7, 8]));
    expect(raster).toEqual({ width: 2, height: 1, rgba: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) });
    expect(raster.rgba).toBeInstanceOf(Uint8Array);
    expect(bitmaps[0].close).toHaveBeenCalledTimes(1);
  });

  it('pngResource hashes and encodes only the bytes of the view, in chunks', async () => {
    const bytes = Uint8Array.from({ length: 0x8000 * 2 + 17 }, (_, index) => (index * 7) % 256);
    const backing = new Uint8Array(bytes.length + 10);
    backing.set(bytes, 5);
    const view = backing.subarray(5, 5 + bytes.length);
    expect(await pngResource(view, 'r1', 'logo.png')).toEqual({
      id: 'r1',
      name: 'logo.png',
      mimeType: 'image/png',
      sha256: createHash('sha256').update(bytes).digest('hex'),
      data: Buffer.from(bytes).toString('base64'),
    });
  });

  it('imageDocument fills a document of the given size with the image', async () => {
    const png = fakePng(1, 1, [0, 0, 0, 255]);
    const document = await imageDocument(png, 'Logo', { width: 30, height: 20, dpi: 300 });
    const bounds = { x: 0, y: 0, width: 30, height: 20 };
    expect(document.title).toBe('Logo');
    expect(document.media).toMatchObject({
      width: 30,
      height: 20,
      dpi: 300,
      printableBounds: bounds,
      safeArea: bounds,
    });
    expect(document.resources).toEqual([await pngResource(png, document.resources[0].id, 'Logo.png')]);
    const [element] = document.elements as ImageElement[];
    expect(element).toMatchObject({
      name: 'Logo',
      type: 'image',
      resourceId: document.resources[0].id,
      fit: 'stretch',
      transform: { ...bounds, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
    });
    expect(element.id).not.toBe(document.resources[0].id);
  });

  it('imageDocument defaults to a La Poste stamp at 203 dpi', async () => {
    const document = await imageDocument(fakePng(1, 1, [0, 0, 0, 255]), 'Stamp');
    expect(document.media).toMatchObject({ width: 63.5, height: 33.9, dpi: 203 });
  });
});
