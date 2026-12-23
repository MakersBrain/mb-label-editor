// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ContinuousMediaError, RESOLVED_LABEL_DOCUMENT } from '../src/core/continuous.js';
import { DocumentMaterializationError } from '../src/engine/materialization.js';
import { createPrinterSdk, type PrinterSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import type { SheetDiagnostic } from '../src/engine/sdk-types.js';
import { compileModule, createWorkerSdk, serveEngine, startWorkerSdk } from '../src/engine/worker-sdk.js';
import { defaultDocument } from '../src/model/model.js';

/**
 * Today's adapter in a worker (src/engine/worker-sdk.ts, story E2-28) over a Node `MessageChannel`: `serveEngine` on
 * one port with the worker's module, `createWorkerSdk` on the other with the page's, as the engine worker and the
 * page are in the app (apps/pwa/src/app/engine-worker.ts and printer-sdk.ts).
 */

const BUILD = { name: 'mb-printer-wasm', version: '0.1.0', commit: 'c0ffee', dirty: false, protocolSourceCommit: 'p1' };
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
const PRINTERS = [{ id: 'm110s', name: 'M110S', dpi: 203, protocol: 'm110', widthBytes: 48 }];

type FakeWasm = PrinterSdkWasm & Record<keyof PrinterSdkWasm, ReturnType<typeof vi.fn>>;
/** A stand-in for the WebAssembly module: JSON in, canned JSON or bytes out. */
function fakeWasm(): FakeWasm {
  return {
    buildInfo: vi.fn(() => JSON.stringify(BUILD)),
    measureDocument: vi.fn(() => JSON.stringify(MEASUREMENT)),
    materializeRecord: vi.fn((document: string) => document),
    planZoneBatch: vi.fn(() => '{}'),
    materializeZoneBatch: vi.fn(() => '[]'),
    validateDocument: vi.fn(() => '[]'),
    renderPng: vi.fn(() => new Uint8Array([137, 80, 78, 71])),
    renderBatchPdf: vi.fn(() => new Uint8Array([37, 80, 68, 70])),
    planSheet: vi.fn(() => JSON.stringify(SHEET_PLAN)),
    buildSheetPdf: vi.fn(() => new Uint8Array([37, 80, 68, 70])),
    renderProtocolPlanWithOptions: vi.fn(() => JSON.stringify({ protocol: 'brother', actions: [] })),
    renderProtocolBatchPlanWithOptions: vi.fn(() => JSON.stringify({ protocol: 'brother', actions: [] })),
    executePlan: vi.fn(),
    mediaPresets: vi.fn(() => '[]'),
    statusPlan: vi.fn(() => JSON.stringify({ protocol: 'brother', actions: [] })),
    parseBrotherStatus: vi.fn(() => '{}'),
    parsePhomemoStatus: vi.fn(() => '{}'),
    matchMedia: vi.fn(() => 'null'),
    printerCapabilities: vi.fn(() => JSON.stringify(PRINTERS)),
    normalizePdf: vi.fn(() => '[]'),
    extractLaPostePdf: vi.fn(() => '[]'),
  } as unknown as FakeWasm;
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** The worker serves `worker`'s module (or what `load` gives); the page holds an adapter of `page`'s. */
function connect({
  load,
  diagnostics,
  onCall,
}: {
  load?: () => Promise<PrinterSdkWasm>;
  diagnostics?: (event: SheetDiagnostic) => void;
  onCall?: (call: string) => void;
} = {}) {
  const worker = fakeWasm();
  const page = fakeWasm();
  const { port1, port2 } = new MessageChannel();
  const dispatcher = serveEngine(load ?? (async () => worker), port2);
  const sdk = createWorkerSdk(port1, createPrinterSdk(page), { diagnostics, onCall });
  cleanups.push(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  return { sdk, worker, page, port: port1 };
}

describe('createWorkerSdk and serveEngine', () => {
  it('runs the document methods in the worker and the printer methods on the page', async () => {
    const { sdk, worker, page } = connect();
    const document = defaultDocument();

    expect(await sdk.exportPng(document)).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(await sdk.exportPdf([document])).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect((await sdk.measure!(document)).layoutVersion).toBe('layout-v1');
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    const materialized = await sdk.materializeRecord(document, { name: 'Ada' });
    expect(materialized.title).toBe(document.title);
    expect(worker.renderPng).toHaveBeenCalledTimes(1);
    expect(worker.renderBatchPdf).toHaveBeenCalledTimes(1);
    expect(worker.measureDocument).toHaveBeenCalledTimes(1);
    expect(worker.validateDocument).toHaveBeenCalledTimes(1);
    expect(worker.materializeRecord).toHaveBeenCalledTimes(1);

    expect((await sdk.printerDefinitions()).map((printer) => printer.id)).toEqual(['m110s']);
    expect(page.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(worker.printerCapabilities).not.toHaveBeenCalled();
    expect(sdk.buildInfo).toEqual(BUILD);
    for (const name of ['renderPng', 'renderBatchPdf', 'measureDocument', 'validateDocument', 'materializeRecord'])
      expect(page[name as keyof PrinterSdkWasm], name).not.toHaveBeenCalled();
    expect(typeof sdk.executePlan).toBe('function');
    expect(typeof sdk.statusPlan).toBe('function');
    expect(typeof sdk.parseStatus).toBe('function');
    expect(typeof sdk.mediaPresets).toBe('function');
    expect(typeof sdk.planBatch).toBe('function');
  });

  it('counts renders, measurements and materializations on the page, before each call is posted', async () => {
    const calls: string[] = [];
    const { sdk, worker } = connect({ onCall: (call) => calls.push(call) });
    worker.renderPng.mockImplementation(() => {
      throw 'raster dimensions exceed processing limit';
    });
    const document = defaultDocument();
    const rendering = sdk.render(document);
    expect(calls).toEqual(['render']);
    await expect(rendering).rejects.toBe('raster dimensions exceed processing limit');
    await sdk.measure!(document);
    await sdk.materializeRecord(document, {});
    await sdk.exportPdf([document]);
    expect(calls).toEqual(['render', 'measure', 'materialize']);
  });

  it("calls the page's diagnostics callback with each sheet event, before the call's answer", async () => {
    const order: string[] = [];
    const { sdk, worker } = connect({ diagnostics: (event) => order.push(`${event.operation} ${event.outcome}`) });
    const layout = SHEET_PLAN.layout as never;
    await sdk.planSheet({ itemCount: 1, label: { widthUm: 50_000, heightUm: 30_000 } } as never, layout, {} as never);
    order.push('planned');
    worker.buildSheetPdf.mockImplementation(() => {
      throw Object.assign(new Error('The sheet layout is invalid.'), { code: 'sheet.invalid_layout' });
    });
    const failed = await sdk.exportSheetPdf([defaultDocument()], layout, {} as never).catch((error: unknown) => error);
    order.push('failed');
    expect(order).toEqual(['plan completed', 'planned', 'export failed', 'failed']);
    expect(failed).toBeInstanceOf(Error);
    expect(failed).toMatchObject({ message: 'The sheet layout is invalid.', code: 'sheet.invalid_layout' });
  });

  it('passes the error code of a failed sheet export to diagnostics', async () => {
    const events: SheetDiagnostic[] = [];
    const { sdk, worker } = connect({ diagnostics: (event) => events.push(event) });
    worker.buildSheetPdf.mockImplementation(() => {
      throw Object.assign(new Error('Too many sheets.'), { code: 'sheet.limit_exceeded' });
    });
    await expect(sdk.exportSheetPdf([], SHEET_PLAN.layout as never, {} as never)).rejects.toThrow('Too many sheets.');
    expect(events).toEqual([
      expect.objectContaining({ operation: 'export', outcome: 'failed', errorCode: 'sheet.limit_exceeded', items: 0 }),
    ]);
  });
});

describe('errors from the worker', () => {
  it("throws the Rust error's text as the same string", async () => {
    const { sdk, worker } = connect();
    worker.measureDocument.mockImplementation(() => {
      throw 'zone cycle detected';
    });
    const error = await sdk.measure!(defaultDocument()).catch((thrown: unknown) => thrown);
    expect(error).toBe('zone cycle detected');
  });

  it("throws the adapter's fixed messages as an Error with the same message", async () => {
    const { sdk } = connect();
    const error = await sdk
      .importFirstPdfPage(new Uint8Array([37, 80, 68, 70]), 203)
      .catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('PDF contains no page.');
    expect(String(error)).toBe('Error: PDF contains no page.');
  });

  it('throws a DocumentMaterializationError with its code and message', async () => {
    const { sdk, worker } = connect();
    worker.materializeRecord.mockImplementation(() => {
      throw Object.assign(new Error('template failed'), { version: 1, code: 'materialize.template' });
    });
    const error = await sdk.materializeRecord(defaultDocument(), {}).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(DocumentMaterializationError);
    expect(error).toMatchObject({
      code: 'materialize.template',
      message: 'A template expression could not be evaluated.',
      name: 'DocumentMaterializationError',
    });
  });

  it('throws a ContinuousMediaError with its code for an unresolved continuous label', async () => {
    const { sdk, worker } = connect();
    const document = defaultDocument();
    document.media.shape = 'continuous';
    const error = await sdk.exportPng(document).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(ContinuousMediaError);
    expect(error).toMatchObject({
      code: 'continuous.unresolved_document',
      message: 'Continuous labels must be prepared before rendering, export, or printing.',
    });
    expect(worker.renderPng).not.toHaveBeenCalled();
  });

  it('throws the built-in error class of the same name, so String(error) reads as it did', async () => {
    const { sdk, worker } = connect();
    const thrown = [
      new TypeError('bitmap is not a function'),
      new RangeError('Invalid array length'),
      new WebAssembly.RuntimeError('unreachable'),
      new DOMException('The index is not in the allowed range.', 'IndexSizeError'),
      new DOMException('The source image could not be decoded.', 'EncodingError'),
    ];
    for (const error of thrown) {
      worker.renderBatchPdf.mockImplementationOnce(() => {
        throw error;
      });
      const received = await sdk.exportPdf([]).catch((reason: unknown) => reason);
      expect(String(received)).toBe(String(error));
      expect(received).toBeInstanceOf(error.constructor);
      expect((received as Error).name).toBe(error.name);
    }
  });

  it('throws an Error for an Error subclass of a name it does not know, with the same message', async () => {
    const { sdk, worker } = connect();
    class LayoutError extends Error {
      override name = 'LayoutError';
    }
    worker.renderBatchPdf.mockImplementation(() => {
      throw new LayoutError('no room');
    });
    const received = await sdk.exportPdf([]).catch((reason: unknown) => reason);
    expect(received).toBeInstanceOf(Error);
    expect((received as Error).message).toBe('no room');
  });

  it('throws an Error with a fixed message for a value of no known kind, never the value', async () => {
    const { sdk, worker } = connect();
    worker.renderBatchPdf.mockImplementation(() => {
      throw { secret: 'token' };
    });
    const error = await sdk.exportPdf([]).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('The engine failed with an error it did not describe.');
  });

  it('cuts a message longer than the wire carries, and keeps its kind', async () => {
    const { sdk, worker } = connect();
    worker.measureDocument.mockImplementation(() => {
      throw 'x'.repeat(2_000);
    });
    const error = await sdk.measure!(defaultDocument()).catch((thrown: unknown) => thrown);
    expect(error).toBe(`${'x'.repeat(1_023)}…`);
  });

  it('fails every call with the error of a module that could not load', async () => {
    const { sdk } = connect({ load: async () => Promise.reject(new Error('WebAssembly.instantiate(): bad magic')) });
    await expect(sdk.exportPng(defaultDocument())).rejects.toThrow('WebAssembly.instantiate(): bad magic');
    await expect(sdk.validate(defaultDocument())).rejects.toThrow('WebAssembly.instantiate(): bad magic');
  });

  it('fails the pending and later calls when the worker reports an error before it is ready', async () => {
    const { sdk, port } = connect({ load: () => new Promise<never>(() => undefined) });
    const pending = sdk.exportPng(defaultDocument());
    port.dispatchEvent(new Event('error'));
    await expect(pending).rejects.toThrow('The engine failed with an error it did not describe.');
    await expect(sdk.validate(defaultDocument())).rejects.toThrow(
      'The engine failed with an error it did not describe.',
    );
  });
});

describe('arguments that cross to the worker', () => {
  it('keeps the resolution stamp of a resolved continuous label, and sends the module no trace of it', async () => {
    const { sdk, worker } = connect();
    const document = defaultDocument();
    document.media.shape = 'continuous';
    Object.defineProperty(document, RESOLVED_LABEL_DOCUMENT, {
      value: Object.freeze({ sourceFingerprint: 'f', layoutVersion: 'layout-v1' }),
    });
    expect(await sdk.exportPng(document)).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(await sdk.exportPdf([document, document])).toEqual(new Uint8Array([37, 80, 68, 70]));
    expect(worker.renderPng.mock.calls[0][0]).not.toContain('resolutionStamp');
    expect(worker.renderBatchPdf.mock.calls[0][0]).not.toContain('resolutionStamp');
  });

  it('attaches each stamp to its own document, and to nothing else', async () => {
    const { sdk, worker } = connect();
    const unresolved = defaultDocument();
    unresolved.media.shape = 'continuous';
    const resolved = defaultDocument();
    resolved.media.shape = 'continuous';
    Object.defineProperty(resolved, RESOLVED_LABEL_DOCUMENT, {
      value: Object.freeze({ sourceFingerprint: 'f', layoutVersion: 'layout-v1' }),
    });
    await expect(sdk.exportPdf([resolved, unresolved])).rejects.toBeInstanceOf(ContinuousMediaError);
    await expect(sdk.exportPdf([unresolved, resolved])).rejects.toBeInstanceOf(ContinuousMediaError);
    expect(worker.renderBatchPdf).not.toHaveBeenCalled();
    await sdk.exportPdf([resolved, resolved]);
    expect(worker.renderBatchPdf).toHaveBeenCalledTimes(1);
  });

  it('sends a value that names the old stamp key, or looks like a stamp, as it is', async () => {
    const { sdk, worker } = connect();
    const value = {
      version: 5,
      extensions: { 'makersbrain.resolutionStamp': { sourceFingerprint: 'mine' } },
      path: [0],
      stamp: { layoutVersion: 'x' },
    };
    await sdk.validateCanonical(value);
    expect(JSON.parse(worker.validateDocument.mock.calls[0][0] as string)).toEqual(value);
  });

  it('copies documents held in proxies, which a structured clone refuses, into the same JSON', async () => {
    const { sdk, worker } = connect();
    const document = defaultDocument();
    const proxied = new Proxy(document, {});
    expect(() => structuredClone(proxied)).toThrow();
    await sdk.exportPng(proxied);
    const inline = fakeWasm();
    await createPrinterSdk(inline).exportPng(document);
    expect(worker.renderPng.mock.calls[0][0]).toBe(inline.renderPng.mock.calls[0][0]);
  });

  it("copies the caller's bytes instead of transferring them", async () => {
    const { sdk, worker } = connect();
    const pdf = new Uint8Array([37, 80, 68, 70]);
    await sdk.inspectLaPoste(pdf, 'L24A');
    await sdk.importFirstPdfPage(pdf, 203).catch(() => undefined);
    expect(pdf.byteLength).toBe(4);
    expect(worker.extractLaPostePdf).toHaveBeenCalledWith('L24A', new Uint8Array([37, 80, 68, 70]), 203);
  });
});

describe('the module, compiled once in the worker (E2-29)', () => {
  /** The smallest valid module: what crosses is a `WebAssembly.Module`, whatever it holds. */
  const compiled = () => new WebAssembly.Module(Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00));
  const BROTHER = { id: 'ql-1110nwb', name: 'QL-1110NWB', dpi: 300, protocol: 'brother' };

  /** The worker serves what `load` gives; the page makes its adapter of `page`'s module in `startWorkerSdk`. */
  function start(load: (worker: FakeWasm) => ReturnType<Parameters<typeof serveEngine>[0]>) {
    const worker = fakeWasm();
    const page = fakeWasm();
    const { port1, port2 } = new MessageChannel();
    const dispatcher = serveEngine(() => load(worker), port2);
    const received: (WebAssembly.Module | undefined)[] = [];
    const sdk = startWorkerSdk(port1, async (module) => {
      received.push(module);
      return createPrinterSdk(page);
    });
    cleanups.push(() => {
      dispatcher.close();
      port1.close();
      port2.close();
    });
    return { sdk, worker, page, received };
  }

  it("posts the module in ready after making the page's calls, and the page instantiates that module", async () => {
    const module = compiled();
    const { sdk, worker, page, received } = start((worker) => {
      worker.printerCapabilities.mockReturnValue(JSON.stringify([...PRINTERS, BROTHER]));
      return { wasm: worker, module };
    });
    const ready = await sdk;
    expect(received).toHaveLength(1);
    expect(received[0]).toBeInstanceOf(WebAssembly.Module);
    // The page's calls, once each in the worker before ready: the catalogue, then for one printer of each protocol
    // its media, its status plan and a status reading.
    expect(worker.buildInfo).toHaveBeenCalledTimes(1);
    expect(worker.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(worker.mediaPresets.mock.calls).toEqual([['m110s'], ['ql-1110nwb']]);
    expect(worker.statusPlan.mock.calls).toEqual([['m110s'], ['ql-1110nwb']]);
    expect(worker.parsePhomemoStatus).toHaveBeenCalledTimes(1);
    expect(worker.parseBrotherStatus).toHaveBeenCalledTimes(1);
    expect([...worker.parseBrotherStatus.mock.calls[0][0].subarray(0, 4)]).toEqual([0x80, 0x20, 0x42, 0x34]);
    expect(worker.matchMedia.mock.calls.map((call) => call[0])).toEqual(['ql-1110nwb']);
    expect(worker.executePlan).not.toHaveBeenCalled();
    // Then the page serves the printer calls and the worker the document calls, as before.
    expect((await ready.printerDefinitions()).map((printer) => printer.id)).toEqual(['m110s']);
    expect(page.printerCapabilities).toHaveBeenCalledTimes(1);
    expect(await ready.exportPng(defaultDocument())).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(worker.renderPng).toHaveBeenCalledTimes(1);
    expect(page.renderPng).not.toHaveBeenCalled();
    expect(ready.buildInfo).toEqual(BUILD);
  });

  it('is ready even when a warm-up call fails', async () => {
    const { sdk, received } = start((worker) => {
      worker.printerCapabilities.mockReturnValue(JSON.stringify([BROTHER]));
      worker.parseBrotherStatus.mockImplementation(() => {
        throw 'unexpected Brother status header';
      });
      worker.mediaPresets.mockImplementation(() => {
        throw new Error('unknown printer');
      });
      return { wasm: worker, module: compiled() };
    });
    const ready = await sdk;
    expect(received[0]).toBeInstanceOf(WebAssembly.Module);
    expect(await ready.validate(defaultDocument())).toEqual({ valid: true, errors: [] });
  });

  it('gives the page no module, and makes no warm-up call, where the worker loads the module without it', async () => {
    const { sdk, worker, received } = start(async (worker) => worker);
    const ready = await sdk;
    expect(received).toEqual([undefined]);
    expect(worker.printerCapabilities).not.toHaveBeenCalled();
    expect(await ready.exportPdf([defaultDocument()])).toEqual(new Uint8Array([37, 80, 68, 70]));
  });

  describe('compileModule', () => {
    const bytes = () => Uint8Array.of(0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00);
    const response = (body: Uint8Array<ArrayBuffer>, type: string, status = 200) =>
      new Response(body, { status, headers: { 'Content-Type': type } });

    it('compiles a module sent as application/wasm while it downloads', async () => {
      const streaming = vi.spyOn(WebAssembly, 'compileStreaming');
      cleanups.push(() => streaming.mockRestore());
      expect(await compileModule(response(bytes(), 'application/wasm'))).toBeInstanceOf(WebAssembly.Module);
      expect(streaming).toHaveBeenCalledTimes(1);
    });

    it('compiles from the bytes a module sent with another type, which compileStreaming refuses', async () => {
      const compile = vi.spyOn(WebAssembly, 'compile');
      cleanups.push(() => compile.mockRestore());
      expect(await compileModule(Promise.resolve(response(bytes(), 'application/octet-stream')))).toBeInstanceOf(
        WebAssembly.Module,
      );
      expect(compile).toHaveBeenCalledTimes(1);
    });

    it('compiles from the bytes where compileStreaming is missing', async () => {
      const streaming = WebAssembly.compileStreaming;
      // @ts-expect-error: a browser without compileStreaming (Safari before 15).
      delete WebAssembly.compileStreaming;
      cleanups.push(() => (WebAssembly.compileStreaming = streaming));
      expect(await compileModule(response(bytes(), 'application/wasm'))).toBeInstanceOf(WebAssembly.Module);
    });

    it('fails for a broken module sent as application/wasm, and for a failed fetch', async () => {
      await expect(compileModule(response(Uint8Array.of(1, 2, 3), 'application/wasm'))).rejects.toThrow(
        WebAssembly.CompileError,
      );
      await expect(compileModule(response(bytes(), 'text/html', 404))).rejects.toThrow('failed to fetch Wasm: 404');
    });
  });

  it('gives the page no module where the worker could not start, and the document calls fail as before', async () => {
    const { sdk, received } = start(async () => Promise.reject(new Error('WebAssembly.compileStreaming(): bad magic')));
    const ready = await sdk;
    expect(received).toEqual([undefined]);
    expect((await ready.printerDefinitions()).map((printer) => printer.id)).toEqual(['m110s']);
    await expect(ready.exportPng(defaultDocument())).rejects.toThrow('WebAssembly.compileStreaming(): bad magic');
  });
});
