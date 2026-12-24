// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  isEngineError,
  type Engine,
  type EngineArgs,
  type EngineCall,
  type EngineCancel,
  type EngineError,
  type EngineFailure,
  type EngineMessage,
  type EnginePrinterModule,
  type EngineProgressMessage,
  type EngineReady,
  type EngineRequest,
  type EngineResult,
  type EngineStartFailed,
  type ExportRequest,
  type HostOf,
  type InlineMethod,
  type IsStructuredClone,
  type JobOptions,
  type PageMedia,
  type PageToWorker,
  type PrinterClient,
  type PrinterPage,
  type PrinterPageMethod,
  type PrinterWorkerMethod,
  type PrintSource,
  type RasterSettings,
  type RecordSelection,
  type TextFrameRequest,
  type ValidateOptions,
  type WorkerMethod,
  type WorkerToPage,
} from '../src/engine/engine.js';
import type { StudioDocument } from '../src/model/generated.js';
import type { ProtocolPlan } from '../src/engine/sdk-types.js';

/**
 * The engine contract of E1-09 (src/engine/engine.ts). The `expectTypeOf` assertions are checked by `npm run check`,
 * which compiles the tests; at run time they do nothing. The runtime tests cover the one function of the contract,
 * `isEngineError`, and send sample worker messages through `structuredClone`, the algorithm `postMessage` uses.
 */

const error: EngineError = { version: 1, code: 'document.reference', message: 'A reference does not resolve.' };

describe('isEngineError', () => {
  it('accepts the 8.2 wire error, with and without details', () => {
    expect(isEngineError(error)).toBe(true);
    expect(
      isEngineError({ ...error, details: { item: 0, page: 2, action: 17, field: '/pages/2/elements/3/children/1' } }),
    ).toBe(true);
    expect(isEngineError({ ...error, details: {} })).toBe(true);
    expect(isEngineError(Object.assign(Object.create(null) as object, error))).toBe(true);
  });

  it('accepts the codes the SDK writes today and the v6 validation codes', () => {
    for (const code of [
      'document.too_many_elements',
      'request.invalid_json',
      'sheet.invalid_first_slot',
      'materialize.limit_exceeded',
      'execute.invalid_plan',
      'package.resource_hash',
    ])
      expect(isEngineError({ ...error, code }), code).toBe(true);
  });

  it('accepts what crosses the worker', () => {
    expect(isEngineError(structuredClone({ ...error, details: { page: 1, field: '/outputs/0' } }))).toBe(true);
  });

  it.each([
    ['null', null],
    ['a string', 'document.reference'],
    ['an Error', Object.assign(new Error('A reference does not resolve.'), { version: 1, code: 'document.reference' })],
    ['another version', { ...error, version: 2 }],
    ['no version', { code: error.code, message: error.message }],
    ['no message', { version: 1, code: error.code }],
    ['a message that is not a string', { ...error, message: 42 }],
    ['an extra key', { ...error, document: { pages: [] } }],
    ['an empty code', { ...error, code: '' }],
    ['an upper-case code', { ...error, code: 'Document.Reference' }],
    ['a code with a space', { ...error, code: 'document reference' }],
    ['a code of 65 characters', { ...error, code: `a${'b'.repeat(64)}` }],
    ['a message of 1,025 characters', { ...error, message: 'x'.repeat(1_025) }],
    ['details that are not an object', { ...error, details: 'page 1' }],
    ['details with another key', { ...error, details: { page: 1, value: 'Hello' } }],
    ['a negative page', { ...error, details: { page: -1 } }],
    ['a fractional item', { ...error, details: { item: 1.5 } }],
    ['an unsafe action', { ...error, details: { action: 2 ** 53 } }],
    ['a field that is not a pointer', { ...error, details: { field: 'pages.0' } }],
    ['a field of 257 characters', { ...error, details: { field: `/${'a'.repeat(256)}` } }],
    [
      'a class instance',
      new (class {
        version = 1;
        code = 'document.reference';
        message = 'x';
      })(),
    ],
  ])('refuses %s', (_name, value) => {
    expect(isEngineError(value)).toBe(false);
  });
});

