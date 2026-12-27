// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Peak memory of a save after an edit, per writer, in Node (the browsers do not report a page's peak memory without
 * cross-origin isolation). Each mode runs in its own process: open out/package-20p.mbs as a file-backed Blob
 * (fs.openAsBlob), read the document, write a new package with every resource unchanged, stream it to
 * out/node-saved-<mode>.mbs. Reports the rise of the peak resident set (VmHWM in /proc/self/status) over the process
 * after loading its modules, and the time.
 *
 *   node tools/node-memory.mjs
 */
import { spawnSync } from 'node:child_process';
import { createWriteStream, openAsBlob, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGE = resolve(root, 'out/package-20p.mbs');
const MODES = ['whole-read', 'blob', 'blob-crc', 'fflate-sync', 'fflate-stream', 'zip-crate'];
const hwm = () => Number(/VmHWM:\s+(\d+) kB/.exec(readFileSync('/proc/self/status', 'utf8'))[1]) * 1024;

if (process.argv[2] !== 'child') {
  for (const mode of MODES) {
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'child', mode], { encoding: 'utf8' });
    process.stdout.write(child.stdout || JSON.stringify({ mode, error: child.stderr.slice(0, 400) }) + '\n');
  }
} else {
  const mode = process.argv[3];
  const fflate = await import('fflate');
  const { PackageReader } = await import('../src/package-reader.ts');
  const { writePackage } = await import('../src/package-writer.ts');
  const { BlobSource } = await import('../src/source.ts');
  const glue = await import(resolve(root, 'out/wasm/zip/s7_wasm_zip.js'));
  glue.initSync({ module: readFileSync(resolve(root, 'out/wasm/zip/s7_wasm_zip_bg.wasm')) });
  const out = resolve(root, `out/node-saved-${mode}.mbs`);
  const base = hwm();
  const start = performance.now();
  let bytes = 0;
  if (mode === 'whole-read') bytes = (await readFile(PACKAGE)).length;
  else {
    const file = await openAsBlob(PACKAGE);
    const reader = await PackageReader.open(new BlobSource(file), { localHeaders: 'open' });
    await reader.checkMimetype();
    const { document } = await reader.readDocument();
    // The edit: a new title (meta.json does not carry it, so the zip crate's rewrite can copy meta.json unchanged).
    document.title = 'Edited';
    const json = new TextEncoder().encode(JSON.stringify(document, null, 2));
    const meta = new TextEncoder().encode(
      JSON.stringify({
        generator: { name: 'MakersBrain Studio spike S7', version: '0.0.0' },
        schemaVersion: 6,
        createdAt: document.createdAt,
        modifiedAt: document.modifiedAt,
      }),
    );
    // P19: resources in the order of their hashes.
    const entries = document.resources
      .map((r) => reader.find('resource', r.sha256))
      .sort((a, b) => (a.hash < b.hash ? -1 : 1));
    const thumbnailEntry = reader.find('thumbnail');
    const thumbnail = thumbnailEntry ? await reader.readEntry(thumbnailEntry) : undefined;
    const slice = (entry) => file.slice(entry.dataStart, entry.dataStart + entry.compressed);
    let blob;
    if (mode === 'blob' || mode === 'blob-crc') {
      const resources = entries.map((entry) => ({
        sha256: entry.hash,
        data: slice(entry),
        crc: mode === 'blob' ? entry.crc : undefined,
      }));
      blob = (await writePackage({ document: json, meta, thumbnail, resources, deflate: 'native' })).blob;
    } else if (mode === 'fflate-sync') {
      const files = {
        mimetype: [new TextEncoder().encode('application/vnd.makersbrain.studio+zip'), { level: 0 }],
        'document.json': [json, { level: 6 }],
        'meta.json': [meta, { level: 6 }],
      };
      if (thumbnail) files['thumbnail.png'] = [thumbnail, { level: 0 }];
      for (const entry of entries)
        files['resources/' + entry.hash] = [new Uint8Array(await slice(entry).arrayBuffer()), { level: 0 }];
      blob = new Blob([fflate.zipSync(files)]);
    } else if (mode === 'fflate-stream') {
      // Streams each chunk straight to the file as fflate produces it.
      const stream = createWriteStream(out);
      const zip = new fflate.Zip((error, chunk) => {
        if (error) throw error;
        bytes += chunk.length;
        stream.write(chunk);
      });
      const add = (name, data, deflate) => {
        const entry = deflate ? new fflate.ZipDeflate(name, { level: 6 }) : new fflate.ZipPassThrough(name);
        zip.add(entry);
        entry.push(data, true);
      };
      add('mimetype', new TextEncoder().encode('application/vnd.makersbrain.studio+zip'), false);
      add('document.json', json, true);
      add('meta.json', meta, true);
      if (thumbnail) add('thumbnail.png', thumbnail, false);
      for (const entry of entries) {
        const pass = new fflate.ZipPassThrough('resources/' + entry.hash);
        zip.add(pass);
        for await (const chunk of slice(entry).stream()) {
          pass.push(chunk, false);
          if (stream.writableNeedDrain) await new Promise((r) => stream.once('drain', r));
        }
        pass.push(new Uint8Array(0), true);
      }
      zip.end();
      await new Promise((r) => stream.end(r));
    } else if (mode === 'zip-crate') {
      glue.s7ZipOpen(new Uint8Array(await file.arrayBuffer()));
      const rewritten = glue.s7ZipRewrite(json);
      glue.s7ZipClose();
      blob = new Blob([rewritten]);
    }
    if (blob) {
      bytes = blob.size;
      await pipeline(Readable.fromWeb(blob.stream()), createWriteStream(out));
    }
  }
  console.log(
    JSON.stringify({
      mode,
      runtime: `node ${process.versions.node}`,
      ms: +(performance.now() - start).toFixed(1),
      bytes,
      peakRiseBytes: hwm() - base,
      baseHwmBytes: base,
    }),
  );
}
