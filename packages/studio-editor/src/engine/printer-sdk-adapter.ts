// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The adapter from the two WebAssembly modules to the editor's `PrinterSdk`, sheet export, materialization and
 * measurement contracts (story E2-18). The Studio module (`@makersbrain/studio-sdk/web`) validates, renders,
 * measures, materializes, exports and imports documents; the printer module (`@makersbrain/printer-sdk/web`, built
 * without the Studio code: E2-12's printers-only build) holds the printer catalogue, media, planning, status and
 * execution. The host loads and initialises both and passes them in, so this package depends on neither SDK
 * (E0-16): `StudioSdkWasm` and `PrinterSdkWasm` type the functions the adapter calls.
 *
 * The adapter comes in parts, so that each module can run in its host (stories E2-34 and E2-45a): the Studio module's
 * methods (`createStudioMethods`, in the engine worker), the printer module's (`createPrinterMethods`: its catalogue,
 * media, status and execution on the page, its `plan` in the engine worker), and the print. A print renders each
 * document to a page with the first and plans the pages with the second, in the host that holds both
 * (`createPrintPlanner`, the engine worker), so the pages never cross; the page sends the job's documents in parts
 * (`createPrintMethods`). `createPrinterSdk` puts them together over two modules in one host.
 *
 * PDF and La Poste imports run in a third module, the Studio SDK's PDF module (`@makersbrain/studio-sdk/pdf`, story
 * E2-38), which holds the PDF reader that the Studio module no longer does. The Studio methods load it through
 * `PrinterSdkOptions.loadPdf` on their first PDF import, so a session that imports no PDF never fetches it; in the app
 * only the engine worker loads it (`serveEngine`).
 *
 * PDF imports, La Poste stamps and `render` draw through `createImageBitmap` and `OffscreenCanvas`, so they need a
 * browser or a worker.
 *
 * The printer module returns each plan with its writes as bytes and refuses a call with the wire error of the
 * architecture review plan (8.2), which the printer methods throw again as a `PrinterModuleError` with the code's
 * fixed message (story E2-37).
 */
import { assertDocumentReadyForOutput } from '../core/continuous.js';
import { defaultDocument, uuid, type LabelDocument, type Resource } from '../model/model.js';
import { refusesBatch } from './batch-jobs.js';
import { boundDocument } from './document-methods.js';
import { isEngineError, type Engine, type ValidateOptions, type ValidationResult } from './engine.js';
import { cancelledError, isTrap, unknownError } from './host.js';
import {
  DocumentMaterializationError,
  isZoneBatchPlanForRequest,
  structuredMaterializationError,
  type DocumentMaterializer,
  type MaterializeOptions,
  type ZoneBatchOptions,
} from './materialization.js';
import { printerCall } from './printer-calls.js';
import { fromSdkDocument, toSdkDocument, toThermalDocument } from './sdk-document.js';
import { withStudioErrors } from './studio-errors.js';
import { sdkPlanExecutor, type SdkExecutePlan } from './sdk-executor.js';
import {
  adaptSdkProtocolPlan,
  isSheetPlan,
  type DocumentMeasurement,
  type DocumentMeasurer,
  type MediaPreset,
  type PrinterDefinition,
  type PrinterSdk,
  type PrinterStatus,
  type PrintJobOptions,
  type ProtocolPlan,
  type RasterPreview,
  type SdkCall,
  type SdkPlanAction,
  type SheetDiagnostic,
  type SheetExporter,
} from './sdk-types.js';

/**
 * The functions of the Studio SDK's WebAssembly module that the adapter, the inline host (`evaluate`, story E2-39) and
 * the engine worker call, as `@makersbrain/studio-sdk/web` exports them once its `init()` has run. Documents, records,
 * options and results cross as JSON text; a page (`renderMonoPage`) as an object whose pixels are a `Uint8Array`. The
 * engine worker puts each resource into the module's store once (`putResource`, story E2-35), and the documents then
 * name it with an empty `dataBase64`, which every function reads from the store; a resource the store lacks makes a
 * function throw the wire error of `resource.missing`. The members are function properties rather than methods, so
 * that checking the real module against them compares parameters strictly (tests/studio-sdk-wasm-types.ts).
 */
export interface StudioSdkWasm {
  buildInfo: () => string;
  putResource: (sha256: string, mediaType: string, bytes: Uint8Array) => void;
  /**
   * Keeps in the store only the hashes of the JSON array `keepJson` (story E2-47); a list that is not an array of
   * SHA-256s throws `request.invalid_json` and leaves the store as it was.
   */
  retainResources: (keepJson: string) => void;
  /** A template against a JSON `EvaluationContext` without `now` (`evaluationContextJson`). */
  evaluate: (source: string, contextJson: string) => string;
  measureDocument: (input: string) => string;
  materializeRecord: (documentJson: string, recordJson: string, optionsJson: string) => string;
  planZoneBatch: (documentJson: string, inputJson: string) => string;
  materializeZoneBatch: (documentJson: string, recordsJson: string, optionsJson: string) => string;
  validateDocument: (input: string) => string;
  /**
   * A v6 document's bytes against `mb_studio_render::model::validate` (story E2-40): `optionsJson` is the JSON of
   * `ValidateOptions`, the result the JSON of `ValidationResult`.
   */
  validate: (json: Uint8Array, optionsJson: string) => string;
  renderPng: (input: string) => Uint8Array;
  renderBatchPdf: (input: string) => Uint8Array;
  planSheet: (planInputJson: string, layoutJson: string, optionsJson: string) => string;
  buildSheetPdf: (documentsJson: string, layoutJson: string, optionsJson: string) => Uint8Array;
  renderMonoPage: (input: string) => SdkMonoPage;
}

