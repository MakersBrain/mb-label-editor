// SPDX-License-Identifier: AGPL-3.0-or-later
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, searchForWorkspaceRoot } from 'vite';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { driveConfig } from './src/integrations/google-drive/config.js';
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
    {
      name: 'mb-version-service-worker-cache',
      closeBundle() {
        const serviceWorkerPath = `${process.cwd()}/dist/sw.js`;
        if (!existsSync(serviceWorkerPath)) return;
        const source = readFileSync(serviceWorkerPath, 'utf8');
        writeFileSync(serviceWorkerPath, source.replace(/const CACHE = '[^']+';/, `const CACHE = '${cacheKey}';`));
      },
    },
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
  // Workers are ES modules, as the app starts them (`type: 'module'`), so that the engine worker can import more
  // modules later, such as the PDF import module of E2-38.
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
