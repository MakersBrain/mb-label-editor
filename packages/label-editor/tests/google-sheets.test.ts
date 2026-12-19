// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { validSnapshot, type InventoryRow, type MappedSnapshot } from '../../../apps/pwa/src/google-sheets/handoff.js';
import { reviewInventory, reviewMapped } from '../../../apps/pwa/src/google-sheets/inventory.js';
import { reviewDraft, startDraft } from '../../../apps/pwa/src/google-sheets/editing.js';
import { preparePreviews } from '../../../apps/pwa/src/google-sheets/preview.js';
import { bundledFace, withThermalFallback } from '../src/lib/bundled-fonts.js';
import { parseDocumentStrict } from '../src/lib/files.js';
import { toSdkDocument } from '../src/lib/sdk-document.js';
import { defaultDocument, type TextElement } from '../src/lib/model.js';

const script = readFileSync(resolve(import.meta.dirname, '../../../integrations/google-sheets/Code.gs'), 'utf8');
const headers = ['Note', 'Internal Reference', 'Sales Price', 'Name', 'Quantity On Hand', "Qté d'étiquettes"];
const product = ['private', 7, 30, 'Théière {{sku}}', 5, '2,00'];
const row: InventoryRow = {
  row: 2,
  name: 'Théière {{sku}}',
  sku: '0007',
  salesPrice: 30,
  quantityOnHand: 5,
  labelQuantity: '2,00',
};
const requestId = 'a'.repeat(32);
const snapshot = { version: 1, type: 'inventory.preview', requestId, scope: 'selection', tab: 'Stock', rows: [row] };

// Execute the actual bound script with only the read-only Sheets methods the dialog needs.
function capture(data: unknown[][], selection?: number[][], origin = 'https://labels.example.test', requested = false) {
  const sheet = {
    getName: () => (requested ? 'INVENTAIRE' : 'Stock'),
    getLastRow: () => data.length,
    getLastColumn: () => data[0].length,
    getRange(first: number, col: number, count: number, width: number) {
      expect(first + count - 1).toBeLessThanOrEqual(data.length);
      const getValues = () =>
        data.slice(first - 1, first - 1 + count).map((cells) => cells.slice(col - 1, col - 1 + width));
      return {
        getValues,
        getDisplayValues: () =>
          getValues().map((cells) =>
            cells.map((v) => (typeof v === 'number' && col === 2 ? String(v).padStart(4, '0') : String(v))),
          ),
      };
    },
  };
  const ranges = selection?.map(([start, end]) => ({ getRow: () => start, getLastRow: () => end }));
  const selected = {
    getActiveSheet: () => sheet,
    getActiveRangeList: () => (ranges?.length ? { getRanges: () => ranges } : null),
  };
  let error: string | undefined;
  const ui = { alert: (message: string) => (error = message), showModalDialog: vi.fn() };
  const dialog = {
    transfer: '',
    evaluate: () => ({ setWidth: () => ({ setHeight: vi.fn() }) }),
  };
  runInNewContext(
    script +
      (requested
        ? "\nshowPreview_('sheet','requested')"
        : selection
          ? '\npreviewSelectedRows()'
          : '\npreviewCurrentSheet()'),
    {
      SpreadsheetApp: { getUi: () => ui, getActiveSpreadsheet: () => ({ getSelection: () => selected }) },
      PropertiesService: { getScriptProperties: () => ({ getProperty: () => origin }) },
      Utilities: { newBlob: (text: string) => ({ getBytes: () => Buffer.from(text) }) },
      HtmlService: { createTemplateFromFile: () => dialog },
    },
  );
  if (error) return { error };
  expect(ui.showModalDialog).toHaveBeenCalledOnce();
  return JSON.parse(dialog.transfer);
}

