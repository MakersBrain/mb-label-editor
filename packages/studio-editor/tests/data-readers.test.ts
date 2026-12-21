// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { strToU8, zipSync } from 'fflate';
import initSqlJs from 'sql.js';
import { describe, expect, it, vi } from 'vitest';
import type { DataReadOptions } from '../src/data/source.js';
import { readExcelFile } from '@makersbrain/studio-editor/data/workers/excel';
import { readParquetFile } from '@makersbrain/studio-editor/data/workers/parquet';
import { readSqliteFile } from '@makersbrain/studio-editor/data/workers/sqlite';
import { readTextFile } from '@makersbrain/studio-editor/data/workers/text';

// The handlers of the data file workers, called directly in Node with the request a host would post.
// Node's Buffer and fflate type their bytes as Uint8Array<ArrayBufferLike>, which File's BlobPart does not name.
const file = (name: string, data: string | Uint8Array) => new File([data as BlobPart], name);
const here = dirname(fileURLToPath(import.meta.url));
const text = (name: string, data: string | Uint8Array, options: DataReadOptions = {}, table?: string) =>
  readTextFile({ file: file(name, data), options, table });

describe('the text reader', () => {
  it('keeps display strings, escaped text and record numbers in delimited files', async () => {
    expect(
      await text('mugs.CSV', '\uFEFFSKU;Product;Price\r\n0018;"Mug, ""blue""\nlarge";4,50\r\n\r\n0072;Mug;2,00'),
    ).toEqual({
      fields: ['SKU', 'Product', 'Price'],
      rows: [
        ['0018', 'Mug, "blue"\nlarge', '4,50'],
        ['0072', 'Mug', '2,00'],
      ],
      rowNumbers: [2, 4],
    });
    expect(await text('inventory.tsv', 'Catalog\nSKU\tPrice\n0018\t3.30', { header: 2 })).toMatchObject({
      rows: [['0018', '3.30']],
    });
    const utf16 = new Uint8Array(Buffer.from('\uFEFFCatalog\r\nSKU;Product\r\n0018;Café', 'utf16le'));
    expect(await text('inventory.csv', utf16, { header: 2 })).toMatchObject({ rows: [['0018', 'Café']] });
    expect(await text('inventory.csv', 'SKU|Price\n0018|3.30', { delimiter: '|' })).toMatchObject({
      fields: ['SKU', 'Price'],
    });
  });

  it('refuses duplicate headers, unclosed quotes, unknown delimiters and oversized tables', async () => {
    await expect(text('dup.csv', 'SKU,SKU\n0018,017')).rejects.toThrow(/unique/);
    await expect(text('bad.csv', 'SKU,Price\n0018,"017')).rejects.toThrow(/quote/);
    await expect(text('data.csv', 'SKU\n1', { delimiter: ':' })).rejects.toThrow(/delimiter/);
    await expect(text('large.csv', 'SKU\n' + '1\n'.repeat(25001))).rejects.toThrow(/25,000/);
    await expect(text('wide.csv', 'SKU\n' + 'x'.repeat(32769))).rejects.toThrow(/32,768/);
  });

  it('lists JSON arrays and flattens nested records in source order', async () => {
    const json = '{"items":[{"sku":"0018","info":{"name":"Mug"}},{"__proto__":"text","price":3.50}],"other":[] }';
    expect(await text('labels.json', json)).toEqual(['items', 'other']);
    expect(await text('labels.json', json, {}, 'items')).toEqual({
      fields: ['sku', 'info.name', '__proto__', 'price'],
      rows: [
        ['0018', 'Mug', '', ''],
        ['', '', 'text', '3.50'],
      ],
      rowNumbers: [1, 2],
    });
    await expect(text('labels.json', json, {}, 'missing')).rejects.toThrow(/JSON array/);
    await expect(text('ids.json', '[{"id":9007199254740993}]', {}, 'ids.json')).resolves.toMatchObject({
      rows: [['9007199254740993']],
    });
  });

  it('reads JSON lines with their line numbers', async () => {
    expect(await text('labels.jsonl', '{"SKU":"0018"}\n\n{"SKU":"0072"}')).toEqual({
      fields: ['SKU'],
      rows: [['0018'], ['0072']],
      rowNumbers: [1, 3],
    });
    await expect(text('labels.ndjson', '{"SKU":"0018"}\ninvalid')).rejects.toThrow(/line 2/);
  });
});

