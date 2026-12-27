// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Time to first page: steps 1 to 5, the mimetype, `document.json` (with the v6 validation) and the resources of the
 * first page, read and checked (CRC-32 and SHA-256). Shared by the page, the worker and the Drive runs.
 */
import { PackageReader, pageResources, type OpenOptions, type StudioDocument } from './package-reader.ts';
import { roundTrips, type ByteSource } from './source.ts';

export interface FirstPageResult {
  directoryMs: number;
  documentMs: number;
  validateMs: number;
  resourcesMs: number;
  decodeMs?: number;
  totalMs: number;
  reads: number;
  roundTrips: number;
  bytesRead: number;
  firstPageResources: number;
  firstPageBytes: number;
  entries: number;
}

export async function firstPage(
  source: ByteSource,
  options: OpenOptions,
  validate?: (bytes: Uint8Array) => boolean,
  decode = false,
): Promise<FirstPageResult> {
  const t0 = performance.now();
  const reader = await PackageReader.open(source, options);
  const t1 = performance.now();
  let validateMs = 0;
  let t2 = 0;
  const content = async () => {
    await reader.checkMimetype();
    const { document } = await reader.readDocument(
      validate &&
        ((bytes) => {
          const start = performance.now();
          const valid = validate(bytes);
          validateMs = performance.now() - start;
          return valid;
        }),
    );
    t2 = performance.now();
    const items = pageResources(document as StudioDocument, 0);
    return { document, items, data: await Promise.all(items.map((item) => reader.readResource(item))) };
  };
  let result: Awaited<ReturnType<typeof content>>;
  if (options.localHeaders === 'parallel') {
    // Step 5 for the other entries runs beside the reads of steps 6 to 8. A step 5 refusal comes first in the
    // contract's order, so it wins over any refusal of the content (a real reader would also order the step 5
    // refusals by entry, which this spike does not need for its timings).
    const headers = reader.checkLocalHeaders(reader.entries, false);
    const [headerOutcome, contentOutcome] = await Promise.allSettled([headers, content()]);
    if (headerOutcome.status === 'rejected') throw headerOutcome.reason;
    if (contentOutcome.status === 'rejected') throw contentOutcome.reason;
    await reader.checkLocalHeaders(reader.entries, true);
    result = contentOutcome.value;
  } else result = await content();
  const { document, items, data } = result;
  const t3 = performance.now();
  let decodeMs: number | undefined;
  if (decode) {
    await Promise.all(
      items.map(async (item, i) => {
        const resource = document.resources[item];
        if (!resource.mediaType.startsWith('image/')) return;
        const bitmap = await createImageBitmap(
          new Blob([data[i] as Uint8Array<ArrayBuffer>], { type: resource.mediaType }),
        );
        bitmap.close();
      }),
    );
    decodeMs = performance.now() - t3;
  }
  return {
    directoryMs: t1 - t0,
    documentMs: t2 - t1,
    validateMs,
    resourcesMs: t3 - t2,
    decodeMs,
    totalMs: performance.now() - t0,
    reads: source.log.length,
    roundTrips: roundTrips(source.log),
    bytesRead: source.log.reduce((sum, r) => sum + r.length, 0),
    firstPageResources: items.length,
    firstPageBytes: data.reduce((sum, d) => sum + d.length, 0),
    entries: reader.entries.length,
  };
}