/**
 * The functions of the Studio SDK's PDF module that the adapter calls, as `@makersbrain/studio-sdk/pdf/web` exports
 * them once its `init()` has run (story E2-38): the PDF import and La Poste stamps, whose rasters carry their grey
 * pixels as a `Uint8Array`. Function properties, as in `StudioSdkWasm` (tests/studio-sdk-wasm-types.ts).
 */
export interface PdfSdkWasm {
  normalizePdf: (bytes: Uint8Array, dpi: number, firstPageOnly: boolean) => SdkPdfPage[];
  extractLaPostePdf: (code: string, bytes: Uint8Array, dpi: number) => SdkLaPosteStamp[];
}

/**
 * A PDF page as the PDF module's `normalizePdf` returns it (`PdfPage` in the SDK's types): one byte a pixel, 0 for
 * black and 255 for white, row by row, `rasterWidth` by `rasterHeight`; `page` and `sourcePage` both give the PDF
 * page, from 1, and the size is the page's, in micrometres.
 */
export interface SdkPdfPage {
  page: number;
  sourcePage: number;
  widthUm: number;
  heightUm: number;
  rasterWidth: number;
  rasterHeight: number;
  pixels: Uint8Array;
}
/** A La Poste stamp as the PDF module's `extractLaPostePdf` returns it (`LaPosteStamp`): a page with its slot, from 1. */
export interface SdkLaPosteStamp extends SdkPdfPage {
  slot: number;
}

/**
 * The functions of the printer SDK's WebAssembly module that the adapter calls, as `@makersbrain/printer-sdk/web`
 * exports them once its `init()` has run: the printers-only module holds every one of them. A print renders each
 * document to a page in the Studio module (`renderMonoPage`) and plans the pages here (`plan`); `parseStatus` reads
 * a printer's status frames and names the media it reported. `plan` and `statusPlan` return the plan with each
 * write's bytes as a `Uint8Array` (story E2-37), and every function that fails throws the wire error of the
 * architecture review plan (8.2). Function properties, as in `StudioSdkWasm` (tests/printer-sdk-wasm-types.ts).
 */
export interface PrinterSdkWasm {
  buildInfo: () => string;
  plan: (model: string, pages: SdkMonoPage[], optionsJson: string) => SdkProtocolPlan;
  executePlan: SdkExecutePlan;
  mediaPresets: (model: string) => string;
  statusPlan: (model: string) => SdkStatusPlan;
  parseStatus: (model: string, frames: Uint8Array[]) => string;
  printerCapabilities: () => string;
}

/**
 * A plan as the printer module's `plan` returns it (`ProtocolPlan` in its types): the keys of the plan JSON, in its
 * order, each write's `bytes` a `Uint8Array`. Written with each `Uint8Array` as an array of numbers, it is the plan
 * JSON the module returned before story E2-37.
 */
export interface SdkProtocolPlan {
  protocol: string;
  source_commit?: string;
  actions: SdkPlanAction[];
}
/** A plan as the printer module's `statusPlan` returns it (`StatusPlan` in its types): its actions, then its protocol. */
export interface SdkStatusPlan {
  actions: SdkPlanAction[];
  protocol: string;
}

/**
 * A page as the Studio module's `renderMonoPage` returns it and the printer module's `plan` takes it (`MonoPage` in
 * both SDKs' types): one bit per dot, 1 for a printed dot, packed most significant bit first, each row padded to whole
 * bytes, with its dpi and the media of the document it was rendered from, in micrometres. `plan` reads each page's
 * own media.
 */
export interface SdkMonoPage {
  kind: 'mono';
  width: number;
  height: number;
  dpi: number;
  pixels: Uint8Array;
  media: { widthUm: number; heightUm: number; continuous: boolean };
}

/** A page of one dot with a document's dpi and media, for the checks `plan` makes before it reads any dots. */
const blankPage = ({ media }: LabelDocument): SdkMonoPage => ({
  kind: 'mono',
  width: 1,
  height: 1,
  dpi: media.dpi,
  pixels: new Uint8Array(1),
  media: {
    widthUm: Math.round(media.width * 1_000),
    heightUm: Math.round(media.height * 1_000),
    continuous: media.shape === 'continuous',
  },
});

/** The SDK calls the performance hook reports. */
export type PrinterSdkCall = 'render' | 'measure' | 'materialize';
export interface PrinterSdkOptions {
  /** Receives the outcome and duration of each sheet plan and sheet PDF export. */
  diagnostics?: (event: SheetDiagnostic) => void;
  /** Performance hook, called once as each render, measurement or record materialization starts. */
  onCall?: (call: PrinterSdkCall) => void;
  /**
   * Loads the PDF module, initialised (story E2-38). The adapter calls it as each PDF or La Poste import starts, so it
   * should load the module once and give the same instance again; a load that fails fails that import. Without it, a
   * PDF import fails with "The PDF import module is not loaded."
   */
  loadPdf?: () => PdfSdkWasm | Promise<PdfSdkWasm>;
}

type NormalizedPage = Pick<SdkPdfPage, 'page' | 'widthUm' | 'heightUm' | 'rasterWidth' | 'rasterHeight' | 'pixels'>;
type Stamp = NormalizedPage & Pick<SdkLaPosteStamp, 'slot'>;
/** Identity of an embedded WebAssembly SDK, as reported by its `buildInfo()` export. */
export interface SdkBuildInfo {
  name: string;
  version: string;
  commit: string;
  dirty: boolean;
  protocolSourceCommit: string;
}
/**
 * Every contract the two WebAssembly modules fulfil, with the identity of each build: `buildInfo` is the Studio
 * module's, which renders every label, and `printerBuildInfo` the printer module's.
 */
