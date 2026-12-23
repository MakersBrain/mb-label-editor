// SPDX-License-Identifier: AGPL-3.0-or-later
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, searchForWorkspaceRoot, type Plugin } from 'vite';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { driveConfig } from './src/integrations/google-drive/config.js';
import { precacheFiles } from './precache.js';
/** Short commit identifier shown in the editor footer; MB_BUILD_TAG overrides git for builds without a repository. */
function buildTag(): string {
  const explicit = process.env.MB_BUILD_TAG?.trim();
  if (explicit) return explicit;
  return gitShortHash(process.cwd()) ?? 'dev';
}
const siblingDepth = import.meta.url.includes('/.worktrees/') ? '../../../../../' : '../../../';
const gitShortHash = (cwd: string): string | undefined => {
  try {
    return (
      execSync('git rev-parse --short=8 HEAD', { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
        .toString()
        .trim() || undefined
    );
  } catch {
    return undefined;
  }
};
/** Give every production bundle a fresh shell cache, even when rebuilding the same commit. */
const cacheKey = `mb-studio-${Date.now().toString(36)}`;
export default defineConfig({
  base: './',
  // Avoid a dev-server reload (and lost unsaved work) when the first import
  // starts a worker whose dependencies haven't been discovered yet.
  optimizeDeps: {
    include: ['@duckdb/duckdb-wasm', 'sql.js', 'fflate', 'saxes', 'ssf', 'hyparquet', 'hyparquet-compressors'],
  },
  define: { __MB_BUILD_TAG__: JSON.stringify(buildTag()) },
  plugins: [
    svelte(),
    {
      name: 'mb-data-reader-notices',
      apply: 'build',
      generateBundle() {
        const source = [
          'THIRD_PARTY_NOTICES.md',
          'node_modules/apache-arrow/NOTICE.txt',
          'node_modules/apache-arrow/LICENSE.txt',
          'node_modules/qs/LICENSE.md',
        ]
          .map((file) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8'))
          .join('\n\n');
        this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.txt', source });
      },
    },
    {
      name: 'mb-drive-config',
      apply: 'build',
      configResolved(config) {
        if (driveConfig(config.env) === null) {
          throw new Error('Provide all three valid Google Drive build values or leave all three empty.');
        }
      },
    },
    (() => {
      let root = '';
      let engineDir = '';
      let precache: string[] = [];
      return {
        name: 'mb-version-service-worker-cache',
        apply: 'build',
        configResolved(config) {
          root = config.root;
        },
        async buildStart() {
          // The engine's glue and module live in the SDK package's web build; its files are found by that directory.
          const glue = await this.resolve('@makersbrain/printer-sdk/web');
          if (!glue) throw new Error('Cannot resolve the printer SDK web build to precache the engine.');
          engineDir = dirname(glue.id);
        },
        generateBundle(_options, bundle) {
          // E2-38 passes leaveOut for the PDF import module, which is cached on first use (question 11).
          precache = precacheFiles(bundle, { root, engineDir });
          if (!precache.some((file) => file.endsWith('.wasm'))) {
            throw new Error(`The service worker precache found no engine module in ${engineDir}.`);
          }
        },
        closeBundle() {
          const serviceWorkerPath = `${process.cwd()}/dist/sw.js`;
          if (!existsSync(serviceWorkerPath)) return;
          const source = readFileSync(serviceWorkerPath, 'utf8')
            .replace(/const CACHE = '[^']+';/, `const CACHE = '${cacheKey}';`)
            .replace(/const PRECACHE = \[[^\]]*\];/, `const PRECACHE = ${JSON.stringify(precache)};`);
          writeFileSync(serviceWorkerPath, source);
        },
      } satisfies Plugin;
    })(),
  ],
  server: {
    host: '127.0.0.1',
    fs: {
      allow: [
        searchForWorkspaceRoot('.'),
        new URL('../../packages/studio-editor', import.meta.url).pathname,
        new URL(`${siblingDepth}mb-printer-sdk`, import.meta.url).pathname,
        new URL(`${siblingDepth}mb-ui`, import.meta.url).pathname,
      ],
    },
  },
  build: { target: 'es2022' },
});
