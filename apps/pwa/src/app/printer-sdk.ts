// SPDX-License-Identifier: AGPL-3.0-or-later
import init, * as wasm from '@makersbrain/printer-sdk/web';
import {
  createPrinterSdk,
  createWorkerSdk,
  type BrowserSdk,
  type PrinterSdkWasm,
  type SheetDiagnostic,
} from '@makersbrain/studio-editor/engine';

let instance: Promise<BrowserSdk> | undefined;

/**
 * Loads the WebAssembly printer SDK once; later calls share the first adapter, and so its diagnostics callback. The
 * document calls (render, measure, materialize, export, import, plan) run in the engine worker (engine-worker.ts);
 * the printer calls run on the page, on a module of its own.
 */
export function loadPrinterSdk(diagnostics?: (event: SheetDiagnostic) => void): Promise<BrowserSdk> {
  return (instance ??= (async () => {
    // Started first, so the worker loads its module while the page loads its own.
    const worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
    if (perf)
      worker.addEventListener('message', ({ data }: MessageEvent<{ type?: unknown; name?: unknown } | null>) => {
        if (data?.type === 'mb-perf-worker-call' && typeof data.name === 'string') perf.worker.push(data.name);
      });
    try {
      await init();
    } catch (error) {
      worker.terminate();
      throw error;
    }
    const page = createPrinterSdk(perf ? countedOnPage(wasm, perf.page) : wasm);
    return createWorkerSdk(worker, page, { diagnostics, onCall: perf && ((call) => perf[call]++) });
  })());
}

/** The page's module, with each of its functions that the page calls recorded by name (test mode only). */
function countedOnPage(module: PrinterSdkWasm, calls: string[]): PrinterSdkWasm {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          calls.push(name);
          return (value as (...input: unknown[]) => unknown)(...args);
        }
      : value,
  ]);
  return Object.fromEntries(entries) as PrinterSdkWasm;
}

/**
 * Call counters read by tests/browser/perf.spec.ts, and the module functions the page and the worker called, in order,
 * read by tests/browser/engine-worker.spec.ts; compiled out of production builds.
 */
const perf =
  import.meta.env.MODE === 'test'
    ? (window.__mbPerf ??= {
        render: 0,
        measure: 0,
        materialize: 0,
        page: [],
        worker: [],
        reset() {
          this.render = 0;
          this.measure = 0;
          this.materialize = 0;
          this.page.length = 0;
          this.worker.length = 0;
        },
      })
    : undefined;
