// SPDX-License-Identifier: AGPL-3.0-or-later
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte()],
  build: {
    lib: { entry: 'src/index.ts', formats: ['es'], fileName: 'index', cssFileName: 'style' },
    rollupOptions: { external: (id) => id === 'svelte' || id.startsWith('svelte/') },
  },
  // Unit tests exercise runes modules: transform them for the browser (not SSR, where runes are inert) and resolve Svelte's client runtime.
  resolve: { conditions: process.env.VITEST ? ['browser'] : [] },
  test: {
    // PWA helpers imported by unit tests must resolve the workspace before dist exists.
    alias: [
      { find: /^@makersbrain\/studio-editor$/, replacement: fileURLToPath(new URL('./src/index.ts', import.meta.url)) },
    ],
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTransformMode: { web: ['**/*'] },
  },
});
