// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What one native batch job of the printer SDK can hold, known before anything is rendered: the module's `plan` checks
 * the same limits, but only once it has every page.
 */
import type { LabelDocument } from '../model/model.js';
import type { PrinterDefinition } from './sdk-types.js';

/** The most pages one `plan` call takes (`PlanLimits::max_batch_pages`). */
const MAX_PLAN_PAGES = 1_000;
/** The most labels, copies included, one Brother job counts for its cutter. */
const MAX_JOB_LABELS = 255;
/**
 * The most packed page bytes one `plan` call takes. It mirrors the printer SDK's `PlanLimits::max_total_pixels` / 8
 * (400,000,000 dots at 8 a byte), which `plan` refuses beyond with "pages exceed processing limit"; keep the two in step.
 */
export const MAX_PLAN_BYTES = 50_000_000;

const dots = (millimetres: number, dpi: number) => Math.round((Math.round(millimetres * 1_000) * dpi) / 25_400);
/** The bytes of the packed page `renderMonoPage` returns for a document: one bit per dot, each row in whole bytes. */
export function pageBytes({ media }: LabelDocument): number {
  return Math.ceil(dots(media.width, media.dpi) / 8) * dots(media.height, media.dpi);
}

/**
 * Whether `plan` refuses a batch whatever its pages show: too many pages or labels, not a Brother printer, or labels
 * for different rolls.
 */
export function refusesBatch(documents: LabelDocument[], printer: PrinterDefinition, copies: number): boolean {
  const roll = ({ media }: LabelDocument) => `${media.shape === 'continuous'} ${media.width} ${media.dpi}`;
  return (
    documents.length > MAX_PLAN_PAGES ||
    documents.length * copies > MAX_JOB_LABELS ||
    !printer.protocols.includes('brother') ||
    documents.some((document) => roll(document) !== roll(documents[0]))
  );
}

/**
 * The documents of a batch, in order, as the fewest jobs whose pages `plan` takes together. A batch it refuses
 * whatever its pages show stays whole, so that it is refused before its first label prints. A document too large on
 * its own is a job by itself, which `plan` refuses.
 */
export function batchJobs(documents: LabelDocument[], printer: PrinterDefinition, copies: number): LabelDocument[][] {
  if (refusesBatch(documents, printer, copies)) return [documents];
  const jobs: LabelDocument[][] = [[]];
  let total = 0;
  for (const document of documents) {
    const bytes = pageBytes(document);
    if (total + bytes > MAX_PLAN_BYTES && jobs[jobs.length - 1].length) {
      jobs.push([]);
      total = 0;
    }
    jobs[jobs.length - 1].push(document);
    total += bytes;
  }
  return jobs;
}
