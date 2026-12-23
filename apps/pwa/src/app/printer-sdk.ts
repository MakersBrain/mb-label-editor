// SPDX-License-Identifier: AGPL-3.0-or-later
import init, * as wasm from '@makersbrain/printer-sdk/web';
import {
  createPrinterSdk,
  startWorkerSdk,
  type BrowserSdk,
  type EngineWorkerEndpoint,
  type PrinterSdkWasm,
  type SheetDiagnostic,
} from '@makersbrain/studio-editor/engine';

let instance: Promise<BrowserSdk> | undefined;

/**
 * Loads the WebAssembly printer SDK once; later calls share the first adapter, and so its diagnostics callback. The
 * document calls (render, measure, materialize, export, import, plan) run in the engine worker (engine-worker.ts);
 * the printer calls run on the page, on an instance of its own of the module the worker compiled and posted (story
 * E2-29), so the page never compiles it. Where the worker posts no module, or could not start, the page compiles the
 * module itself, as it did before.
 */
export function loadPrinterSdk(diagnostics?: (event: SheetDiagnostic) => void): Promise<BrowserSdk> {
  return (instance ??= (async () => {
    const worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
    if (perf)
      worker.addEventListener('message', ({ data }: MessageEvent<{ type?: unknown; name?: unknown } | null>) => {
        if (data?.type === 'mb-perf-worker-call' && typeof data.name === 'string') perf.worker.push(data.name);
      });
    const endpoint = perf ? countedWorker(worker, perf) : worker;
    const page = async (module: WebAssembly.Module | undefined) => {
      try {
        await init(module && { module_or_path: module });
      } catch (error) {
        worker.terminate();
        throw error;
      }
      return createPrinterSdk(perf ? countedOnPage(wasm, perf.page) : wasm);
    };
    return startWorkerSdk(endpoint, page, { diagnostics, onCall: perf && ((call) => perf[call]++) });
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
 * About how many bytes the structured clone of `value` takes: each string's characters (two bytes each where one is
 * beyond Latin-1), each byte array's bytes, 8 bytes a number and the keys of each object (test mode only).
 */
function cloneBytes(value: unknown): number {
  if (typeof value === 'string') return /[^\u0000-\u00ff]/.test(value) ? value.length * 2 : value.length;
  if (typeof value === 'number') return 8;
  if (typeof value !== 'object' || value === null) return 1;
  if (ArrayBuffer.isView(value)) return value.byteLength;
  if (Array.isArray(value)) return value.reduce((total: number, item) => total + cloneBytes(item), 0);
  return Object.entries(value).reduce((total, [key, item]) => total + key.length + cloneBytes(item), 0);
}

/** The engine worker, with the size of each message posted to it and from it recorded (test mode only). */
function countedWorker(worker: Worker, counters: NonNullable<Window['__mbPerf']>): EngineWorkerEndpoint {
  worker.addEventListener('message', (event) => {
    // The test-mode call log is not an answer of the engine, so it is left out of the sizes.
    if ((event.data as { type?: unknown } | null)?.type === 'mb-perf-worker-call') return;
    counters.received.push(cloneBytes(event.data));
  });
  return {
    postMessage(message, transfer) {
      counters.posted.push(cloneBytes(message));
      worker.postMessage(message, transfer);
    },
    addEventListener: worker.addEventListener.bind(worker),
    removeEventListener: worker.removeEventListener.bind(worker),
  };
}

/**
 * Call counters read by tests/browser/perf.spec.ts, and the module functions the page and the worker called, in order,
 * read by tests/browser/engine-worker.spec.ts, with the size of each message to and from the engine worker; compiled
 * out of production builds.
 */
const perf =
  import.meta.env.MODE === 'test'
    ? (window.__mbPerf ??= {
        render: 0,
        measure: 0,
        materialize: 0,
        page: [],
        worker: [],
        posted: [],
        received: [],
        reset() {
          this.render = 0;
          this.measure = 0;
          this.materialize = 0;
          this.page.length = 0;
          this.worker.length = 0;
          this.posted.length = 0;
          this.received.length = 0;
        },
      })
    : undefined;
