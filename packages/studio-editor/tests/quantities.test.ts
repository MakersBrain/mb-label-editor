// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { DocumentMaterializer } from '../src/engine/materialization.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';
import { materializeBatchPages } from '../src/output/print/batch-documents.js';
import { exportBatchPdf } from '../src/output/print/batch-pdf.js';
import { executeBatch } from '../src/output/print/batch.js';
import { reviewQuantities } from '../src/output/print/quantities.js';
import type { PrinterDefinition, SdkCall } from '../src/engine/sdk-types.js';
import type { PrintRequest, PrintResult, PrintRoute } from '../src/output/print-types.js';

const records = (...values: string[]) => values.map((copies) => ({ copies }));

describe('data review quantities', () => {
  it('distinguishes blank and zero rows from invalid entries without shifting indexes', () => {
    const review = reviewQuantities(records('4', '', ' 0 ', '2,0', '-1', '1.2', '1e2', '101', 'bad', '100'), 'copies');
    expect(review).toEqual({
      counts: [4, 0, 0, 2, 0, 0, 0, 0, 0, 100],
      total: 106,
      invalid: [4, 5, 6, 7, 8],
      skipped: 2,
      error: expect.stringContaining('whole number'),
    });
  });

  it('requires 1 to 1,000 labels after applying copies', () => {
    expect(reviewQuantities(records('0', ' '), 'copies').error).toMatch(/at least one/);
    const limit = records(...Array<string>(10).fill('100'));
    expect(reviewQuantities(limit, 'copies')).toMatchObject({ total: 1000, error: '' });
    expect(reviewQuantities([...limit, { copies: '1' }], 'copies').error).toMatch(/1,000 labels by 1/);
  });
});

function dataLabel(): LabelDocument {
  return {
    ...defaultDocument(),
    template: {
      fields: ['sku', 'copies'],
      derived: [{ name: 'price', expression: '{{value | number:0}}' }],
      currentRecord: 0,
      records: [
        { sku: '0018', value: '41.1', copies: '4' },
        { sku: 'skip', value: 'bad', copies: '' },
        { sku: '0072', value: '24.6', copies: '2' },
      ],
    },
  };
}

function materializer() {
  return {
    materializeRecord: vi.fn(
      async (_layout: LabelDocument, row: Record<string, string>, _options?: unknown, _call?: SdkCall) => ({
        ...defaultDocument(),
        title: row.sku,
      }),
    ),
    materializeZoneBatch: vi.fn(
      async (_layout: LabelDocument, rows: Record<string, string>[], options: { zoneIds: string[] }, _call?: SdkCall) =>
        Array.from({ length: Math.ceil(rows.length / options.zoneIds.length) }, () => defaultDocument()),
    ),
    planZoneBatch: vi.fn(),
  } satisfies DocumentMaterializer;
}

