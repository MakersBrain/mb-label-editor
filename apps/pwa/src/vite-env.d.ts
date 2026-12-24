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
  /**
   * SDK calls by kind, counted as they are posted, and the module functions the page itself and the engine worker
   * called, by name, in the order they started.
   */
  __mbPerf?: {
    render: number;
    measure: number;
    materialize: number;
    page: string[];
    worker: string[];
    /** The characters of text, the JSON, each call of `worker` passed into WebAssembly (story E2-35). */
    workerJson: number[];
    /** About how many bytes each message to the engine worker took, and each message from it, in order. */
    posted: number[];
    received: number[];
    /** Engine workers started: the first, and each that replaced one that stopped (story E2-32). */
    workers: number;
    /** The next time the engine worker starts calling this module function, the page kills that worker. */
    crashOn?: string;
    /** Makes the engine worker's module trap the next time it calls this function: it throws a `RuntimeError`. */
    trapNext(name: string): void;
    reset(): void;
  };
}
