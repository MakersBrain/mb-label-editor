// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Reads the VALID and INVALID tables of mb-studio-sdk's crates/mb-studio-render/tests/package_contract.rs (the
 * reference reader's expected results) into JSON, so the spike's TypeScript reader can be held to the same results:
 *   node tools/contract-table.mjs > out/contract-table.json
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const sdk = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../mb-studio-sdk');
const source = readFileSync(resolve(sdk, 'crates/mb-studio-render/tests/package_contract.rs'), 'utf8');
const table = (name) => {
  const start = source.indexOf(`const ${name}:`);
  const body = source.slice(source.indexOf('= &[', start) + 4, source.indexOf('\n];', start));
  return body;
};
const item = (text) => (text.trim() === 'None' ? null : Number(/Some\((\d+)\)/.exec(text)[1]));
const invalid = [
  ...table('INVALID').matchAll(/\(\s*"([^"]+\.mbs)",\s*"(P\d+)",\s*"([a-z0-9_.]+)",\s*(None|Some\(\d+\)),?\s*\)/g),
].map((m) => ({ file: m[1], rule: m[2], code: m[3], item: item(m[4]) }));
const valid = [];
const validBody = table('VALID');
for (const m of validBody.matchAll(/\(\s*"([^"]+\.mbs)",\s*&\[([^\]]*)\],\s*&\[((?:[^[\]]|\[[^\]]*\])*)\],?\s*\)/g)) {
  const notices = [...m[3].matchAll(/\("([a-z0-9_.]+)",\s*(None|Some\(\d+\))\)/g)].map((n) => ({
    code: n[1],
    item: item(n[2]),
  }));
  valid.push({ file: m[1], rules: [...m[2].matchAll(/"(P\d+)"/g)].map((r) => r[1]), notices });
}
console.log(JSON.stringify({ valid, invalid }, null, 2));