describe('bound Sheets menu', () => {
  it('filters blank and zero requests before applying limits, retaining invalid counts', () => {
    const data = [
      headers,
      ...Array(145).fill([...product.slice(0, 5), '']),
      [...product.slice(0, 5), '0,00'],
      product,
      [...product.slice(0, 5), -1],
    ];
    const result = capture(data, undefined, undefined, true).snapshot;
    expect(result.rows.map((r: InventoryRow) => r.row)).toEqual([148, 149]);
    expect(validSnapshot({ ...result, requestId }, requestId)).toBe(true);
    expect(validSnapshot({ ...result, requestId, tab: 'Other' }, requestId)).toBe(false);
    expect(validSnapshot({ ...result, requestId, scope: 'selection' }, requestId)).toBe(false);
    expect(capture([headers.slice(0, 5), product], undefined, undefined, true).error).toMatch(/manquante/);
  });
  const empty = ['note only', '', '', '', '', ''];
  const data = [headers, product, product, empty, product, product];
  it('merges overlapping ranges, sorts disjoint ranges and exports only the mapped fields', () => {
    const result = capture(data, [
      [6, 6],
      [3, 4],
      [1, 3],
    ]);
    expect(result.snapshot).toEqual({
      version: 1,
      type: 'inventory.preview',
      tab: 'Stock',
      scope: 'selection',
      rows: [row, { ...row, row: 3 }, { ...row, row: 6 }],
    });
    expect(validSnapshot({ ...result.snapshot, requestId }, requestId)).toBe(true);
  });
  it('includes hidden rows, bounds full columns, and never promotes empty selections to the whole tab', () => {
    const whole = capture(data).snapshot;
    expect(whole.rows.map((r: InventoryRow) => r.row)).toEqual([2, 3, 5, 6]);
    expect(capture(data, [[1, 1000000]]).snapshot.rows).toEqual(whole.rows);
    for (const ranges of [[], [[1, 1]], [[4, 4]], [[7, 9]]])
      expect(capture(data, ranges).error).toMatch(/Aucune ligne de stock/);
    expect(capture([]).error).toMatch(/Aucune ligne de stock/);
    expect(capture([headers]).error).toMatch(/Aucune ligne de stock/);
  });
  it('rejects missing and ambiguous headers, invalid destinations and excessive selections', () => {
    expect(capture([headers.slice(0, 4), product]).error).toContain('Quantity On Hand');
    expect(capture([[...headers, ' Name '], product]).error).toContain('Titre en double');
    expect(capture([headers.slice(0, 5), product]).snapshot.rows[0]).not.toHaveProperty('labelQuantity');
    expect(capture(data, [[2, 2]], 'http://example.test').error).toContain('EDITOR_ORIGIN');
    expect(capture(data, [[2, 2]], 'https://example.test/path').error).toContain('EDITOR_ORIGIN');
    expect(capture([headers, ...Array(101).fill(product)]).error).toMatch(/100/);
    expect(capture([headers, ...Array(100).fill(['', 7, 30, '界'.repeat(1024), 1, 1])]).error).toMatch(/256 Kio/);
    const result = capture([headers, ['secret', 'https://other.example', 10, '</script>', 1, 1]]);
    expect(result.origin).toBe('https://labels.example.test');
    expect(result.snapshot.rows[0].name).toBe('</script>');
  });
});

describe('snapshot boundary', () => {
  it('keeps mapped labels separate from bound inventory and requires an explicit quantity column', () => {
    const mapped = { ...row, quantityOnHand: null };
    const input = { ...snapshot, type: 'labels.print', rows: [mapped] };
    const accepts = (patch: Record<string, unknown>) => validSnapshot({ ...input, ...patch }, requestId, true);
    expect(accepts({})).toBe(true);
    expect(accepts({ type: 'labels.preview', scope: 'sheet' })).toBe(true);
    expect(accepts({ type: 'labels.requested', scope: 'sheet' })).toBe(true);
    expect(accepts({ type: 'labels.requested' })).toBe(false);
    expect(accepts({ scope: 'sheet' })).toBe(false);
    expect(accepts({ rows: [row] })).toBe(false);
    const missing = { ...mapped };
    delete missing.labelQuantity;
    expect(accepts({ rows: [missing] })).toBe(false);
    expect(validSnapshot(input, requestId)).toBe(false);
    expect(validSnapshot(snapshot, requestId, true)).toBe(false);
    expect(validSnapshot({ ...snapshot, type: 'inventory.print' }, requestId)).toBe(false);
  });

  it('rejects wrong versions, IDs, extra commands, malformed cells, mixed columns and reordered rows', () => {
    expect(validSnapshot(snapshot, requestId)).toBe(true);
    expect(validSnapshot(snapshot, 'b'.repeat(32))).toBe(false);
    for (const patch of [
      { version: 2 },
      { scope: 'other' },
      { tab: '' },
      { print: true },
      { rows: [] },
      { rows: [row, row] },
      { rows: [{ ...row, row: 3 }, row] },
      { rows: [{ ...row, row: 1 }] },
      { rows: [{ ...row, sku: 7 }] },
      { rows: [{ ...row, name: 'a'.repeat(1025) }] },
      { rows: [{ ...row, printer: 'm110' }] },
      { rows: [{ ...row, quantityOnHand: Infinity }] },
      { rows: [{ ...row, salesPrice: {} }] },
      { rows: [row, { ...row, row: 3, labelQuantity: undefined }] },
    ])
      expect(validSnapshot({ ...snapshot, ...patch }, requestId)).toBe(false);
  });
  it('bounds row count and encoded bytes before materialization', () => {
    const rows = Array.from({ length: 100 }, (_, i) => ({ ...row, row: i + 2 }));
    expect(validSnapshot({ ...snapshot, rows }, requestId)).toBe(true);
    expect(validSnapshot({ ...snapshot, rows: [...rows, { ...row, row: 102 }] }, requestId)).toBe(false);
    const large = rows.map((r) => ({ ...r, name: '界'.repeat(1024) }));
    expect(validSnapshot({ ...snapshot, rows: large }, requestId)).toBe(false);
  });
});