export type BrowserSdk = PrinterSdk &
  SheetExporter &
  DocumentMaterializer &
  DocumentMeasurer & {
    readonly buildInfo: SdkBuildInfo;
    readonly printerBuildInfo: SdkBuildInfo;
    planPrint: NonNullable<PrinterSdk['planPrint']>;
  };
/** The options of a print, single or batch. */
type PrintOptions = Parameters<PrinterSdk['plan']>[2];
/**
 * The documents of one job the page sends to the worker in one call (story E2-45a): the page posts each part in a task
 * of its own, well under the 50 ms budget (E2-42 measured up to 101 ms at 4x for 255 documents in one), and the worker
 * renders one part before it reads the next call, a preview's included.
 */
export const PRINT_PART_DOCUMENTS = 16;
/**
 * The printer half of a print (story E2-34): the pages planned as one job on `printer`, by the printer module's
 * `plan`, with `batch: true` for a batch. The pages are not read after the call. In the app it runs in the engine
 * worker (story E2-45a), beside the Studio module that renders the pages.
 */
export interface PagePlanner {
  planPages(
    printer: PrinterDefinition,
    pages: SdkMonoPage[],
    options: PrintOptions,
    batch: boolean,
  ): Promise<ProtocolPlan>;
}
/**
 * The Studio half of a print (story E2-34): each document rendered to a page by the Studio module's `renderMonoPage`,
 * in order. A document not ready for output (an unresolved continuous label) is refused before any render.
 */
export interface PageRenderer {
  renderMonoPages(documents: LabelDocument[]): Promise<SdkMonoPage[]>;
}
/**
 * The members of `BrowserSdk` that the printer module alone serves, with the plan of a print's pages (`planPages`). The
 * page keeps the first (story E2-28) on the instance of the module the engine worker posted; the worker plans (story
 * E2-45a).
 */
export type PrinterMethods = Pick<
  BrowserSdk,
  'printerBuildInfo' | 'executePlan' | 'statusPlan' | 'parseStatus' | 'mediaPresets' | 'printerDefinitions'
> &
  PagePlanner;
/**
 * The worker half of a print (story E2-45a), in the host that holds both modules: it renders a job's documents part by
 * part and keeps their pages, then plans them, so the pages never leave it. The page sends the parts in order
 * (`createPrintMethods`). `start` is the number of pages kept before the part, which the planner checks, so that a
 * part never joins the pages of another job, or of a worker that stopped meanwhile. Each method takes a last `SdkCall`,
 * which stays on the page.
 */
export interface PrintPlanner extends PagePlanner {
  /** Renders `documents`, the part of job `job` that starts at page `start`, and keeps their pages: answers how many in all. */
  renderPrintPart(job: number, start: number, documents: LabelDocument[], call?: SdkCall): Promise<number>;
  /**
   * Renders the last part of job `job`, then plans every page kept for it on `printer` in one call of the printer
   * module, as one batch job with `options.batch`, and drops them.
   */
  planPrintPart(
    job: number,
    start: number,
    documents: LabelDocument[],
    printer: PrinterDefinition,
    options: PrintJobOptions,
    call?: SdkCall,
  ): Promise<ProtocolPlan>;
  /** Drops the pages kept for `job`, if any: the page gave the job up. */
  dropPrint(job: number): Promise<void>;
}
/** The members of `BrowserSdk` that print: render with the Studio module, then plan with the printer module. */
export type PrintMethods = Pick<BrowserSdk, 'plan' | 'planBatch' | 'planPrint'>;
/**
 * The v6 `Engine.validate` (story E2-40), beside the v5 methods until E3 moves the editor to the `Engine`: a v6
 * document's bytes, a flat `.mbs.json` file or a package's `document.json`, against
 * `mb_studio_render::model::validate`. It resolves with the document, as the model types write it, or with at most
 * 100 `EngineError`s of the validation's `document.*` codes. It rejects only with an `EngineError`: the module's own
 * for its options (`request.invalid_json`, `request.too_large`), and through the engine worker the host's
 * (`engine.cancelled`, `engine.crashed`, `engine.unknown`). In one host a trap is rethrown as it is, as the inline host
 * rethrows it. No call site uses it before E3.
 *
 * Provisional: `StudioValidator` and `validateV6` are a bridge on the v5 method table, and E3 replaces them with the
 * `Engine` object, whose `validate` this is.
 */
export interface StudioValidator {
  validateV6: Engine['validate'];
  /**
   * The v6 `Engine.retainResources` (story E2-47), on the same bridge: it rejects only with an `EngineError`, the
   * module's `request.invalid_json` for a list that is not one of SHA-256s, and through the engine worker the host's.
   * Through the worker it also drops what the worker and the page hold of each hash it frees.
   */
  retainResources: Engine['retainResources'];
}
/**
 * The members of `BrowserSdk` that the Studio module alone serves, with the page render of a print and the v6
 * validation: what the engine worker serves (story E2-34).
 */
export type StudioMethods = Omit<BrowserSdk, keyof PrinterMethods | keyof PrintMethods> &
  PageRenderer &
  StudioValidator;

/**
 * What a document call rejects with once its `SdkCall.signal` has fired, here and through the engine worker: an
 * `AbortError`, as `fetch` rejects, with the message of the host's `engine.cancelled`.
 */
export function callCancelled(): DOMException {
  return new DOMException(cancelledError().message, 'AbortError');
}
/** The module's functions run to their end once called, so a signal is read only before the call starts. */
const throwIfCancelled = (call: SdkCall | undefined) => {
  if (call?.signal?.aborted) throw callCancelled();
};

/**
 * Adapts the initialised Studio and printer modules, in one host. Each adapter keeps its own cache of extracted La
 * Poste stamps.
 */
