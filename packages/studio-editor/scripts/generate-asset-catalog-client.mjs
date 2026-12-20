// SPDX-License-Identifier: AGPL-3.0-or-later
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = process.argv[2] ?? process.env.ASSET_CATALOG_OPENAPI ?? resolve(root, 'openapi/asset-catalog.json');
const output = resolve(root, 'src/sources/asset-catalog/schema.ts');
const bin = resolve(root, '../../node_modules/.bin');
// Format with the repository's Prettier config, so regenerating an unchanged spec leaves the committed file as it is.
const steps = [
  [resolve(bin, 'openapi-typescript'), [source, '--output', output]],
  [resolve(bin, 'prettier'), ['--write', '--log-level', 'warn', output]],
];
for (const [command, args] of steps) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
  if (process.exitCode !== 0) break;
}
