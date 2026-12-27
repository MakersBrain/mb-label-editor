// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The browser side of the spike's measurements, as `window.s7`, which tools/run-*.mjs drive with Playwright. Every
 * method returns plain JSON.
 */
import * as fflate from 'fflate';
import { checkRow, type Row } from './conformance.ts';
import { firstPage } from './first-page.ts';
import { PackageReader, pageResources, sha256, type OpenOptions, type StudioDocument } from './package-reader.ts';
import { writePackage, type ResourceInput } from './package-writer.ts';
import { BlobSource, BytesSource, HttpRangeSource } from './source.ts';
import { crc32 } from './crc32.ts';
import { inflateFflate } from './inflate-fflate.ts';

/** The runners pass options as JSON: `inflate: 'fflate'` names fflate's inflater. */
type JsonOptions = Omit<OpenOptions, 'inflate'> & { inflate?: 'native' | 'fflate' };
const withInflater = (options: JsonOptions): OpenOptions => ({
  ...options,
  inflate: options.inflate === 'fflate' ? inflateFflate : 'native',
});

type Glue = Record<string, (...args: never[]) => unknown> & {
  default: (input: unknown) => Promise<{ memory: WebAssembly.Memory }>;
};
const modules: Record<string, { glue: Glue; memory: WebAssembly.Memory }> = {};

/** Loads a Studio-module variant built by tools/build-wasm.sh (base, zip, ref, rczip). */
async function wasm(variant: string) {
  if (!modules[variant]) {
    const name = `s7_wasm_${variant}`;
    const glue = (await import(/* @vite-ignore */ `/out/wasm/${variant}/${name}.js`)) as Glue;
    const exports = await glue.default({ module_or_path: `/out/wasm/${variant}/${name}_bg.wasm` });
    modules[variant] = { glue, memory: exports.memory };
  }
  return modules[variant];
}

async function validator() {
  const { glue } = await wasm('base');
  const validate = glue.validate as unknown as (json: Uint8Array, options: string) => string;
  return (bytes: Uint8Array) => JSON.parse(validate(bytes, '{"container":"package"}')).valid === true;
}

const input = () => (document.getElementById('pick') as HTMLInputElement).files![0];
const ms = (start: number) => performance.now() - start;

async function opfsHandle(name: string) {
  const root = await navigator.storage.getDirectory();
  return root.getFileHandle(name, { create: true });
}

