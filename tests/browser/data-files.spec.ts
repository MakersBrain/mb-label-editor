// SPDX-License-Identifier: AGPL-3.0-or-later
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import initSqlJs from 'sql.js';
import { strToU8, zipSync } from 'fflate';
import type { DataReadOptions } from '@makersbrain/studio-editor';

test.skip(!!process.env.PLAYWRIGHT_BASE_URL, 'The tests load data reader modules directly from Vite.');
test.beforeEach(async ({ page }) => {
  await page.goto('/manifest.webmanifest');
});

async function read(
  page: Page,
  name: string,
  data: string | Uint8Array,
  options: DataReadOptions = {},
  table?: string,
) {
  const encoded = typeof data === 'string' ? data : gzipSync(data).toString('base64');
  return page.evaluate(
    async ({ name, encoded, options, table, compressed }) => {
      const modulePath = '/src/data/files.ts';
      const { openDataFile }: typeof import('../../apps/pwa/src/data/files.js') = await import(modulePath);
      const bytes = compressed
        ? await new Response(
            new Blob([Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))])
              .stream()
              .pipeThrough(new DecompressionStream('gzip')),
          ).arrayBuffer()
        : encoded;
      const signal = new AbortController().signal;
      const source = await openDataFile(new File([bytes], name), signal);
      const result = await source.read(table ?? source.tables[0], options, signal);
      return { tables: source.tables, ...result };
    },
    { name, encoded, options, table, compressed: typeof data !== 'string' },
  );
}

test('delimited files keep display strings, escaped text and record numbers', async ({ page }) => {
  expect(
    await read(page, 'mugs.CSV', '\uFEFFSKU;Product;Price\r\n0018;"Mug, ""blue""\nlarge";4,50\r\n\r\n0072;Mug;2,00'),
  ).toMatchObject({
    fields: ['SKU', 'Product', 'Price'],
    rows: [
      ['0018', 'Mug, "blue"\nlarge', '4,50'],
      ['0072', 'Mug', '2,00'],
    ],
    rowNumbers: [2, 4],
  });
  expect((await read(page, 'inventory.tsv', 'Catalog\nSKU\tPrice\n0018\t3.30', { header: 2 })).rows).toEqual([
    ['0018', '3.30'],
  ]);
  const encoded = Buffer.from('\uFEFFCatalog\r\nSKU;Product\r\n0018;Café', 'utf16le');
  expect((await read(page, 'inventory.csv', encoded, { header: 2 })).rows).toEqual([['0018', 'Café']]);
  expect((await read(page, 'inventory.csv', 'SKU|Price\n0018|3.30', { delimiter: '|' })).fields).toEqual([
    'SKU',
    'Price',
  ]);
  await expect(read(page, 'dup.csv', 'SKU,SKU\n0018,017')).rejects.toThrow(/unique/);
  await expect(read(page, 'bad.csv', 'SKU,Price\n0018,"017')).rejects.toThrow(/quote/);
});

test('JSON arrays, nested objects and JSON lines preserve sparse fields and source order', async ({ page }) => {
  expect(
    await read(
      page,
      'labels.json',
      '{"items":[{"sku":"0018","info":{"name":"Mug"}},{"__proto__":"text","price":3.50}],"other":[] }',
    ),
  ).toMatchObject({
    tables: ['items', 'other'],
    fields: ['sku', 'info.name', '__proto__', 'price'],
    rows: [
      ['0018', 'Mug', '', ''],
      ['', '', 'text', '3.50'],
    ],
  });
  expect(await read(page, 'labels.jsonl', '{"SKU":"0018"}\n\n{"SKU":"0072"}')).toMatchObject({
    rows: [['0018'], ['0072']],
    rowNumbers: [1, 3],
  });
  await expect(read(page, 'labels.ndjson', '{"SKU":"0018"}\ninvalid')).rejects.toThrow(/line 2/);
});

