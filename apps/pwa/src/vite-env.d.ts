// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />
/** Injected at build time from MB_BUILD_TAG or the git short hash. */
declare const __MB_BUILD_TAG__: string;
interface ImportMetaEnv {
  readonly VITE_GOOGLE_CLIENT_ID?: string;
  readonly VITE_GOOGLE_PICKER_API_KEY?: string;
  readonly VITE_GOOGLE_CLOUD_PROJECT_NUMBER?: string;
  readonly VITE_GOOGLE_SHEETS_ORIGINS?: string;
  readonly VITE_GOOGLE_SHEETS_ADDON_ORIGINS?: string;
}
/** Present only under `vite --mode test`; see apps/pwa/src/app/printer-sdk.ts. */
interface Window {
  __mbPerf?: { render: number; measure: number; materialize: number; reset(): void };
}