describe('materialization for review, PDF and print', () => {
  it('resolves each printable row once and omits the full data from SDK requests', async () => {
    const sdk = materializer();
    const label = dataLabel();
    const pages = await materializeBatchPages(label, sdk, [], 'copies');
    expect(pages.map(({ document, copies, record }) => [document.title, copies, record])).toEqual([
      ['0018', 4, 0],
      ['0072', 2, 2],
    ]);
    expect(sdk.materializeRecord.mock.calls.map(([layout, row]) => [layout.template?.records, row.price])).toEqual([
      [[], '41'],
      [[], '25'],
    ]);
    expect(label.template?.records).toHaveLength(3);
  });

  it('validates quantities before evaluating or rendering records and honors cancellation', async () => {
    const sdk = materializer();
    const label = dataLabel();
    label.template!.records[2].copies = 'bad';
    await expect(materializeBatchPages(label, sdk, [], 'copies')).rejects.toThrow(/whole number/);
    expect(sdk.materializeRecord).not.toHaveBeenCalled();
    const controller = new AbortController();
    sdk.materializeRecord.mockImplementationOnce(async () => {
      controller.abort();
      return defaultDocument();
    });
    await expect(
      materializeBatchPages(dataLabel(), sdk, [], 'copies', { signal: controller.signal }),
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(sdk.materializeRecord).toHaveBeenCalledOnce();
  });

  it('fills zones in row order before page packing and splits requests on a page boundary', async () => {
    const sdk = materializer();
    const label = dataLabel();
    const rows = label.template!.records;
    rows[0].copies = '100';
    rows[1] = { sku: '0036', value: '4', copies: '99' };
    const pages = await materializeBatchPages(label, sdk, ['a', 'b'], 'copies');
    expect(sdk.materializeZoneBatch.mock.calls.map(([, group]) => group.length)).toEqual([200, 1]);
    expect(sdk.materializeZoneBatch.mock.calls[0][1].slice(-2).map((row) => row.sku)).toEqual(['0036', '0072']);
    expect(pages).toHaveLength(101);
    expect(pages[99]).toMatchObject({ record: 1, copies: 1 });
    expect(pages[100]).toMatchObject({ record: 2, copies: 1 });
  });

  it('reports progress between chunks and passes the signal to each SDK call (E2-30)', async () => {
    const records = Array.from({ length: 45 }, (_, index) => ({ sku: String(index), value: '1', copies: '1' }));
    const label = { ...dataLabel(), template: { ...dataLabel().template!, records } };
    const { signal } = new AbortController();
    const sdk = materializer();
    const progress: { done: number; total: number }[] = [];
    await materializeBatchPages(label, sdk, [], 'copies', { signal, onProgress: (step) => progress.push(step) });
    expect(progress).toEqual([
      { done: 20, total: 45 },
      { done: 40, total: 45 },
      { done: 45, total: 45 },
    ]);
    expect(sdk.materializeRecord.mock.calls.every((call) => call[3]?.signal === signal)).toBe(true);

    const zoned = materializer();
    const zones: { done: number; total: number }[] = [];
    label.template.records = Array.from({ length: 250 }, (_, index) => ({
      sku: String(index),
      value: '1',
      copies: '1',
    }));
    await materializeBatchPages(label, zoned, ['a'], 'copies', { signal, onProgress: (step) => zones.push(step) });
    expect(zones).toEqual([
      { done: 100, total: 250 },
      { done: 200, total: 250 },
      { done: 250, total: 250 },
    ]);
    expect(zoned.materializeZoneBatch.mock.calls.map((call) => call[3]?.signal)).toEqual([signal, signal, signal]);
  });

  it("rejects with the signal's reason when the call under way is cancelled, per record or per zone batch", async () => {
    const cancelled = () => new DOMException('The call was cancelled.', 'AbortError');
    const perRecord = new AbortController();
    const sdk = materializer();
    sdk.materializeRecord.mockImplementationOnce(async () => {
      perRecord.abort();
      throw cancelled();
    });
    // The reason is read once the batch has rejected: the abort happens during the call.
    const record = await materializeBatchPages(dataLabel(), sdk, [], 'copies', { signal: perRecord.signal }).catch(
      (error: unknown) => error,
    );
    expect(record).toBe(perRecord.signal.reason);

    const perZone = new AbortController();
    const zoned = materializer();
    zoned.materializeZoneBatch.mockImplementationOnce(async () => {
      perZone.abort();
      throw cancelled();
    });
    const zone = await materializeBatchPages(dataLabel(), zoned, ['a'], 'copies', { signal: perZone.signal }).catch(
      (error: unknown) => error,
    );
    expect(zone).toBe(perZone.signal.reason);

    // Without an abort, an SDK error is the batch's error.
    const failing = materializer();
    failing.materializeRecord.mockRejectedValueOnce(new Error('A template expression could not be evaluated.'));
    await expect(
      materializeBatchPages(dataLabel(), failing, [], 'copies', { signal: new AbortController().signal }),
    ).rejects.toThrow('A template expression could not be evaluated.');
  });

  it('counts labels in both paths, each copy of a record once', async () => {
    const progress: { done: number; total: number }[] = [];
    // Records of 4, 0 and 2 copies: six labels.
    await materializeBatchPages(dataLabel(), materializer(), [], 'copies', {
      onProgress: (step) => progress.push(step),
    });
    await materializeBatchPages(dataLabel(), materializer(), ['a'], 'copies', {
      onProgress: (step) => progress.push(step),
    });
    expect(progress).toEqual([
      { done: 6, total: 6 },
      { done: 6, total: 6 },
    ]);
  });

  it('ignores a column named copies for ordinary editor batches', async () => {
    const label = dataLabel();
    label.template!.derived = [];
    const pages = await materializeBatchPages(label, materializer(), []);
    expect(pages.map(({ copies }) => copies)).toEqual([1, 1, 1]);
  });

  it('keeps large artwork in separate SDK requests while preserving page counts and order', async () => {
    const sdk = materializer();
    const pages = await materializeBatchPages(dataLabel(), sdk, [], 'copies');
    const payload = 'A'.repeat(2 * 1024 * 1024);
    pages.forEach(({ document }) => (document.extensions = { payload }));
    const exportPdf = vi.fn(async (documents: LabelDocument[]) => {
      const pdf = await PDFDocument.create();
      for (const document of documents) pdf.addPage([Number(document.title), 72]);
      return pdf.save();
    });
    const result = await PDFDocument.load(await exportBatchPdf({ exportPdf }, pages));
    expect(exportPdf).toHaveBeenCalledTimes(2);
    expect(result.getPages().map((page) => page.getWidth())).toEqual([18, 18, 18, 18, 72, 72]);
  });
});

const printer: PrinterDefinition = {
  id: 'm110',
  displayName: 'M110',
  dpi: 203,
  protocols: ['m110'],
  media: { minWidth: 1, maxWidth: 100, minHeight: 1, maxHeight: 100 },
};
const afterJob = { cutMode: 'after-job' as const, extraFeedBeforeMm: 0, extraFeedAfterMm: 0, chainCopies: false };
const completed = { outcome: 'completed' as const, lastCompletedAction: 1, bytesSent: 10 };
const documents = [defaultDocument(), defaultDocument()];
const makeRoute = () => ({
  id: 'test',
  label: 'Test',
  isSupported: () => true,
  print: vi.fn(async (_request: PrintRequest) => completed),
  printBatch: vi.fn(async () => completed),
});

describe('printing per-record quantities', () => {
  it('sends each count once to single-document protocols and stops between rows on cancellation', async () => {
    const route = makeRoute();
    const request = { route, printer, documents, copies: [4, 2] };
    await expect(executeBatch(request)).resolves.toMatchObject({ completed: 2 });
    expect(route.print.mock.calls.map(([{ copies, document }]) => [copies, document.id])).toEqual([
      [4, documents[0].id],
      [2, documents[1].id],
    ]);
    expect(route.printBatch).not.toHaveBeenCalled();
    const controller = new AbortController();
    route.print.mockImplementationOnce(async () => {
      controller.abort();
      return completed;
    });
    await expect(executeBatch({ ...request, signal: controller.signal })).resolves.toMatchObject({
      completed: 1,
      result: { outcome: 'cancelled-before-send' },
    });
    expect(route.print).toHaveBeenCalledTimes(3);
  });

  it('preserves one physical job for a single cut without applying a second multiplier', async () => {
    const route = makeRoute();
    await executeBatch({
      documents,
      route,
      printer: { ...printer, protocols: ['brother'] },
      copies: [2, 1],
      continuous: afterJob,
    });
    expect(route.printBatch).toHaveBeenCalledOnce();
    expect(route.printBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        documents: [documents[0], documents[0], documents[1]],
        copies: 1,
        continuous: afterJob,
      }),
    );
    expect(route.print).not.toHaveBeenCalled();
  });

  it('refuses invalid or excessive counts and unsupported single-cut jobs before sending any bytes', async () => {
    const route = makeRoute();
    const request = { documents, route, printer };
    for (const copies of [[1], [1, 0], [1, 101], [1, 0.1]]) {
      await expect(executeBatch({ ...request, copies })).rejects.toThrow();
    }
    await expect(executeBatch({ ...request, copies: [1, 2], continuous: afterJob })).rejects.toThrow(/native batch/);
    await expect(
      executeBatch({
        ...request,
        printer: { ...printer, protocols: ['brother'] },
        documents: [...documents, documents[0]],
        copies: [100, 100, 56],
        continuous: afterJob,
      }),
    ).rejects.toThrow(/255/);
    await expect(
      executeBatch({
        ...request,
        documents: Array<LabelDocument>(11).fill(documents[0]),
        copies: [...Array<number>(10).fill(100), 1],
      }),
    ).rejects.toThrow(/1,000/);
    expect(route.printBatch).not.toHaveBeenCalled();
    expect(route.print).not.toHaveBeenCalled();
  });
});

