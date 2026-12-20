// SPDX-License-Identifier: AGPL-3.0-or-later
import { PDFDocument } from 'pdf-lib';
import type { LabelDocument } from '../../model/model.js';
import type { PrinterSdk } from '../../engine/sdk-types.js';
import { maxBatchLabels } from './quantities.js';

const sdkPagesPerRequest = 100;
// Leave space in the SDK's 16 MiB request for generated artwork, metadata
// and embedded fonts that also appear in the rendered resource list.
const inputBudget = 4 * 1024 * 1024;
const maxPdfBytes = 128 * 1024 * 1024;
export const maxBatchPdfPages = maxBatchLabels;

/** Export resolved labels in order, preserving the SDK's physical page size and monochrome artwork. */
export async function exportBatchPdf(
  sdk: Pick<PrinterSdk, 'exportPdf'>,
  jobs: readonly { document: LabelDocument; copies: number }[],
): Promise<Uint8Array> {
  if (!jobs.length) throw new Error('Choose at least one label to export.');
  let total = 0;
  let group: (typeof jobs)[number][] = [];
  const groups = [group];
  let inputBytes = 0;
  const encoder = new TextEncoder();
  for (const job of jobs) {
    const { copies } = job;
    if (!Number.isSafeInteger(copies) || copies < 1) throw new Error('Copies must be a positive whole number.');
    total += copies;
    if (total > maxBatchPdfPages) throw new Error('Export at most 1,000 labels per PDF.');
    const size = encoder.encode(JSON.stringify(job.document)).byteLength;
    if (group.length && (group.length === sdkPagesPerRequest || inputBytes + size > inputBudget)) {
      group = [];
      groups.push(group);
      inputBytes = 0;
    }
    group.push(job);
    inputBytes += size;
  }

  if (total === jobs.length && groups.length === 1) {
    const data = await sdk.exportPdf(jobs.map((job) => job.document));
    if (data.byteLength > maxPdfBytes) throw new Error('PDF too large. Select fewer labels.');
    return data;
  }

  // Render each row once. Copying repeated indices together shares the original image
  // across copies and avoids sending duplicate artwork through the SDK's JSON input.
  const output = await PDFDocument.create({ updateMetadata: false });
  let bytes = 0;
  for (const rows of groups) {
    const data = await sdk.exportPdf(rows.map((job) => job.document));
    bytes += data.byteLength;
    if (bytes > maxPdfBytes) throw new Error('PDF too large. Select fewer labels.');
    const source = await PDFDocument.load(data, { updateMetadata: false });
    if (source.getPageCount() !== rows.length) throw new Error('Incomplete batch PDF from the printer SDK.');
    const indices = rows.flatMap(({ copies }, index) => Array<number>(copies).fill(index));
    for (const page of await output.copyPages(source, indices)) output.addPage(page);
  }
  const data = await output.save();
  if (data.byteLength > maxPdfBytes) throw new Error('PDF too large. Select fewer labels.');
  return data;
}
