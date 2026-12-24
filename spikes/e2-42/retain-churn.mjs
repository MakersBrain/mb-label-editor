// SPDX-License-Identifier: AGPL-3.0-or-later
// E2-42: memory under document churn with a keep-list. Each step closes the open document (retainResources('[]'),
// sent before any put of the next, as D3 rules) and opens a new one of 50,000,000 bytes. Needs a Studio build with
// one allocation per put and retainResources (tools/retain-variant.patch, built by tools/build-variant-a.sh).
//   node retain-churn.mjs <pkg/web dir>
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const dir = process.argv[2];
const wasmBytes = readFileSync(`${dir}/mb_studio_wasm_bg.wasm`);
/** 20 sizes summing to `total`, from a linear congruential sequence of seed `seed` (42 is the record's mixed set). */
function mixedSizes(count, total, seed) {
  const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const weights = Array.from({ length: count }, () => 0.2 + next() * 2);
  const sum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((weight) => Math.floor((weight / sum) * total));
  sizes[0] += total - sizes.reduce((a, b) => a + b, 0);
  return sizes;
}
const bytesFor = (size, seed, index) => {
  const bytes = new Uint8Array(size);
  let x = (seed * 1000 + index + 1) >>> 0;
  const words = new Uint32Array(bytes.buffer, 0, size >> 2);
  for (let i = 0; i < words.length; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    words[i] = x;
  }
  return bytes;
};
const orders = [
  (sizes) => sizes,
  (sizes) => [...sizes].reverse(),
  (sizes) => [...sizes].sort((a, b) => a - b),
  (sizes) => [...sizes].sort((a, b) => b - a),
];
// Twenty documents of 20 images, each its own sizes and order: what a session of many documents puts.
const images = Array.from({ length: 20 }, (_, step) => orders[step % 4](mixedSizes(20, 50_000_000, 42 + step)));
// The same with every fifth document one image of 50,000,000 bytes.
const withLarge = images.map((sizes, step) => (step % 5 === 4 ? [50_000_000] : sizes));
let n = 0;
for (const [name, documents] of [
  ['20 documents of 20 images', images],
  ['the same, every fifth one image of 50 MB', withLarge],
]) {
  const glue = await import(pathToFileURL(`${dir}/mb_studio_wasm.js`).href + `?i=${n++}`);
  const wasm = glue.initSync({ module: wasmBytes });
  glue.buildInfo();
  const base = wasm.memory.buffer.byteLength;
  const growth = [];
  documents.forEach((sizes, step) => {
    glue.retainResources('[]');
    sizes.forEach((size, index) => {
      const bytes = bytesFor(size, step + 1, index);
      glue.putResource(createHash('sha256').update(bytes).digest('hex'), 'image/png', bytes);
    });
    growth.push(wasm.memory.buffer.byteLength - base);
  });
  const first = growth[0];
  console.log(
    JSON.stringify({
      name,
      first,
      last: growth.at(-1),
      max: Math.max(...growth),
      maxOverFirst: `${((Math.max(...growth) / first - 1) * 100).toFixed(1)}%`,
      maxOverHeld: +(Math.max(...growth) / 50_000_000).toFixed(3),
      growth,
    }),
  );
}
