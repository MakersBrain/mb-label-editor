// SPDX-License-Identifier: AGPL-3.0-or-later
/** Bundles the browser code into out/bench/ with esbuild (ES2022, as the PWA's build target). */
import { build } from 'esbuild';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
await build({
  entryPoints: {
    bench: resolve(root, 'src/bench.ts'),
    'bench-worker': resolve(root, 'src/bench-worker.ts'),
    'drive-check': resolve(root, 'drive-check/drive-check.ts'),
  },
  outdir: resolve(root, 'out/bench'),
  bundle: true,
  format: 'esm',
  target: 'es2022',
  external: ['/out/*'],
  sourcemap: true,
  logLevel: 'warning',
});
console.log('built out/bench');
