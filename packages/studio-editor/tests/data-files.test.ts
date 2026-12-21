// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dataFileAccept,
  installFileWorker,
  maxDataFileBytes,
  openDataFile,
  replyToFileRequest,
  type DataFileReaderName,
  type DataFileWorkers,
  type FileReaderUrls,
  type FileReply,
  type FileRequest,
  type FileRequestHandler,
} from '@makersbrain/studio-editor/data';

/** A worker that runs a handler in the same thread and answers the way installFileWorker does. */
class FakeWorker {
  onmessage?: (event: { data: FileReply }) => void;
  onerror?: () => void;
  terminated = false;
  constructor(
    private readonly handle: FileRequestHandler | 'fail' | 'hang',
    readonly requests: FileRequest[],
  ) {}
  async postMessage(request: FileRequest) {
    this.requests.push(request);
    if (this.handle === 'hang') return;
    if (this.handle === 'fail') this.onerror?.();
    else this.onmessage?.({ data: await replyToFileRequest(this.handle, request) });
  }
  terminate() {
    this.terminated = true;
  }
}

function fakeWorkers(handlers: Partial<Record<DataFileReaderName, FileRequestHandler | 'fail' | 'hang'>>) {
  const started: Record<string, FakeWorker[]> = {};
  const requests: FileRequest[] = [];
  const urls: Partial<Record<DataFileReaderName, FileReaderUrls>> = {
    sqlite: { wasm: 'sql-wasm-browser.wasm' },
    duckdb: { wasm: 'duckdb-eh.wasm', worker: 'duckdb-browser-eh.worker.js' },
  };
  const workers: DataFileWorkers = {};
  for (const [name, handle] of Object.entries(handlers) as [DataFileReaderName, FileRequestHandler][])
    workers[name] = {
      create: () => {
        const worker = new FakeWorker(handle, requests);
        (started[name] ??= []).push(worker);
        return worker as unknown as Worker;
      },
      urls: urls[name],
    };
  return { workers, started, requests };
}

const table = { fields: ['SKU'], rows: [['0018']], rowNumbers: [1] };
const signal = () => new AbortController().signal;

