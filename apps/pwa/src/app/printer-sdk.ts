// SPDX-License-Identifier: AGPL-3.0-or-later
import initPrinters, * as printers from '@makersbrain/printer-sdk/web';
import {
  createPrinterMethods,
  parseBuildInfo,
  startWorkerSdk,
  type BrowserSdk,
  type EngineWorkerEndpoint,
  type SdkBuildInfo,
  type SheetDiagnostic,
} from '@makersbrain/studio-editor/engine';

let instance: Promise<BrowserSdk> | undefined;
/**
 * The Studio build the footer shows where the engine worker could not start and so reported none. The page never runs
 * the Studio module (every document call goes to a worker), so it does not load the module only to read its build.
 */
const UNKNOWN_STUDIO_BUILD: SdkBuildInfo = parseBuildInfo('{}');

/**
 * Loads the two WebAssembly SDKs once, the Studio SDK and the printer SDK (story E2-18); later calls share the first
 * adapter, and so its diagnostics callback. The document calls (render, measure, materialize, export, import, plan)
 * run in the engine worker (engine-worker.ts), which loads both modules; the printer calls run on the page, on an
 * instance of its own of the printer module the worker compiled and posted (story E2-29), so the page never compiles
 * it. The worker reports the Studio module's build in `ready`. Where the worker posts no module, or could not start,
 * the page compiles the printer module itself, as it did before; where it could not start, the footer shows the Studio
 * build as unknown, and the Studio module and its glue stay out of the page's bundle. A worker that stops is replaced by a new one, started the same way, on the next
 * document call (story E2-32); the page keeps its own instance.
 */
export function loadPrinterSdk(diagnostics?: (event: SheetDiagnostic) => void): Promise<BrowserSdk> {
  return (instance ??= (async () => {
    const worker = startEngineWorker();
    const page = async (module: WebAssembly.Module | undefined, studioBuild: SdkBuildInfo | undefined) => {
      try {
        await initPrinters(module && { module_or_path: module });
      } catch (error) {
        worker.terminate?.();
        throw error;
      }
      return {
        ...createPrinterMethods(perf ? countedOnPage(printers, perf.page) : printers),
        buildInfo: studioBuild ?? UNKNOWN_STUDIO_BUILD,
      };
    };
    return startWorkerSdk(worker, page, {
      diagnostics,
      onCall: perf && ((call) => perf[call]++),
      startWorker: startEngineWorker,
    });
  })());
}

/** Starts an engine worker: the first, and each that replaces one that stopped. */
function startEngineWorker(): EngineWorkerEndpoint {
  const worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
  if (!perf) return worker;
  perf.workers++;
  latestWorker = worker;
  worker.addEventListener('message', ({ data }: MessageEvent<{ type?: unknown; name?: unknown } | null>) => {
    if (data?.type !== 'mb-perf-worker-call' || typeof data.name !== 'string') return;
    perf.worker.push(data.name);
    if (data.name !== perf.crashOn) return;
    // Killed as the call starts there. A terminated worker tells the page nothing, so the test reports the death
    // as the browser reports a worker that throws an error it does not catch. The event goes first: WebKit drops
    // an event dispatched on a worker it has terminated (docs/engine-worker-browsers.md).
    perf.crashOn = undefined;
    worker.dispatchEvent(new Event('error'));
    worker.terminate();
  });
  return countedWorker(worker, perf);
}

/** A module of the page, with each of its functions that the page calls recorded by name (test mode only). */
function countedOnPage<T extends object>(module: T, calls: string[]): T {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          calls.push(name);
          return (value as (...input: unknown[]) => unknown)(...args);
        }
      : value,
  ]);
  return Object.fromEntries(entries) as T;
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
    terminate: worker.terminate.bind(worker),
  };
}

/** The engine worker started last, for `trapNext` (test mode only). */
let latestWorker: Worker | undefined;

/**
 * Call counters read by tests/browser/perf.spec.ts, and the module functions the page and the worker called, in order,
 * read by tests/browser/engine-worker.spec.ts, with the size of each message to and from the engine worker, the
 * workers started, the hook that kills one and the one that makes its module trap; compiled out of production builds.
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
        workers: 0,
        trapNext(name: string) {
          // Straight to the worker: the test's message is not counted among the engine's.
          latestWorker?.postMessage({ type: 'mb-test-trap', name });
        },
        reset() {
          this.render = 0;
          this.measure = 0;
          this.materialize = 0;
          this.page.length = 0;
          this.worker.length = 0;
          this.posted.length = 0;
          this.received.length = 0;
          this.workers = 0;
          this.crashOn = undefined;
        },
      })
    : undefined;
