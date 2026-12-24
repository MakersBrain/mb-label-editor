// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Bounds, LabelDocument } from '../model/model.js';

export type ProtocolAction =
  | { type: 'job-boundary'; phase: 'start' | 'end'; id: string }
  | { type: 'subscribe'; channel: string }
  | {
      type: 'write';
      data: Uint8Array;
      chunkable: boolean;
      atomic: boolean;
      logicalChunkSize: number;
      delayAfterMs: number;
    }
  | { type: 'delay'; milliseconds: number }
  | { type: 'wait-response'; channel: string; timeoutMs: number; fallbackDelayMs?: number; validate?: string };
export interface ProtocolPlan {
  protocol: string;
  actions: ProtocolAction[];
  totalBytes: number;
  /** Original SDK wire actions, when available. */ sdkActions?: SdkPlanAction[];
  /** SDK build that emitted the plan, echoed back when the SDK executes it. */ sdkSourceCommit?: string;
}
export type ProtocolResponseWait =
  { kind: 'response'; bytes: Uint8Array } | { kind: 'timeout' } | { kind: 'unavailable' };
export interface ProtocolExecutionTransport {
  readonly payloadLimit: number;
  readonly commandPayloadLimit?: number;
  subscribeNotifications(signal?: AbortSignal): Promise<boolean>;
  write(bytes: Uint8Array, signal?: AbortSignal, kind?: 'command' | 'raster'): Promise<void>;
  waitForResponse(timeoutMs: number, signal?: AbortSignal): Promise<ProtocolResponseWait>;
}
export interface ProtocolExecutionProgress {
  lastCompletedAction: number;
  bytesWritten: number;
  potentiallyAcceptedWrite: boolean;
}
export interface ProtocolExecutionResult extends ProtocolExecutionProgress {
  status: 'completed' | 'cancelled-before-send' | 'cancelled-partial' | 'outcome-unknown' | 'failed';
  errorCode?: string;
  error?: string;
}
export type ProtocolPlanExecutor = (
  plan: ProtocolPlan,
  transport: ProtocolExecutionTransport,
  progress?: (state: ProtocolExecutionProgress) => void,
  signal?: AbortSignal,
) => Promise<ProtocolExecutionResult>;
/**
 * Wire shape emitted by the sibling mb-printer-core/WASM package. The printer module's `plan` and `statusPlan` give
 * each write's `bytes` as a `Uint8Array` (story E2-37); the plan JSON that `executePlan` reads has them as arrays of
 * numbers, which `toSdkPlanJson` writes.
 */
export type SdkPlanAction =
  | { action: 'job-boundary'; kind: 'start' | 'end' }
  | { action: 'subscribe-notifications' }
  | { action: 'command-write'; name: string; bytes: number[] | Uint8Array; atomic: boolean }
  | {
      action: 'raster-write';
      bytes: number[] | Uint8Array;
      logical_chunk: number;
      delay_after_each_physical_write_ms: number;
    }
  | { action: 'delay'; milliseconds: number }
  | { action: 'wait-for-response'; timeout_ms: number; fallback_delay_ms: number; validation: string };
