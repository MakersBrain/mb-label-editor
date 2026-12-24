// SPDX-License-Identifier: AGPL-3.0-or-later
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, searchForWorkspaceRoot, type Plugin } from 'vite';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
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
/**
 * The printer SDK's WebAssembly module, beside the glue of its web build. The package exports no path to it, and the
 * engine worker compiles it from its URL (story E2-29), so `@makersbrain/printer-sdk/module.wasm` names it. Left out
 * where the SDK is not built, so that the commands that need no SDK still read this config.
 */
const engineModuleAlias = (() => {
  try {
    const glue = createRequire(import.meta.url).resolve('@makersbrain/printer-sdk/web');
    const replacement = resolve(dirname(glue), 'mb_printer_wasm_bg.wasm');
    return [{ find: /^@makersbrain\/printer-sdk\/module\.wasm(?=\?|$)/, replacement }];
  } catch {
    return [];
  }
})();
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
  resolve: { alias: engineModuleAlias },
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
      let base = '';
      let outDir = '';
      let engineDir = '';
      let precache: string[] = [];
      /** Replaces the one line `pattern` matches in sw.js; a reformatted sw.js fails the build instead of shipping. */
      const rewrite = (source: string, pattern: RegExp, line: string) => {
        if (source.match(new RegExp(pattern, 'g'))?.length !== 1) {
          throw new Error(`dist/sw.js must contain exactly one line matching ${pattern} for the build to fill in.`);
        }
        return source.replace(pattern, () => line);
      };
      return {
        name: 'mb-version-service-worker-cache',
        apply: 'build',
        configResolved(config) {
          root = config.root;
          base = config.base;
          outDir = resolve(config.root, config.build.outDir);
        },
        async buildStart() {
          // The engine's glue and module live in the SDK package's web build; its files are found by that directory.
          const glue = await this.resolve('@makersbrain/printer-sdk/web');
          if (!glue) throw new Error('Cannot resolve the printer SDK web build to precache the engine.');
          engineDir = dirname(glue.id);
        },
        generateBundle(_options, bundle) {
          // E2-38 passes leaveOut for the PDF import module, which is cached on first use (question 11).
          // The engine worker (E2-28) runs every document call, so the engine starts offline only with it.
          const workers = [resolve(root, 'src/app/engine-worker.ts')];
          precache = precacheFiles(bundle, { root, base, engineDir, workers, warn: (message) => this.warn(message) });
          if (!precache.some((file) => file.endsWith('.wasm'))) {
            throw new Error(`The service worker precache found no engine module in ${engineDir}.`);
          }
          if (!precache.some((file) => /(?:^|\/)engine-worker-[\w-]+\.js$/.test(file))) {
            throw new Error('The service worker precache found no engine worker (src/app/engine-worker.ts).');
          }
        },
        closeBundle() {
          const serviceWorkerPath = resolve(outDir, 'sw.js');
          if (!existsSync(serviceWorkerPath))
            throw new Error(`The build wrote no service worker at ${serviceWorkerPath}.`);
          let source = readFileSync(serviceWorkerPath, 'utf8');
          source = rewrite(source, /const CACHE = '[^']+';/, `const CACHE = '${cacheKey}';`);
          source = rewrite(source, /const PRECACHE = \[[^\]]*\];/, `const PRECACHE = ${JSON.stringify(precache)};`);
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
        new URL(`${siblingDepth}mb-studio-sdk`, import.meta.url).pathname,
        new URL(`${siblingDepth}mb-ui`, import.meta.url).pathname,
      ],
    },
  },
  // Workers are ES modules, as the app starts them (`type: 'module'`), so that the engine worker can import more
  // modules later, such as the PDF import module of E2-38.
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
