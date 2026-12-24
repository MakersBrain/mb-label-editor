// SPDX-License-Identifier: AGPL-3.0-or-later
// Times each step of validate on the 200-page document inside a raw wasm32 build (no wasm-bindgen).
//   node probe.mjs <probe.wasm> <document.json> [iterations]
import { readFileSync } from 'node:fs';
const [wasmPath, docPath, itText = '40'] = process.argv.slice(2);
const iterations = Number(itText);
const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), {});
const x = instance.exports;
const bytes = readFileSync(docPath);
const ptr = x.alloc(bytes.length) >>> 0;
new Uint8Array(x.memory.buffer).set(bytes, ptr);
const stats = (v) => {
  const s = [...v].sort((a, b) => a - b);
  return { median: +s[s.length >> 1].toFixed(2), p95: +s[Math.ceil(0.95 * s.length) - 1].toFixed(2) };
};
const out = {};
for (const name of ['value', 'ijson', 'typed', 'checked', 'full']) {
  const r = x[name](ptr, bytes.length);
  if (!r) throw new Error(`${name} refused the document`);
  const times = [];
  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    x[name](ptr, bytes.length);
    times.push(performance.now() - t0);
  }
  out[name] = stats(times);
}
// JSON.parse of the same text, for scale.
const text = bytes.toString('utf8');
const jp = [];
for (let i = 0; i < iterations; i++) {
  const t0 = performance.now();
  JSON.parse(text);
  jp.push(performance.now() - t0);
}
out.jsonParse = stats(jp);
console.log(JSON.stringify(out));
