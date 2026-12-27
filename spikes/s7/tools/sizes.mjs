// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Added bytes of each way to read and write the package: esbuild bundles (minified, ES2022, ESM, as the PWA's
 * target) of the spike's TypeScript reader and writer and of fflate's APIs, and the Studio module built with each Rust
 * zip reader (tools/build-wasm.sh). Raw, gzip -9 and brotli quality 11, window 24 (Node's zlib, the same libraries as
 * the gzip and brotli tools S3 used). One JSON line per artefact.
 *
 *   node tools/sizes.mjs
 */
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const measure = (bytes) => ({
  raw: bytes.length,
  gzip: gzipSync(bytes, { level: 9 }).length,
  brotli: brotliCompressSync(bytes, {
    params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24 },
  }).length,
});

const bundles = {
  'ts-reader (DecompressionStream)': `export { PackageReader, pageResources } from './src/package-reader.ts'; export { BlobSource, HttpRangeSource } from './src/source.ts';`,
  'ts-reader + fflate Inflate': `export { PackageReader, pageResources } from './src/package-reader.ts'; export { BlobSource, HttpRangeSource } from './src/source.ts'; export { inflateFflate } from './src/inflate-fflate.ts';`,
  'ts-writer (CompressionStream)': `export { writePackage } from './src/package-writer.ts';`,
  'ts-reader + ts-writer (native streams)': `export { PackageReader, pageResources } from './src/package-reader.ts'; export { BlobSource, HttpRangeSource } from './src/source.ts'; export { writePackage } from './src/package-writer.ts';`,
  'fflate Inflate only': `export { Inflate } from 'fflate';`,
  'fflate deflateSync only': `export { deflateSync } from 'fflate';`,
  'fflate unzipSync + zipSync': `export { unzipSync, zipSync } from 'fflate';`,
  'fflate Unzip + UnzipInflate + Zip + ZipPassThrough + ZipDeflate': `export { Unzip, UnzipInflate, Zip, ZipPassThrough, ZipDeflate } from 'fflate';`,
  'fflate (whole module)': `export * from 'fflate';`,
};
for (const [name, contents] of Object.entries(bundles)) {
  const result = await build({
    stdin: { contents, resolveDir: root, loader: 'ts', sourcefile: 'entry.ts' },
    bundle: true,
    minify: true,
    format: 'esm',
    target: 'es2022',
    write: false,
    logLevel: 'silent',
  });
  console.log(JSON.stringify({ kind: 'js', name, ...measure(result.outputFiles[0].contents) }));
}

const base = measure(readFileSync(resolve(root, 'out/wasm/base/s7_wasm_base_bg.wasm')));
console.log(JSON.stringify({ kind: 'wasm', name: 'Studio module (base, unchanged)', ...base }));
for (const [variant, name] of [
  ['ref', 'Studio module + the reference reader (flate2, crc32fast, already linked)'],
  ['zip', 'Studio module + zip 9.10 (deflate-flate2)'],
  ['rczip', 'Studio module + rc-zip 5.4 (deflate)'],
]) {
  const size = measure(readFileSync(resolve(root, `out/wasm/${variant}/s7_wasm_${variant}_bg.wasm`)));
  console.log(
    JSON.stringify({
      kind: 'wasm',
      name,
      ...size,
      added: { raw: size.raw - base.raw, gzip: size.gzip - base.gzip, brotli: size.brotli - base.brotli },
    }),
  );
}
