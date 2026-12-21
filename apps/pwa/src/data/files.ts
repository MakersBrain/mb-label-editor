// SPDX-License-Identifier: AGPL-3.0-or-later
import { openDataFile as openWithWorkers, type DataFileWorkers } from '@makersbrain/studio-editor/data';
import duckdbWasm from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import duckdbWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import sqliteWasm from 'sql.js/dist/sql-wasm-browser.wasm?url';

// The app starts the package's data file workers, so Vite bundles each one as a worker chunk, and gives the readers
// the URLs of the WebAssembly files it emits.
const workers: DataFileWorkers = {
  text: {
    create: () =>
      new Worker(new URL('@makersbrain/studio-editor/data/workers/text', import.meta.url), { type: 'module' }),
  },
  excel: {
    create: () =>
      new Worker(new URL('@makersbrain/studio-editor/data/workers/excel', import.meta.url), { type: 'module' }),
  },
  sqlite: {
    create: () =>
      new Worker(new URL('@makersbrain/studio-editor/data/workers/sqlite', import.meta.url), { type: 'module' }),
    urls: { wasm: sqliteWasm },
  },
  duckdb: {
    create: () =>
      new Worker(new URL('@makersbrain/studio-editor/data/workers/duckdb', import.meta.url), { type: 'module' }),
    urls: { wasm: duckdbWasm, worker: duckdbWorker },
  },
  parquet: {
    create: () =>
      new Worker(new URL('@makersbrain/studio-editor/data/workers/parquet', import.meta.url), { type: 'module' }),
  },
};

/** Opens a data file with every reader the app ships. */
export function openDataFile(file: File, signal: AbortSignal) {
  return openWithWorkers(file, signal, workers);
}
