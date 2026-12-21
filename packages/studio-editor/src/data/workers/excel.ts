// SPDX-License-Identifier: AGPL-3.0-or-later
import { Unzip, UnzipInflate } from 'fflate';
import { SaxesParser } from 'saxes';
// ssf is CommonJS: Node finds no named exports in it, so take the whole module.
import ssf from 'ssf';
import { installFileWorker, type FileRequest, type FileRequestHandler } from '../file-worker.js';
import { checkShape, maxCells, maxCellLength, maxTables, normalizeTable } from '../table.js';

// Count bytes while inflating. An archive's declared size is insufficient
// protection against a very large or corrupt workbook.
function parts(bytes: Uint8Array, wanted: string[]) {
  const files = new Map<string, string>();
  let total = 0;
  let entries = 0;
  const unzip = new Unzip((file) => {
    if (++entries > 4096) throw new Error('Too many files in this workbook.');
    if (!wanted.includes(file.name)) return;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    file.ondata = (error, chunk, final) => {
      if (error) throw error;
      total += chunk.byteLength;
      if (total > 32 * 1024 * 1024)
        throw new Error('Choose a smaller workbook. The worksheet exceeds 32 MiB uncompressed.');
      text += decoder.decode(chunk, { stream: !final });
      if (final) files.set(file.name, text);
    };
    file.start();
  });
  unzip.register(UnzipInflate);
  const size = 8192;
  for (let i = 0; i < bytes.length; i += size) unzip.push(bytes.subarray(i, i + size), i + size >= bytes.length);
  return files;
}

type Attributes = Record<string, string>;
function xml(
  text: string | undefined,
  open: (name: string, attrs: Attributes) => void,
  close?: (name: string, value: string) => void,
) {
  if (!text) throw new Error('Missing workbook contents. Choose an unencrypted .xlsx file.');
  const parser = new SaxesParser();
  let value = '';
  let depth = 0;
  parser.on('doctype', () => {
    throw new Error('Unsupported document type in workbook.');
  });
  parser.on('opentag', (tag) => {
    if (++depth > 64) throw new Error('Unsupported XML nesting in workbook.');
    value = '';
    open(tag.name.split(':').at(-1)!, tag.attributes);
  });
  parser.on('text', (part) => {
    value += part;
  });
  parser.on('cdata', (part) => {
    value += part;
  });
  parser.on('closetag', (tag) => {
    close?.(tag.name.split(':').at(-1)!, value);
    value = '';
    depth--;
  });
  parser.write(text).close();
}

function column(letters: string) {
  let n = 0;
  for (const c of letters) n = n * 26 + c.charCodeAt(0) - 64;
  return n;
}

function bounds(input = '') {
  const range = input.trim().toUpperCase();
  if (!range) return { left: 1, top: 1, right: 16384, bottom: 1048576 };
  const match = /^([A-Z]{1,3})([1-9]\d*)?:([A-Z]{1,3})([1-9]\d*)?$/.exec(range);
  const rows = /^([1-9]\d*):([1-9]\d*)$/.exec(range);
  const cell = /^([A-Z]{1,3})([1-9]\d*)$/.exec(range);
  const left = column(match?.[1] ?? cell?.[1] ?? 'A');
  const top = Number(match?.[2] ?? rows?.[1] ?? cell?.[2] ?? 1);
  const right = column(match?.[3] ?? cell?.[1] ?? 'XFD');
  const bottom = Number(match?.[4] ?? rows?.[2] ?? cell?.[2] ?? 1048576);
  if (!(match || rows || cell) || left > right || top > bottom || right > 16384 || bottom > 1048576)
    throw new Error('Use an Excel range such as A1:D50.');
  return { left, top, right, bottom };
}

function sharedStrings(text?: string) {
  const strings: string[] = [];
  let value = '';
  if (text)
    xml(
      text,
      (name) => {
        if (name === 'si') value = '';
      },
      (name, part) => {
        if (name === 't') value += part;
        if (name === 'si') {
          if (strings.length >= maxCells || value.length > maxCellLength)
            throw new Error('Too much text in the workbook.');
          strings.push(value);
        }
      },
    );
  return strings;
}