describe('worker message envelope types', () => {
  it('carries only structured-clone data', () => {
    expectTypeOf<IsStructuredClone<EngineMessage>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<PageToWorker>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<WorkerToPage>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<EngineRequest>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<EngineCancel>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<EngineReady>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<EngineStartFailed>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<EngineResult>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<EngineFailure>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<EngineProgressMessage>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<StudioDocument>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<PrinterPage>>().toEqualTypeOf<true>();
    // A print's source, its options and its plan (E2-45a), and the printer module the worker posts.
    expectTypeOf<IsStructuredClone<EngineArgs<'planPrint'>>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<ProtocolPlan>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<EnginePrinterModule>>().toEqualTypeOf<true>();
  });

  it('renders and plans a print in the worker, from documents or from a template and its records (E2-45a)', () => {
    expectTypeOf<EngineArgs<'planPrint'>>().toEqualTypeOf<[source: PrintSource, model: string, options: JobOptions]>();
    expectTypeOf<PrintSource>().toEqualTypeOf<
      { documents: StudioDocument[] } | { template: StudioDocument; records: RecordSelection }
    >();
    expectTypeOf<Extract<EngineResult, { method: 'planPrint' }>['value']>().toEqualTypeOf<ProtocolPlan>();
    // The printer methods that take pages run in the worker, the others on the page.
    expectTypeOf<PrinterWorkerMethod>().toEqualTypeOf<'plan' | 'prepare'>();
    expectTypeOf<PrinterPageMethod>().toEqualTypeOf<
      'definitions' | 'mediaPresets' | 'matchMedia' | 'statusPlan' | 'parseStatus' | 'execute'
    >();
    expectTypeOf<Parameters<PrinterClient['prepare']>>().toEqualTypeOf<
      [pages: PrinterPage[], raster: RasterSettings, call?: EngineCall]
    >();
  });

  it('tells the data a message may carry from what it may not', () => {
    expectTypeOf<
      IsStructuredClone<{ bytes: Uint8Array; buffer: ArrayBuffer; at: Date; ids: string[] }>
    >().toEqualTypeOf<true>();
    expectTypeOf<
      IsStructuredClone<{ module: WebAssembly.Module; extensions: Record<string, unknown> }>
    >().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<{ run: () => void }>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<EngineCall>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<{ call?: EngineCall }>>().toEqualTypeOf<false>();
    expectTypeOf<
      IsStructuredClone<{ grey: Uint8ClampedArray; samples: Float32Array; view: DataView }>
    >().toEqualTypeOf<true>();
    // postMessage clones these, but the worker passes arguments on into WASM as JSON.
    expectTypeOf<IsStructuredClone<{ cache: Map<string, Uint8Array> }>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<{ ids: Set<string> }>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<{ pattern: RegExp }>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<{ file: Blob }>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<{ key: symbol }>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<{ value: string | (() => string) }>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<{ items: { close(): void }[] }>>().toEqualTypeOf<false>();
    expectTypeOf<IsStructuredClone<PrinterClient>>().toEqualTypeOf<false>();
  });

  it("plans pages that carry their own media, as the printer module's plan does (E2-34)", () => {
    expectTypeOf<Parameters<PrinterClient['plan']>>().toEqualTypeOf<
      [model: string, pages: PrinterPage[], options: JobOptions, call?: EngineCall]
    >();
    expectTypeOf<PrinterPage['media']>().toEqualTypeOf<PageMedia>();
    expectTypeOf<PageMedia>().toEqualTypeOf<{ width: number; height: number; continuous: boolean }>();
  });

  it('routes the synchronous calls inline and every other method to the worker', () => {
    expectTypeOf<InlineMethod>().toEqualTypeOf<'evaluate' | 'measureText'>();
    expectTypeOf<WorkerMethod>().toEqualTypeOf<
      | 'putResource'
      | 'retainResources'
      | 'validate'
      | 'measure'
      | 'renderPage'
      | 'export'
      | 'materialize'
      | 'planZoneBatch'
      | 'materializeZoneBatch'
      | 'planSheet'
      | 'importPdf'
      | 'importLaPoste'
      | 'planPrint'
    >();
    expectTypeOf<HostOf<'evaluate'>>().toEqualTypeOf<'inline'>();
    expectTypeOf<HostOf<'planPrint'>>().toEqualTypeOf<'worker'>();
    expectTypeOf<HostOf<'export'>>().toEqualTypeOf<'worker'>();
    expectTypeOf<ReturnType<Engine['evaluate']>>().toEqualTypeOf<string>();
    expectTypeOf<ReturnType<Engine['measureText']>>().not.toMatchTypeOf<Promise<unknown>>();
    expectTypeOf<Parameters<Engine['measureText']>>().toEqualTypeOf<[request: TextFrameRequest]>();
  });

  it('sends each worker method its arguments without the page-side call options', () => {
    // A worker method whose last parameter is not `call?: EngineCall` would have `never` arguments.
    type Broken = { [M in WorkerMethod]: [EngineArgs<M>] extends [never] ? M : never }[WorkerMethod];
    expectTypeOf<Broken>().toEqualTypeOf<never>();
    expectTypeOf<EngineArgs<'validate'>>().toEqualTypeOf<[json: Uint8Array, options: ValidateOptions]>();
    expectTypeOf<EngineArgs<'export'>>().toEqualTypeOf<[document: StudioDocument, request: ExportRequest]>();
    expectTypeOf<Extract<EngineRequest, { method: 'putResource' }>['args']>().toEqualTypeOf<
      [sha256: string, mediaType: string, bytes: Uint8Array]
    >();
    expectTypeOf<EngineArgs<'retainResources'>>().toEqualTypeOf<[keep: readonly string[]]>();
    expectTypeOf<Extract<EngineResult, { method: 'export' }>['value']>().toEqualTypeOf<Uint8Array>();
  });
});

