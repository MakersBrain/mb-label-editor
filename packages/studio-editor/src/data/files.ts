// SPDX-License-Identifier: AGPL-3.0-or-later
import type { FileReaderUrls, FileRequest } from './file-worker.js';
import type { DataSource, DataTable } from './source.js';
import { maxTables } from './table.js';

export const maxDataFileBytes = 16 * 1024 * 1024;

/** The readers a data file can need, named after their entry points `@makersbrain/studio-editor/data/workers/<name>`. */
export type DataFileReaderName = 'text' | 'excel' | 'sqlite' | 'duckdb' | 'parquet';

/** How the host starts one reader. */
export interface DataFileWorker {
  /**
   * Starts a new worker running the reader's entry point, for example
   * `new Worker(new URL('@makersbrain/studio-editor/data/workers/text', import.meta.url), { type: 'module' })`.
   * Each worker answers one request and is then terminated.
   */
  create(): Worker;
  /**
   * The files the reader loads while it runs, sent with every request. SQLite needs `wasm`, DuckDB `wasm` and
   * `worker`; without them they refuse the request.
   */
  urls?: FileReaderUrls;
}

/** The readers the host provides. A file that needs a reader the host left out is refused. */
export type DataFileWorkers = Partial<Record<DataFileReaderName, DataFileWorker>>;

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
/**
 * Every extension the package reads, for a file input's `accept`. It does not depend on the readers a host passes to
 * `openDataFile`: a host that ships fewer writes its own list.
 */
export const dataFileAccept = Object.keys(formats)
  .map((extension) => '.' + extension)
  .join(',');

// Workers live only for a single listing or read. Cancelling also stops synchronous
// parsers, and switching tables releases the old database and decoded rows.
function request<T extends string[] | DataTable>(reader: DataFileWorker, data: FileRequest, signal: AbortSignal) {
  signal.throwIfAborted();
  const worker = reader.create();
  let abort: () => void;
  let timeout: ReturnType<typeof setTimeout>;
  return new Promise<T>((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    timeout = setTimeout(() => reject(new Error('Reading took too long. Try a smaller file.')), 60_000);
    worker.onmessage = ({ data }) => (data.error === undefined ? resolve(data.result) : reject(new Error(data.error)));
    worker.onerror = () => reject(new Error('Unable to load the file reader. Reconnect and try again.'));
    worker.postMessage({ ...data, urls: reader.urls });
  }).finally(() => {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
    worker.terminate();
  });
}

/**
 * Opens a data file as a `DataSource`, reading it in a worker the host starts with `workers`. Databases and workbooks
 * are listed when the file opens; each `read` starts a new worker.
 */
export async function openDataFile(file: File, signal: AbortSignal, workers: DataFileWorkers): Promise<DataSource> {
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
  const reader = workers[format === 'json' ? 'text' : format === 'xlsx' ? 'excel' : format];
  if (!reader) throw new Error('Choose a supported data file.');
  const kind = format === 'text' || format === 'json' ? format : format === 'xlsx' ? 'sheet' : 'database';
  const tables =
    kind === 'text' || format === 'parquet' || ['jsonl', 'ndjson'].includes(extension)
      ? [file.name]
      : await request<string[]>(reader, { file, options: {} }, signal);
  if (!tables.length) throw new Error('No readable tables or worksheets were found.');
  if (tables.length > maxTables || new Set(tables).size !== tables.length || tables.some((t) => !t || t.length > 1024))
    throw new Error('Choose a file with up to 256 uniquely named tables.');
  return {
    name: file.name,
    kind,
    tables,
    async read(table, options, signal) {
      if (!tables.includes(table)) throw new Error('Choose a table in this file.');
      return request<DataTable>(reader, { file, options, table }, signal);
    },
  };
}