export function createPrinterSdk(
  studio: StudioSdkWasm,
  printers: PrinterSdkWasm,
  options: PrinterSdkOptions = {},
): BrowserSdk & StudioValidator {
  const documents = createStudioMethods(studio, options);
  const printer = createPrinterMethods(printers);
  return { ...documents, ...printer, ...createPrintMethods(createPrintPlanner(documents, printer)) };
}

/**
 * The worker half of a print (story E2-45a): the pages of each job, rendered by `renderer` part by part and kept here
 * until `planner` plans them. A later part must start where the job's kept pages end, or it fails with
 * `engine.unknown` and drops them. The pages are dropped once planned, whether the plan succeeds or not, and when the
 * page gives the job up (`dropPrint`, which the page sends after every failed or cancelled part); a part whose render
 * fails keeps the pages before it, so that the page may send it again (a `resource.missing` retry), until then.
 */
export function createPrintPlanner(renderer: PageRenderer, planner: PagePlanner): PrintPlanner {
  const kept = new Map<number, SdkMonoPage[]>();
  const render = async (job: number, start: number, documents: LabelDocument[]) => {
    const before = start === 0 ? [] : kept.get(job);
    if (before?.length !== start) {
      kept.delete(job);
      throw unknownError();
    }
    return [...before, ...(await renderer.renderMonoPages(documents))];
  };
  return {
    planPages: (printer, pages, options, batch) => planner.planPages(printer, pages, options, batch),
    async renderPrintPart(job, start, documents, call) {
      throwIfCancelled(call);
      const pages = await render(job, start, documents);
      kept.set(job, pages);
      return pages.length;
    },
    async planPrintPart(job, start, documents, printer, options, call) {
      throwIfCancelled(call);
      const pages = await render(job, start, documents);
      kept.delete(job);
      return planner.planPages(printer, pages, options, !!options.batch);
    },
    async dropPrint(job) {
      kept.delete(job);
    },
  };
}

/**
 * The print (stories E2-10 and E2-45a): each document rendered to a page, then the pages planned as one job, both by
 * `planner`, the host that holds both modules (`createPrintPlanner`; in the app, the engine worker, so the pages never
 * cross to the page). The documents go in parts of `PRINT_PART_DOCUMENTS`, each one call: between two of them the
 * print stops once `call.signal` has fired, and a call made meanwhile, a preview's, runs before the next part. The
 * last part also plans the pages, in one call of the printer module that runs to its end once started; a cancelled
 * call's plan is dropped. A job that fails or is cancelled at any part drops the pages kept for it (`dropPrint`). A batch the printer module
 * refuses whatever its pages show (`refusesBatch`) is refused before any render, with the module's own error:
 * `planner` plans a blank page per document, which carries the document's media.
 */
export function createPrintMethods(planner: PrintPlanner): PrintMethods {
  let jobs = 0;
  const planPrint: NonNullable<PrinterSdk['planPrint']> = async ({ documents }, printer, options, call) => {
    throwIfCancelled(call);
    documents.forEach(assertDocumentReadyForOutput);
    // `plan` throws its own error here, before the batch is rendered for nothing. Its answer is not used: a module
    // that took such a batch after all would get the real pages below.
    if (options.batch && refusesBatch(documents, printer, options.copies))
      await planner.planPages(printer, documents.map(blankPage), options, true);
    const job = ++jobs;
    let start = 0;
    try {
      while (documents.length - start > PRINT_PART_DOCUMENTS) {
        throwIfCancelled(call);
        start = await planner.renderPrintPart(job, start, documents.slice(start, start + PRINT_PART_DOCUMENTS), call);
      }
      throwIfCancelled(call);
      return await planner.planPrintPart(job, start, documents.slice(start), printer, options, call);
    } catch (error) {
      // Whichever part failed or was cancelled, the last one included, and whether it ran or not: the pages kept for
      // the job go. Nothing waits for it.
      planner.dropPrint(job).catch(() => undefined);
      throw error;
    }
  };
  return {
    planPrint,
    plan: (document, printer, options) => planPrint({ documents: [document] }, printer, { ...options, batch: false }),
    planBatch: (documents, printer, options) => planPrint({ documents }, printer, { ...options, batch: true }),
  };
}

/**
 * The methods of the Studio module alone, with the page render of a print: the engine worker's (story E2-34). Each
 * keeps its own cache of extracted La Poste stamps. What the module throws, its wire error, leaves as a
 * `StudioSdkError` (story E2-36), or as a `DocumentMaterializationError` for a materialization.
 */