export function adaptSdkProtocolPlan(protocol: string, actions: SdkPlanAction[], sourceCommit?: string): ProtocolPlan {
  let totalBytes = 0;
  const normalized: ProtocolAction[] = actions.map((item) => {
    switch (item.action) {
      case 'job-boundary':
        return { type: 'job-boundary', phase: item.kind, id: `${protocol}-${item.kind}` };
      case 'subscribe-notifications':
        return { type: 'subscribe', channel: 'printer' };
      case 'command-write': {
        const data = Uint8Array.from(item.bytes);
        totalBytes += data.length;
        return {
          type: 'write',
          data,
          chunkable: false,
          atomic: item.atomic,
          logicalChunkSize: data.length,
          delayAfterMs: 0,
        };
      }
      case 'raster-write': {
        const data = Uint8Array.from(item.bytes);
        totalBytes += data.length;
        return {
          type: 'write',
          data,
          chunkable: true,
          atomic: false,
          logicalChunkSize: item.logical_chunk,
          delayAfterMs: item.delay_after_each_physical_write_ms,
        };
      }
      case 'delay':
        return { type: 'delay', milliseconds: item.milliseconds };
      case 'wait-for-response':
        return {
          type: 'wait-response',
          channel: 'printer',
          timeoutMs: item.timeout_ms,
          fallbackDelayMs: item.fallback_delay_ms,
          validate: item.validation,
        };
    }
  });
  return {
    protocol,
    actions: normalized,
    totalBytes,
    sdkActions: actions,
    ...(sourceCommit ? { sdkSourceCommit: sourceCommit } : {}),
  };
}
export function toSdkPlanActions(plan: ProtocolPlan): SdkPlanAction[] {
  return plan.actions.flatMap((item, index): SdkPlanAction[] => {
    switch (item.type) {
      case 'job-boundary':
        return [{ action: 'job-boundary', kind: item.phase }];
      case 'subscribe':
        return [{ action: 'subscribe-notifications' }];
      case 'write': {
        if (item.chunkable)
          return [
            {
              action: 'raster-write',
              bytes: [...item.data],
              logical_chunk: item.logicalChunkSize,
              delay_after_each_physical_write_ms: item.delayAfterMs,
            },
          ];
        const command: SdkPlanAction = {
          action: 'command-write',
          name: `editor-command-${index}`,
          bytes: [...item.data],
          atomic: item.atomic,
        };
        return item.delayAfterMs > 0 ? [command, { action: 'delay', milliseconds: item.delayAfterMs }] : [command];
      }
      case 'delay':
        return [{ action: 'delay', milliseconds: item.milliseconds }];
      case 'wait-response':
        return [
          {
            action: 'wait-for-response',
            timeout_ms: item.timeoutMs,
            fallback_delay_ms: item.fallbackDelayMs ?? 0,
            validation: item.validate ?? 'any-notification',
          },
        ];
    }
  });
}
export type ContinuousCutMode = 'after-each' | 'after-job' | 'none';
export interface ContinuousMediaCapabilities {
  supported: boolean;
  minimumLengthMm: number;
  maximumLengthMm: number;
  minimumExtraFeedMm: number;
  maximumExtraFeedMm: number;
  cutModes: ContinuousCutMode[];
  automaticCutter: boolean;
  supportsChainedRaster: boolean;
  requiredFeedBeforeMm?: number;
  requiredFeedAfterMm?: number;
}
export interface ContinuousPrintOptions {
  cutMode: ContinuousCutMode;
  extraFeedBeforeMm: number;
  extraFeedAfterMm: number;
  chainCopies: boolean;
}
export interface PrinterDefinition {
  id: string;
  displayName: string;
  dpi: number;
  protocols: string[];
  bleFlowControl?: 'phomemo-credit';
  /** Fixed printable width across the roll, independent of the width of the backing paper. */
  printableWidthDots?: number;
  media: { minWidth: number; maxWidth: number; minHeight: number; maxHeight: number };
  continuousMedia?: ContinuousMediaCapabilities;
}
export interface MediaPreset {
  id: string;
  name: string;
  widthMm: number;
  /** Zero for continuous stock. */ heightMm: number;
  shape: 'rectangle' | 'round' | 'continuous';
  tapeWidthMm?: number;
}
export interface PrinterStatus {
  protocol: string;
  mediaWidthMm?: number;
  mediaLengthMm?: number;
  mediaType?: string;
  statusType?: string;
  phase?: string;
  battery?: number;
  paper?: string;
  cover?: string;
  label?: string;
  heating?: string;
  firmware?: string;
  version?: string;
  serial?: string;
  media?: MediaPreset;
  errors: string[];
  raw: Uint8Array[];
}
export interface RasterPreview {
  width: number;
  height: number;
  rgba: Uint8Array;
}
export interface LaPosteSlot {
  id: string;
  sourcePage: number;
  slot: number;
  occupied: boolean;
  widthMm: 63.5;
  heightMm: 33.9;
  preview: RasterPreview;
}
export interface MeasuredElementBounds {
  instanceId: string;
  sourceElementId: string;
  zoneId?: string;
  bounds: Bounds;
}
export interface DocumentMeasurement {
  elements: MeasuredElementBounds[];
  contentBounds?: Bounds;
  layoutVersion: string;
}
/**
 * The per-call options of the document calls that a newer one can make stale (story E2-30): the preview's render,
 * measurement and materialization, and each chunk of a batch. A call whose `signal` fires rejects at once with an
 * `AbortError` (`DOMException`). In the engine worker, an aborted call that has not started is dropped from the queue;
 * one that has started runs to its end there, and its answer is dropped.
 */
