// SPDX-License-Identifier: AGPL-3.0-or-later
// E2-42 re-review: E2-47 feasibility. Usage: node retain-node.mjs <pkg/web dir>
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
const dir = process.argv[2];
const wasmBytes = readFileSync(`${dir}/mb_studio_wasm_bg.wasm`);
function mixedSizes(count, total) {
  let seed = 42;
  const next = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const w = Array.from({ length: count }, () => 0.2 + next() * 2);
  const sum = w.reduce((a, b) => a + b, 0);
  const s = w.map((x) => Math.floor((x / sum) * total));
  s[0] += total - s.reduce((a, b) => a + b, 0);
  return s;
}
const mixed = mixedSizes(20, 50_000_000);
const asc = [...mixed].sort((a, b) => a - b), desc = [...mixed].sort((a, b) => b - a);
const bytesFor = (size, seed, index) => {
  const bytes = new Uint8Array(size);
  let x = (seed * 1000 + index + 1) >>> 0;
  const words = new Uint32Array(bytes.buffer, 0, size >> 2);
  for (let i = 0; i < words.length; i++) { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; words[i] = x; }
  return bytes;
};
const cases = [
  ['mixed -> reversed', mixed, [...mixed].reverse()],
  ['descending -> ascending', desc, asc],
  ['ascending -> descending', asc, desc],
  ['ascending -> one 50 MB', asc, [50_000_000]],
  ['one 50 MB -> mixed', [50_000_000], mixed],
];
let n = 0;
for (const order of ['retain-before-second', 'retain-after-second']) {
  for (const [name, first, second] of cases) {
    const glue = await import(pathToFileURL(`${dir}/mb_studio_wasm.js`).href + `?i=${n++}`);
    const wasm = glue.initSync({ module: wasmBytes });
    glue.buildInfo();
    const base = wasm.memory.buffer.byteLength;
    const put = (sizes, seed) => sizes.map((size, i) => {
      const b = bytesFor(size, seed, i);
      const h = createHash('sha256').update(b).digest('hex');
      glue.putResource(h, 'image/png', b);
      return h;
    });
    put(first, 1);
    const firstGrowth = wasm.memory.buffer.byteLength - base;
    let keep2;
    if (order === 'retain-before-second') { glue.retainResources('[]'); keep2 = put(second, 2); }
    else { keep2 = put(second, 2); glue.retainResources(JSON.stringify(keep2)); }
    const total = wasm.memory.buffer.byteLength - base;
    console.log(JSON.stringify({ order, name, firstGrowth, total, overFirst: +((total / firstGrowth - 1) * 100).toFixed(1) + '%' }));
  }
}