export function createStudioMethods(module: StudioSdkWasm, options: PrinterSdkOptions = {}): StudioMethods {
  const { diagnostics, onCall, loadPdf } = options;
  // Each function throws its wire error as a `StudioSdkError` (story E2-36).
  const studio = withStudioErrors(module);
  // The PDF module's too (story E2-38), wrapped once for each module `loadPdf` gives.
  let pdf: { module: PdfSdkWasm; wrapped: PdfSdkWasm } | undefined;
  const pdfModule = async (): Promise<PdfSdkWasm> => {
    if (!loadPdf) throw new Error('The PDF import module is not loaded.');
    const loaded = await loadPdf();
    if (pdf?.module !== loaded) pdf = { module: loaded, wrapped: withStudioErrors(loaded) };
    return pdf.wrapped;
  };
  // Extracted stamps are kept for the slot picker; bounded so repeated inspection cannot grow without limit. Their
  // pixels are the PDF module's bytes (story E2-38).
  const stampCache = new Map<string, Stamp>();
  const STAMP_CACHE_LIMIT = 8;
  const rememberStamp = (id: string, stamp: Stamp) => {
    stampCache.delete(id);
    stampCache.set(id, stamp);
    while (stampCache.size > STAMP_CACHE_LIMIT) stampCache.delete(stampCache.keys().next().value!);
  };
  const recallStamp = (id: string) => {
    const stamp = stampCache.get(id);
    if (stamp) {
      stampCache.delete(id);
      stampCache.set(id, stamp);
    }
    return stamp;
  };
  return {
    buildInfo: parseBuildInfo(studio.buildInfo()),
    async measure(document, call) {
      throwIfCancelled(call);
      onCall?.('measure');
      return measurement(JSON.parse(studio.measureDocument(JSON.stringify(toThermalDocument(document)))) as unknown);
    },
    async materializeRecord(document, record, options, call) {
      throwIfCancelled(call);
      onCall?.('materialize');
      try {
        return materializedDocument(
          JSON.parse(
            studio.materializeRecord(
              JSON.stringify(toSdkDocument(document)),
              JSON.stringify(record),
              JSON.stringify(materializeOptions(options)),
            ),
          ) as unknown,
          document,
        );
      } catch (error) {
        throw structuredMaterializationError(error);
      }
    },
    async planZoneBatch(document, input) {
      try {
        const plan = JSON.parse(
          studio.planZoneBatch(JSON.stringify(toSdkDocument(document)), JSON.stringify(input)),
        ) as unknown;
        if (!isZoneBatchPlanForRequest(plan, input)) throw new DocumentMaterializationError('request.encode_failed');
        return plan;
      } catch (error) {
        throw structuredMaterializationError(error);
      }
    },
    async materializeZoneBatch(document, records, options, call) {
      throwIfCancelled(call);
      try {
        const pages = JSON.parse(
          studio.materializeZoneBatch(
            JSON.stringify(toSdkDocument(document)),
            JSON.stringify(records),
            JSON.stringify(materializeOptions(options)),
          ),
        ) as unknown;
        if (!Array.isArray(pages)) throw new DocumentMaterializationError('request.encode_failed');
        return pages.map((page) => materializedDocument(page, document, true));
      } catch (error) {
        throw structuredMaterializationError(error);
      }
    },
    async validateCanonical(value) {
      const errors = JSON.parse(studio.validateDocument(JSON.stringify(value))) as string[];
      return { valid: !errors.length, errors };
    },
    async validate(document) {
      const errors = JSON.parse(studio.validateDocument(JSON.stringify(toSdkDocument(document)))) as string[];
      return { valid: !errors.length, errors };
    },
    async validateV6(json, options, call) {
      if (call?.signal?.aborted) throw cancelledError();
      return validateV6(module, json, options);
    },
    async retainResources(keep, call) {
      if (call?.signal?.aborted) throw cancelledError();
      // The module's own wire error, as `validateV6` throws it.
      module.retainResources(JSON.stringify(keep));
    },
    async render(document, _options, call) {
      throwIfCancelled(call);
      onCall?.('render');
      assertDocumentReadyForOutput(document);
      return decodePng(studio.renderPng(JSON.stringify(toThermalDocument(document))));
    },
    async exportPng(document) {
      assertDocumentReadyForOutput(document);
      return studio.renderPng(JSON.stringify(toThermalDocument(document)));
    },
    async exportPdf(documents, call) {
      throwIfCancelled(call);
      documents.forEach(assertDocumentReadyForOutput);
      return studio.renderBatchPdf(JSON.stringify(documents.map(toThermalDocument)));
    },
    async planSheet(input, layout, options) {
      const started = performance.now();
      try {
        const plan = JSON.parse(
          studio.planSheet(JSON.stringify(input), JSON.stringify(layout), JSON.stringify(options)),
        ) as unknown;
        if (!isSheetPlan(plan)) throw new Error('The printer SDK returned an invalid sheet plan.');
        diagnostics?.({
          operation: 'plan',
          outcome: 'completed',
          durationMs: performance.now() - started,
          pages: plan.pageCount,
          items: input.itemCount,
        });
        return plan;
      } catch (error) {
        diagnostics?.({
          operation: 'plan',
          outcome: 'failed',
          durationMs: performance.now() - started,
          items: input.itemCount,
          errorCode: sdkErrorCode(error),
        });
        throw error;
      }
    },
    async exportSheetPdf(documents, layout, options) {
      const started = performance.now();
      try {
        const data = studio.buildSheetPdf(
          JSON.stringify(documents.map(toThermalDocument)),
          JSON.stringify(layout),
          JSON.stringify(options),
        );
        diagnostics?.({
          operation: 'export',
          outcome: 'completed',
          durationMs: performance.now() - started,
          items: documents.length,
        });
        return data;
      } catch (error) {
        diagnostics?.({
          operation: 'export',
          outcome: 'failed',
          durationMs: performance.now() - started,
          items: documents.length,
          errorCode: sdkErrorCode(error),
        });
        throw error;
      }
    },
    async renderMonoPages(documents) {
      documents.forEach(assertDocumentReadyForOutput);
      return documents.map((document) => studio.renderMonoPage(JSON.stringify(toThermalDocument(document))));
    },
    async importFirstPdfPage(data, dpi) {
      const [page] = (await pdfModule()).normalizePdf(data, dpi, true);
      if (!page) throw new Error('PDF contains no page.');
      return {
        mimeType: 'image/png',
        data: await grayPng(page),
        widthMm: page.widthUm / 1000,
        heightMm: page.heightUm / 1000,
      };
    },
    async inspectLaPoste(data, format, options) {
      const stamps = (await pdfModule()).extractLaPostePdf(format, data, options?.dpi ?? 203);
      return stamps
        .filter((stamp) => !options?.pages || options.pages.includes(stamp.page))
        .map((stamp) => {
          const id = `${format}:${stamp.page}:${stamp.slot}`;
          rememberStamp(id, stamp);
          return {
            id,
            sourcePage: stamp.page,
            slot: stamp.slot,
            occupied: true,
            widthMm: 63.5,
            heightMm: 33.9,
            preview: grayPreview(stamp),
          };
        });
    },
    async laPosteSlotDocument(data, format, slot) {
      let stamp = recallStamp(slot.id);
      if (!stamp)
        stamp = (await pdfModule())
          .extractLaPostePdf(format, data, 203)
          .find((item) => item.page === slot.sourcePage && item.slot === slot.slot);
      if (!stamp) throw new Error('Selected La Poste slot is no longer available.');
      return imageDocument(await grayPng(stamp), `La Poste ${format} page ${stamp.page} slot ${stamp.slot}`);
    },
  };
}

