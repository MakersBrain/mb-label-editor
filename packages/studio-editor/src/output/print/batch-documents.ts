// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineCall } from '../../engine/engine.js';
import type { DocumentMaterializer } from '../../engine/materialization.js';
import { holdResources } from '../../engine/resource-retainer.js';
import type { LabelDocument } from '../../model/model.js';
import { resolveRecord } from '../../core/template/derived.js';
import { reviewQuantities } from './quantities.js';

export interface BatchPage {
  document: LabelDocument;
  copies: number;
  record: number;
}

/**
 * Materialize only printable records. Repeated copies share a document unless
 * the layout packs several records into a page, in which case copies occupy
 * consecutive zones before the SDK lays them out.
 *
 * Each record, or each zone batch of up to 100 pages, is one SDK call, which the
 * engine worker runs on its own (story E2-30): a call the page makes meanwhile, a
 * preview's for one, runs before the next. Between chunks (20 records, or one zone
 * batch) the batch stops if `call.signal` has fired, and reports to
 * `call.onProgress` the labels done, each copy of a record counted once: a count
 * that only rises and ends at the total. The signal also cancels the call under way;
 * whenever it fires, the batch rejects with its reason. The engine keeps the document's resources until the batch
 * ends (`holdResources`, story E2-47).
 */
export async function materializeBatchPages(
  document: LabelDocument,
  materializer: DocumentMaterializer,
  zoneIds: string[],
  quantityField?: string,
  call: EngineCall = {},
): Promise<BatchPage[]> {
  const release = holdResources(materializer, document);
  try {
    return await materializeHeld(document, materializer, zoneIds, quantityField, call);
  } finally {
    release();
  }
}

async function materializeHeld(
  document: LabelDocument,
  materializer: DocumentMaterializer,
  zoneIds: string[],
  quantityField: string | undefined,
  call: EngineCall,
): Promise<BatchPage[]> {
  const { signal } = call;
  signal?.throwIfAborted();
  const { template } = document;
  if (!template?.records.length) throw new Error('Import records first.');
  const quantities = quantityField === undefined ? undefined : reviewQuantities(template.records, quantityField);
  if (quantities?.error) throw new Error(quantities.error);
  // The SDK receives each record separately. Exclude all other rows from
  // editor metadata to avoid copying the entire dataset into every request.
  const layout = { ...document, template: { ...template, records: [], currentRecord: 0 } };
  const now = new Date();
  const currentDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const options = { currentDate, locale: globalThis.navigator?.language };
  const resolve = (index: number) => resolveRecord(template, template.records[index], options);
  const pages: BatchPage[] = [];
  const encoder = new TextEncoder();
  let bytes = 0;
  function add(page: LabelDocument, copies: number, record: number) {
    signal?.throwIfAborted();
    bytes += encoder.encode(JSON.stringify(page)).byteLength;
    if (bytes > 128 * 1024 * 1024) throw new Error('Batch too large. Reduce image sizes or select fewer rows.');
    pages.push({ document: page, copies, record });
  }
  // One slot per label: each record once per copy.
  const slots = template.records.flatMap((_row, index) => Array<number>(quantities?.counts[index] ?? 1).fill(index));
  const progress = (done: number) => {
    try {
      call.onProgress?.({ done, total: slots.length });
    } catch {
      // Progress is advisory: a callback that throws does not stop the batch.
    }
  };
  // A call cancelled by the signal rejects with its own error; the batch rejects with the signal's reason.
  const cancellable = async <T>(pending: Promise<T>): Promise<T> => {
    try {
      return await pending;
    } catch (error) {
      signal?.throwIfAborted();
      throw error;
    }
  };
  if (!zoneIds.length) {
    let done = 0;
    for (let index = 0; index < template.records.length; index++) {
      const copies = quantities?.counts[index] ?? 1;
      if (!copies) continue;
      if (pages.length && pages.length % 20 === 0) {
        progress(done);
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
      signal?.throwIfAborted();
      add(
        await cancellable(materializer.materializeRecord(layout, resolve(index), options, { signal })),
        copies,
        index,
      );
      done += copies;
    }
    progress(slots.length);
    return pages;
  }
  // Keep each request on a page boundary. The SDK limits a single zone
  // batch to 100 pages and 10,000 records.
  const size = zoneIds.length * Math.min(100, Math.floor(10_000 / zoneIds.length));
  if (!size) throw new Error('Too many media zones.');
  for (let start = 0; start < slots.length; start += size) {
    if (start) await new Promise((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    const rows = slots.slice(start, start + size);
    const documents = await cancellable(
      materializer.materializeZoneBatch(layout, rows.map(resolve), { ...options, zoneIds }, { signal }),
    );
    if (documents.length !== Math.ceil(rows.length / zoneIds.length)) throw new Error('Incomplete zone batch.');
    documents.forEach((page, index) => add(page, 1, rows[index * zoneIds.length]));
    progress(start + rows.length);
  }
  return pages;
}