test('XLSX respects worksheet, range, cached values, rich text and number formats', async ({ page }) => {
  const archive = zipSync({
    'xl/workbook.xml': strToU8(
      '<workbook><sheets><sheet name="Totals" r:id="one"/><sheet name="Products" r:id="two"/></sheets></workbook>',
    ),
    'xl/_rels/workbook.xml.rels': strToU8(
      '<Relationships><Relationship Id="one" Target="worksheets/sheet1.xml"/><Relationship Id="two" Target="/xl/worksheets/sheet2.xml"/></Relationships>',
    ),
    'xl/worksheets/sheet1.xml': strToU8('<worksheet/>'),
    'xl/worksheets/sheet2.xml': strToU8(
      '<worksheet><sheetData><row r="7"><c r="B7" t="inlineStr"><is><t>Name</t></is></c><c r="C7" t="inlineStr"><is><t>SKU</t></is></c></row><row r="9" hidden="1"><c r="B9" t="s"><v>0</v></c><c r="C9" s="1"><f>9*2</f><v>18</v></c><c r="D9"><v>2</v></c></row></sheetData></worksheet>',
    ),
    'xl/sharedStrings.xml': strToU8('<sst><si><r><t>Blue </t></r><r><t>mug</t></r></si></sst>'),
    'xl/styles.xml': strToU8(
      '<styleSheet><numFmts><numFmt numFmtId="165" formatCode="0000"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="165"/></cellXfs></styleSheet>',
    ),
  });
  expect(await read(page, 'labels.xlsx', archive, { range: 'B6:C10', header: 2 }, 'Products')).toEqual({
    tables: ['Totals', 'Products'],
    fields: ['Name', 'SKU'],
    rows: [['Blue mug', '0018']],
    rowNumbers: [9],
  });
});

test('SQLite exposes base tables, quotes names and preserves large integer identifiers', async ({ page }) => {
  const sql = await initSqlJs();
  const db = new sql.Database();
  db.run(
    'CREATE TABLE "Store ""A""" (sku INTEGER); INSERT INTO "Store ""A""" VALUES (9007199254740993); CREATE VIEW other AS SELECT 1;',
  );
  const bytes = db.export();
  db.close();
  expect(await read(page, 'items.db', bytes)).toEqual({
    tables: ['Store "A"'],
    fields: ['sku'],
    rows: [['9007199254740993']],
    rowNumbers: [1],
  });
  await expect(read(page, 'items.db', bytes, {}, 'other')).rejects.toThrow(/Choose a table/);
});

test('DuckDB and Parquet read bundled files without external requests', async ({ page }) => {
  // gzip/base64 fixtures generated with DuckDB 1.5.2. The database contains
  // a products table and a view. The Parquet fixture is a COPY of the table.
  const fixtures = JSON.parse(readFileSync(new URL('../fixtures/data-tables.json', import.meta.url), 'utf8'));
  const external: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== new URL(page.url()).origin) external.push(request.url());
  });
  for (const ext of ['duckdb', 'parquet']) {
    const data = await read(page, 'inventory.' + ext, gunzipSync(Buffer.from(fixtures[ext], 'base64')));
    expect(data.tables).toEqual(ext === 'duckdb' ? ['products'] : ['inventory.parquet']);
    expect(data.rows).toEqual([
      ['0018', 'Sample', '4'],
      ['0072', 'Mug', '2'],
    ]);
  }
  expect(external).toEqual([]);
});

test('readers enforce source bounds and allow cancellation during a read', async ({ page }) => {
  await expect(read(page, 'large.csv', 'SKU\n' + '1\n'.repeat(25001))).rejects.toThrow(/25,000/);
  await expect(read(page, 'wide.csv', 'SKU\n' + 'x'.repeat(32769))).rejects.toThrow(/32,768/);
  expect(
    await page.evaluate(async () => {
      const modulePath = '/src/data/files.ts';
      const { openDataFile }: typeof import('../../apps/pwa/src/data/files.js') = await import(modulePath);
      const controller = new AbortController();
      const source = await openDataFile(new File(['sku\n1'], 'data.csv'), controller.signal);
      const result = source.read('data.csv', {}, controller.signal).catch((e: Error) => e.name);
      controller.abort();
      return result;
    }),
  ).toBe('AbortError');
});