describe('template mappings', () => {
  const template = { source: 'drive' as const, id: 'drive-id', title: 'Badge', fields: ['row', 'quantity', 'badge'] };
  const source = { row: 2, values: ['A-3', '0005', '{{quantity}}'], labelQuantity: 2 };
  const input: MappedSnapshot = {
    version: 2,
    type: 'labels.print',
    requestId,
    tab: 'Team',
    scope: 'selection',
    template,
    rows: [source],
  };
  it('keeps mapped values and computed fields separate from the editable quantity column', () => {
    const layout = defaultDocument();
    layout.template = {
      fields: ['Exemplaires'],
      derived: [{ name: 'Exemplaires 2', expression: '{{Exemplaires|upper}}' }],
      records: [{ Exemplaires: 'old data' }],
      currentRecord: 0,
    };
    const review = reviewMapped({
      template: { fields: ['Exemplaires'] },
      rows: [
        { row: 3, values: ['0007'], labelQuantity: 0 },
        { row: 8, values: ['{{literal}}'], labelQuantity: 3 },
      ],
    });
    const draft = startDraft(layout, review);
    expect(draft.quantity).toBe('Exemplaires 3');
    expect(draft.document.id).not.toBe(layout.id);
    expect(draft.document.template).toMatchObject({
      fields: ['Exemplaires', 'Exemplaires 3'],
      currentRecord: 1,
      derived: layout.template.derived,
      records: [
        { Exemplaires: '0007', 'Exemplaires 3': '0' },
        { Exemplaires: '{{literal}}', 'Exemplaires 3': '3' },
      ],
    });
    expect(reviewDraft(draft).total).toBe(3);
    draft.document.template!.records[1][draft.quantity] = '-1';
    expect(reviewDraft(draft).items[1].errors).toHaveLength(1);
    expect(layout.template.records).toEqual([{ Exemplaires: 'old data' }]);
  });
  it('accepts only approved add-on jobs with exactly the declared field values', () => {
    const accepts = (patch: Record<string, unknown>) => validSnapshot({ ...input, ...patch }, requestId, true);
    expect(accepts({})).toBe(true);
    expect(validSnapshot(input, requestId)).toBe(false);
    for (const patch of [
      { type: 'inventory.preview' },
      { scope: 'sheet' },
      { version: 1 },
      { token: 'secret' },
      { rows: [{ ...source, values: ['extra', ...source.values] }] },
      { rows: [{ ...source, values: [true, 'A', 'B'] }] },
      { rows: [{ ...source, values: ['a'.repeat(1025), 'A', 'B'] }] },
      { rows: [{ ...source, values: new Array(3) }] },
      { rows: [{ ...source, extra: 'bad' }] },
      { rows: [{ ...source, labelQuantity: undefined }] },
      { template: { ...template, fields: ['one', 'one', 'two'] } },
      { template: { ...template, fields: ['__proto__', 'one', 'two'] } },
      { template: { ...template, id: 'a?b' } },
      { template: { ...template, source: 'url' } },
      { template: { ...template, records: [] } },
    ])
      expect(accepts(patch)).toBe(false);
  });
  it('preserves displayed strings, skips blanks and rejects invalid quantities without requiring product columns', () => {
    const result = reviewMapped({
      ...input,
      rows: [source, { ...source, row: 3, labelQuantity: ' ' }, { ...source, row: 4, labelQuantity: -2 }],
    });
    expect(result.printable).toEqual([
      { row: 2, copies: 2, record: { row: 'A-3', quantity: '0005', badge: '{{quantity}}' } },
    ]);
    expect(result.items[1].count).toBe(0);
    expect(result.items[2].errors).toHaveLength(1);
    const rows = Array.from({ length: 11 }, (_, i) => ({ ...source, row: i + 2, labelQuantity: 100 }));
    expect(reviewMapped({ ...input, rows }).error).toContain('1 000');
  });
});

