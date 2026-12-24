// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine worker (story E2-28): it loads the WebAssembly modules of both SDKs, the Studio SDK's and the printer
 * SDK's printers-only build (story E2-18), and serves today's adapter's document methods to the page
 * (`loadPrinterSdk` in printer-sdk.ts). The worker lives in the app because the editor package imports neither SDK;
 * it passes the modules to the package's `serveEngine`.
 *
 * The worker compiles the modules, not the page (story E2-29): it compiles each while it downloads (`compileModule`,
 * from its bytes where the browser cannot) and instantiates it, and gives `serveEngine` the compiled printer
 * `WebAssembly.Module` too, which makes the page's calls once and posts it in `ready` for the page to instantiate.
 */
import initPrinters, * as printers from '@makersbrain/printer-sdk/web';
import initStudio, * as studio from '@makersbrain/studio-sdk/web';
// The modules the glue would fetch itself; vite.config.ts names them, since the packages export no path to them.
import printerModuleUrl from '@makersbrain/printer-sdk/module.wasm?url';
import studioModuleUrl from '@makersbrain/studio-sdk/module.wasm?url';
import { compileModule, serveEngine } from '@makersbrain/studio-editor/engine';

serveEngine(async () => {
  const [module, studioModule] = await Promise.all([
    compileModule(fetch(printerModuleUrl)),
    compileModule(fetch(studioModuleUrl)),
  ]);
  await Promise.all([initPrinters({ module_or_path: module }), initStudio({ module_or_path: studioModule })]);
  // The warm-up's calls are reported too, before `ready`.
  const test = import.meta.env.MODE === 'test';
  return { studio: test ? reported(studio) : studio, printers: test ? reported(printers) : printers, module };
});

/** The module function that traps the next time it is called (test mode only): `mb-test-trap` names it. */
let trapOn: string | undefined;
if (import.meta.env.MODE === 'test')
  self.addEventListener('message', ({ data }: MessageEvent<{ type?: unknown; name?: unknown } | null>) => {
    if (data?.type === 'mb-test-trap' && typeof data.name === 'string') trapOn = data.name;
  });

/**
 * The module, with each function the worker calls posted to the page by name as the call starts (test mode only),
 * for tests/browser/engine-worker.spec.ts to read in `window.__mbPerf.worker`: which calls ran here, and in what order.
 * The function `trapOn` names throws the error a trap throws instead of running, once.
 */
function reported<T extends object>(module: T): T {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          self.postMessage({ type: 'mb-perf-worker-call', name });
          if (name === trapOn) {
            trapOn = undefined;
            throw new WebAssembly.RuntimeError('unreachable');
          }
          return (value as (...input: unknown[]) => unknown)(...args);
        }
      : value,
  ]);
  return Object.fromEntries(entries) as T;
}