function numberFormats(text?: string) {
  const custom = new Map<number, string>();
  const styles: (string | number)[] = [];
  let inStyles = false;
  if (text)
    xml(
      text,
      (name, attr) => {
        if (name === 'numFmt' && attr.formatCode?.length <= 255) custom.set(Number(attr.numFmtId), attr.formatCode);
        if (name === 'cellXfs') inStyles = true;
        if (inStyles && name === 'xf') {
          const code = Number(attr.numFmtId ?? 0);
          styles.push(custom.get(code) ?? code);
        }
      },
      (name) => {
        if (name === 'cellXfs') inStyles = false;
      },
    );
  return styles;
}

/** Reads the cached values of an .xlsx worksheet, never its formulas. */
export async function readExcelFile({ file, table, options }: FileRequest): ReturnType<FileRequestHandler> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const book = parts(bytes, ['xl/workbook.xml', 'xl/_rels/workbook.xml.rels']);
  const paths = new Map<string, string>();
  xml(book.get('xl/_rels/workbook.xml.rels'), (name, attr) => {
    if (name !== 'Relationship' || attr.TargetMode === 'External') return;
    const path = attr.Target?.replace(/^\/?xl\//, '');
    if (/^worksheets\/[^/]+\.xml$/.test(path)) paths.set(attr.Id, 'xl/' + path);
  });
  const sheets = new Map<string, string>();
  let date1904 = false;
  xml(book.get('xl/workbook.xml'), (name, attr) => {
    if (name === 'workbookPr') date1904 = ['1', 'true'].includes(attr.date1904);
    if (name !== 'sheet') return;
    const target = paths.get(attr['r:id']);
    if (target) {
      if (sheets.has(attr.name) || sheets.size >= maxTables)
        throw new Error('Choose a workbook with up to 256 unique sheet names.');
      sheets.set(attr.name, target);
    }
  });
  if (table === undefined) return [...sheets.keys()];
  const path = sheets.get(table);
  if (!path) throw new Error('Choose a worksheet.');
  const { left, top, right, bottom } = bounds(options.range);
  const files = parts(bytes, [path, 'xl/sharedStrings.xml', 'xl/styles.xml']);
  const strings = sharedStrings(files.get('xl/sharedStrings.xml'));
  const styles = numberFormats(files.get('xl/styles.xml'));
  const rows: string[][] = [];
  let row = 0,
    col = 0;
  let cell: Attributes | undefined;
  let value = '';
  xml(
    files.get(path),
    (name, attr) => {
      if (name === 'row') {
        row = Number(attr.r ?? row + 1);
        col = 0;
      }
      if (name !== 'c') return;
      const pos = /^([A-Z]{1,3})(\d+)$/.exec(attr.r);
      if (pos) {
        col = column(pos[1]);
        row = Number(pos[2]);
      } else col++;
      cell = row >= top && row <= bottom && col >= left && col <= right ? attr : undefined;
      value = '';
    },
    (name, text) => {
      if (!cell) return;
      if (name === 'v' || (cell.t === 'inlineStr' && name === 't')) value += text;
      if (name !== 'c') return;
      // Formula cells contribute their cached value only. Never run workbook code.
      const { t, s } = cell;
      cell = undefined;
      if (!value) return;
      if (t === 's') {
        value = strings[Number(value)];
        if (value === undefined) throw new Error('Invalid shared string in workbook.');
      } else if (t === 'b') value = value === '1' ? 'TRUE' : 'FALSE';
      else if ((!t || t === 'n') && styles[Number(s)])
        value = ssf.format(styles[Number(s)], Number(value), { date1904 });
      checkShape(row - top, col - left + 1);
      const line = (rows[row - top] ??= []);
      line[col - left] = value;
    },
  );
  return normalizeTable(rows, options.header, top);
}

installFileWorker(readExcelFile);