const api = {
  userAgent: () => navigator.userAgent,

  /** The contract's fixture tables (rows carry base64 bytes) for each inflater and header mode. */
  async conformance(rows: (Row & { base64: string })[]) {
    const validate = await validator();
    const out = [];
    for (const inflate of ['native', 'fflate'] as const)
      for (const localHeaders of ['open', 'on-read'] as const) {
        const results = [];
        for (const row of rows) {
          const bytes = Uint8Array.from(atob(row.base64), (c) => c.charCodeAt(0));
          results.push(await checkRow(row, new Blob([bytes]), withInflater({ inflate, localHeaders }), validate));
        }
        const failed = results.filter((r) => !r.pass);
        out.push({ inflate, localHeaders, rows: results.length, pass: results.length - failed.length, failed });
      }
    return out;
  },

  /** Is a stream with bytes after its final deflate block an error for this browser's DecompressionStream? */
  async trailingBytes() {
    const deflated = fflate.deflateSync(new TextEncoder().encode('hello hello hello'));
    const withJunk = new Uint8Array([...deflated, 1, 2, 3, 4]);
    const truncated = deflated.subarray(0, deflated.length - 2);
    const run = async (bytes: Uint8Array) => {
      try {
        const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
          .stream()
          .pipeThrough(new DecompressionStream('deflate-raw'));
        return `ok ${(await new Response(stream).arrayBuffer()).byteLength}`;
      } catch (error) {
        return `error ${(error as Error).name}: ${(error as Error).message}`;
      }
    };
    return { trailing: await run(withJunk), truncated: await run(truncated), clean: await run(deflated) };
  },

  /** Copies the picked file into the origin private file system, as a stand-in for a File System Access handle. */
  async toOpfs() {
    const handle = await opfsHandle('package.mbs');
    const writable = await handle.createWritable();
    await writable.write(input());
    await writable.close();
    return (await handle.getFile()).size;
  },

  /**
   * Time to first page from disk. `source`: `file` (the input's File, Blob.slice), `opfs` (a FileSystemFileHandle's
   * getFile()), `whole` (file.arrayBuffer() first, then the same reader in memory).
   */
  async open(source: 'file' | 'opfs' | 'whole', options: JsonOptions, decode = false) {
    const validate = await validator();
    const start = performance.now();
    let blob: Blob = input();
    if (source === 'opfs') blob = await (await opfsHandle('package.mbs')).getFile();
    const byteSource =
      source === 'whole' ? new BytesSource(new Uint8Array(await blob.arrayBuffer())) : new BlobSource(blob);
    const before = ms(start);
    const result = await firstPage(byteSource, withInflater(options), validate, decode);
    return { ...result, beforeMs: before, totalMs: ms(start) };
  },

  /** The same in a dedicated worker: the File is posted to it (no copy) and the worker reads and checks. */
  async openInWorker(options: JsonOptions) {
    const worker = new Worker('/out/bench/bench-worker.js', { type: 'module' });
    await new Promise((resolve) => worker.addEventListener('message', resolve, { once: true }));
    const start = performance.now();
    const result = await new Promise<Record<string, unknown>>((resolve) => {
      worker.addEventListener('message', (event) => resolve(event.data), { once: true });
      worker.postMessage({ kind: 'open', file: input(), options });
    });
    const totalMs = ms(start);
    worker.terminate();
    return { ...result, pageTotalMs: totalMs };
  },

  /** The zip crate in the Studio module: the whole file copied into WebAssembly memory, then the first page. */
  async openZipCrate() {
    const { glue, memory } = await wasm('zip');
    const before = memory.buffer.byteLength;
    const start = performance.now();
    const bytes = new Uint8Array(await input().arrayBuffer());
    const readMs = ms(start);
    const open = glue.s7ZipOpen as unknown as (bytes: Uint8Array) => string;
    const read = glue.s7ZipRead as unknown as (name: string) => Uint8Array;
    const entries = JSON.parse(open(bytes)) as { name: string }[];
    const openMs = ms(start);
    const document = JSON.parse(new TextDecoder().decode(read('document.json'))) as StudioDocument;
    const items = pageResources(document, 0);
    let firstPageBytes = 0;
    for (const item of items) {
      const data = read('resources/' + document.resources[item].sha256);
      if ((await sha256(data)) !== document.resources[item].sha256) throw new Error('hash');
      firstPageBytes += data.length;
    }
    const totalMs = ms(start);
    const grown = memory.buffer.byteLength - before;
    (glue.s7ZipClose as unknown as () => void)();
    return { readMs, openMs, totalMs, entries: entries.length, firstPageBytes, wasmMemoryGrowth: grown };
  },

  /** rc-zip in the Studio module, fed the whole file (its state machine asks for reads by offset). */
  async openRcZip() {
    const { glue, memory } = await wasm('rczip');
    const before = memory.buffer.byteLength;
    const bytes = new Uint8Array(await input().arrayBuffer());
    const start = performance.now();
    const result = JSON.parse((glue.s7RcOpen as unknown as (b: Uint8Array) => string)(bytes));
    return {
      openMs: ms(start),
      reads: result.reads,
      readBytes: result.readBytes,
      entries: result.entries.length,
      wasmMemoryGrowth: memory.buffer.byteLength - before,
    };
  },

  /** The reference reader compiled into the Studio module, reading the whole package (every resource). */
  async openReference() {
    const { glue, memory } = await wasm('ref');
    const before = memory.buffer.byteLength;
    const start = performance.now();
    const bytes = new Uint8Array(await input().arrayBuffer());
    const readMs = ms(start);
    const result = JSON.parse((glue.s7RefRead as unknown as (b: Uint8Array) => string)(bytes));
    return { readMs, totalMs: ms(start), result, wasmMemoryGrowth: memory.buffer.byteLength - before };
  },

  /** fflate's unzipSync over the whole file: its high-level reader, which inflates or copies every entry. */
  async openFflateUnzip() {
    const start = performance.now();
    const bytes = new Uint8Array(await input().arrayBuffer());
    const readMs = ms(start);
    const files = fflate.unzipSync(bytes);
    const unzipMs = ms(start);
    const document = JSON.parse(new TextDecoder().decode(files['document.json'])) as StudioDocument;
    for (const item of pageResources(document, 0)) {
      const resource = document.resources[item];
      const data = files['resources/' + resource.sha256];
      if (crc32(data) === -1 || (await sha256(data)) !== resource.sha256) throw new Error('hash');
    }
    return { readMs, unzipMs, totalMs: ms(start), entries: Object.keys(files).length };
  },

  /** Time to first page from a Drive-like media endpoint, with the size known from the file's metadata. */
  async openHttp(url: string, size: number, token: string, options: JsonOptions, cache: RequestCache = 'no-store') {
    const validate = await validator();
    const source = new HttpRangeSource(url, size, token, {}, cache);
    const start = performance.now();
    const result = await firstPage(source, withInflater(options), validate);
    return {
      ...result,
      totalMs: ms(start),
      log: source.log.map((r) => ({ ...r, start: r.start - start, end: r.end - start })),
    };
  },

  /** Cold Drive open: metadata (size, headRevisionId) first, as the editor's inspect does, then the lazy open. */
  async openHttpCold(
    base: string,
    id: string,
    token: string,
    options: JsonOptions,
    pinRevision: boolean,
    cache: RequestCache = 'no-store',
  ) {
    const validate = await validator();
    const start = performance.now();
    const response = await fetch(`${base}/drive/v3/files/${id}?fields=id,name,size,version,headRevisionId`, {
      headers: { Authorization: 'Bearer ' + token },
      cache,
      credentials: 'omit',
    });
    const meta = await response.json();
    const metadataMs = ms(start);
    const url = pinRevision
      ? `${base}/drive/v3/files/${id}/revisions/${meta.headRevisionId}?alt=media`
      : `${base}/drive/v3/files/${id}?alt=media`;
    const source = new HttpRangeSource(url, Number(meta.size), token, {}, cache);
    const result = await firstPage(source, withInflater(options), validate);
    return {
      ...result,
      metadataMs,
      totalMs: ms(start),
      log: source.log.map((r) => ({ ...r, start: r.start - start, end: r.end - start })),
    };
  },

  /** The whole file downloaded with one GET, then read in memory: what Studio does with a Drive file today. */
  async openHttpWhole(url: string, token: string) {
    const validate = await validator();
    const start = performance.now();
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store',
      credentials: 'omit',
    });
    const bytes = new Uint8Array(await response.arrayBuffer());
    const downloadMs = ms(start);
    const result = await firstPage(new BytesSource(bytes), { localHeaders: 'open' }, validate);
    return { downloadMs, bytes: bytes.length, ...result, totalMs: ms(start) };
  },

  /**
   * A save after an edit. `blob`: the TypeScript writer, unchanged resources as slices of the opened File with the CRC
   * from its central directory; `blob-crc`: the same, computing every CRC (resources whose CRC is not known);
   * `fflate-sync`: zipSync of every entry read into memory; `fflate-stream`: fflate's Zip with ZipPassThrough,
   * reading each resource and writing chunks as they come; `zip-crate`: the Studio module's zip crate,
   * raw_copy_file. Every variant then writes the result to the origin private file system with createWritable.
   */
  async save(
    mode: 'blob' | 'blob-crc' | 'fflate-sync' | 'fflate-stream' | 'zip-crate',
    target: 'opfs' | 'none' = 'opfs',
  ) {
    const file = input();
    const reader = await PackageReader.open(new BlobSource(file), { localHeaders: 'open' });
    await reader.checkMimetype();
    const { document } = await reader.readDocument();
    document.title = `Edited at ${new Date().toISOString()}`;
    const json = new TextEncoder().encode(JSON.stringify(document, null, 2));
    const meta = new TextEncoder().encode(
      JSON.stringify({
        generator: { name: 'spike', version: '0' },
        schemaVersion: 6,
        createdAt: document.createdAt,
        modifiedAt: document.modifiedAt,
      }),
    );
    // P19: resources in the order of their hashes (the TypeScript writer sorts them itself).
    const resources = document.resources
      .map((resource) => reader.find('resource', resource.sha256)!)
      .sort((a, b) => (a.hash! < b.hash! ? -1 : 1));
    const thumbnailEntry = reader.find('thumbnail');
    const thumbnail = thumbnailEntry ? await reader.readEntry(thumbnailEntry) : undefined;
    let memory: WebAssembly.Memory | undefined;
    let memoryBefore = 0;
    // The handle first: the first getDirectory() of a fresh profile sets up its storage (about 240 ms in Chromium).
    const handle = target === 'opfs' ? await opfsHandle(`saved-${mode}.mbs`) : undefined;
    const start = performance.now();
    let output: Blob;
    if (mode === 'blob' || mode === 'blob-crc') {
      const inputs: ResourceInput[] = resources.map((entry) => ({
        sha256: entry.hash!,
        data: file.slice(entry.dataStart!, entry.dataStart! + entry.compressed),
        crc: mode === 'blob' ? entry.crc : undefined,
      }));
      output = (await writePackage({ document: json, meta, thumbnail, resources: inputs, deflate: 'native' })).blob;
    } else if (mode === 'fflate-sync') {
      const files: fflate.Zippable = {
        mimetype: [new TextEncoder().encode('application/vnd.makersbrain.studio+zip'), { level: 0 }],
        'document.json': [json, { level: 6 }],
        'meta.json': [meta, { level: 6 }],
      };
      if (thumbnail) files['thumbnail.png'] = [thumbnail, { level: 0 }];
      for (const entry of resources)
        files['resources/' + entry.hash] = [
          new Uint8Array(await file.slice(entry.dataStart!, entry.dataStart! + entry.compressed).arrayBuffer()),
          { level: 0 },
        ];
      output = new Blob([fflate.zipSync(files) as Uint8Array<ArrayBuffer>]);
    } else if (mode === 'fflate-stream') {
      const chunks: Uint8Array[] = [];
      const zip = new fflate.Zip((error, chunk) => {
        if (error) throw error;
        chunks.push(chunk);
      });
      const add = (name: string, data: Uint8Array, deflate: boolean) => {
        const entry = deflate ? new fflate.ZipDeflate(name, { level: 6 }) : new fflate.ZipPassThrough(name);
        zip.add(entry);
        entry.push(data, true);
      };
      add('mimetype', new TextEncoder().encode('application/vnd.makersbrain.studio+zip'), false);
      add('document.json', json, true);
      add('meta.json', meta, true);
      if (thumbnail) add('thumbnail.png', thumbnail, false);
      for (const entry of resources) {
        const pass = new fflate.ZipPassThrough('resources/' + entry.hash);
        zip.add(pass);
        const part = 4 * 1024 * 1024;
        for (let at = 0; at < entry.compressed; at += part) {
          const end = Math.min(entry.compressed, at + part);
          pass.push(
            new Uint8Array(await file.slice(entry.dataStart! + at, entry.dataStart! + end).arrayBuffer()),
            end === entry.compressed,
          );
        }
      }
      zip.end();
      output = new Blob(chunks as Uint8Array<ArrayBuffer>[]);
    } else {
      const module = await wasm('zip');
      memory = module.memory;
      memoryBefore = memory.buffer.byteLength;
      const bytes = new Uint8Array(await file.arrayBuffer());
      (module.glue.s7ZipOpen as unknown as (b: Uint8Array) => string)(bytes);
      const rewritten = (module.glue.s7ZipRewrite as unknown as (d: Uint8Array) => Uint8Array)(json);
      (module.glue.s7ZipClose as unknown as () => void)();
      output = new Blob([rewritten as Uint8Array<ArrayBuffer>]);
    }
    const buildMs = ms(start);
    let writeMs = 0;
    if (handle) {
      const writeStart = performance.now();
      const writable = await handle.createWritable();
      await writable.write(output);
      await writable.close();
      writeMs = ms(writeStart);
    }
    return {
      mode,
      buildMs,
      writeMs,
      totalMs: ms(start),
      bytes: output.size,
      wasmMemoryGrowth: memory ? memory.buffer.byteLength - memoryBefore : undefined,
    };
  },

  /** Reads back a saved package from the origin private file system with the reader (every resource). */
  async verifySaved(mode: string) {
    const blob = await (await opfsHandle(`saved-${mode}.mbs`)).getFile();
    const reader = await PackageReader.open(new BlobSource(blob), { localHeaders: 'open' });
    await reader.checkMimetype();
    const { document } = await reader.readDocument(await validator());
    for (let item = 0; item < document.resources.length; item++) await reader.readResource(item);
    return {
      ok: true,
      bytes: blob.size,
      notices: (await reader.notices(new Set(document.resources.map((r) => r.sha256)))).map((n) => n.code),
    };
  },

  /**
   * A File from a handle after the file is written again: is the old File still readable while the writable is open,
   * and after close()? (The lazy reader keeps reading the File it opened.)
   */
  async staleFile() {
    const handle = await opfsHandle('stale.mbs');
    let writable = await handle.createWritable();
    await writable.write(input());
    await writable.close();
    const old = await handle.getFile();
    const probe = async () => {
      try {
        await old.slice(old.size - 22, old.size).arrayBuffer();
        return 'readable';
      } catch (error) {
        return `${(error as Error).name}`;
      }
    };
    writable = await handle.createWritable();
    await writable.write(new Blob([new Uint8Array(1024)]));
    const duringWrite = await probe();
    await writable.close();
    const afterClose = await probe();
    return { duringWrite, afterClose };
  },

  /** Autosave as plan 5.1 describes it: the structure only, into IndexedDB, and each new resource once as a Blob. */
  async autosave(runs = 7) {
    const file = input();
    const reader = await PackageReader.open(new BlobSource(file), { localHeaders: 'open' });
    await reader.checkMimetype();
    const { document, bytes } = await reader.readDocument();
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('s7-autosave', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('autosaves');
        request.result.createObjectStore('blobs');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error(`indexedDB.open: ${request.error}`));
    });
    const put = (store: string, key: string, value: unknown) =>
      new Promise<number>((resolve, reject) => {
        const start = performance.now();
        const transaction = database.transaction(store, 'readwrite');
        transaction.objectStore(store).put(value, key);
        transaction.oncomplete = () => resolve(ms(start));
        transaction.onerror = () => reject(new Error(`IndexedDB put into ${store}: ${transaction.error}`));
        transaction.onabort = () => reject(new Error(`IndexedDB put into ${store} aborted: ${transaction.error}`));
      });
    const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    const structure: number[] = [];
    const text: number[] = [];
    for (let i = 0; i < runs; i++) {
      document.modifiedAt = new Date(Date.UTC(2026, 11, 26, 12, 0, i)).toISOString();
      structure.push(await put('autosaves', 'object', { document, savedAt: Date.now() }));
      text.push(await put('autosaves', 'text', new TextDecoder().decode(bytes)));
    }
    // One new 4 MB image, once.
    const photo = reader.find(
      'resource',
      document.resources[pageResources(document, 0).find((i) => document.resources[i].mediaType === 'image/jpeg')!]
        .sha256,
    )!;
    const newBlob = await put(
      'blobs',
      'new',
      file.slice(photo.dataStart!, photo.dataStart! + photo.compressed, 'image/jpeg'),
    );
    // All resources as Blobs sliced from the opened File: the background copy after an open.
    const allStart = performance.now();
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('blobs', 'readwrite');
      for (const resource of document.resources) {
        const entry = reader.find('resource', resource.sha256)!;
        transaction
          .objectStore('blobs')
          .put(file.slice(entry.dataStart!, entry.dataStart! + entry.compressed, resource.mediaType), resource.sha256);
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(new Error(`IndexedDB blobs: ${transaction.error}`));
      transaction.onabort = () => reject(new Error(`IndexedDB blobs aborted: ${transaction.error}`));
    });
    const allBlobsMs = ms(allStart);
    // Today's autosave: the whole document with every resource as base64 (flat file).
    const flat = structuredClone(document) as StudioDocument & { resources: { dataBase64?: string }[] };
    for (const resource of flat.resources) {
      const entry = reader.find('resource', resource.sha256)!;
      const data = new Uint8Array(
        await file.slice(entry.dataStart!, entry.dataStart! + entry.compressed).arrayBuffer(),
      );
      let binary = '';
      for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
      resource.dataBase64 = btoa(binary);
    }
    const flatPut = await put('autosaves', 'flat', { document: flat, savedAt: Date.now() });
    database.close();
    return {
      documentJsonBytes: bytes.length,
      structureMs: median(structure),
      structureRuns: structure,
      textMs: median(text),
      newBlob4MBMs: newBlob,
      newBlobBytes: photo.compressed,
      allBlobsMs,
      allBlobsBytes: document.resources.reduce((sum, r) => sum + r.byteLength, 0),
      todayFlatMs: flatPut,
    };
  },

  /**
   * A save to Drive: the package written from the opened File (unchanged resources sliced from it), then sent with a
   * resumable upload, in one PUT (`chunk` 0) or in chunks of `chunk` bytes, each with Content-Range.
   */
  async uploadResumable(base: string, token: string, chunk: number) {
    const file = input();
    const start = performance.now();
    const session = await fetch(`${base}/upload/drive/v3/files?uploadType=resumable`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/vnd.makersbrain.studio+zip',
        'X-Upload-Content-Length': String(file.size),
      },
      body: JSON.stringify({ name: 'spike.mbs' }),
      credentials: 'omit',
    });
    const location = session.headers.get('location');
    if (!location) return { error: `no Location header readable (status ${session.status})` };
    const sessionMs = ms(start);
    const size = chunk > 0 ? chunk : file.size;
    let requests = 0;
    for (let at = 0; at < file.size; at += size) {
      const end = Math.min(file.size, at + size);
      const response = await fetch(location, {
        method: 'PUT',
        headers: { Authorization: 'Bearer ' + token, 'Content-Range': `bytes ${at}-${end - 1}/${file.size}` },
        body: file.slice(at, end),
        credentials: 'omit',
      });
      requests++;
      if (response.status !== (end === file.size ? 200 : 308)) return { error: `status ${response.status} at ${at}` };
    }
    return { chunk, requests, sessionMs, totalMs: ms(start), bytes: file.size };
  },

  /**
   * The Studio module's resource store fed from the package: each resource read and checked by the reader, then
   * `putResource` (which hashes the bytes again, E2-35), for page 1's resources and then all of them.
   */
  async putResources() {
    const { glue, memory } = await wasm('base');
    const put = glue.putResource as unknown as (sha256: string, mediaType: string, bytes: Uint8Array) => void;
    const retain = glue.retainResources as unknown as (keep: string) => void;
    const reader = await PackageReader.open(new BlobSource(input()), { localHeaders: 'open' });
    await reader.checkMimetype();
    const { document } = await reader.readDocument();
    const before = memory.buffer.byteLength;
    const timed = async (items: number[]) => {
      let readMs = 0;
      let putMs = 0;
      let bytes = 0;
      for (const item of items) {
        let start = performance.now();
        const data = await reader.readResource(item);
        readMs += ms(start);
        start = performance.now();
        put(document.resources[item].sha256, document.resources[item].mediaType, data);
        putMs += ms(start);
        bytes += data.length;
      }
      return { resources: items.length, bytes, readMs, putMs };
    };
    const page1 = await timed(pageResources(document, 0));
    retain('[]');
    const all = await timed(document.resources.map((_, i) => i));
    const grown = memory.buffer.byteLength - before;
    retain('[]');
    return { page1, all, wasmMemoryGrowth: grown };
  },

  async crcSpeed() {
    const data = new Uint8Array(await input().slice(0, 50_000_000).arrayBuffer());
    crc32(data.subarray(0, 1_000_000));
    let start = performance.now();
    crc32(data);
    const crcMs = ms(start);
    start = performance.now();
    await crypto.subtle.digest('SHA-256', data);
    const shaMs = ms(start);
    return { bytes: data.length, crcMs, shaMs };
  },
};

(window as unknown as { s7: typeof api }).s7 = api;
document.title = 'ready';
