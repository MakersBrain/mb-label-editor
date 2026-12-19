// SPDX-License-Identifier: AGPL-3.0-or-later
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

test('compiled sibling WASM validates and renders the shared exact PNG/PDF fixture', () => {
  // Resolve the public Node entry in place so it can load the shared WebAssembly binary.
  const binding = fileURLToPath(import.meta.resolve('@makersbrain/printer-sdk/node'));
  const smoke = resolve(import.meta.dirname, '../fixtures/wasm-smoke.cjs');
  const fixture = resolve(import.meta.dirname, '../../../mb-printer-sdk/fixtures/wasm/equivalence.json');
  const output = execFileSync(process.execPath, [smoke, binding, fixture], { encoding: 'utf8' });
  expect(output).toContain('Editor Node/WASM exact preview fixture passed');
});