/** A Brother status frame with a valid header and a 62 mm roll: the warm-up's status reading. */
function warmUpStatus(): Uint8Array {
  const frame = new Uint8Array(32);
  frame.set([0x80, 0x20, 0x42, 0x34]);
  frame[10] = 62;
  return frame;
}

/** Resolves in a task of its own, after the messages and events already queued: a timer would be clamped once nested. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

/**
 * A blank page of `preset` on `printer`, packed as the Studio module's `renderMonoPage` packs one, for the warm-up's
 * `plan`: no Studio render, which would wait for the Studio module. Continuous stock gets 29 mm.
 */
function syntheticPage(printer: PrinterDefinition, preset: MediaPreset): SdkMonoPage {
  const height = preset.heightMm || 29;
  const dots = (millimetres: number) => Math.round((Math.round(millimetres * 1_000) * printer.dpi) / 25_400);
  const width = dots(preset.widthMm);
  return {
    kind: 'mono',
    width,
    height: dots(height),
    dpi: printer.dpi,
    pixels: new Uint8Array(Math.ceil(width / 8) * dots(height)),
    media: {
      widthUm: Math.round(preset.widthMm * 1_000),
      heightUm: Math.round(height * 1_000),
      continuous: preset.shape === 'continuous',
    },
  };
}

/**
 * Makes the page's first printer calls once, each in a task of its own (story E2-34): V8 compiles each WebAssembly
 * function on its first call and keeps the code in the module, so the app's first calls would compile them all in the
 * one task that also updates the page. These are the printer catalogue and, for one printer of each protocol, its
 * media, its status plan and a status reading (the calls the worker made for the page in E2-29). A call that fails has
 * compiled what it ran all the same. `executePlan` is left out: it needs a printer.
 *
 * The engine worker makes them on its own instance before it posts the printer module (story E2-45a), with `plan`: for
 * one printer of each protocol, a one-page plan of a synthetic blank page of its first preset (`syntheticPage`), so the
 * worker's first print does not compile the planner either. The page makes them, without `plan`, only where it
 * compiled the module itself.
 */
export async function warmUpPrinterMethods(
  methods: PrinterMethods,
  { plan = false }: { plan?: boolean } = {},
): Promise<void> {
  const attempt = async (call: () => Promise<unknown> | undefined) => {
    await nextTask();
    try {
      await call();
    } catch {
      // What the call ran is compiled all the same.
    }
  };
  let printers: PrinterDefinition[] = [];
  await attempt(async () => (printers = await methods.printerDefinitions()));
  const byProtocol = new Map(printers.map((printer) => [printer.protocols[0], printer]));
  for (const printer of byProtocol.values()) {
    let presets: MediaPreset[] = [];
    await attempt(async () => (presets = (await methods.mediaPresets?.(printer)) ?? []));
    const [preset] = presets;
    if (plan && preset)
      await attempt(() =>
        methods.planPages(printer, [syntheticPage(printer, preset)], { copies: 1, streaming: true }, false),
      );
    await attempt(() => methods.statusPlan?.(printer));
    await attempt(() => methods.parseStatus?.(printer, [warmUpStatus()]));
  }
}

/**
 * The printer methods of `BrowserSdk` and the plan of a print's pages, from the printer module alone: the page makes
 * them of its instance for the catalogue, media, status and execution, the engine worker of its own for the plan (story
 * E2-45a), and `createPrinterSdk` of the module it is given.
 */
export function createPrinterMethods(printers: PrinterSdkWasm): PrinterMethods {
  return {
    printerBuildInfo: parseBuildInfo(printers.buildInfo()),
    executePlan: sdkPlanExecutor(printers.executePlan),
    async planPages(printer, pages, options, batch) {
      return protocolPlan(printerCall(() => printers.plan(printer.id, pages, printRequest(options, batch))));
    },
    async mediaPresets(printer): Promise<MediaPreset[]> {
      return JSON.parse(printerCall(() => printers.mediaPresets(printer.id))) as MediaPreset[];
    },
    async statusPlan(printer) {
      return protocolPlan(printerCall(() => printers.statusPlan(printer.id)));
    },
    async parseStatus(printer: PrinterDefinition, frames: Uint8Array[]): Promise<PrinterStatus> {
      // The module reads the last Brother frame and names the roll it reports, so the reading is actionable, or
      // reads every Phomemo frame.
      const { protocol: _protocol, ...status } = JSON.parse(
        printerCall(() => printers.parseStatus(printer.id, frames)),
      ) as Omit<PrinterStatus, 'raw'>;
      return { protocol: printer.protocols[0] ?? 'brother', ...status, raw: frames };
    },
    async printerDefinitions() {
      const definitions = JSON.parse(printerCall(() => printers.printerCapabilities())) as {
        id: string;
        name: string;
        dpi: number;
        protocol: string;
        widthBytes?: number;
        rotated?: boolean;
        ble?: { capabilities?: { flowControl?: 'phomemo-credit' } };
        minRows?: number;
        maxRows?: number;
        continuousMedia?: PrinterDefinition['continuousMedia'];
      }[];
      return definitions.map((item) => {
        const rowMm = (rows: number) => (rows * 25.4) / item.dpi;
        const minimumLength = item.continuousMedia?.minimumLengthMm ?? (item.minRows ? rowMm(item.minRows) : 1);
        const maximumLength = item.continuousMedia?.maximumLengthMm ?? (item.maxRows ? rowMm(item.maxRows) : 1000);
        return {
          id: item.id,
          displayName: item.name,
          dpi: item.dpi,
          protocols: [item.protocol],
          // Older WASM catalogues omit the M110S credit requirement.
          bleFlowControl: item.ble?.capabilities?.flowControl ?? (item.id === 'm110s' ? 'phomemo-credit' : undefined),
          ...(item.protocol === 'm110' && !item.rotated && item.widthBytes
            ? { printableWidthDots: item.widthBytes * 8 }
            : {}),
          media: { minWidth: 1, maxWidth: 300, minHeight: minimumLength, maxHeight: maximumLength },
          ...(item.continuousMedia ? { continuousMedia: item.continuousMedia } : {}),
        };
      });
    },
  };
}

