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
