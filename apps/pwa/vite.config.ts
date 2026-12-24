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
 * The two SDK packages whose WebAssembly modules the app loads (story E2-18), with each module's name: the engine
 * worker compiles the Studio module and the page the printer module (story E2-34).
 */
const ENGINE_PACKAGES = [
  ['@makersbrain/studio-sdk', 'mb_studio_wasm_bg.wasm'],
  ['@makersbrain/printer-sdk', 'mb_printer_wasm_bg.wasm'],
] as const;
/**
 * The Studio SDK's PDF module (story E2-38), with its glue's export and its module's name. Only the engine worker loads
 * it, on the first PDF or La Poste import, so the service worker does not precache it (question 11): it caches it on
 * that import, and a release keeps it while it is unchanged.
 */
const PDF_MODULE = ['@makersbrain/studio-sdk/pdf', 'mb_studio_pdf_bg.wasm'] as const;
/**
 * The built files of the PDF module, which the precache leaves out: the chunk of its glue and its WebAssembly module,
 * each named after its source with Vite's hash (base64url).
 */
const PDF_MODULE_FILE = /(?:^|\/)mb_studio_pdf(?:_bg)?-[\w-]+\.(?:js|wasm)$/;
/**
 * Each SDK's WebAssembly module, beside the glue of its web build. The packages export no path to it, and the engine
 * worker and the page compile each from its URL (stories E2-29 and E2-34), so `<export>/module.wasm` names it:
 * `<package>/module.wasm`, and `@makersbrain/studio-sdk/pdf/module.wasm` for the PDF module. Left out where that SDK is
 * not built, so that the commands that need no SDK still read this config.
 */
const engineModuleAlias = [...ENGINE_PACKAGES, PDF_MODULE].flatMap(([name, file]) => {
  try {
    const glue = createRequire(import.meta.url).resolve(`${name}/web`);
    const escaped = name.replace(/[/.]/g, '\\$&');
    return [{ find: new RegExp(`^${escaped}/module\\.wasm(?=\\?|$)`), replacement: resolve(dirname(glue), file) }];
  } catch {
    return [];
  }
});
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
      let engineDirs: string[] = [];
      let precache: string[] = [];
      let lazy: string[] = [];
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
          // The engine's glue and modules live in the SDK packages' web builds; their files are found by those
          // directories.
          engineDirs = [];
          for (const [name] of ENGINE_PACKAGES) {
            const glue = await this.resolve(`${name}/web`);
            if (!glue) throw new Error(`Cannot resolve the ${name} web build to precache the engine.`);
            engineDirs.push(dirname(glue.id));
          }
        },
        generateBundle(_options, bundle) {
          // The engine worker (E2-28) runs every document call, so the engine starts offline only with it.
          const workers = [resolve(root, 'src/app/engine-worker.ts')];
          // The PDF module (E2-38) is cached on first use, not precached (question 11).
          const leaveOutFile = (file: string) => PDF_MODULE_FILE.test(file);
          precache = precacheFiles(bundle, {
            root,
            base,
            engineDirs,
            workers,
            leaveOutFile,
            warn: (message) => this.warn(message),
          });
          lazy = Object.keys(bundle).filter(leaveOutFile).sort();
          if (!lazy.some((file) => file.endsWith('.wasm')) || !lazy.some((file) => file.endsWith('.js')))
            throw new Error(`The build holds no PDF module (${PDF_MODULE[1]}) and glue: ${JSON.stringify(lazy)}`);
          for (const [name, file] of ENGINE_PACKAGES) {
            const pattern = new RegExp(`(?:^|/)${file.replace(/\.wasm$/, '')}-[\\w-]+\\.wasm$`);
            if (!precache.some((listed) => pattern.test(listed)))
              throw new Error(`The service worker precache found no ${name} module (${file}).`);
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
          source = rewrite(source, /const LAZY = \[[^\]]*\];/, `const LAZY = ${JSON.stringify(lazy)};`);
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
  // modules later, such as the glue of the PDF module (E2-38) on the first import.
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