describe('a batch too large for one native job', () => {
  const five = Array.from({ length: 5 }, () => defaultDocument());
  const ids = (labels: LabelDocument[]) => labels.map(({ id }) => id);
  const makeSplit = () => {
    const route = {
      ...makeRoute(),
      batchJobs: vi.fn(({ documents: labels }: { documents: LabelDocument[] }) => [
        labels.slice(0, 3),
        labels.slice(3),
      ]),
      printBatch: vi.fn(async (request: Parameters<NonNullable<PrintRoute['printBatch']>>[0]): Promise<PrintResult> => {
        const current = { action: 1, actions: 1, bytesSent: 1, totalBytes: 1, phase: 'write' };
        request.documents.forEach((_, item) =>
          request.onProgress?.({ item, items: request.documents.length, copy: 0, copies: request.copies, current }),
        );
        return completed;
      }),
    };
    return route;
  };

  it('prints one job after another and counts through the whole batch', async () => {
    const route = makeSplit();
    const progress: string[] = [];
    await expect(
      executeBatch({
        documents: five,
        route,
        printer,
        copies: 2,
        onProgress: ({ item, items }) => progress.push(`${item + 1}/${items}`),
      }),
    ).resolves.toMatchObject({ completed: 5, result: { outcome: 'completed' } });
    expect(route.printBatch.mock.calls.map(([job]) => [ids(job.documents), job.copies])).toEqual([
      [ids(five.slice(0, 3)), 2],
      [ids(five.slice(3)), 2],
    ]);
    expect(progress).toEqual(['1/5', '2/5', '3/5', '4/5', '5/5']);
    expect(route.print).not.toHaveBeenCalled();
  });

  it('stops at a job that fails and reports the records printed before it', async () => {
    const route = makeSplit();
    route.printBatch.mockResolvedValueOnce(completed);
    route.printBatch.mockResolvedValueOnce({ outcome: 'outcome-unknown', lastCompletedAction: 0, bytesSent: 2 });
    await expect(executeBatch({ documents: five, route, printer, copies: 1 })).resolves.toMatchObject({
      completed: 3,
      result: { outcome: 'outcome-unknown' },
    });
    expect(route.printBatch).toHaveBeenCalledTimes(2);
  });

  it('refuses a single cut over several jobs before sending any bytes', async () => {
    const route = makeSplit();
    await expect(
      executeBatch({ documents: five, route, printer, copies: 2, continuous: afterJob }),
    ).rejects.toMatchObject({
      code: 'continuous.batch_route_unsupported',
      message: expect.stringContaining('only the first 6 of these 10 labels') as string,
    });
    expect(route.printBatch).not.toHaveBeenCalled();
    expect(route.print).not.toHaveBeenCalled();
  });
});
