// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createPrinterMethods,
  createPrinterSdk,
  createPrintMethods,
  createStudioMethods,
  decodePng,
  imageDocument,
  parseBuildInfo,
  pngResource,
  sdkBuildLabel,
  sdkBuildTitle,
  warmUpPrinterMethods,
  type PdfSdkWasm,
  type PrinterSdkCall,
  type PrinterSdkWasm,
  type SdkMonoPage,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { PrinterModuleError } from '../src/engine/printer-error.js';
import { toSdkDocument } from '../src/engine/sdk-document.js';
import type { LaPosteSlot, PrinterDefinition, SdkPlanAction, SheetDiagnostic } from '../src/engine/sdk-types.js';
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
const STUDIO_BUILD = { name: 'mb-studio-wasm', version: '0.2.0', commit: 'f2a99304', dirty: true };
/** A page as the Studio module's `renderMonoPage` returns it. */
const studioPage = (): SdkMonoPage => ({
  kind: 'mono',
  width: 8,
  height: 1,
  dpi: 203,
  pixels: new Uint8Array(1),
  media: { widthUm: 1_000, heightUm: 125, continuous: false },
});
const PRINTER: PrinterDefinition = {
  id: 'ql-820nwb',
  displayName: 'QL-820NWB',
  dpi: 300,
  protocols: ['brother'],
  media: { minWidth: 1, maxWidth: 62, minHeight: 1, maxHeight: 1000 },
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
    pixels: new Uint8Array([slot, 200 + slot]),
  }));

type FakeWasm = StudioSdkWasm &
  PrinterSdkWasm &
  PdfSdkWasm &
  Record<keyof (StudioSdkWasm & PrinterSdkWasm & PdfSdkWasm), ReturnType<typeof vi.fn>>;
/**
 * A stand-in for the WebAssembly modules, the Studio functions, the printer ones and the PDF module's: JSON in, canned
 * JSON, bytes or rasters out. A test passes it as every module, unless it tells them apart.
 */
function fakeWasm(): FakeWasm {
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
    plan: vi.fn(() => ({ protocol: 'brother', actions: [] })),
    executePlan: vi.fn(),
    mediaPresets: vi.fn(() => '[]'),
    statusPlan: vi.fn(() => ({ actions: [], protocol: 'brother' })),
    parseStatus: vi.fn(() => '{}'),
    printerCapabilities: vi.fn(() => '[]'),
    normalizePdf: vi.fn(() => []),
    extractLaPostePdf: vi.fn(() => stamps()),
  } as unknown as FakeWasm;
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

describe('sdkBuildTitle', () => {
  const studio = { ...STUDIO_BUILD, dirty: false, protocolSourceCommit: 'unknown' };

  it('names the Studio build, then the printer build', () => {
    expect(sdkBuildTitle(studio, BUILD)).toBe(
      'Studio SDK mb-studio-wasm 0.2.0, commit f2a99304. Printer SDK mb-printer-wasm 0.1.0, commit 0a5cf33f9d.',
    );
  });

  it('marks each build from a modified tree', () => {
    expect(sdkBuildTitle({ ...studio, dirty: true }, BUILD)).toBe(
      'Studio SDK mb-studio-wasm 0.2.0, commit f2a99304 (modified tree). Printer SDK mb-printer-wasm 0.1.0, commit 0a5cf33f9d.',
    );
    expect(sdkBuildTitle(studio, { ...BUILD, dirty: true })).toBe(
      'Studio SDK mb-studio-wasm 0.2.0, commit f2a99304. Printer SDK mb-printer-wasm 0.1.0, commit 0a5cf33f9d (modified tree).',
    );
  });
});

