// SPDX-License-Identifier: AGPL-3.0-or-later
import { defineConfig } from '@playwright/test';
const port = process.env.PLAYWRIGHT_PORT ?? '4173';
const origin = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${port}`;
/**
 * Firefox and WebKit run tests/browser/engine-worker.spec.ts only (story E2-33), where PLAYWRIGHT_ALL_ENGINES=1 says
 * their browsers match the pinned Playwright: CI's engines job and the pinned image (`npm run test:engines`). The web
 * dev shell's Firefox and WebKit builds do not speak this Playwright's protocol (docs/spikes/s3-wasm-size.md).
 */
const allEngines = process.env.PLAYWRIGHT_ALL_ENGINES === '1';
/** `withholdModule`: the page receives neither module the engine worker posts (tests/browser/engine-fixture.ts). */
export default defineConfig<{ withholdModule: boolean }>({
  testDir: 'tests/browser',
  timeout: 30000,
  // Baselines are Linux renders from the pinned Playwright image; keep the path free of the host platform.
  // Visual baselines are Linux renders from the pinned image; compare them in CI or via npm run test:visual.
  testIgnore: process.env.CI || process.env.VISUAL === '1' ? [] : ['**/visual.spec.ts'],
  snapshotPathTemplate: '{testDir}/__screenshots__/{testFileName}/{arg}{ext}',
  expect: { toHaveScreenshot: { maxDiffPixelRatio: 0.01 } },
  use: {
    baseURL: origin,
    serviceWorkers: 'allow',
    // Studio Home is the landing page; most tests start in the editor, as a returning user would.
    storageState: { cookies: [], origins: [{ origin, localStorage: [{ name: 'mb-studio:view', value: 'editor' }] }] },
    launchOptions: {
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}),
      args: ['--no-sandbox'],
    },
  },
  projects: [
    { name: 'chromium' },
    // The page receives neither module the engine worker posts (E2-29): since E2-34 it then starts no inline host and
    // never compiles the Studio module, and since E2-45a it compiles the printer module itself. The engine-worker spec
    // and the direct prints (tagged @direct-print, and the M110S spec) run so.
    {
      name: 'chromium-module-withheld',
      testMatch: ['engine-worker.spec.ts', 'm110s.spec.ts', 'editor.spec.ts', 'google-sheets.spec.ts'],
      grep: [/engine-worker\.spec\.ts/, /m110s\.spec\.ts/, /@direct-print/],
      use: { withholdModule: true },
    },
    // The Chromium launch options above (CHROMIUM_PATH, --no-sandbox) do not apply to these browsers.
    ...(allEngines
      ? (['firefox', 'webkit'] as const).map((browserName) => ({
          name: browserName,
          testMatch: 'engine-worker.spec.ts',
          // The engine is slower in Playwright's Firefox: the resource test (E2-31), which triples this timeout, took two
          // minutes there on a 24-core host, and CI's 4-vCPU runner runs both engines at once.
          ...(browserName === 'firefox' ? { timeout: 150000 } : {}),
          use: { browserName, launchOptions: {} },
        }))
      : []),
  ],
  ...(process.env.PLAYWRIGHT_BASE_URL
    ? {}
    : {
        webServer: {
          command: `npm run dev --workspace @makersbrain/studio-pwa -- --host 127.0.0.1 --port ${port} --mode test`,
          env: {
            VITE_GOOGLE_SHEETS_ORIGINS: 'https://dialog.example.test',
            VITE_GOOGLE_SHEETS_ADDON_ORIGINS: 'https://addon.example.test',
            VITE_GOOGLE_CLIENT_ID: '123456789012-demo.apps.googleusercontent.com',
            VITE_GOOGLE_PICKER_API_KEY: 'AIza' + 'x'.repeat(35),
            VITE_GOOGLE_CLOUD_PROJECT_NUMBER: '123456789012',
          },
          url: origin,
          reuseExistingServer: false,
        },
      }),
});
