// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Print jobs as the editor runs them: the routes, requests, progress and outcomes, and the check of continuous
 * print options against a printer. The printer SDK's own contract stays in engine/sdk-types.ts.
 */
import type { LabelDocument } from '../model/model.js';
import { ContinuousMediaError } from '../core/continuous.js';
import type { ContinuousPrintOptions, PrinterDefinition, PrinterStatus } from '../engine/sdk-types.js';

export type ContinuousPrintErrorCode =
  | 'continuous.unsupported_printer'
  | 'continuous.cut_mode_unsupported'
  | 'continuous.feed_out_of_range'
  | 'continuous.batch_route_unsupported';
export class ContinuousPrintError extends Error {
  constructor(
    readonly code: ContinuousPrintErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ContinuousPrintError';
  }
}
export function validateContinuousPrintOptions(
  document: LabelDocument,
  printer: PrinterDefinition,
  options: ContinuousPrintOptions | undefined,
): void {
  if (document.media.shape !== 'continuous') {
    if (options)
      throw new ContinuousPrintError(
        'continuous.unsupported_printer',
        'Continuous print options require continuous media.',
      );
    return;
  }
  const capability = printer.continuousMedia;
  if (!capability?.supported)
    throw new ContinuousPrintError(
      'continuous.unsupported_printer',
      `This design uses continuous media, which is unsupported for ${printer.displayName}. For separate stickers, choose rectangle under Label → Media & zones → Shape.`,
    );
  if (
    !Number.isFinite(document.media.height) ||
    document.media.height < capability.minimumLengthMm ||
    document.media.height > capability.maximumLengthMm
  )
    throw new ContinuousMediaError(
      'continuous.invalid_fixed_length',
      `Continuous label length must be between ${capability.minimumLengthMm} and ${capability.maximumLengthMm} mm for ${printer.displayName}.`,
    );
  if (!options) return;
  if (!capability.cutModes.includes(options.cutMode))
    throw new ContinuousPrintError(
      'continuous.cut_mode_unsupported',
      `Cut mode ${options.cutMode} is not supported by ${printer.displayName}.`,
    );
  for (const [label, value] of [
    ['before', options.extraFeedBeforeMm],
    ['after', options.extraFeedAfterMm],
  ] as const)
    if (!Number.isFinite(value) || value < capability.minimumExtraFeedMm || value > capability.maximumExtraFeedMm)
      throw new ContinuousPrintError(
        'continuous.feed_out_of_range',
        `Extra feed ${label} must be between ${capability.minimumExtraFeedMm} and ${capability.maximumExtraFeedMm} mm.`,
      );
  if (options.chainCopies && !capability.supportsChainedRaster)
    throw new ContinuousPrintError(
      'continuous.cut_mode_unsupported',
      `${printer.displayName} does not support chained continuous rasters.`,
    );
}
export type PrintOutcome = 'completed' | 'cancelled-before-send' | 'cancelled-partial' | 'outcome-unknown' | 'failed';
export interface PrintProgress {
  action: number;
  actions: number;
  bytesSent: number;
  totalBytes: number;
  phase: string;
}
export interface BatchPrintProgress {
  item: number;
  items: number;
  copy: number;
  copies: number;
  current: PrintProgress;
}
export interface PrintResult {
  outcome: PrintOutcome;
  lastCompletedAction: number;
  bytesSent: number;
  error?: string;
  /** What the printer itself reported when it stopped the job, such as `no media`; the connection still works. */
  printerErrors?: string[];
}
export interface PrintRequest {
  document: LabelDocument;
  printer: PrinterDefinition;
  copies: number;
  density?: number;
  record?: number;
  continuous?: ContinuousPrintOptions;
  /** Send the raster LZO-compressed, which Phomemo firmware accepts on the M110 family. */ compressRaster?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: PrintProgress) => void;
}
export interface PrintRoute {
  readonly id: string;
  readonly label: string;
  readonly connected?: boolean;
  /** True only after the route has negotiated a native multi-document contract. */
  readonly supportsNativeBatch?: boolean;
  isSupported(): boolean;
  connect?(options?: { signal?: AbortSignal }): Promise<void>;
  disconnect?(): Promise<void>;
  print(request: PrintRequest): Promise<PrintResult>;
  /**
   * The documents of a batch, in order, as the native jobs that can hold them; throws, before anything prints, for a
   * document the route cannot print. Absent: one job takes any batch.
   */
  batchJobs?(request: {
    documents: LabelDocument[];
    printer: PrinterDefinition;
    copies: number;
    continuous?: ContinuousPrintOptions;
  }): LabelDocument[][];
  /** One physical job. Required for batch-level cutting; never emulate after-job with separate jobs. */
  printBatch?(request: {
    documents: LabelDocument[];
    printer: PrinterDefinition;
    copies: number;
    continuous?: ContinuousPrintOptions;
    signal?: AbortSignal;
    onProgress?: (progress: BatchPrintProgress) => void;
  }): Promise<PrintResult>;
  queryStatus?(printer: PrinterDefinition, options?: { signal?: AbortSignal }): Promise<PrinterStatus>;
}
