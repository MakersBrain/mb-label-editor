// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

/**
 * Without the Svelte plugin a runes module still loads as plain TypeScript and only fails once a rune runs. Refuse
 * Svelte, components and runes modules when they are imported, so a pure test that reaches one fails to load.
 */
function rejectSvelte(): Plugin {
  return {
    name: 'studio-pure-reject-svelte',
    enforce: 'pre',
    resolveId(source, importer) {
      const path = source.split('?')[0];
      if (/^svelte(\/|$)/.test(path) || /\.svelte(\.[cm]?[jt]s)?$/.test(path)) {
        throw new Error(
          `${importer ?? 'A pure test'} imports ${source}. The pure project runs model and core code in plain Node: ` +
            'Svelte, components and runes modules belong to ui, so move this test out of tests/pure.',
        );
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [svelte()],
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'index', cssFileName: 'style' },
    rollupOptions: { external: (id) => id === 'svelte' || id.startsWith('svelte/') },
  },
  // Unit tests exercise runes modules: transform them for the browser (not SSR, where runes are inert) and resolve Svelte's client runtime.
  resolve: { conditions: process.env.VITEST ? ['browser'] : [] },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'editor',
          // PWA helpers imported by unit tests must resolve the workspace before dist exists.
          alias: [
            {
              find: /^@makersbrain\/studio-editor$/,
              replacement: fileURLToPath(new URL('./src/index.ts', import.meta.url)),
            },
            {
              find: /^@makersbrain\/studio-editor\/(model|core|engine|persistence|formats|output|sources|data)$/,
              replacement: fileURLToPath(new URL('./src/$1/index.ts', import.meta.url)),
            },
            {
              find: /^@makersbrain\/studio-editor\/data\/workers\/(duckdb|excel|parquet|sqlite|text)$/,
              replacement: fileURLToPath(new URL('./src/data/workers/$1.ts', import.meta.url)),
            },
          ],
          environment: 'node',
          include: ['tests/**/*.test.ts'],
          exclude: ['tests/pure/**'],
          testTransformMode: { web: ['**/*'] },
        },
      },
      // The model and core layers run in plain Node: no Svelte plugin, no `browser` resolve condition.
      {
        plugins: [rejectSvelte()],
        test: {
          name: 'pure',
          environment: 'node',
          include: ['tests/pure/**/*.test.ts'],
        },
      },
    ],
  },
});
