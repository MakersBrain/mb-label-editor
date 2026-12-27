// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What each zip library refuses by itself (X6): every fixture of mb-studio-sdk's fixtures/package/ is opened and
 * each entry read by fflate's unzipSync, the zip crate (9.10, in the Studio module, out/wasm/zip) and rc-zip (5.4,
 * out/wasm/rczip), with no checks of our own. A row of the INVALID table that a library accepts is a check the
 * product's code must make itself; a row it refuses is refused with the library's own error, not the contract's
 * code. Each library reads each fixture in its own process (a trap in a WebAssembly module can leave it unusable),
 * with a 20 s limit. One JSON line per fixture, then a summary per library.
 *   node tools/library-fixtures.mjs
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = resolve(root, '../../../mb-studio-sdk/fixtures/package');
const table = JSON.parse(readFileSync(resolve(root, 'out/contract-table.json'), 'utf8'));
const load = async (variant) => {
  const glue = await import(resolve(root, `out/wasm/${variant}/s7_wasm_${variant}.js`));
  glue.initSync({ module: readFileSync(resolve(root, `out/wasm/${variant}/s7_wasm_${variant}_bg.wasm`)) });
  return glue;
};
const libraries = {
  'fflate unzipSync': async (bytes) => `${Object.keys(unzipSync(bytes)).length} entries`,
  'zip 9.10': async (bytes) => {
    const zip = await load('zip');
    const entries = JSON.parse(zip.s7ZipOpen(bytes));
    for (const entry of entries) zip.s7ZipRead(entry.name);
    zip.s7ZipClose();
    return `${entries.length} entries`;
  },
  'rc-zip 5.4': async (bytes) => {
    const rc = await load('rczip');
    const { entries } = JSON.parse(rc.s7RcOpen(bytes));
    for (const entry of entries) rc.s7RcRead(bytes, entry.name);
    return `${entries.length} entries`;
  },
};

if (process.argv[2] === 'child') {
  const bytes = new Uint8Array(readFileSync(process.argv[4]));
  try {
    console.log(JSON.stringify({ refused: false, detail: await libraries[process.argv[3]](bytes) }));
  } catch (error) {
    console.log(JSON.stringify({ refused: true, error: String(error?.message ?? error).slice(0, 120) }));
  }
  process.exit(0);
}
const attempt = (name, file) => {
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'child', name, file], {
    encoding: 'utf8',
    timeout: 20000,
  });
  if (child.error || child.status !== 0)
    return {
      refused: true,
      error: child.error
        ? `no answer in 20 s (${child.error.code})`
        : `exit ${child.status}: ${child.stderr.split('\n').find((l) => /Error|panicked/.test(l)) ?? ''}`.slice(0, 160),
    };
  return JSON.parse(child.stdout.trim().split('\n').at(-1));
};
const totals = Object.fromEntries(
  Object.keys(libraries).map((name) => [name, { validAccepted: 0, invalidRefused: 0, invalidAccepted: [], hung: [] }]),
);
for (const [dir, rows] of [
  ['valid', table.valid],
  ['invalid', table.invalid],
]) {
  for (const row of rows) {
    const line = { file: row.file, expected: dir === 'valid' ? 'accepted' : row.code };
    for (const name of Object.keys(libraries)) {
      const result = attempt(name, resolve(fixtures, dir, row.file));
      line[name] = result.refused ? `refused: ${result.error}` : 'accepted';
      if (result.error?.startsWith('no answer')) totals[name].hung.push(row.file);
      if (dir === 'valid' && !result.refused) totals[name].validAccepted++;
      if (dir === 'invalid') {
        if (result.refused) totals[name].invalidRefused++;
        else totals[name].invalidAccepted.push(row.file);
      }
    }
    console.log(JSON.stringify(line));
  }
}
for (const [name, total] of Object.entries(totals))
  console.log(
    JSON.stringify({
      library: name,
      summary: true,
      valid: table.valid.length,
      validAccepted: total.validAccepted,
      invalid: table.invalid.length,
      invalidRefused: total.invalidRefused,
      invalidAccepted: total.invalidAccepted,
      hung: total.hung,
    }),
  );
