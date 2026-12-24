// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine worker (story E2-28): it loads the Studio SDK's WebAssembly module and the printer SDK's, and serves
 * today's adapter's document methods and the print to the page (`loadPrinterSdk` in printer-sdk.ts). The worker lives
 * in the app because the editor package imports neither SDK; it passes the modules to the package's `serveEngine`.
 *
 * The worker compiles both modules, not the page (stories E2-29, E2-34 and E2-45a): it compiles each while it
 * downloads (`compileModule`, from its bytes where the browser cannot) and instantiates it, and gives `serveEngine` the
 * compiled `WebAssembly.Module` too. `serveEngine` makes the page's printer calls and a one-page plan once on the
 * printer module and posts it as soon as it is warm, without waiting for the Studio module, for the page to
 * instantiate for its printer calls; it makes the inline host's calls once on the Studio module and posts it in
 * `ready`, for the page to instantiate as its inline host. A print renders and plans its pages here, with both.
 *
 * PDF and La Poste imports run in the Studio SDK's PDF module (story E2-38), which holds the PDF reader the Studio
 * module no longer does. Only this worker loads it, and only on the first import (`loadPdf`): its module is fetched
 * then. Its glue, a few kilobytes, is part of this worker: WebKit keeps the failure of a dynamic `import()` for the
 * worker's life, so a glue chunk imported on first use would fail every later import once the first failed offline,
 * while a fetch that failed is simply made again. The service worker does not precache the module; it caches it on
 * that first import (question 11 of the E2 stories).
 */
import initPdf, * as pdf from '@makersbrain/studio-sdk/pdf/web';
import initStudio, * as studio from '@makersbrain/studio-sdk/web';
import initPrinters, * as printers from '@makersbrain/printer-sdk/web';
// The modules the glue would fetch itself; vite.config.ts names them, since the package exports no path to them.
import studioModuleUrl from '@makersbrain/studio-sdk/module.wasm?url';
import pdfModuleUrl from '@makersbrain/studio-sdk/pdf/module.wasm?url';
import printerModuleUrl from '@makersbrain/printer-sdk/module.wasm?url';
import { compileModule, serveEngine } from '@makersbrain/studio-editor/engine';

serveEngine(
  async () => {
    const module = await compileModule(fetch(studioModuleUrl));
    const { memory } = await initStudio({ module_or_path: module });
    // The bytes of the Studio module's memory, for tests/browser/engine-store.spec.ts (test mode only, story E2-47).
    if (import.meta.env.MODE === 'test')
      (self as unknown as { __mbStudioMemory?: () => number }).__mbStudioMemory = () => memory.buffer.byteLength;
    // The warm-up's calls are reported too, before `ready`.
    return { studio: import.meta.env.MODE === 'test' ? reported(studio) : studio, module, loadPdf };
  },
  undefined,
  // Called at once: the printer module loads beside the Studio module, and goes to the page as soon as it is warm.
  async () => {
    const module = await compileModule(fetch(printerModuleUrl));
    await initPrinters({ module_or_path: module });
    return { printers: import.meta.env.MODE === 'test' ? reported(printers) : printers, module };
  },
);

/**
 * Fetches, compiles and initialises the PDF module, for the first import. `serveEngine` keeps what it gives, and calls
 * it again for the next import where it failed.
 */
async function loadPdf() {
  await initPdf({ module_or_path: await compileModule(fetch(pdfModuleUrl)) });
  return import.meta.env.MODE === 'test' ? reported(pdf) : pdf;
}

/** The module function that traps the next time it is called (test mode only): `mb-test-trap` names it. */
let trapOn: string | undefined;
if (import.meta.env.MODE === 'test')
  self.addEventListener('message', ({ data }: MessageEvent<{ type?: unknown; name?: unknown } | null>) => {
    if (data?.type === 'mb-test-trap' && typeof data.name === 'string') trapOn = data.name;
  });

/**
 * The module, with each function the worker calls posted to the page by name as the call starts (test mode only),
 * for tests/browser/engine-worker.spec.ts to read in `window.__mbPerf.worker`: which calls ran here, and in what order.
 * Each post also gives the characters of the call's text arguments, the JSON that enters WebAssembly (story E2-35).
 * The function `trapOn` names throws the error a trap throws instead of running, once.
 */
function reported<T extends object>(module: T): T {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          const json = args.reduce((total: number, arg) => total + (typeof arg === 'string' ? arg.length : 0), 0);
          self.postMessage({ type: 'mb-perf-worker-call', name, json });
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