describe('openDataFile', () => {
  it('reads a text file in a new worker per read and terminates it', async () => {
    const { workers, started, requests } = fakeWorkers({ text: async () => table });
    const source = await openDataFile(new File(['SKU\n0018'], 'mugs.csv'), signal(), workers);
    expect(source).toMatchObject({ name: 'mugs.csv', kind: 'text', tables: ['mugs.csv'] });
    expect(started.text).toBeUndefined();
    expect(await source.read('mugs.csv', { header: 1 }, signal())).toEqual(table);
    expect(await source.read('mugs.csv', {}, signal())).toEqual(table);
    expect(started.text.map((worker) => worker.terminated)).toEqual([true, true]);
    expect(requests[0]).toMatchObject({ options: { header: 1 }, table: 'mugs.csv', urls: undefined });
    expect(requests[0].file.name).toBe('mugs.csv');
    await expect(source.read('other.csv', {}, signal())).rejects.toThrow(/table in this file/);
  });

  it('lists the tables of a database first and sends the reader its URLs', async () => {
    const { workers, started, requests } = fakeWorkers({
      sqlite: async ({ table: name }) => (name === undefined ? ['items', 'prices'] : table),
    });
    const source = await openDataFile(new File(['SQLite format 3\0'], 'items.db'), signal(), workers);
    expect(source).toMatchObject({ kind: 'database', tables: ['items', 'prices'] });
    await source.read('prices', {}, signal());
    expect(started.sqlite).toHaveLength(2);
    expect(requests.map(({ table, options, urls }) => ({ table, options, urls }))).toEqual([
      { table: undefined, options: {}, urls: { wasm: 'sql-wasm-browser.wasm' } },
      { table: 'prices', options: {}, urls: { wasm: 'sql-wasm-browser.wasm' } },
    ]);
  });

  it('chooses the reader by extension, and DuckDB for a .db file with its magic bytes', async () => {
    const list = async () => ['sheet'];
    const { workers, started } = fakeWorkers({ excel: list, duckdb: list, parquet: list, text: list });
    expect((await openDataFile(new File(['x'], 'book.XLSX'), signal(), workers)).kind).toBe('sheet');
    const duck = new File(['12345678DUCK'], 'inventory.db');
    expect((await openDataFile(duck, signal(), workers)).kind).toBe('database');
    expect(started.duckdb).toHaveLength(1);
    // Parquet, JSON lines and text files hold one table, named after the file, so nothing is listed.
    expect((await openDataFile(new File(['x'], 'a.parquet'), signal(), workers)).tables).toEqual(['a.parquet']);
    expect((await openDataFile(new File(['{}'], 'a.jsonl'), signal(), workers)).kind).toBe('json');
    expect(started.parquet).toBeUndefined();
    expect(started.text).toBeUndefined();
    expect((await openDataFile(new File(['{}'], 'a.json'), signal(), workers)).tables).toEqual(['sheet']);
    expect(started.text).toHaveLength(1);
  });

  it('refuses empty, large, unknown and unprovided files before starting a worker', async () => {
    const { workers, started } = fakeWorkers({ text: async () => table });
    await expect(openDataFile(new File([], 'a.csv'), signal(), workers)).rejects.toThrow(/empty/);
    const large = new File([new Uint8Array(maxDataFileBytes + 1)], 'a.csv');
    await expect(openDataFile(large, signal(), workers)).rejects.toThrow(/16 MiB/);
    await expect(openDataFile(new File(['x'], 'a.txt'), signal(), workers)).rejects.toThrow(/supported/);
    // A host that ships no SQLite reader refuses SQLite files.
    await expect(openDataFile(new File(['x'], 'a.sqlite'), signal(), workers)).rejects.toThrow(/supported/);
    expect(started).toEqual({});
    expect(dataFileAccept).toBe('.csv,.tsv,.json,.jsonl,.ndjson,.xlsx,.sqlite,.sqlite3,.db,.duckdb,.parquet');
  });

  it('refuses a file without tables or with duplicate table names', async () => {
    const none = fakeWorkers({ excel: async () => [] });
    await expect(openDataFile(new File(['x'], 'a.xlsx'), signal(), none.workers)).rejects.toThrow(/No readable/);
    const twice = fakeWorkers({ excel: async () => ['A', 'A'] });
    await expect(openDataFile(new File(['x'], 'a.xlsx'), signal(), twice.workers)).rejects.toThrow(/uniquely/);
  });

  it('passes on the reader errors and a worker that fails to load', async () => {
    const failing = fakeWorkers({
      text: async () => {
        throw new Error('Unclosed quote in row 2.');
      },
    });
    const source = await openDataFile(new File(['x'], 'a.csv'), signal(), failing.workers);
    await expect(source.read('a.csv', {}, signal())).rejects.toThrow('Unclosed quote in row 2.');
    const broken = fakeWorkers({ text: 'fail' });
    const other = await openDataFile(new File(['x'], 'a.csv'), signal(), broken.workers);
    await expect(other.read('a.csv', {}, signal())).rejects.toThrow(/Unable to load the file reader/);
    expect(broken.started.text[0].terminated).toBe(true);
  });

  it('gives up on a worker that does not answer within 60 seconds', async () => {
    vi.useFakeTimers();
    try {
      const { workers, started } = fakeWorkers({ text: 'hang' });
      const source = await openDataFile(new File(['x'], 'a.csv'), signal(), workers);
      const read = source.read('a.csv', {}, signal());
      const outcome = expect(read).rejects.toThrow('Reading took too long. Try a smaller file.');
      await vi.advanceTimersByTimeAsync(59_999);
      expect(started.text[0].terminated).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await outcome;
      expect(started.text[0].terminated).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops the worker when the read is cancelled', async () => {
    const { workers, started } = fakeWorkers({ text: 'hang' });
    const source = await openDataFile(new File(['x'], 'a.csv'), signal(), workers);
    const controller = new AbortController();
    const read = source.read('a.csv', {}, controller.signal);
    controller.abort();
    await expect(read).rejects.toMatchObject({ name: 'AbortError' });
    expect(started.text[0].terminated).toBe(true);
    await expect(source.read('a.csv', {}, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(started.text).toHaveLength(1);
  });
});

describe('the file worker protocol', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns a result or an error into a reply', async () => {
    const request = { file: new File(['x'], 'a.csv'), options: {} };
    expect(await replyToFileRequest(async () => ['a'], request)).toEqual({ result: ['a'] });
    expect(
      await replyToFileRequest(async () => {
        throw new Error('Choose a base table.');
      }, request),
    ).toEqual({ error: 'Choose a base table.' });
    expect(
      await replyToFileRequest(async () => {
        throw 'opaque';
      }, request),
    ).toEqual({ error: 'Unable to read this file.' });
  });

  it('installs nothing outside a worker', () => {
    expect(installFileWorker(async () => [])).toBe(false);
    expect('onmessage' in globalThis).toBe(false);
  });

  it('answers each message inside a worker', async () => {
    const posted: FileReply[] = [];
    const scope: { onmessage?: (event: { data: FileRequest }) => Promise<void>; postMessage(reply: FileReply): void } =
      { postMessage: (reply) => posted.push(reply) };
    // Inside a worker, the global object is an instance of WorkerGlobalScope and `self` is that object.
    vi.stubGlobal('self', scope);
    vi.stubGlobal(
      'WorkerGlobalScope',
      class {
        static [Symbol.hasInstance](value: unknown) {
          return value === globalThis;
        }
      },
    );
    expect(installFileWorker(async ({ table }) => (table ? { fields: [table], rows: [] } : ['a', 'b']))).toBe(true);
    await scope.onmessage!({ data: { file: new File(['x'], 'a.db'), options: {} } });
    await scope.onmessage!({ data: { file: new File(['x'], 'a.db'), options: {}, table: 'a' } });
    expect(posted).toEqual([{ result: ['a', 'b'] }, { result: { fields: ['a'], rows: [] } }]);
  });
});
