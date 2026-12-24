// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LabelDocument } from '../../model/model.js';
import { holdResources } from '../../engine/resource-retainer.js';
import { maxBatchLabels } from './quantities.js';
import type { ContinuousPrintOptions, PrinterDefinition } from '../../engine/sdk-types.js';
import { ContinuousPrintError, type BatchPrintProgress, type PrintResult, type PrintRoute } from '../print-types.js';

export type { BatchPrintProgress } from '../print-types.js';

export interface BatchPrintRequest {
  documents: LabelDocument[];
  route: PrintRoute;
  printer: PrinterDefinition;
  copies: number;
  continuous?: ContinuousPrintOptions;
  signal?: AbortSignal;
  onProgress?: (progress: BatchPrintProgress) => void;
}

export interface BatchPrintResult {
  completed: number;
  result: PrintResult;
}

/** Per-page counts follow materialization, after exclusions and zone placement. */
export interface QuantifiedBatchPrintRequest extends Omit<BatchPrintRequest, 'copies'> {
  copies: readonly number[];
}

/**
 * `executeBatch`, with the engine keeping the batch's resources until it ends, however it ends (story E2-47): `sdk` is
 * the SDK whose calls render the pages, so a list of what to keep sent between two jobs keeps what the next names.
 */
export async function executeHeldBatch(
  sdk: unknown,
  request: BatchPrintRequest | QuantifiedBatchPrintRequest,
): Promise<BatchPrintResult> {
  const release = holdResources(sdk, request.documents);
  try {
    return await executeBatch(request);
  } finally {
    release();
  }
}

export async function executeBatch(
  request: BatchPrintRequest | QuantifiedBatchPrintRequest,
): Promise<BatchPrintResult> {
  if (!request.documents.length) throw new Error('Batch printing requires at least one document.');
  const counts = typeof request.copies === 'number' ? undefined : Array.from(request.copies);
  const copies = typeof request.copies === 'number' ? request.copies : request.copies[0];
  if (counts && counts.length !== request.documents.length) throw new Error('Choose a quantity for each page.');
  if ((counts ?? [copies]).some((count) => !Number.isSafeInteger(count) || count < 1 || count > 100)) {
    throw new Error('Copies must be between 1 and 100.');
  }
  const total = counts?.reduce((sum, count) => sum + count, 0) ?? 0;
  if (total > maxBatchLabels) throw new Error('Print at most 1,000 labels per batch.');
  const mixed = counts?.some((count) => count !== copies);
  // The SDK's variable-raster protocol is Brother-only and the cut counter
  // spans 255 labels. For other printers use the normal per-record route.
  const afterJob = request.continuous?.cutMode === 'after-job';
  const nativeBatch =
    !!request.route.printBatch &&
    request.route.supportsNativeBatch !== false &&
    (!counts || (request.printer.protocols.includes('brother') && total <= 255 && (!mixed || afterJob)));
  if (afterJob && counts && total > 255) {
    throw new ContinuousPrintError(
      'continuous.batch_route_unsupported',
      'Cut after complete job supports up to 255 labels. Select fewer labels or change the cutting mode.',
    );
  }
  if (afterJob && !nativeBatch) {
    throw new ContinuousPrintError(
      'continuous.batch_route_unsupported',
      'Cut after complete job requires native batch support from the selected print route.',
    );
  }
  if (nativeBatch && request.route.printBatch) {
    if (request.signal?.aborted) {
      return { completed: 0, result: { outcome: 'cancelled-before-send', lastCompletedAction: -1, bytesSent: 0 } };
    }
    // A single native job keeps one cut counter. Expand references only for
    // unequal quantities and suppress the route's uniform copy multiplier.
    const documents =
      counts && mixed
        ? request.documents.flatMap((document, index) => Array<LabelDocument>(counts[index]).fill(document))
        : request.documents;
    const job = { printer: request.printer, copies: mixed ? 1 : copies, continuous: request.continuous };
    const jobs = request.route.batchJobs?.({ ...job, documents }) ?? [documents];
    if (afterJob && jobs.length > 1) {
      throw new ContinuousPrintError(
        'continuous.batch_route_unsupported',
        `Cut after complete job needs a single print job, which holds only the first ${jobs[0].length * job.copies} of these ${documents.length * job.copies} labels. Select fewer labels or change the cutting mode.`,
      );
    }
    let sent = 0;
    let result: PrintResult = { outcome: 'completed', lastCompletedAction: -1, bytesSent: 0 };
    for (const labels of jobs) {
      const before = sent;
      result = await request.route.printBatch({
        ...job,
        documents: labels,
        signal: request.signal,
        onProgress: (progress) =>
          request.onProgress?.({ ...progress, item: before + progress.item, items: documents.length }),
      });
      if (result.outcome !== 'completed') return { completed: sent, result };
      sent += labels.length;
    }
    // Not `sent`: unequal quantities repeat their documents, always in a single job.
    return { completed: request.documents.length, result };
  }
  let completed = 0;
  for (const document of request.documents) {
    if (request.signal?.aborted) {
      return {
        completed,
        result: {
          outcome: 'cancelled-before-send',
          lastCompletedAction: -1,
          bytesSent: 0,
          error: 'Batch stopped before the next label.',
        },
      };
    }
    const count = counts?.[completed] ?? copies;
    const result = await request.route.print({
      document,
      printer: request.printer,
      copies: count,
      continuous: request.continuous,
      signal: request.signal,
      onProgress: (current) =>
        request.onProgress?.({
          item: completed,
          items: request.documents.length,
          copy: 0,
          copies: count,
          current,
        }),
    });
    if (result.outcome !== 'completed') return { completed, result };
    completed++;
  }
  return { completed, result: { outcome: 'completed', lastCompletedAction: -1, bytesSent: 0 } };
}
