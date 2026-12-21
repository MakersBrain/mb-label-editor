// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DataReadOptions } from '@makersbrain/studio-editor';
import { installFileWorker, type FileRequest, type FileRequestHandler } from './file-worker.js';
import { checkShape, maxCellLength, maxCells, maxColumns, maxRows, normalizeTable, tableBuilder } from './table.js';

const separators = [',', ';', '\t', '|'];

function detectSeparator(text: string, header: number) {
  const counts = separators.map(() => 0);
  let quoted = false;
  let row = 1;
  for (let index = 0; index < text.length; index++) {
    const c = text[index];
    if (c === '"') quoted = !quoted;
    else if (!quoted) {
      if (c === '\r' || c === '\n') {
        if (row++ === header) break;
        if (c === '\r' && text[index + 1] === '\n') index++;
        continue;
      }
      if (row !== header) continue;
      const i = separators.indexOf(c);
      if (i !== -1) counts[i]++;
    }
  }
  return separators[counts.indexOf(Math.max(...counts))];
}

function delimited(text: string, { delimiter, header = 1 }: DataReadOptions, tsv: boolean) {
  const separator = delimiter || (tsv ? '\t' : detectSeparator(text, header));
  if (!separators.includes(separator)) throw new Error('Choose a supported delimiter.');
  const rows: string[][] = [];
  let row: string[] = [];
  let start = 0;
  let quoted = false;
  let closed = false;
  let cells = 0;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === undefined) throw new Error('Unclosed quote in row ' + (rows.length + 1) + '.');
      if (c !== '"') continue;
      if (text[i + 1] === '"') i++;
      else {
        quoted = false;
        closed = true;
      }
    } else if (c === separator || c === '\n' || c === '\r' || c === undefined) {
      const value = closed ? text.slice(start + 1, i - 1).replaceAll('""', '"') : text.slice(start, i);
      if (value.length > maxCellLength) throw new Error('A cell exceeds 32,768 characters. Check the delimiter.');
      row.push(value);
      if (row.length > maxColumns || ++cells > maxCells + maxColumns)
        throw new Error('Too many cells. Choose a smaller file or check the delimiter.');
      closed = false;
      if (c === '\r' && text[i + 1] === '\n') i++;
      start = i + 1;
      if (c === separator) continue;
      if (c === undefined && row.length === 1 && !row[0]) break;
      rows.push(row);
      if (rows.length > maxRows + 1) throw new Error('Choose a file up to 25,000 data rows.');
      row = [];
    } else if (c === '"' && start === i) quoted = true;
    else if (closed)
      throw new Error('Unexpected text after a quote in row ' + (rows.length + 1) + '. Check the delimiter.');
  }
  return normalizeTable(rows, header);
}

type RecordValue = Record<string, unknown>;
function object(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  return JSON.parse(text, function (_key: string, value: unknown, context?: { source?: string }) {
    if (typeof value !== 'number') return value;
    if (context?.source && !Array.isArray(this)) return context.source;
    if (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))
      throw new Error('Store large JSON identifiers as strings to keep their exact digits.');
    return value;
  });
}

// Keep literal dots distinct from object paths and use maps for arbitrary JSON keys.
function jsonTable(records: unknown[], numbers?: number[]) {
  const fields = new Map<string, number>();
  const rows: string[][] = [];
  checkShape(records.length, 0);
  for (const [index, record] of records.entries()) {
    if (!object(record))
      throw new Error('Each JSON record must be an object. Check row ' + (numbers?.[index] ?? index + 1) + '.');
    const row: string[] = [];
    function flatten(entry: RecordValue, prefix = '', level = 0) {
      if (level > 12) throw new Error('Choose JSON records nested at most 12 levels deep.');
      for (const [name, value] of Object.entries(entry)) {
        const path = prefix + name.replaceAll('\\', '\\\\').replaceAll('.', '\\.');
        if (object(value)) {
          flatten(value, path + '.', level + 1);
          continue;
        }
        let column = fields.get(path);
        if (column === undefined) {
          column = fields.size;
          checkShape(records.length, column + 1);
          fields.set(path, column);
        }
        row[column] = Array.isArray(value) ? JSON.stringify(value) : String(value ?? '');
      }
    }
    flatten(record);
    rows.push(row);
  }
  if (!fields.size) throw new Error('No JSON records were found.');
  const table = tableBuilder([...fields.keys()]);
  rows.forEach((row, i) => table.add(row, numbers?.[i] ?? i + 1));
  return table.result;
}

/** Reads CSV, TSV, JSON and JSON lines files. */
export async function readTextFile({ file, options, table }: FileRequest): ReturnType<FileRequestHandler> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const bom = bytes[0] * 256 + bytes[1];
  const encoding = bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf-8';
  const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  const ext = file.name.split('.').at(-1)?.toLowerCase();
  if (ext === 'csv' || ext === 'tsv') return delimited(text, options, ext === 'tsv');
  if (ext === 'jsonl' || ext === 'ndjson') {
    const rows: unknown[] = [];
    const numbers: number[] = [];
    let line = 0;
    for (const [value] of text.matchAll(/[^\n]*(?:\n|$)/g)) {
      line++;
      if (!value.trim()) continue;
      if (rows.length >= maxRows) throw new Error('Choose a file up to 25,000 records.');
      try {
        rows.push(parseJson(value));
      } catch {
        throw new Error('Invalid JSON on line ' + line + '.');
      }
      numbers.push(line);
    }
    return jsonTable(rows, numbers);
  }

  const root = parseJson(text);
  const arrays = Array.isArray(root)
    ? new Map([[file.name, root]])
    : new Map(
        object(root)
          ? Object.entries(root).filter((entry): entry is [string, unknown[]] => Array.isArray(entry[1]))
          : [],
      );
  if (!arrays.size) throw new Error('Choose a JSON array of records or an object containing such arrays.');
  if (table === undefined) return [...arrays.keys()];
  const rows = arrays.get(table);
  if (!rows) throw new Error('Choose a JSON array.');
  return jsonTable(rows);
}

installFileWorker(readTextFile);
