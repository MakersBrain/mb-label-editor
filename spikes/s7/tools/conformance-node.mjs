// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Runs the spike's TypeScript reader over mb-studio-sdk's fixtures/package/ in Node and compares each outcome with the
 * reference reader's tables (out/contract-table.json, from tools/contract-table.mjs). The v6 validation is the Studio
 * module's `validate` (out/wasm/base, from tools/build-wasm.sh). One JSON line per inflater and header mode, then the
 * failures.
 *   node tools/conformance-node.mjs
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRow } from '../src/conformance.ts';
import { inflateFflate } from '../src/inflate-fflate.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = resolve(root, '../../../mb-studio-sdk/fixtures/package');
const table = JSON.parse(readFileSync(resolve(root, 'out/contract-table.json'), 'utf8'));
const glue = await import(resolve(root, 'out/wasm/base/s7_wasm_base.js'));
glue.initSync({ module: readFileSync(resolve(root, 'out/wasm/base/s7_wasm_base_bg.wasm')) });
const validate = (bytes) => JSON.parse(glue.validate(bytes, '{"container":"package"}')).valid === true;
const rows = [
  ...table.valid.map((row) => ({ ...row, dir: 'valid' })),
  ...table.invalid.map((row) => ({ ...row, dir: 'invalid' })),
];
for (const inflate of ['native', 'fflate'])
  for (const localHeaders of ['open', 'on-read']) {
    const results = [];
    for (const row of rows) {
      const blob = new Blob([readFileSync(resolve(fixtures, row.dir, row.file))]);
      results.push(
        await checkRow(row, blob, { inflate: inflate === 'fflate' ? inflateFflate : inflate, localHeaders }, validate),
      );
    }
    const failed = results.filter((r) => !r.pass);
    console.log(
      JSON.stringify({
        runtime: `node ${process.versions.node}`,
        inflate,
        localHeaders,
        rows: results.length,
        pass: results.length - failed.length,
        failed: failed.map((f) => ({ file: f.file, expected: f.expected, got: f.got })),
      }),
    );
  }
