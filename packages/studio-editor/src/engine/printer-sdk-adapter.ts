// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The adapter from the printer SDK's WebAssembly module to the editor's `PrinterSdk`, sheet export, materialization
 * and measurement contracts. The host loads and initialises the module (`@makersbrain/printer-sdk/web`) and passes it
 * in, so this package does not depend on the SDK: `PrinterSdkWasm` types the functions the adapter calls.
 *
 * PDF imports, La Poste stamps and `render` draw through `createImageBitmap` and `OffscreenCanvas`, so they need a
 * browser or a worker.
 */
import { assertDocumentReadyForOutput } from '../core/continuous.js';
import { defaultDocument, uuid, type LabelDocument, type Resource } from '../model/model.js';
import { refusesBatch } from './batch-jobs.js';
import { cancelledError } from './host.js';
import {
  DocumentMaterializationError,
  isZoneBatchPlanForRequest,
  structuredMaterializationError,
  type DocumentMaterializer,
  type MaterializeOptions,
  type ZoneBatchOptions,
} from './materialization.js';
import { fromSdkDocument, toSdkDocument, toThermalDocument } from './sdk-document.js';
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
  type RasterPreview,
  type SdkCall,
  type SdkPlanAction,
  type SheetDiagnostic,
  type SheetExporter,
} from './sdk-types.js';

/**
 * The functions of the printer SDK's WebAssembly module that the adapter calls, as `@makersbrain/printer-sdk/web`
 * exports them once its `init()` has run. Documents, records, options and results cross as JSON text, and the pages
 * of a print as objects whose pixels are a `Uint8Array`. The editor prints in two steps (story E2-10): `renderMonoPage`
 * renders each document to a page, and `plan` plans the pages. The members are function properties rather than
 * methods, so that checking the real module against them compares parameters strictly (tests/printer-sdk-wasm-types.ts).
 */
export interface PrinterSdkWasm {
  buildInfo: () => string;
  measureDocument: (input: string) => string;
  materializeRecord: (documentJson: string, recordJson: string, optionsJson: string) => string;
  planZoneBatch: (documentJson: string, inputJson: string) => string;
  materializeZoneBatch: (documentJson: string, recordsJson: string, optionsJson: string) => string;
  validateDocument: (input: string) => string;
  renderPng: (input: string) => Uint8Array;
  renderBatchPdf: (input: string) => Uint8Array;
  planSheet: (planInputJson: string, layoutJson: string, optionsJson: string) => string;
  buildSheetPdf: (documentsJson: string, layoutJson: string, optionsJson: string) => Uint8Array;
  renderMonoPage: (input: string) => SdkMonoPage;
  plan: (model: string, pages: SdkMonoPage[], optionsJson: string) => string;
  executePlan: SdkExecutePlan;
  mediaPresets: (model: string) => string;
  statusPlan: (model: string) => string;
  parseBrotherStatus: (data: Uint8Array) => string;
  parsePhomemoStatus: (framesJson: string) => string;
  matchMedia: (model: string, widthMm: number, heightMm: number) => string;
  printerCapabilities: () => string;
  normalizePdf: (bytes: Uint8Array, dpi: number, firstPageOnly: boolean) => string;
  extractLaPostePdf: (code: string, bytes: Uint8Array, dpi: number) => string;
}

/**
 * A page as the module's `renderMonoPage` returns it and its `plan` takes it (`MonoPage` in the SDK's types): one bit
 * per dot, 1 for a printed dot, packed most significant bit first, each row padded to whole bytes, with its dpi and
 * the media of the document it was rendered from, in micrometres. `plan` reads each page's own media.
 */
interface SdkMonoPage {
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
}