describe('worker message envelope at run time', () => {
  const document: StudioDocument = {
    format: 'makersbrain.studio',
    version: 6,
    id: 'doc',
    title: 'Label',
    createdAt: '2026-12-21T10:00:00Z',
    modifiedAt: '2026-12-21T10:00:00Z',
    pages: [{ id: 'p1', size: { width: 50_000, height: 30_000 }, elements: [] }],
    outputs: [{ id: 'o1', name: 'Thermal', kind: 'thermal', colour: { space: 'mono' }, dpi: 203 }],
    extensions: { 'org.example': { note: 'kept', list: [1, 2] } },
  };

  it('survives structuredClone, and transfers the buffers it gives up', () => {
    const json = new TextEncoder().encode(JSON.stringify(document));
    const messages: EngineMessage[] = [
      { type: 'call', id: 1, method: 'validate', args: [json, { container: 'flat' }] },
      { type: 'call', id: 2, method: 'export', args: [document, { format: 'pdf', profile: 'o1', copies: 2 }] },
      { type: 'cancel', id: 2 },
      { type: 'progress', id: 2, progress: { done: 40, total: 100 } },
      { type: 'result', id: 1, method: 'validate', value: { valid: true, document } },
      { type: 'error', id: 2, error: { ...error, details: { page: 0 } } },
      { type: 'call', id: 5, method: 'planPrint', args: [{ documents: [document] }, 'ql-1110nwb', { copies: 1 }] },
      { type: 'printer-module' },
    ];
    for (const message of messages) expect(structuredClone(message)).toEqual(message);

    const pixels = new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]);
    const result: EngineMessage = {
      type: 'result',
      id: 3,
      method: 'renderPage',
      value: { width: 2, height: 1, dpi: 203, pixels },
    };
    const received = structuredClone(result, { transfer: [pixels.buffer] });
    expect(received).toEqual({
      ...result,
      value: { width: 2, height: 1, dpi: 203, pixels: new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]) },
    });
    expect(pixels.byteLength).toBe(0);
  });

  it('refuses a function, which the types keep out', () => {
    expect(() =>
      structuredClone({ type: 'call', id: 4, method: 'export', args: [document, {}, { onProgress() {} }] }),
    ).toThrow();
  });
});
