// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine worker (story E2-28): it loads the printer SDK's WebAssembly module and serves today's adapter's
 * document methods to the page (`loadPrinterSdk` in printer-sdk.ts). The worker lives in the app because the editor
 * package does not import the SDK; it passes the module to the package's `serveEngine`.
 *
 * The worker compiles the module, not the page (story E2-29): it compiles it while it downloads (`compileModule`,
 * from its bytes where the browser cannot), instantiates it, and gives `serveEngine` the compiled `WebAssembly.Module`
 * too, which makes the page's calls once and posts it in `ready` for the page to instantiate.
 */
import init, * as wasm from '@makersbrain/printer-sdk/web';
// The module the glue would fetch itself; vite.config.ts names it, since the package exports no path to it.
import moduleUrl from '@makersbrain/printer-sdk/module.wasm?url';
import { compileModule, serveEngine, type PrinterSdkWasm } from '@makersbrain/studio-editor/engine';

serveEngine(async () => {
  const module = await compileModule(fetch(moduleUrl));
  await init({ module_or_path: module });
  // The warm-up's calls are reported too, before `ready`.
  return { wasm: import.meta.env.MODE === 'test' ? reported(wasm) : wasm, module };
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
function reported(module: PrinterSdkWasm): PrinterSdkWasm {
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
  return Object.fromEntries(entries) as PrinterSdkWasm;
}