/**
 * The options JSON of the printer module's `plan`: the job's options as the print calls take them, and `batch: true`
 * for a batch, which plans the pages as one Brother job of variable rasters.
 */
function printRequest(options: PrintOptions, batch: boolean): string {
  return JSON.stringify({
    copies: options.copies,
    ...(options.density === undefined ? {} : { density: options.density }),
    streaming: !!options.streaming,
    lzo: !!options.lzo,
    ...(options.continuous
      ? {
          continuous: {
            cutMode: options.continuous.cutMode,
            extraFeedBeforeUm: Math.round(options.continuous.extraFeedBeforeMm * 1_000),
            extraFeedAfterUm: Math.round(options.continuous.extraFeedAfterMm * 1_000),
            chainCopies: options.continuous.chainCopies,
          },
        }
      : {}),
    ...(batch ? { batch: true } : {}),
  });
}
/**
 * Reads the plan that the printer module's `plan` and `statusPlan` return (story E2-37): its writes are bytes already,
 * which the plan keeps as its SDK actions, so that `executePlan` gets the plan the module made.
 */
function protocolPlan(plan: SdkProtocolPlan | SdkStatusPlan) {
  return adaptSdkProtocolPlan(plan.protocol, plan.actions, 'source_commit' in plan ? plan.source_commit : undefined);
}

/**
 * The module's `validate` (story E2-40): the `ValidationResult` it returns, or the `EngineError` it throws, as it is; a
 * trap is rethrown, and any other value it throws is `engine.unknown`. The options cross as `{ container }` alone, and
 * a document over 16 MiB as its first 16 MiB and one byte (`boundDocument`).
 */
function validateV6(module: StudioSdkWasm, json: Uint8Array, options: ValidateOptions): ValidationResult {
  let result: string;
  try {
    result = module.validate(boundDocument(json, false), JSON.stringify({ container: options.container }));
  } catch (error) {
    if (isTrap(error) || isEngineError(error)) throw error;
    throw unknownError();
  }
  return JSON.parse(result) as ValidationResult;
}

/** Reads the SDK's `buildInfo()` JSON; a missing or empty field reads as `unknown`, a missing `dirty` as false. */
export function parseBuildInfo(json: string): SdkBuildInfo {
  const raw = JSON.parse(json) as Partial<Record<keyof SdkBuildInfo, unknown>>;
  const text = (value: unknown) => (typeof value === 'string' && value ? value : 'unknown');
  return {
    name: text(raw.name),
    version: text(raw.version),
    commit: text(raw.commit),
    dirty: raw.dirty === true,
    protocolSourceCommit: text(raw.protocolSourceCommit),
  };
}
/**
 * The footer's tooltip on its SDK label (story E2-18): the Studio SDK's build, then the printer SDK's, each followed
 * by " (modified tree)" when its tree was dirty.
 */
export function sdkBuildTitle(studio: SdkBuildInfo, printer: SdkBuildInfo): string {
  const build = (sdk: string, info: SdkBuildInfo) =>
    `${sdk} ${info.name} ${info.version}, commit ${info.commit}${info.dirty ? ' (modified tree)' : ''}.`;
  return `${build('Studio SDK', studio)} ${build('Printer SDK', printer)}`;
}
/** Short footer label such as `0.1.0+0a5cf33f`, with a trailing `*` when the SDK was built from a modified tree. */
export function sdkBuildLabel(info: SdkBuildInfo): string {
  const commit = info.commit === 'unknown' ? '' : `+${info.commit.slice(0, 8)}`;
  return `${info.version}${commit}${info.dirty ? '*' : ''}`;
}
function measurement(value: unknown): DocumentMeasurement {
  if (!value || typeof value !== 'object') throw new Error('The printer SDK returned an invalid document measurement.');
  const raw = value as { elements?: unknown; contentBounds?: unknown; layoutVersion?: unknown };
  if (!Array.isArray(raw.elements) || typeof raw.layoutVersion !== 'string')
    throw new Error('The printer SDK returned an invalid document measurement.');
  const bounds = (input: unknown) => {
    if (!input || typeof input !== 'object') throw new Error('The printer SDK returned invalid physical bounds.');
    const item = input as { x?: unknown; y?: unknown; width?: unknown; height?: unknown };
    if (![item.x, item.y, item.width, item.height].every(Number.isFinite))
      throw new Error('The printer SDK returned invalid physical bounds.');
    return {
      x: Number(item.x) / 1_000,
      y: Number(item.y) / 1_000,
      width: Number(item.width) / 1_000,
      height: Number(item.height) / 1_000,
    };
  };
  return {
    layoutVersion: raw.layoutVersion,
    elements: raw.elements.map((input) => {
      if (!input || typeof input !== 'object') throw new Error('The printer SDK returned an invalid measured element.');
      const item = input as { instanceId?: unknown; sourceElementId?: unknown; zoneId?: unknown; bounds?: unknown };
      if (
        typeof item.instanceId !== 'string' ||
        typeof item.sourceElementId !== 'string' ||
        (item.zoneId !== undefined && typeof item.zoneId !== 'string')
      )
        throw new Error('The printer SDK returned an invalid measured element.');
      return {
        instanceId: item.instanceId,
        sourceElementId: item.sourceElementId,
        ...(item.zoneId === undefined ? {} : { zoneId: item.zoneId }),
        bounds: bounds(item.bounds),
      };
    }),
    ...(raw.contentBounds === undefined ? {} : { contentBounds: bounds(raw.contentBounds) }),
  };
}

