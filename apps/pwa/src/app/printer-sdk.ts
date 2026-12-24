// SPDX-License-Identifier: AGPL-3.0-or-later
import initPrinters, * as printers from '@makersbrain/printer-sdk/web';
// The module the glue would fetch itself; vite.config.ts names it, since the package exports no path to it.
import printerModuleUrl from '@makersbrain/printer-sdk/module.wasm?url';
import {
  compileModule,
  createInlineHost,
  createResourceRetainer,
  createPrinterMethods,
  parseBuildInfo,
  startWorkerSdk,
  warmUpPrinterMethods,
  type BrowserSdk,
  type EngineWorkerEndpoint,
  type InlineHost,
  type OpenDocument,
  type PostedModules,
  type SdkBuildInfo,
  type SheetDiagnostic,
  type StudioValidator,
} from '@makersbrain/studio-editor/engine';

let instance: Promise<BrowserSdk> | undefined;
let inline: InlineHost | undefined;
/** The engine workers' SDK, unwrapped, once `loadPrinterSdk` has resolved. */
let engine: (BrowserSdk & StudioValidator) | undefined;
/**
 * The hashes the open documents and running jobs use, sent to both hosts in the same turn (story E2-47).
 * `loadPrinterSdk` gives the SDK wrapped, so that a call made after a document was replaced posts the list first.
 */
const retainer = createResourceRetainer({
  retain(keep) {
    const sdk = engine;
    if (!sdk) return undefined;
    const pending = sdk.retainResources(keep);
    // The inline host's store, in the same turn: its calls are synchronous, so none is under way.
    try {
      inline?.retainResources(keep);
    } catch {
      // A trap there leaves the inline host as it is; the worker's list stands.
    }
    return pending;
  },
});

/**
 * Adds an open document to what the engine keeps (story E2-47): `source` gives its session, which changes when another
 * document replaces it, and the document; read it without tracking. The returned function closes it.
 */
export function openEngineDocument(source: () => OpenDocument | undefined): () => void {
  return retainer.open(source);
}
/**
 * The document of `source` is about to be replaced by a file the SDK checks first (story E2-47): the engine stops
 * keeping its resources at once. Call what it returns once the open has ended, however it ended.
 */
export function replacingEngineDocument(source: () => OpenDocument | undefined): () => void {
  return retainer.replacing(source);
}
/** An open document changed: a replaced one sends the list at once, an edit within a second. */
export function engineDocumentsChanged(): void {
  retainer.changed();
}
/**
 * The Studio build the footer shows where the engine worker could not start and so reported none. The page does not
 * compile the Studio module (story E2-34), so it does not load the module only to read its build.
 */
const UNKNOWN_STUDIO_BUILD: SdkBuildInfo = parseBuildInfo('{}');

/**
 * Loads the two WebAssembly SDKs once, each in its host (stories E2-34 and E2-45a); later calls share the first
 * adapter, and so its diagnostics callback. The document calls (render, measure, materialize, export, import) and a
 * print's render and plan run in the engine worker (engine-worker.ts), which compiles both modules. The printer calls
 * (status, presets, definitions and a print's execution) run on the page, on its instance of the printer module the
 * worker posts as soon as it has compiled and warmed it up (`startPrinters`), apart from `ready`: the page neither
 * compiles it nor warms it up. Where the worker's message comes without the module, or none comes because the worker
 * could not start or stopped first, the page compiles it itself and warms it up, as before E2-45a. That compile starts
 * only then, not at the page's start, so where the module is withheld (the `chromium-module-withheld` project) it may
 * start after `ready`.
 * The worker posts the compiled Studio module in `ready`, and the page instantiates it as its inline host
 * (`inlineHost`); where `ready` carries no module, or the worker could not start, the page has no inline host, and
 * never compiles the Studio module. The worker reports the Studio module's build in `ready`; where it could not start,
 * the footer shows that build as unknown. A worker that stops is replaced by a new one, started the same way, on the
 * next document call (story E2-32); the page keeps its own instances.
 *
 * Both modules load when the app starts. Loading the printer module only for the first print or printer view is left
 * to E5.
 */
