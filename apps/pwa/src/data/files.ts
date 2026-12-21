// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DataSource, DataTable } from '@makersbrain/studio-editor';
import duckdbWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import duckdbWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import sqliteWasm from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { maxTables, type FileReaderUrls, type FileRequest } from '@makersbrain/studio-editor/data';

export const maxDataFileBytes = 16 * 1024 * 1024;

const readers = {
  text: () => new Worker(new URL('@makersbrain/studio-editor/data/workers/text', import.meta.url), { type: 'module' }),
  xlsx: () => new Worker(new URL('@makersbrain/studio-editor/data/workers/excel', import.meta.url), { type: 'module' }),
  sqlite: () =>
    new Worker(new URL('@makersbrain/studio-editor/data/workers/sqlite', import.meta.url), { type: 'module' }),
  duckdb: () =>
    new Worker(new URL('@makersbrain/studio-editor/data/workers/duckdb', import.meta.url), { type: 'module' }),
  parquet: () =>
    new Worker(new URL('@makersbrain/studio-editor/data/workers/parquet', import.meta.url), { type: 'module' }),
};
// The readers load their WebAssembly from these URLs, which each request carries.
const urls: Partial<Record<keyof typeof readers, FileReaderUrls>> = {
  sqlite: { wasm: sqliteWasm },
  duckdb: { wasm: duckdbWasm, worker: duckdbWorker },
};

const formats = {
  csv: 'text',
  tsv: 'text',
  json: 'json',
  jsonl: 'json',
  ndjson: 'json',
  xlsx: 'xlsx',
  sqlite: 'sqlite',
  sqlite3: 'sqlite',
  db: 'sqlite',
  duckdb: 'duckdb',
  parquet: 'parquet',
} as const;
export const dataFileAccept = Object.keys(formats)
  .map((extension) => '.' + extension)
  .join(',');

// Workers live only for a single listing or read. Cancelling also stops synchronous
// parsers, and switching tables releases the old database and decoded rows.
function request<T extends string[] | DataTable>(create: () => Worker, data: FileRequest, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = create();
  let abort: () => void;
  let timeout: ReturnType<typeof setTimeout>;
  return new Promise<T>((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    timeout = setTimeout(() => reject(new Error('Reading took too long. Try a smaller file.')), 60_000);
    worker.onmessage = ({ data }) => (data.error === undefined ? resolve(data.result) : reject(new Error(data.error)));
    worker.onerror = () => reject(new Error('Unable to load the file reader. Reconnect and try again.'));
    worker.postMessage(data);
  }).finally(() => {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    worker.terminate();
  });
}

export async function openDataFile(file: File, signal: AbortSignal): Promise<DataSource> {
  signal.throwIfAborted();
  if (!file.size) throw new Error('The selected file is empty.');
  if (file.size > maxDataFileBytes) throw new Error('Choose a data file up to 16 MiB.');
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  if (!Object.hasOwn(formats, extension)) throw new Error('Choose a supported data file.');
  let format = formats[extension as keyof typeof formats];
  if (extension === 'db') {
    const magic = await file.slice(8, 12).text();
    signal.throwIfAborted();
    if (magic === 'DUCK') format = 'duckdb';
  }
  const reader = format === 'json' ? 'text' : format;
  const create = readers[reader];
  const kind = format === 'text' || format === 'json' ? format : format === 'xlsx' ? 'sheet' : 'database';
  const tables =
    kind === 'text' || format === 'parquet' || ['jsonl', 'ndjson'].includes(extension)
      ? [file.name]
      : await request<string[]>(create, { file, options: {}, urls: urls[reader] }, signal);
  if (!tables.length) throw new Error('No readable tables or worksheets were found.');
  if (tables.length > maxTables || new Set(tables).size !== tables.length || tables.some((t) => !t || t.length > 1024))
    throw new Error('Choose a file with up to 256 uniquely named tables.');
  return {
    name: file.name,
    kind,
    tables,
    async read(table, options, signal) {
      if (!tables.includes(table)) throw new Error('Choose a table in this file.');
      return request<DataTable>(create, { file, options, table, urls: urls[reader] }, signal);
    },
  };
}