describe('ceramics review', () => {
  it('preserves literal cells and duplicate SKUs, uses one count column and formats prices without currency', () => {
    const rows = [row, { ...row, row: 3, salesPrice: '30,10' }, { ...row, row: 4, salesPrice: 3.05 }];
    const result = reviewInventory(rows, 'quantityOnHand', '');
    expect(result.total).toBe(15);
    expect(result.items[0].mismatch).toBe(true);
    expect(result.printable[0].record).toEqual({
      name: row.name,
      sku: '0007',
      ref: '0007',
      price: '30,00',
      price_short: '30',
      batch: '',
      qr: 'https://instagram.com/c_marteau_ceramics/#0007',
    });
    expect(result.printable.map((r) => r.record.price_short)).toEqual(['30', '30,1', '3,05']);
    const alternate = reviewInventory(rows, 'labelQuantity', '{{sku}}');
    expect(alternate.total).toBe(6);
    expect(alternate.printable[0].record.qr).toBe('https://instagram.com/c_marteau_ceramics/#0007/{{sku}}');
  });
  it('distinguishes skipped rows, missing fields, ambiguous prices and invalid counts', () => {
    const review = (patch: Partial<InventoryRow>) => reviewInventory([{ ...row, ...patch }], 'quantityOnHand', '');
    for (const quantityOnHand of [5, '5.00', '5,00', ' 5 ']) expect(review({ quantityOnHand }).total).toBe(5);
    for (const quantityOnHand of ['', ' ', null, -1, 101, 2.5, '1,5', '2e1', 'five', '1.00000000000000001'])
      expect(review({ quantityOnHand }).items[0].errors).toHaveLength(1);
    for (const salesPrice of ['1 000', '1.234,56', '', null, -1, '1 €'])
      expect(review({ salesPrice }).items[0].errors).toHaveLength(1);
    expect(review({ name: '', sku: ' ' }).items[0].errors).toHaveLength(2);
    const empty = review({ name: '', sku: '', salesPrice: '', quantityOnHand: 0 });
    expect(empty.items[0].errors).toHaveLength(0);
    expect(empty.error).toContain('Aucune étiquette');
  });

  it('keeps the v3 sans weights, anchors and sizes through record materialization for the thermal SDK', async () => {
    const raw = {
      version: 3,
      elements: [{ type: 'text', id: 'ref', font: 'sans', bold: true, align: 'right' }, { type: 'text' }],
    };
    const canonical = toSdkDocument(defaultDocument());
    canonical.extensions = { 'makersbrain:legacy-v3': { dotsPerMm: 8 } };
    canonical.elements = ['ref', 'legacy-1'].map((id, i) => ({
      id,
      type: 'text',
      text: i ? 'L26' : '0007',
      transform: { x: 1000, y: 17000, width: 15000, height: 1900, rotationMillidegrees: 0 },
      zOrder: i,
      fontSize: i ? 1500 : 2250,
      horizontalAlign: 'left',
      verticalAlign: 'top',
      overflow: 'no-wrap',
    }));
    const template = await parseDocumentStrict(JSON.stringify(raw), {
      importV3Canonical: async () => canonical,
      validateCanonical: async () => ({ valid: true, errors: [] }),
    });
    expect(template.elements[0]).toMatchObject({
      fontFamily: 'DejaVu Sans',
      fontWeight: 700,
      horizontalAlign: 'right',
    });
    expect(template.elements[1]).toMatchObject({ fontWeight: 400, horizontalAlign: 'center', verticalAlign: 'middle' });
    const row = structuredClone(template);
    for (const el of row.elements)
      if (el.type === 'text') Object.assign(el, { fontFamily: 'sans-serif', fontWeight: 400 });
    row.resources = [400, 700].map((weight) => ({
      id: 'sans-' + weight,
      name: 'DejaVu Sans',
      mimeType: 'font/ttf',
      sha256: bundledFace('DejaVu Sans', weight)!.sha256,
      data: '',
    }));
    const [prepared] = await withThermalFallback([row], template);
    const output = toSdkDocument(prepared);
    expect(output.elements[0]).toMatchObject({ fontResource: 'sans-700', fontSize: 2250, transform: { width: 14500 } });
    expect(output.elements[1]).toMatchObject({ fontResource: 'sans-400', horizontalAlign: 'center' });
    expect(output.extensions['makersbrain.render:dither']).toMatchObject({ algorithm: 'threshold' });
    expect(row.elements[0].transform.width).toBe(15);
  });

  it('uses the same face for all values of an accented field and preserves other text and embedded faces', async () => {
    const text: TextElement = {
      id: 'name',
      name: 'Name',
      type: 'text',
      text: 'Bol',
      visible: true,
      locked: false,
      zIndex: 0,
      transform: { x: 0, y: 0, width: 18, height: 3, rotation: 0 },
      fontFamily: 'sans-serif',
      fontWeight: 400,
      fontSize: 4,
      horizontalAlign: 'left',
      verticalAlign: 'top',
      overflow: 'clip',
    };
    const doc = defaultDocument();
    doc.elements = [
      text,
      { ...text, id: 'ref', text: '0007' },
      { ...text, id: 'custom', text: '€', fontResourceId: 'original' },
    ];
    doc.resources.push({
      id: 'dejavu',
      name: 'DejaVu Sans',
      mimeType: 'font/ttf',
      sha256: bundledFace('DejaVu Sans', 400)!.sha256,
      data: '',
    });
    const second = structuredClone(doc);
    second.elements[0] = { ...text, text: 'Théière' };
    const rows = await withThermalFallback([doc, second]);
    for (const row of rows) {
      expect(row.elements[0]).toMatchObject({ fontResourceId: 'dejavu', fontSize: 3 });
      expect(row.elements.slice(1)).toEqual(doc.elements.slice(1));
      expect(row.resources).toHaveLength(1);
    }
    expect(text.fontResourceId).toBeUndefined();
    expect((await withThermalFallback([doc]))[0]).toBe(doc);
  });

  function fixture() {
    const counts = [5, 5, 1, 1, 2, 2, 2, 1, 1];
    const rows = counts.map((quantityOnHand, i) => ({ ...row, row: i + 2, quantityOnHand }));
    const input = reviewInventory(rows, 'quantityOnHand', '');
    const template = defaultDocument();
    Object.assign(template.media, { width: 30, height: 20, dpi: 203 });
    const sdk = {
      printerDefinitions: vi.fn(async () => [
        {
          id: 'm110',
          displayName: 'M110',
          dpi: 203,
          protocols: ['m110'],
          media: { minWidth: 1, maxWidth: 50, minHeight: 1, maxHeight: 100 },
        },
      ]),
      materializeRecord: vi.fn(async () => structuredClone(template)),
      validate: vi.fn(async () => ({ valid: true, errors: [] })),
      renderForPrint: vi.fn(async (source: typeof template) => ({
        document: { ...source, title: 'Reviewed raster' },
        raster: { width: 1, height: 1, rgba: new Uint8Array(4) },
      })),
      plan: vi.fn(async () => ({ protocol: 'm110', actions: [], totalBytes: 1 })),
    };
    return { sdk, template, counts, input };
  }
  it('publishes rows progressively and preflights the exact reviewed rasters for all 20 copies', async () => {
    const { sdk, template, counts, input } = fixture();
    const progress: number[] = [];
    const result = await preparePreviews(template, input, sdk, new AbortController().signal, 'm110', {
      onPreview(preview, completed) {
        expect(sdk.plan).toHaveBeenCalledTimes(completed);
        expect(sdk.renderForPrint).toHaveBeenCalledTimes(completed);
        progress.push(preview.row);
      },
    });
    expect(input.total).toBe(20);
    expect(progress).toEqual(counts.map((_, i) => i + 2));
    expect(sdk.materializeRecord).toHaveBeenCalledTimes(9);
    expect(sdk.plan).toHaveBeenCalledTimes(9);
    for (const [index, copies] of counts.entries()) {
      const doc = result[index + 2].document;
      expect(doc.title).toBe('Reviewed raster');
      expect(sdk.renderForPrint).toHaveBeenNthCalledWith(index + 1, template);
      expect(sdk.plan).toHaveBeenNthCalledWith(index + 1, doc, expect.objectContaining({ id: 'm110' }), { copies });
    }
  });
  it('accepts custom dimensions and separates PDF previews from direct printer limits', async () => {
    const { sdk, template, input } = fixture();
    const signal = new AbortController().signal;
    Object.assign(template.media, { width: 70, height: 45, dpi: 300 });
    const pdf = await preparePreviews(template, input, sdk, signal, null);
    expect(pdf[2].document.media).toMatchObject({ width: 70, height: 45, dpi: 300 });
    expect(pdf[2].printIssue).toBeUndefined();
    expect(sdk.printerDefinitions).not.toHaveBeenCalled();
    expect(sdk.plan).not.toHaveBeenCalled();
    const highResolution = await preparePreviews(template, input, sdk, signal);
    expect(highResolution[2].printIssue).toContain('203 dpi');
    template.media.dpi = 203;
    const wide = await preparePreviews(template, input, sdk, signal);
    expect(wide[2].printIssue).toContain('70 × 45 mm');
    expect(sdk.plan).not.toHaveBeenCalled();
    template.media.width = 40;
    const printable = await preparePreviews(template, input, sdk, signal);
    expect(printable[2].printIssue).toBeUndefined();
    expect(sdk.plan).toHaveBeenCalledTimes(input.printable.length);
  });
  it('rejects excessive work or invalid dimensions before requesting any labels', async () => {
    const { sdk, template, input } = fixture();
    const signal = new AbortController().signal;
    const large = Array.from({ length: 11 }, (_, i) => ({ ...row, row: i + 2, quantityOnHand: 100 }));
    await expect(preparePreviews(template, reviewInventory(large, 'quantityOnHand', ''), sdk, signal)).rejects.toThrow(
      '1 000',
    );
    for (const width of [0, -1, NaN, Infinity]) {
      const invalid = { ...template, media: { ...template.media, width } };
      await expect(preparePreviews(invalid, input, sdk, signal)).rejects.toThrow('positives');
    }
    const heavy = { ...template, extensions: { artwork: 'a'.repeat(2 * 1024 * 1024) } };
    await expect(preparePreviews(heavy, input, sdk, signal)).rejects.toThrow('Modèle trop volumineux');
    expect(sdk.materializeRecord).not.toHaveBeenCalled();
  });
  it('drops stale rasters before preflight and reports SDK failures without exposing cell values', async () => {
    const { sdk, template, input } = fixture();
    const controller = new AbortController();
    sdk.renderForPrint.mockImplementationOnce(async (document) => {
      controller.abort();
      return { document, raster: { width: 1, height: 1, rgba: new Uint8Array(4) } };
    });
    await expect(preparePreviews(template, input, sdk, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(sdk.plan).not.toHaveBeenCalled();
    sdk.plan.mockRejectedValueOnce(new Error(row.name));
    const previews = await preparePreviews(template, input, sdk, new AbortController().signal);
    expect(previews[2].printIssue).toBe(
      'Impression impossible pour la ligne 2 sur M110. Vérifiez le modèle et le rouleau.',
    );
    expect(previews[3].printIssue).toBeUndefined();
    expect(Object.keys(previews)).toHaveLength(input.printable.length);
  });
  it('never publishes a stale row or completes a batch cancelled during preflight', async () => {
    const { sdk, template, input } = fixture();
    const controller = new AbortController();
    const onPreview = vi.fn();
    sdk.plan.mockImplementation(async () => {
      if (sdk.plan.mock.calls.length === 2) controller.abort();
      return { protocol: 'm110', actions: [], totalBytes: 1 };
    });
    await expect(preparePreviews(template, input, sdk, controller.signal, 'm110', { onPreview })).rejects.toMatchObject(
      {
        name: 'AbortError',
      },
    );
    expect(onPreview).toHaveBeenCalledOnce();
    expect(onPreview).toHaveBeenCalledWith(expect.objectContaining({ row: 2 }), 1);
    expect(sdk.renderForPrint).toHaveBeenCalledTimes(2);
  });
});