export interface SdkCall {
  signal?: AbortSignal;
}
export interface DocumentMeasurer {
  measure(document: LabelDocument, call?: SdkCall): Promise<DocumentMeasurement>;
}
/**
 * The documents of one print job (story E2-45a), resolved for output: one for a single print, or a batch. The v6
 * contract's `PrintSource` (engine.ts) also takes a template and its records.
 */
export interface SdkPrintSource {
  documents: LabelDocument[];
}
/** The options of one print job: those of `plan`, and `batch` to plan the documents as one batch job. */
export interface PrintJobOptions {
  copies: number;
  density?: number;
  streaming?: boolean;
  lzo?: boolean;
  continuous?: ContinuousPrintOptions;
  batch?: boolean;
}
export interface PrinterSdk extends Partial<DocumentMeasurer> {
  /** Validates an unmodified canonical value so schema-unknown fields cannot be lost by an adapter. */
  validateCanonical(value: unknown): Promise<{ valid: boolean; errors: string[] }>;
  validate(document: LabelDocument): Promise<{ valid: boolean; errors: string[] }>;
  render(
    document: LabelDocument,
    options?: { exactThermal?: boolean; record?: number },
    call?: SdkCall,
  ): Promise<RasterPreview>;
  exportPng(document: LabelDocument, options?: { record?: number }): Promise<Uint8Array>;
  exportPdf(documents: LabelDocument[], call?: SdkCall): Promise<Uint8Array>;
  plan(
    document: LabelDocument,
    printer: PrinterDefinition,
    options: {
      copies: number;
      density?: number;
      record?: number;
      streaming?: boolean;
      lzo?: boolean;
      continuous?: ContinuousPrintOptions;
    },
  ): Promise<ProtocolPlan>;
  /** Plans multiple resolved documents as one physical job. */
  planBatch?(
    documents: LabelDocument[],
    printer: PrinterDefinition,
    options: {
      copies: number;
      density?: number;
      streaming?: boolean;
      lzo?: boolean;
      continuous?: ContinuousPrintOptions;
    },
  ): Promise<ProtocolPlan>;
  /**
   * Renders and plans one print job where both modules are (story E2-45a): `plan` and `planBatch` in one call, which
   * the direct print routes make. `options.batch` plans the documents as one batch job, as `planBatch` does. Rendering
   * goes in chunks, and `call.signal` stops it between two of them; the plan step runs to its end once started.
   */
  planPrint?(
    source: SdkPrintSource,
    printer: PrinterDefinition,
    options: PrintJobOptions,
    call?: SdkCall,
  ): Promise<ProtocolPlan>;
  /** Executes a protocol plan through the canonical printer-SDK browser adapter. */
  executePlan?: ProtocolPlanExecutor;
  printerDefinitions(): Promise<PrinterDefinition[]>;
  /** Media the model can carry, already filtered by head width and tape width. */
  mediaPresets?(printer: PrinterDefinition): Promise<MediaPreset[]>;
  /** Document-free plan that only asks the printer for its status. Absent when the protocol cannot answer. */
  statusPlan?(printer: PrinterDefinition): Promise<ProtocolPlan>;
  /** Decodes the captured status replies for the printer's protocol. Brother answers once; Phomemo answers per query. */
  parseStatus?(printer: PrinterDefinition, frames: Uint8Array[]): Promise<PrinterStatus>;
  importFirstPdfPage(
    data: Uint8Array,
    dpi: number,
  ): Promise<{ mimeType: 'image/png'; data: Uint8Array; widthMm: number; heightMm: number }>;
  inspectLaPoste(
    data: Uint8Array,
    format: LaPosteFormat,
    options?: { pages?: number[]; dpi?: number },
  ): Promise<LaPosteSlot[]>;
  laPosteSlotDocument(data: Uint8Array, format: LaPosteFormat, slot: LaPosteSlot): Promise<LabelDocument>;
}
export const LA_POSTE_FORMATS = [
  'L24A',
  'L24B',
  'L21A',
  'L18A',
  'L16A',
  'L14A',
  'L12A',
  'L24A_SHEET',
  'SHEET',
] as const;
export type LaPosteFormat = (typeof LA_POSTE_FORMATS)[number];