describe('createPrinterSdk', () => {
  it('calls the modules it is given and reads the build information of each once', async () => {
    const wasm = fakeWasm();
    const printers = fakeWasm();
    wasm.buildInfo.mockReturnValue(JSON.stringify(STUDIO_BUILD));
    const sdk = createPrinterSdk(wasm, printers);
    expect(sdk.buildInfo).toEqual({ ...STUDIO_BUILD, protocolSourceCommit: 'unknown' });
    expect(sdk.printerBuildInfo).toEqual(BUILD);
    expect(wasm.buildInfo).toHaveBeenCalledTimes(1);
    expect(printers.buildInfo).toHaveBeenCalledTimes(1);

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
    const sdk = createPrinterSdk(wasm, wasm, { onCall: (call) => calls.push(call) });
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
    const sdk = createPrinterSdk(wasm, wasm, { onCall: (call) => calls.push(call) });
    const document = defaultDocument();
    document.media.shape = 'continuous';
    await expect(sdk.render(document)).rejects.toThrow(/Continuous labels must be prepared/);
    expect(calls).toEqual(['render']);
    expect(wasm.renderPng).not.toHaveBeenCalled();
  });

  it('works without options', async () => {
    const sdk = createPrinterSdk(fakeWasm(), fakeWasm());
    await expect(sdk.measure(defaultDocument())).resolves.toMatchObject({ layoutVersion: 'layout-v1' });
  });

  it('reports sheet plans and exports to the diagnostics callback', async () => {
    const wasm = fakeWasm();
    const events: SheetDiagnostic[] = [];
    const sdk = createPrinterSdk(wasm, wasm, { diagnostics: (event) => events.push(event) });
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

  it('prints by rendering each document in the Studio module and planning the pages in the printer module', async () => {
    const studio = fakeWasm();
    const printers = fakeWasm();
    const sdk = createPrinterSdk(studio, printers);
    const printer = { ...PRINTER, id: 'ql-820nwb' };
    const first = { ...defaultDocument(), title: 'first' };
    const second = { ...defaultDocument(), title: 'second' };
    const continuous = {
      cutMode: 'after-each' as const,
      extraFeedBeforeMm: 1.5,
      extraFeedAfterMm: 0,
      chainCopies: true,
    };

    await expect(sdk.plan(first, printer, { copies: 2, density: 3 })).resolves.toMatchObject({ protocol: 'brother' });
    await sdk.planBatch!([first, second], printer, { copies: 1, lzo: true, continuous });

    expect(studio.renderMonoPage.mock.calls.map(([input]) => (JSON.parse(input) as { name: string }).name)).toEqual([
      'first',
      'first',
      'second',
    ]);
    expect(studio.plan).not.toHaveBeenCalled();
    expect(printers.renderMonoPage).not.toHaveBeenCalled();
    const [single, batch] = printers.plan.mock.calls;
    expect(single[0]).toBe('ql-820nwb');
    expect(single[1]).toEqual([studio.renderMonoPage.mock.results[0].value]);
    expect(JSON.parse(single[2])).toEqual({ copies: 2, density: 3, streaming: false, lzo: false });
    expect(batch[1]).toHaveLength(2);
    expect(JSON.parse(batch[2])).toEqual({
      copies: 1,
      streaming: false,
      lzo: true,
      continuous: { cutMode: 'after-each', extraFeedBeforeUm: 1_500, extraFeedAfterUm: 0, chainCopies: true },
      batch: true,
    });
  });

  it('reads a status through the printer module, with the protocol of the printer definition', async () => {
    const printers = fakeWasm();
    const media = { id: 'dk-22205', name: 'DK-22205', widthMm: 62 };
    printers.parseStatus.mockReturnValue(
      JSON.stringify({ protocol: 'brother', mediaWidthMm: 62, mediaLengthMm: 0, errors: [], media }),
    );
    const frames = [new Uint8Array([1]), new Uint8Array([0x80, 0x20])];
    const status = await createPrinterMethods(printers).parseStatus!({ ...PRINTER, protocols: ['brother'] }, frames);
    expect(status).toEqual({ protocol: 'brother', mediaWidthMm: 62, mediaLengthMm: 0, errors: [], media, raw: frames });
    expect(printers.parseStatus).toHaveBeenCalledWith('ql-820nwb', frames);
  });

  it('makes the printer methods of the printer module alone', async () => {
    const printers = fakeWasm();
    const methods = createPrinterMethods(printers);
    expect(Object.keys(methods).sort()).toEqual([
      'executePlan',
      'mediaPresets',
      'parseStatus',
      'planPages',
      'printerBuildInfo',
      'printerDefinitions',
      'statusPlan',
    ]);
    expect(methods.printerBuildInfo).toEqual(BUILD);
    await methods.mediaPresets!(PRINTER);
    await methods.statusPlan!(PRINTER);
    await methods.printerDefinitions();
    const page = studioPage();
    await methods.planPages(PRINTER, [page], { copies: 1 }, false);
    expect(printers.mediaPresets).toHaveBeenCalledWith('ql-820nwb');
    expect(printers.statusPlan).toHaveBeenCalledWith('ql-820nwb');
    expect(printers.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(printers.plan).toHaveBeenCalledWith('ql-820nwb', [page], '{"copies":1,"streaming":false,"lzo":false}');
    for (const name of ['renderMonoPage', 'renderPng', 'validateDocument', 'measureDocument'] as const)
      expect(printers[name], name).not.toHaveBeenCalled();
  });

  it('keeps the bytes of a plan and passes them back to executePlan as they are (E2-37, E2-45b)', async () => {
    const printers = fakeWasm();
    const actions: SdkPlanAction[] = [
      { action: 'job-boundary', kind: 'start' },
      { action: 'command-write', name: 'init', bytes: new Uint8Array([0x1b, 0x40]), atomic: true },
      {
        action: 'raster-write',
        bytes: new Uint8Array([1, 2, 3]),
        logical_chunk: 2,
        delay_after_each_physical_write_ms: 0,
      },
      { action: 'job-boundary', kind: 'end' },
    ];
    printers.plan.mockReturnValue({ protocol: 'm110', source_commit: 'abc', actions });
    printers.statusPlan.mockReturnValue({ actions: actions.slice(1, 2), protocol: 'm110' });
    printers.executePlan.mockResolvedValue({
      status: 'completed',
      lastCompletedAction: 3,
      bytesWritten: 5,
      potentiallyAcceptedWrite: false,
    });
    const methods = createPrinterMethods(printers);
    const plan = await methods.planPages(PRINTER, [studioPage()], { copies: 1 }, false);
    expect(plan).toMatchObject({ protocol: 'm110', totalBytes: 5, sdkSourceCommit: 'abc', sdkActions: actions });
    expect(plan.actions[1]).toMatchObject({ type: 'write', data: new Uint8Array([0x1b, 0x40]) });
    await expect(methods.statusPlan!(PRINTER)).resolves.toMatchObject({ protocol: 'm110', totalBytes: 2 });
    const transport = {
      payloadLimit: 20,
      subscribeNotifications: async () => false,
      write: async () => undefined,
      waitForResponse: async () => ({ kind: 'timeout' as const }),
    };
    await methods.executePlan!(plan, transport);
    // The plan object, without JSON: the module's own actions, their writes the same `Uint8Array`s.
    expect(printers.executePlan.mock.calls[0][0]).toEqual({ protocol: 'm110', source_commit: 'abc', actions });
    expect(printers.executePlan.mock.calls[0][0].actions).toBe(actions);
  });

  it("throws the printer module's wire error as a PrinterModuleError with the code's message (E2-37)", async () => {
    const printers = fakeWasm();
    const wire = {
      version: 1,
      code: 'page.invalid',
      message: 'A page is not a packed one-bit page of its size, resolution and media.',
      details: { page: 0, field: '/pixels' },
    };
    for (const name of ['plan', 'statusPlan', 'mediaPresets', 'parseStatus', 'printerCapabilities'] as const)
      printers[name].mockImplementation(() => {
        throw wire;
      });
    printers.executePlan.mockRejectedValue(wire);
    const methods = createPrinterMethods(printers);
    const transport = {
      payloadLimit: 20,
      subscribeNotifications: async () => false,
      write: async () => undefined,
      waitForResponse: async () => ({ kind: 'timeout' as const }),
    };
    for (const call of [
      () => methods.planPages(PRINTER, [studioPage()], { copies: 1 }, false),
      () => methods.statusPlan!(PRINTER),
      () => methods.mediaPresets!(PRINTER),
      () => methods.parseStatus!(PRINTER, []),
      () => methods.printerDefinitions(),
      () => methods.executePlan!({ protocol: 'm110', actions: [], totalBytes: 0 }, transport),
    ]) {
      const error = await call().then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(PrinterModuleError);
      expect(error).toMatchObject({ code: 'page.invalid', message: wire.message, details: wire.details });
    }
    // Anything else the module throws goes on as it was.
    printers.plan.mockImplementation(() => {
      throw 'unknown printer';
    });
    await expect(methods.planPages(PRINTER, [studioPage()], { copies: 1 }, false)).rejects.toBe('unknown printer');
  });

  it("warms up the page's first printer calls, each in a task of its own, and goes on past a failed call", async () => {
    const printers = fakeWasm();
    printers.printerCapabilities.mockReturnValue(
      JSON.stringify([
        { id: 'm110s', name: 'M110S', dpi: 203, protocol: 'm110', widthBytes: 48 },
        { id: 'm220', name: 'M220', dpi: 203, protocol: 'm110', widthBytes: 72 },
        { id: 'ql-1110nwb', name: 'QL-1110NWB', dpi: 300, protocol: 'brother' },
      ]),
    );
    printers.mediaPresets.mockImplementation(() => {
      throw new Error('unknown printer');
    });
    printers.parseStatus.mockImplementation(() => {
      throw 'unexpected Brother status header';
    });
    const methods = createPrinterMethods(printers);
    // Each call waits for a task of its own: none has run once the current task ends.
    const warming = warmUpPrinterMethods(methods);
    await Promise.resolve();
    expect(printers.printerCapabilities).not.toHaveBeenCalled();
    await warming;
    // The catalogue, then for one printer of each protocol (the last listed) its media, status plan and status.
    expect(printers.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(printers.mediaPresets.mock.calls).toEqual([['m220'], ['ql-1110nwb']]);
    expect(printers.statusPlan.mock.calls).toEqual([['m220'], ['ql-1110nwb']]);
    expect(printers.parseStatus.mock.calls.map((call) => call[0])).toEqual(['m220', 'ql-1110nwb']);
    expect([...(printers.parseStatus.mock.calls[1][1] as Uint8Array[])[0].subarray(0, 4)]).toEqual([
      0x80, 0x20, 0x42, 0x34,
    ]);
    expect(printers.plan).not.toHaveBeenCalled();
    expect(printers.executePlan).not.toHaveBeenCalled();
  });

  it('makes the Studio methods of the Studio module alone, with the page render of a print (E2-34)', async () => {
    const studio = fakeWasm();
    const methods = createStudioMethods(studio);
    for (const name of ['plan', 'planBatch', 'planPages', 'executePlan', 'printerDefinitions', 'printerBuildInfo'])
      expect(methods, name).not.toHaveProperty(name);
    expect(methods.buildInfo).toEqual(BUILD);
    const pages = await methods.renderMonoPages([
      { ...defaultDocument(), title: 'first' },
      { ...defaultDocument(), title: 'second' },
    ]);
    expect(pages).toEqual(studio.renderMonoPage.mock.results.map(({ value }) => value as unknown));
    expect(studio.renderMonoPage.mock.calls.map(([input]) => (JSON.parse(input) as { name: string }).name)).toEqual([
      'first',
      'second',
    ]);
    // An unresolved continuous label is refused before any render.
    const continuous = defaultDocument();
    continuous.media.shape = 'continuous';
    await expect(methods.renderMonoPages([defaultDocument(), continuous])).rejects.toMatchObject({
      code: 'continuous.unresolved_document',
    });
    expect(studio.renderMonoPage).toHaveBeenCalledTimes(2);
    for (const name of ['plan', 'printerCapabilities', 'mediaPresets', 'statusPlan', 'parseStatus'] as const)
      expect(studio[name], name).not.toHaveBeenCalled();
  });

  it('prints through any renderer and planner, and refuses before it renders a batch the planner refuses', async () => {
    const order: string[] = [];
    const page = studioPage();
    const print = createPrintMethods(
      { renderMonoPages: async (documents) => (order.push(`render ${documents.length}`), documents.map(() => page)) },
      {
        planPages: async (_, pages, options, batch) => {
          order.push(`plan ${pages.length}${batch ? ' batch' : ''}`);
          if (pages[0].width === 1) throw 'printer protocol does not support native variable-raster batches';
          return { protocol: 'brother', actions: [], totalBytes: 0 };
        },
      },
    );
    await print.plan(defaultDocument(), PRINTER, { copies: 1 });
    await print.planBatch!(
      [defaultDocument(), defaultDocument()],
      { ...PRINTER, protocols: ['brother'] },
      { copies: 1 },
    );
    expect(order).toEqual(['render 1', 'plan 1', 'render 2', 'plan 2 batch']);
    order.length = 0;
    // Not a Brother printer: refused from blank pages, before the render.
    await expect(
      print.planBatch!([defaultDocument(), defaultDocument()], { ...PRINTER, protocols: ['m110'] }, { copies: 1 }),
    ).rejects.toBe('printer protocol does not support native variable-raster batches');
    expect(order).toEqual(['plan 2 batch']);
  });
});

describe('the La Poste stamp cache', () => {
  const pdf = new Uint8Array([37, 80, 68, 70]);
  const slot = (inspected: LaPosteSlot[], index: number) => inspected.find((item) => item.slot === index)!;
  const imagePixels = (document: Awaited<ReturnType<typeof imageDocument>>) =>
    [...Buffer.from(document.resources[0].data!, 'base64')].slice(2);

  it('shows each inspected stamp in gray and builds its document without extracting it again', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf: () => wasm });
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
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf: () => wasm });
    const inspected = await sdk.inspectLaPoste(pdf, 'L24A');
    // Slots 0 and 1 were evicted; using slot 2 makes it the newest of 2..9.
    await sdk.laPosteSlotDocument(pdf, 'L24A', slot(inspected, 2));
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(1);
    // One more stamp evicts the oldest, slot 3, and keeps slot 2.
    wasm.extractLaPostePdf.mockReturnValueOnce(stamps().slice(0, 1));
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
    const other = fakeWasm();
    const first = createPrinterSdk(other, other, { loadPdf: () => other });
    const inspected = await first.inspectLaPoste(pdf, 'L24A');
    const wasm = fakeWasm();
    await createPrinterSdk(wasm, wasm, { loadPdf: () => wasm }).laPosteSlotDocument(pdf, 'L24A', slot(inspected, 9));
    expect(wasm.extractLaPostePdf).toHaveBeenCalledTimes(1);
  });

  it('fails when the slot is no longer in the PDF', async () => {
    const wasm = fakeWasm();
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf: () => wasm });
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

describe('the PDF module (E2-38)', () => {
  const pdf = new Uint8Array([37, 80, 68, 70]);
  const page = { page: 1, sourcePage: 1, widthUm: 20_000, heightUm: 10_000, rasterWidth: 2, rasterHeight: 1 };

  it('is loaded as each PDF or La Poste import starts, and by nothing else', async () => {
    const wasm = fakeWasm();
    wasm.normalizePdf.mockReturnValue([{ ...page, pixels: new Uint8Array([0, 255]) }]);
    const loadPdf = vi.fn(() => wasm);
    const sdk = createPrinterSdk(wasm, wasm, { loadPdf });
    const document = defaultDocument();
    await sdk.render(document);
    await sdk.exportPdf([document]);
    await sdk.validate(document);
    expect(loadPdf).not.toHaveBeenCalled();
    const imported = await sdk.importFirstPdfPage(pdf, 203);
    expect(wasm.normalizePdf).toHaveBeenCalledWith(pdf, 203, true);
    expect(imported).toMatchObject({ mimeType: 'image/png', widthMm: 20, heightMm: 10 });
    // The fake canvas's PNG is its RGBA pixels after two bytes: the gray pixels, opaque.
    expect([...imported.data.slice(2)]).toEqual([0, 0, 0, 255, 255, 255, 255, 255]);
    await sdk.inspectLaPoste(pdf, 'L24A');
    expect(loadPdf).toHaveBeenCalledTimes(2);
  });

  it('fails the import, and only the import, when it is not there or does not load', async () => {
    const wasm = fakeWasm();
    await expect(createPrinterSdk(wasm, wasm).importFirstPdfPage(pdf, 203)).rejects.toThrow(
      'The PDF import module is not loaded.',
    );
    const offline = createPrinterSdk(wasm, wasm, {
      loadPdf: () => Promise.reject(new TypeError('Failed to fetch')),
    });
    await expect(offline.inspectLaPoste(pdf, 'L24A')).rejects.toThrow(new TypeError('Failed to fetch'));
    await expect(offline.validate(defaultDocument())).resolves.toEqual({ valid: true, errors: [] });
  });

  it('refuses a PDF without a page, as before', async () => {
    const wasm = fakeWasm();
    await expect(createPrinterSdk(wasm, wasm, { loadPdf: () => wasm }).importFirstPdfPage(pdf, 203)).rejects.toThrow(
      'PDF contains no page.',
    );
  });
});
