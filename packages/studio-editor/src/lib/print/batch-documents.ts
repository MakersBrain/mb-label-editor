// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DocumentMaterializer } from '../../engine/materialization.js';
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
 */
export async function materializeBatchPages(
  document: LabelDocument,
  materializer: DocumentMaterializer,
  zoneIds: string[],
  quantityField?: string,
  signal?: AbortSignal,
): Promise<BatchPage[]> {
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
  if (!zoneIds.length) {
    for (let index = 0; index < template.records.length; index++) {
      const copies = quantities?.counts[index] ?? 1;
      if (!copies) continue;
      if (pages.length && pages.length % 20 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      add(await materializer.materializeRecord(layout, resolve(index), options), copies, index);
    }
    return pages;
  }
  // Keep each request on a page boundary. The SDK limits a single zone
  // batch to 100 pages and 10,000 records.
  const slots = template.records.flatMap((_row, index) => Array<number>(quantities?.counts[index] ?? 1).fill(index));
  const size = zoneIds.length * Math.min(100, Math.floor(10_000 / zoneIds.length));
  if (!size) throw new Error('Too many media zones.');
  for (let start = 0; start < slots.length; start += size) {
    if (start) await new Promise((resolve) => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    const rows = slots.slice(start, start + size);
    const documents = await materializer.materializeZoneBatch(layout, rows.map(resolve), { ...options, zoneIds });
    if (documents.length !== Math.ceil(rows.length / zoneIds.length)) throw new Error('Incomplete zone batch.');
    documents.forEach((page, index) => add(page, 1, rows[index * zoneIds.length]));
  }
  return pages;
}