interface NormalizedPage {
  page: number;
  widthUm: number;
  heightUm: number;
  rasterWidth: number;
  rasterHeight: number;
  pixels: ArrayLike<number>;
}
interface Stamp extends NormalizedPage {
  slot: number;
}
/** Identity of the embedded WebAssembly SDK, as reported by its `buildInfo()` export. */
export interface SdkBuildInfo {
  name: string;
  version: string;
  commit: string;
  dirty: boolean;
  protocolSourceCommit: string;
}
/** Every contract the WebAssembly SDK fulfils, with the identity of its build. */
export type BrowserSdk = PrinterSdk &
  SheetExporter &
  DocumentMaterializer &
  DocumentMeasurer & { readonly buildInfo: SdkBuildInfo };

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

/** Adapts an initialised printer SDK module. Each adapter keeps its own cache of extracted La Poste stamps. */
export function createPrinterSdk(wasm: PrinterSdkWasm, options: PrinterSdkOptions = {}): BrowserSdk {
  const { diagnostics, onCall } = options;
  // Extracted stamps are kept for the slot picker; bounded and packed so repeated inspection cannot grow without limit.
  const stampCache = new Map<string, Stamp>();
  const STAMP_CACHE_LIMIT = 8;
  const rememberStamp = (id: string, stamp: Stamp) => {
    const packed: Stamp = {
      ...stamp,
      pixels: stamp.pixels instanceof Uint8Array ? stamp.pixels : Uint8Array.from(stamp.pixels),
    };
    stampCache.delete(id);
    stampCache.set(id, packed);
    while (stampCache.size > STAMP_CACHE_LIMIT) stampCache.delete(stampCache.keys().next().value!);
    return packed;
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
    buildInfo: parseBuildInfo(wasm.buildInfo()),
    async measure(document, call) {
      throwIfCancelled(call);
      onCall?.('measure');
      return measurement(JSON.parse(wasm.measureDocument(JSON.stringify(toThermalDocument(document)))) as unknown);
    },
    async materializeRecord(document, record, options, call) {
      throwIfCancelled(call);
      onCall?.('materialize');
      try {
        return materializedDocument(
          JSON.parse(
            wasm.materializeRecord(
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
          wasm.planZoneBatch(JSON.stringify(toSdkDocument(document)), JSON.stringify(input)),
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
          wasm.materializeZoneBatch(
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
      const errors = JSON.parse(wasm.validateDocument(JSON.stringify(value))) as string[];
      return { valid: !errors.length, errors };
    },
    async validate(document) {
      const errors = JSON.parse(wasm.validateDocument(JSON.stringify(toSdkDocument(document)))) as string[];
      return { valid: !errors.length, errors };
    },
    async render(document, _options, call) {
      throwIfCancelled(call);
      onCall?.('render');
      assertDocumentReadyForOutput(document);
      return decodePng(wasm.renderPng(JSON.stringify(toThermalDocument(document))));
    },
    async exportPng(document) {
      assertDocumentReadyForOutput(document);
      return wasm.renderPng(JSON.stringify(toThermalDocument(document)));
    },
    async exportPdf(documents, call) {
      throwIfCancelled(call);
      documents.forEach(assertDocumentReadyForOutput);
      return wasm.renderBatchPdf(JSON.stringify(documents.map(toThermalDocument)));
    },
    async planSheet(input, layout, options) {
      const started = performance.now();
      try {
        const plan = JSON.parse(
          wasm.planSheet(JSON.stringify(input), JSON.stringify(layout), JSON.stringify(options)),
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
        const data = wasm.buildSheetPdf(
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
    async plan(document, printer, options) {
      assertDocumentReadyForOutput(document);
      const page = wasm.renderMonoPage(JSON.stringify(toThermalDocument(document)));
      return protocolPlan(wasm.plan(printer.id, [page], printRequest(options)));
    },
    async planBatch(documents, printer, options) {
      documents.forEach(assertDocumentReadyForOutput);
      const request = printRequest(options, true);
      // `plan` throws its own error here, before the batch is rendered for nothing. Its answer is not used: a module
      // that took such a batch after all would get the real pages below.
      if (refusesBatch(documents, printer, options.copies)) wasm.plan(printer.id, documents.map(blankPage), request);
      const pages = documents.map((document) => wasm.renderMonoPage(JSON.stringify(toThermalDocument(document))));
      return protocolPlan(wasm.plan(printer.id, pages, request));
    },
    executePlan: sdkPlanExecutor(wasm.executePlan),
    async mediaPresets(printer): Promise<MediaPreset[]> {
      return JSON.parse(wasm.mediaPresets(printer.id)) as MediaPreset[];
    },
    async statusPlan(printer) {
      const parsed = JSON.parse(wasm.statusPlan(printer.id)) as {
        protocol: string;
        source_commit?: string;
        actions: SdkPlanAction[];
      };
      return adaptSdkProtocolPlan(parsed.protocol, parsed.actions, parsed.source_commit);
    },
    async parseStatus(printer: PrinterDefinition, frames: Uint8Array[]): Promise<PrinterStatus> {
      const protocol = printer.protocols[0] ?? 'brother';
      if (protocol === 'brother') {
        const status = JSON.parse(wasm.parseBrotherStatus(frames[frames.length - 1])) as Omit<
          PrinterStatus,
          'protocol' | 'raw'
        >;
        // Name the roll the printer just reported, so the reading is actionable.
        const media = JSON.parse(
          wasm.matchMedia(printer.id, status.mediaWidthMm ?? 0, status.mediaLengthMm ?? 0),
        ) as MediaPreset | null;
        return { protocol, ...status, media: media ?? undefined, raw: frames };
      }
      const status = JSON.parse(wasm.parsePhomemoStatus(JSON.stringify(frames.map((frame) => [...frame])))) as Omit<
        PrinterStatus,
        'protocol' | 'raw'
      >;
      return { protocol, ...status, raw: frames };
    },
    async printerDefinitions() {
      const definitions = JSON.parse(wasm.printerCapabilities()) as {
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
    async importFirstPdfPage(data, dpi) {
      const [page] = JSON.parse(wasm.normalizePdf(data, dpi, true)) as NormalizedPage[];
      if (!page) throw new Error('PDF contains no page.');
      return {
        mimeType: 'image/png',
        data: await grayPng(page),
        widthMm: page.widthUm / 1000,
        heightMm: page.heightUm / 1000,
      };
    },
    async inspectLaPoste(data, format, options) {
      const stamps = JSON.parse(wasm.extractLaPostePdf(format, data, options?.dpi ?? 203)) as Stamp[];
      return stamps
        .filter((stamp) => !options?.pages || options.pages.includes(stamp.page))
        .map((stamp) => {
          const id = `${format}:${stamp.page}:${stamp.slot}`;
          const packed = rememberStamp(id, stamp);
          return {
            id,
            sourcePage: stamp.page,
            slot: stamp.slot,
            occupied: true,
            widthMm: 63.5,
            heightMm: 33.9,
            preview: grayPreview(packed),
          };
        });
    },
    async laPosteSlotDocument(data, format, slot) {
      let stamp = recallStamp(slot.id);
      if (!stamp)
        stamp = (JSON.parse(wasm.extractLaPostePdf(format, data, 203)) as Stamp[]).find(
          (item) => item.page === slot.sourcePage && item.slot === slot.slot,
        );
      if (!stamp) throw new Error('Selected La Poste slot is no longer available.');
      return imageDocument(await grayPng(stamp), `La Poste ${format} page ${stamp.page} slot ${stamp.slot}`);
    },
  };
}

/**
 * The options JSON of `plan`: the job's options as the print calls took them, and `batch: true` for a batch, which
 * plans the pages as one Brother job of variable rasters.
 */
function printRequest(options: Parameters<PrinterSdk['plan']>[2], batch = false): string {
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
/** Reads the plan JSON that the module's `plan` returns. */
function protocolPlan(json: string) {
  const parsed = JSON.parse(json) as { protocol: string; source_commit?: string; actions: SdkPlanAction[] };
  return adaptSdkProtocolPlan(parsed.protocol, parsed.actions, parsed.source_commit);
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