export function loadPrinterSdk(diagnostics?: (event: SheetDiagnostic) => void): Promise<BrowserSdk> {
  return (instance ??= (async () => {
    const worker = startEngineWorker();
    const page = async ({ printers: posted, studio }: PostedModules) => {
      // The printer side starts as soon as its module comes, while the worker compiles the Studio module.
      const printerSide = posted.then(startPrinters);
      // Awaited below; a failure meanwhile is not unhandled.
      printerSide.catch(() => undefined);
      const { module: studioModule, buildInfo: studioBuild } = await studio;
      let methods: Awaited<typeof printerSide>;
      try {
        [methods, inline] = await Promise.all([printerSide, studioModule && startInlineHost(studioModule)]);
      } catch (error) {
        worker.terminate?.();
        throw error;
      }
      // The SDK resolves in a task of its own, so that the app's first printer calls and the render they cause do not
      // join the inline host's start in one long task (story E2-45a: since the page no longer warms the printer module
      // up, nothing else yields between them).
      await new Promise((resolve) => setTimeout(resolve, 0));
      return { ...methods, buildInfo: studioBuild ?? UNKNOWN_STUDIO_BUILD };
    };
    engine = await startWorkerSdk(worker, page, {
      diagnostics,
      onCall: perf && ((call) => perf[call]++),
      startWorker: startEngineWorker,
    });
    return retainer.wrap(engine);
  })());
}

/**
 * The page's inline host (story E2-34), once `loadPrinterSdk` has resolved: its own instance of the Studio module the
 * engine worker posted, or `undefined` where `ready` carried none or the worker could not start. It makes its first
 * `evaluate` calls as it starts (story E2-39); the editor keeps evaluating templates in TypeScript until E3, and the
 * host's resource store stays empty, though each retain reaches it (story E2-47).
 */
export function inlineHost(): InlineHost | undefined {
  return inline;
}

/**
 * Instantiates the printer module the engine worker posted (story E2-45a), which it compiled and warmed up, so that
 * the app's first calls compile nothing on the page. Where it posted none, or the page cannot instantiate the one it
 * posted, the page compiles the module while it downloads, instantiates it, and makes its first printer calls once,
 * each in a task of its own (`warmUpPrinterMethods`), so that the app's first calls do not compile its functions in
 * the task that also updates the page.
 */
async function startPrinters(module: WebAssembly.Module | undefined) {
  let posted = false;
  if (module)
    try {
      await initPrinters({ module_or_path: module });
      posted = true;
    } catch {
      // The glue keeps no half-made instance: the page's own compile below starts it afresh.
    }
  if (!posted) {
    await initPrinters({ module_or_path: await compileModule(fetch(printerModuleUrl)) });
    await warmUpPrinterMethods(createPrinterMethods(printers));
  }
  // The app's calls are counted in test mode; the warm-up's are not.
  return createPrinterMethods(perf ? countedOnPage(printers, perf.page) : printers);
}

/**
 * Instantiates the Studio module the engine worker compiled as the page's inline host. Its glue is loaded only then,
 * so a page whose worker posts no module loads none of the Studio SDK. An instance that fails to start, or whose
 * first `evaluate` calls do not give their results, leaves the page without an inline host; the editor does not use
 * it yet.
 */
async function startInlineHost(module: WebAssembly.Module): Promise<InlineHost | undefined> {
  try {
    const studio = await import('@makersbrain/studio-sdk/web');
    await studio.default({ module_or_path: module });
    return createInlineHost(studio);
  } catch {
    return undefined;
  }
}

/** Starts an engine worker: the first, and each that replaces one that stopped. */
function startEngineWorker(): EngineWorkerEndpoint {
  const worker = new Worker(new URL('./engine-worker.ts', import.meta.url), { type: 'module' });
  if (!perf) return worker;
  perf.workers++;
  latestWorker = worker;
  worker.addEventListener(
    'message',
    ({ data }: MessageEvent<{ type?: unknown; name?: unknown; json?: unknown } | null>) => {
      if (data?.type !== 'mb-perf-worker-call' || typeof data.name !== 'string') return;
      perf.worker.push(data.name);
      perf.workerJson.push(typeof data.json === 'number' ? data.json : 0);
      if (data.name !== perf.crashOn) return;
      // Killed as the call starts there. A terminated worker tells the page nothing, so the test reports the death
      // as the browser reports a worker that throws an error it does not catch. The event goes first: WebKit drops
      // an event dispatched on a worker it has terminated (docs/engine-worker-browsers.md).
      perf.crashOn = undefined;
      worker.dispatchEvent(new Event('error'));
      worker.terminate();
    },
  );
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
        workerJson: [],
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
          this.workerJson.length = 0;
          this.posted.length = 0;
          this.received.length = 0;
          this.workers = 0;
          this.crashOn = undefined;
        },
      })
    : undefined;