describe('the Excel reader', () => {
  const workbook = zipSync({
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

  it('lists worksheets and reads a range with cached values, rich text and number formats', async () => {
    const request = { file: file('labels.xlsx', workbook), options: {} };
    expect(await readExcelFile(request)).toEqual(['Totals', 'Products']);
    expect(await readExcelFile({ ...request, options: { range: 'B6:C10', header: 2 }, table: 'Products' })).toEqual({
      fields: ['Name', 'SKU'],
      rows: [['Blue mug', '0018']],
      rowNumbers: [9],
    });
  });

  it('refuses an unknown worksheet and an invalid range', async () => {
    const request = { file: file('labels.xlsx', workbook), options: {} };
    await expect(readExcelFile({ ...request, table: 'Missing' })).rejects.toThrow(/worksheet/);
    await expect(readExcelFile({ ...request, table: 'Products', options: { range: 'C1:A1' } })).rejects.toThrow(
      /A1:D50/,
    );
  });
});

describe('the SQLite reader', () => {
  it('lists base tables, quotes names and keeps large integer identifiers', async () => {
    // The unit tests resolve sql.js to its browser build, as the app's bundler does. It fetches its WebAssembly from
    // the URL in the request, here a data: URL that Node's fetch can load.
    const module = readFileSync(createRequire(import.meta.url).resolve('sql.js/dist/sql-wasm-browser.wasm'));
    const wasm = 'data:application/wasm;base64,' + module.toString('base64');
    const SQL = await initSqlJs({ locateFile: () => wasm });
    const db = new SQL.Database();
    db.run(
      'CREATE TABLE "Store ""A""" (sku INTEGER); INSERT INTO "Store ""A""" VALUES (9007199254740993); CREATE VIEW other AS SELECT 1;',
    );
    const bytes = db.export();
    db.close();
    const request = { file: file('items.db', bytes), options: {}, urls: { wasm } };
    expect(await readSqliteFile(request)).toEqual(['Store "A"']);
    expect(await readSqliteFile({ ...request, table: 'Store "A"' })).toEqual({
      fields: ['sku'],
      rows: [['9007199254740993']],
      rowNumbers: [1],
    });
    await expect(readSqliteFile({ ...request, table: 'other' })).rejects.toThrow(/base table/);
  });

  it('needs the URL of its WebAssembly module', async () => {
    await expect(readSqliteFile({ file: file('items.db', 'x'), options: {} })).rejects.toThrow(/URL/);
  });
});

describe('the Parquet reader', () => {
  it('reads the bundled fixture with its local decoder', async () => {
    // The fixture the browser tests use: a COPY of a DuckDB table, gzip and base64 encoded.
    const fixtures = JSON.parse(readFileSync(resolve(here, '../../../tests/fixtures/data-tables.json'), 'utf8'));
    const bytes = new Uint8Array(gunzipSync(Buffer.from(fixtures.parquet, 'base64')));
    const table = await readParquetFile({ file: file('inventory.parquet', bytes), options: {} });
    expect(table).toMatchObject({
      rows: [
        ['0018', 'Sample', '4'],
        ['0072', 'Mug', '2'],
      ],
    });
  });
});

describe('the DuckDB reader', () => {
  it('needs the URLs of its WebAssembly module and worker', async () => {
    // DuckDB-Wasm's browser build reads the Worker constructor when it loads. Node has none; the check runs first.
    vi.stubGlobal('Worker', class {});
    const { readDuckdbFile } = await import('@makersbrain/studio-editor/data/workers/duckdb');
    vi.unstubAllGlobals();
    const request = { file: file('inventory.duckdb', 'DUCK'), options: {} };
    await expect(readDuckdbFile(request)).rejects.toThrow(/URLs/);
    await expect(readDuckdbFile({ ...request, urls: { wasm: 'duckdb-eh.wasm' } })).rejects.toThrow(/URLs/);
  });
});
