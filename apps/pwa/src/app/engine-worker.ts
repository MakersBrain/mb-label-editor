// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine worker (story E2-28): it loads the printer SDK's WebAssembly module and serves today's adapter's
 * document methods to the page (`loadPrinterSdk` in printer-sdk.ts). The worker lives in the app because the editor
 * package does not import the SDK; it passes the module to the package's `serveEngine`.
 */
import init, * as wasm from '@makersbrain/printer-sdk/web';
import { serveEngine, type PrinterSdkWasm } from '@makersbrain/studio-editor/engine';

serveEngine(async () => {
  await init();
  return import.meta.env.MODE === 'test' ? reported(wasm) : wasm;
});

/**
 * The module, with each function the worker calls posted to the page by name as the call starts (test mode only),
 * for tests/browser/engine-worker.spec.ts to read in `window.__mbPerf.worker`: which calls ran here, and in what order.
 */
function reported(module: PrinterSdkWasm): PrinterSdkWasm {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          self.postMessage({ type: 'mb-perf-worker-call', name });
          return (value as (...input: unknown[]) => unknown)(...args);
        }
      : value,
  ]);
  return Object.fromEntries(entries) as PrinterSdkWasm;
}