function materializeOptions(options?: MaterializeOptions | ZoneBatchOptions) {
  const now = new Date();
  const currentDate = `${now.getFullYear().toString().padStart(4, '0')}-${(now.getMonth() + 1).toString().padStart(2, '0')}-${now.getDate().toString().padStart(2, '0')}`;
  return {
    locale: options?.locale ?? globalThis.navigator?.language ?? 'en',
    currentDate: options?.currentDate ?? currentDate,
    ...('zoneIds' in (options ?? {}) ? { zoneIds: (options as ZoneBatchOptions).zoneIds } : {}),
  };
}
function materializedDocument(value: unknown, template: LabelDocument, zoned = false): LabelDocument {
  const canonical = structuredClone(value) as Record<string, unknown>;
  const extensions = canonical.extensions;
  if (extensions && typeof extensions === 'object' && !Array.isArray(extensions)) {
    const state = (extensions as Record<string, unknown>)['makersbrain.editor:state'];
    if (state && typeof state === 'object' && !Array.isArray(state)) {
      const safeState = { ...(state as Record<string, unknown>) };
      delete safeState.id;
      delete safeState.template;
      delete safeState.elements;
      (extensions as Record<string, unknown>)['makersbrain.editor:state'] = safeState;
    }
  }
  const document = fromSdkDocument(canonical);
  // The SDK keeps quietZone, but fitToBox lives in the stripped editor metadata.
  // Zone batches append the record and zone to each copy's original element ID.
  const fitted = new Set(template.elements.filter((e) => e.type === 'qr' && e.fitToBox).map((e) => e.id));
  if (fitted.size) {
    for (const element of document.elements) {
      if (element.type !== 'qr') continue;
      const id = zoned ? element.id.replace(/:record:\d+:zone:.*$/, '') : element.id;
      if (fitted.has(id)) element.fitToBox = true;
    }
  }
  delete document.template;
  return document;
}

const sdkErrorCode = (error: unknown) =>
  error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string'
    ? (error as { code: string }).code
    : 'sheet.unknown';

/** Decodes PNG bytes into RGBA pixels. Needs `createImageBitmap` and `OffscreenCanvas` (a browser or a worker). */
export async function decodePng(data: Uint8Array): Promise<RasterPreview> {
  const bitmap = await createImageBitmap(new Blob([new Uint8Array(data).buffer], { type: 'image/png' }));
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable.');
  context.drawImage(bitmap, 0, 0);
  const rgba = context.getImageData(0, 0, bitmap.width, bitmap.height).data;
  bitmap.close();
  return { width: canvas.width, height: canvas.height, rgba: new Uint8Array(rgba) };
}
function grayPreview(page: NormalizedPage): RasterPreview {
  const rgba = new Uint8Array(page.rasterWidth * page.rasterHeight * 4);
  for (let index = 0; index < page.pixels.length; index++) {
    const gray = page.pixels[index];
    const offset = index * 4;
    rgba[offset] = gray;
    rgba[offset + 1] = gray;
    rgba[offset + 2] = gray;
    rgba[offset + 3] = 255;
  }
  return { width: page.rasterWidth, height: page.rasterHeight, rgba };
}
async function grayPng(page: NormalizedPage) {
  const canvas = new OffscreenCanvas(page.rasterWidth, page.rasterHeight);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas is unavailable.');
  context.putImageData(
    new ImageData(new Uint8ClampedArray(grayPreview(page).rgba), page.rasterWidth, page.rasterHeight),
    0,
    0,
  );
  return new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
}
/** A document resource holding PNG bytes, base64 encoded, with their SHA-256. */
export async function pngResource(png: Uint8Array, id: string, name: string): Promise<Resource> {
  const input = png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer;
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', input))]
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('');
  let binary = '';
  for (let offset = 0; offset < png.length; offset += 0x8000)
    binary += String.fromCharCode(...png.subarray(offset, offset + 0x8000));
  return { id, name, mimeType: 'image/png', sha256: digest, data: btoa(binary) };
}
/** A one-image document the size of the image, by default a La Poste stamp (63.5 x 33.9 mm at 203 dpi). */
export async function imageDocument(
  png: Uint8Array,
  title: string,
  { width, height, dpi } = { width: 63.5, height: 33.9, dpi: 203 },
): Promise<LabelDocument> {
  const document = defaultDocument();
  document.title = title;
  const bounds = { x: 0, y: 0, width, height };
  Object.assign(document.media, { width, height, dpi, printableBounds: bounds, safeArea: bounds });
  const id = uuid();
  document.resources = [await pngResource(png, id, `${title}.png`)];
  document.elements = [
    {
      id: uuid(),
      name: title,
      type: 'image',
      resourceId: id,
      fit: 'stretch',
      transform: { ...bounds, rotation: 0 },
      zIndex: 0,
      visible: true,
      locked: false,
    },
  ];
  return document;
}