/*
 * The sheet contract of the SDK's planSheet and buildSheetPdf: the layout sent, the plan returned and its check.
 * output/sheets/types.ts re-exports these names next to the layout presets and preferences built on them.
 */
export type SheetFillOrder = 'row-major' | 'column-major';

export interface SheetSlot {
  xUm: number;
  yUm: number;
  widthUm: number;
  heightUm: number;
}

export interface SheetGridDefinition {
  kind: 'grid';
  id: string;
  paperWidthUm: number;
  paperHeightUm: number;
  rows: number;
  columns: number;
  labelWidthUm: number;
  labelHeightUm: number;
  marginLeftUm: number;
  marginTopUm: number;
  gapXUm: number;
  gapYUm: number;
  fillOrder: SheetFillOrder;
}

export interface SheetExplicitDefinition {
  kind: 'explicit';
  id: string;
  paperWidthUm: number;
  paperHeightUm: number;
  slots: SheetSlot[];
}

export type SheetDefinition = SheetGridDefinition | SheetExplicitDefinition;

export interface SheetPlanInput {
  itemCount: number;
  labelWidthUm: number;
  labelHeightUm: number;
}

export interface SheetOptions {
  firstSlot: number;
  dpi: number;
}

export interface SheetPlan {
  pageCount: number;
  layout: { id: string; paperWidthUm: number; paperHeightUm: number; slots: SheetSlot[] };
  placements: Array<{ item: number; page: number; slot: number }>;
}

export interface SheetExporter {
  planSheet(input: SheetPlanInput, layout: SheetDefinition, options: SheetOptions): Promise<SheetPlan>;
  exportSheetPdf(documents: LabelDocument[], layout: SheetDefinition, options: SheetOptions): Promise<Uint8Array>;
}

export interface SheetDiagnostic {
  operation: 'plan' | 'export';
  outcome: 'completed' | 'failed';
  durationMs: number;
  pages?: number;
  items: number;
  errorCode?: string;
}

export function isSheetPlan(value: unknown): value is SheetPlan {
  if (!value || typeof value !== 'object') return false;
  const plan = value as Partial<SheetPlan>;
  const layout = plan.layout;
  if (!(
    Number.isSafeInteger(plan.pageCount) &&
    plan.pageCount! > 0 &&
    !!layout &&
    typeof layout.id === 'string' &&
    Number.isSafeInteger(layout.paperWidthUm) &&
    layout.paperWidthUm > 0 &&
    Number.isSafeInteger(layout.paperHeightUm) &&
    layout.paperHeightUm > 0 &&
    Array.isArray(layout.slots) &&
    layout.slots.length > 0 &&
    layout.slots.every(
      (slot) =>
        isSheetSlot(slot) &&
        slot.xUm <= layout.paperWidthUm - slot.widthUm &&
        slot.yUm <= layout.paperHeightUm - slot.heightUm,
    ) &&
    Array.isArray(plan.placements) &&
    plan.placements.length > 0 &&
    plan.placements.every(
      (placement) =>
        Number.isSafeInteger(placement.item) &&
        placement.item >= 0 &&
        Number.isSafeInteger(placement.page) &&
        placement.page >= 0 &&
        placement.page < plan.pageCount! &&
        Number.isSafeInteger(placement.slot) &&
        placement.slot >= 0 &&
        placement.slot < layout.slots.length,
    )
  ))
    return false;
  const items = new Set(plan.placements.map((placement) => placement.item));
  if (items.size !== plan.placements.length || Math.max(...items) !== items.size - 1) return false;
  return Math.max(...plan.placements.map((placement) => placement.page)) === plan.pageCount! - 1;
}

function isSheetSlot(value: unknown): value is SheetSlot {
  if (!value || typeof value !== 'object') return false;
  const slot = value as Partial<SheetSlot>;
  return (
    [slot.xUm, slot.yUm, slot.widthUm, slot.heightUm].every(Number.isSafeInteger) &&
    slot.xUm! >= 0 &&
    slot.yUm! >= 0 &&
    slot.widthUm! > 0 &&
    slot.heightUm! > 0
  );
}
