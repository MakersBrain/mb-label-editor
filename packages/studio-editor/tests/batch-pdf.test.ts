// SPDX-License-Identifier: AGPL-3.0-or-later
import { renderBatchPdf } from '@makersbrain/printer-sdk/node';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it, vi } from 'vitest';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';
import { exportBatchPdf } from '../src/output/print/batch-pdf.js';
import { toThermalDocument } from '../src/engine/sdk-document.js';

function label(width: number) {
  const document = defaultDocument();
  document.media.width = width;
  document.media.printableBounds.width = width;
  document.media.safeArea = { ...document.media.printableBounds };
  return document;
}

describe('studio editor batch PDF', () => {
  it('keeps label order and physical dimensions across SDK requests and renders each row once', async () => {
    const exportPdf = vi.fn(async (documents: LabelDocument[]) =>
      renderBatchPdf(JSON.stringify(documents.map(toThermalDocument))),
    );
    const jobs = Array.from({ length: 101 }, (_, index) => ({
      document: label(20 + (index % 3)),
      copies: index === 99 ? 2 : 1,
    }));
    const pdf = await PDFDocument.load(await exportBatchPdf({ exportPdf }, jobs));
    expect(exportPdf.mock.calls.map(([docs]) => docs.length)).toEqual([100, 1]);
    expect(pdf.getPages().map((page) => Math.round((page.getWidth() * 25.4) / 72))).toEqual(
      jobs.flatMap(({ document, copies }) => Array(copies).fill(document.media.width)),
    );
  });

  // Story E2-30: 300 records, three chunks of 100 pages.
  const records = () =>
    Array.from({ length: 300 }, (_, index) => ({ document: label(20 + (index % 7)), copies: index === 0 ? 2 : 1 }));
  const nodeExport = () =>
    vi.fn(async (documents: LabelDocument[], _call?: { signal?: AbortSignal }) =>
      renderBatchPdf(JSON.stringify(documents.map(toThermalDocument))),
    );

  it('reports progress that only rises to the total, and gives the same bytes as without it', async () => {
    const jobs = records();
    const plain = await exportBatchPdf({ exportPdf: nodeExport() }, jobs);
    const progress: { done: number; total: number }[] = [];
    const exportPdf = nodeExport();
    const signal = new AbortController().signal;
    const reported = await exportBatchPdf({ exportPdf }, jobs, { signal, onProgress: (step) => progress.push(step) });
    expect(Buffer.from(reported).equals(Buffer.from(plain))).toBe(true);
    expect(exportPdf.mock.calls.map(([docs, call]) => [docs.length, call?.signal])).toEqual([
      [100, signal],
      [100, signal],
      [100, signal],
    ]);
    expect(progress).toEqual([
      { done: 101, total: 301 },
      { done: 201, total: 301 },
      { done: 301, total: 301 },
    ]);
  });

  it('reports the whole export once when it takes a single request', async () => {
    const progress: { done: number; total: number }[] = [];
    await exportBatchPdf({ exportPdf: nodeExport() }, records().slice(1, 4), {
      onProgress: (step) => progress.push(step),
    });
    expect(progress).toEqual([{ done: 3, total: 3 }]);
  });

  it('stops within one chunk after an abort, between chunks or during one', async () => {
    const between = new AbortController();
    const first = nodeExport();
    const stopped = exportBatchPdf({ exportPdf: first }, records(), {
      signal: between.signal,
      onProgress: () => between.abort(),
    });
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    expect(first).toHaveBeenCalledOnce();

    const during = new AbortController();
    const second = nodeExport();
    second.mockImplementation(async (documents) => {
      if (second.mock.calls.length === 2) during.abort();
      return renderBatchPdf(JSON.stringify(documents.map(toThermalDocument)));
    });
    await expect(exportBatchPdf({ exportPdf: second }, records(), { signal: during.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(second).toHaveBeenCalledTimes(2);
    await expect(
      exportBatchPdf({ exportPdf: second }, records(), { signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(second).toHaveBeenCalledTimes(2);
  });

  it("rejects with the signal's reason when the chunk under way is cancelled, in one request or several", async () => {
    // An SDK call cancelled by the signal rejects with its own error, as the engine worker's proxy does.
    const cancelling = (controller: AbortController) =>
      vi.fn(async (_documents: LabelDocument[], call?: { signal?: AbortSignal }) => {
        controller.abort();
        if (call?.signal?.aborted) throw new DOMException('The call was cancelled.', 'AbortError');
        throw new Error('The signal did not reach the call.');
      });
    // Each reason is read once the export has rejected: the abort happens during the chunk.
    const single = new AbortController();
    const one = await exportBatchPdf({ exportPdf: cancelling(single) }, records().slice(1, 4), {
      signal: single.signal,
    }).catch((error: unknown) => error);
    expect(one).toBe(single.signal.reason);
    const several = new AbortController();
    const chunked = await exportBatchPdf({ exportPdf: cancelling(several) }, records(), {
      signal: several.signal,
    }).catch((error: unknown) => error);
    expect(chunked).toBe(several.signal.reason);
    // Another failure keeps its own error.
    const failing = vi.fn(async () => {
      throw new Error('PDF render failed');
    });
    await expect(
      exportBatchPdf({ exportPdf: failing }, records(), { signal: new AbortController().signal }),
    ).rejects.toThrow('PDF render failed');
  });

  it('goes on when a progress callback throws', async () => {
    const data = await exportBatchPdf({ exportPdf: nodeExport() }, records(), {
      onProgress: () => {
        throw new Error('ignored');
      },
    });
    expect((await PDFDocument.load(data)).getPageCount()).toBe(301);
  });

  it('rejects empty jobs, invalid quantities and more than 1,000 pages before rendering', async () => {
    const exportPdf = vi.fn();
    const document = label(30);
    await expect(exportBatchPdf({ exportPdf }, [])).rejects.toThrow('at least one label');
    for (const copies of [0, -1, 1.5, NaN, Infinity]) {
      await expect(exportBatchPdf({ exportPdf }, [{ document, copies }])).rejects.toThrow('positive whole number');
    }
    const limit = Array.from({ length: 10 }, () => ({ document, copies: 100 }));
    await expect(exportBatchPdf({ exportPdf }, [...limit, { document, copies: 1 }])).rejects.toThrow('1,000');
    expect(exportPdf).not.toHaveBeenCalled();
  });
});
