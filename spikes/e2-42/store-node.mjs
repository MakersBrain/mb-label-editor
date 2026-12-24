// SPDX-License-Identifier: AGPL-3.0-or-later
// E2-42 review: store growth in Node with the same web glue and module. Usage: node store-node.mjs <pkg/web dir> [label]
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const dir = process.argv[2];
const label = process.argv[3] ?? '';
const wasmBytes = readFileSync(`${dir}/mb_studio_wasm_bg.wasm`);
function mixedSizes(count, total) {
  let seed = 42;
  const next = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const weights = Array.from({ length: count }, () => 0.2 + next() * 2);
  const sum = weights.reduce((a, b) => a + b, 0);
  const sizes = weights.map((w) => Math.floor((w / sum) * total));
  sizes[0] += total - sizes.reduce((a, b) => a + b, 0);
  return sizes;
}
const SC = {
  equal: [Array(20).fill(2_500_000)],
  mixed: [mixedSizes(20, 50_000_000)],
  ascending: [mixedSizes(20, 50_000_000).sort((a, b) => a - b)],
  descending: [mixedSizes(20, 50_000_000).sort((a, b) => b - a)],
  single: [[50_000_000]],
  twoDocuments: [mixedSizes(20, 50_000_000), mixedSizes(20, 50_000_000).reverse(), 'repeat-first'],
};
const bytesFor = (size, seed, index) => {
  const bytes = new Uint8Array(size);
  let x = (seed * 1000 + index + 1) >>> 0;
  const words = new Uint32Array(bytes.buffer, 0, size >> 2);
  for (let i = 0; i < words.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; words[i] = x; }
  return bytes;
};
let n = 0;
for (const [name, plan] of Object.entries(SC)) {
  const glue = await import(pathToFileURL(`${dir}/mb_studio_wasm.js`).href + `?i=${n++}`);
  const wasm = glue.initSync({ module: wasmBytes });
  // A warm-up call, as the worker makes before any put.
  try { glue.buildInfo(); } catch {}
  const before = wasm.memory.buffer.byteLength;
  const docs = [];
  let seedBase = 1;
  const steps = [];
  for (const step of plan) {
    const sizes = step === 'repeat-first' ? docs[0] : step;
    const seed = step === 'repeat-first' ? 1 : seedBase;
    if (step !== 'repeat-first') docs.push(step);
    sizes.forEach((size, index) => {
      const bytes = bytesFor(size, seed, index);
      glue.putResource(createHash('sha256').update(bytes).digest('hex'), 'image/png', bytes);
    });
    steps.push(wasm.memory.buffer.byteLength - before);
    seedBase++;
  }
  console.log(JSON.stringify({ label, name, before, growth: steps, ratio: steps.map((g, i) => +(g / ((i + 1 === 3 ? 2 : i + 1) * 50_000_000)).toFixed(3)) }));
}
