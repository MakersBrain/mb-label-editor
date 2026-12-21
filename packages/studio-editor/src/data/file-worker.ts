// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DataReadOptions, DataTable } from './source.js';

/**
 * Files a reader loads while it runs. Only the host's bundler knows where it put them, so the host sends their URLs
 * with the request.
 */
export interface FileReaderUrls {
  /** The reader's WebAssembly module: `sql-wasm-browser.wasm` for SQLite, `duckdb-eh.wasm` for DuckDB. */
  wasm?: string;
  /** DuckDB's own worker script, `duckdb-browser-eh.worker.js`. */
  worker?: string;
}

/**
 * The message a host posts to a data file worker. An installed worker answers every message it gets, each with its
 * own URLs; `openDataFile` sends one request per worker and then terminates it.
 */
export interface FileRequest {
  file: File;
  options: DataReadOptions;
  /** The table or worksheet to read. Without it, the worker lists the file's tables. */
  table?: string;
  urls?: FileReaderUrls;
}

/** A worker's answer: the table names or the table, or a message for the user. */
export type FileReply = { result: string[] | DataTable; error?: undefined } | { error: string; result?: undefined };

/** A data file worker's message handler: it lists the tables of the requested file or reads one. */
export type FileRequestHandler = (request: FileRequest) => Promise<string[] | DataTable>;

/** Runs a handler and turns its result or its error into the reply the worker posts back. */
export async function replyToFileRequest(handle: FileRequestHandler, request: FileRequest): Promise<FileReply> {
  try {
    return { result: await handle(request) };
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Unable to read this file.' };
  }
}

/** True inside a worker. A page, a test or Node imports a worker entry without installing anything. */
function inWorker() {
  const scope = (globalThis as { WorkerGlobalScope?: abstract new () => unknown }).WorkerGlobalScope;
  return typeof scope === 'function' && globalThis instanceof scope;
}

/** Installs `handle` as the worker's message handler when the module runs as a worker. */
export function installFileWorker(handle: FileRequestHandler) {
  if (!inWorker()) return false;
  self.onmessage = async (event: MessageEvent<FileRequest>) => {
    self.postMessage(await replyToFileRequest(handle, event.data));
  };
  return true;
}
