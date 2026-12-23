// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Today's printer SDK adapter in a worker (story E2-28). `serveEngine` runs in the engine worker: it adapts the
 * module its host loads there (`createPrinterSdk`) and serves the v5 document methods (`DOCUMENT_METHODS`) over the
 * dispatcher of `host.ts`. `createWorkerSdk` runs on the page: it returns a `BrowserSdk` whose document methods call
 * the worker through the host client, and whose printer methods (`executePlan`, `statusPlan`, `parseStatus`,
 * `mediaPresets`, `printerDefinitions`) and `buildInfo` are the page's own adapter's. The host loads the module on
 * both sides, because this package does not depend on the SDK (E0-16). The worker compiles it once (story E2-29):
 * it makes the page's calls once and posts the `WebAssembly.Module` in `ready`, and `startWorkerSdk` makes the page's
 * adapter from it, so the page never compiles it; where `ready` carries none, the page compiles the module itself.
 *
 * What crosses, besides the arguments and results the method table types:
 *
 * - **Resolution stamps and proxies.** The arguments are plain data, as the table types them. A continuous document
 *   resolved for output also carries its stamp under a symbol (`RESOLVED_LABEL_DOCUMENT`), which a structured clone
 *   drops, and an argument held in Svelte state (`$state`) is a proxy, which `postMessage` cannot clone at all; the
 *   adapter on the page took both. So the page copies the arguments into plain arrays and objects, reading them as
 *   the adapter would, and sends each stamp beside them with the path of its document; the worker attaches it again
 *   under the symbol before it calls the adapter. Nothing in the arguments themselves is renamed or read as a stamp.
 * - **Errors**, with today's text until E2-36 gives them fixed messages (question 9). The adapter throws
 *   `DocumentMaterializationError`s, `ContinuousMediaError`s, other `Error`s (some with the SDK's `code`, such as the
 *   sheet errors; some built-in, such as a `TypeError` or a `DOMException` from the canvas) and the Rust error's
 *   text as a string. The worker sends each as an `EngineError` whose code names the kind (`v5.materialization.<code>`,
 *   `v5.continuous.<code>`, `v5.error.<code>`, `v5.js.<name>`, `v5.dom.<name>`, `v5.error`, `v5.text`) and whose
 *   message is the thrown message, and the page throws the same kind again: the class with its `code`, the built-in
 *   class of that name, an `Error`, or the string itself, so `String(error)` reads as it did. A string stays a string
 *   because two call sites read the difference (`LaPostePanel.svelte` shows `String(error)`, the Sheets review shows
 *   only an `Error`'s message). The host's own `engine.cancelled` becomes an `AbortError`, as on the page
 *   (`callCancelled`). Anything else, and `engine.unknown`, become an `Error` with the code's message, so no call site
 *   shows "[object Object]". `DocumentMaterializationError.details` does not cross: nothing reads it.
 * - **Cancellation** (story E2-30). The preview's and the batches' methods take a last `SdkCall` (`CALL_PARAMETERS`),
 *   which stays on the page: its `signal` cancels the host call, so a stale call still queued never reaches the
 *   module, and the page's promise rejects at once. A long job is a loop of such calls on the page (a chunk of a batch
 *   PDF or of a zone batch each), so whatever the page asks for while a chunk runs is queued before the next chunk.
 *   A cancelled call may never have run, so the resources it put are put again by the next call that needs them.
 * - **Resources**, once each (story E2-31, `resource-store.ts`). A call posts its documents with the data of each
 *   resource and embedded font the worker already holds emptied, and a resource it does not hold yet beside them, once;
 *   a La Poste PDF of 64 KiB or more goes once too, for the inspection and every slot. A materialized record comes back
 *   without the template's artwork, which the page writes back. A call that names a resource the worker lacks (a full
 *   store, a new worker) fails with `resource.missing` before the adapter runs, and the page sends the call again
 *   once, with the resources it names; still missing, it fails with `engine.unknown`.
 * - **Diagnostics.** The sheet methods report to the adapter's `diagnostics` callback, which cannot cross: the
 *   worker posts each event as a message of its own, before the call's answer, and the page calls the callback.
 * - **Call counts.** `onCall` counts on the page, before the call is posted.
 */
import {
  ContinuousMediaError,
  RESOLVED_LABEL_DOCUMENT,
  type ContinuousErrorCode,
  type ResolutionStamp,
} from '../core/continuous.js';
import {
  CALL_PARAMETERS,
  DOCUMENT_METHODS,
  type DocumentMethod,
  type DocumentMethods,
  type DocumentParameters,
} from './document-methods.js';
import { isEngineError, type EngineError } from './engine.js';
import {
  cancelledError,
  createHostClient,
  serveHost,
  unknownError,
  type HostDispatcher,
  type HostEndpoint,
  type HostHandlers,
} from './host.js';
import { DocumentMaterializationError } from './materialization.js';
import {
  createResourceSender,
  createResourceStore,
  RESOURCE_MISSING,
  type WireResource,
  type WireResources,
} from './resource-store.js';
import {
  callCancelled,
  createPrinterSdk,
  type BrowserSdk,
  type PrinterSdkCall,
  type PrinterSdkOptions,
  type PrinterSdkWasm,
  type SdkBuildInfo,
} from './printer-sdk-adapter.js';
import type { SdkCall, SheetDiagnostic } from './sdk-types.js';

// ---------------------------------------------------------------------------------------------------------------
// Errors

const TEXT = 'v5.text';
const ERROR = 'v5.error';
const CODED = 'v5.error.';
const MATERIALIZATION = 'v5.materialization.';
const CONTINUOUS = 'v5.continuous.';
const JS = 'v5.js.';
const DOM = 'v5.dom.';
/** The longest message `isEngineError` accepts. */
const MAX_MESSAGE = 1_024;

/**
 * The built-in errors whose class crosses by name, so that `String(error)` keeps it ("TypeError: ..."). Codes are lower
 * case, so each table maps the code's name back to the class's.
 */
const byCode = (names: string[]) => new Map(names.map((name) => [name.toLowerCase(), name]));
const JS_ERRORS = byCode([
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  'CompileError',
  'LinkError',
  'RuntimeError',
]);
const WEBASSEMBLY_ERRORS = new Set(['CompileError', 'LinkError', 'RuntimeError']);
const DOM_ERRORS = byCode([
  'AbortError',
  'DataCloneError',
  'DataError',
  'EncodingError',
  'IndexSizeError',
  'InvalidAccessError',
  'InvalidCharacterError',
  'InvalidStateError',
  'NetworkError',
  'NotAllowedError',
  'NotFoundError',
  'NotReadableError',
  'NotSupportedError',
  'OperationError',
  'QuotaExceededError',
  'SecurityError',
  'SyntaxError',
  'TimeoutError',
  'UnknownError',
]);
const isDomException = (error: unknown): error is DOMException =>
  typeof DOMException === 'function' && error instanceof DOMException;

const wireError = (code: string, message: string): EngineError => ({
  version: 1,
  code,
  message: message.length > MAX_MESSAGE ? `${message.slice(0, MAX_MESSAGE - 1)}…` : message,
});

/**
 * The `EngineError` the worker answers with for a value the v5 adapter threw: its kind in the code, its message as
 * it is (cut to 1,024 characters, the most the wire carries). A code the wire cannot carry falls back to the kind
 * without it; a value of no known kind becomes `engine.unknown`.
 */
function adapterEngineError(error: unknown): EngineError {
  let kind: string;
  let code: string | undefined;
  let message: string;
  if (error instanceof DocumentMaterializationError)
    [kind, code, message] = [MATERIALIZATION, error.code, error.message];
  else if (error instanceof ContinuousMediaError) [kind, code, message] = [CONTINUOUS, error.code, error.message];
  else if (isDomException(error) && DOM_ERRORS.has(error.name.toLowerCase()))
    [kind, code, message] = [DOM, error.name.toLowerCase(), error.message];
  else if (error instanceof Error) {
    const own = (error as Error & { code?: unknown }).code;
    if (typeof own === 'string') [kind, code, message] = [CODED, own, error.message];
    else if (error.name !== 'Error' && JS_ERRORS.get(error.name.toLowerCase()) === error.name)
      [kind, code, message] = [JS, error.name.toLowerCase(), error.message];
    else [kind, message] = [ERROR, error.message];
  } else if (typeof error === 'string') [kind, message] = [TEXT, error];
  else return unknownError();
  if (code !== undefined) {
    const coded = wireError(kind + code, message);
    if (isEngineError(coded)) return coded;
  }
  return wireError(kind === TEXT ? TEXT : ERROR, message);
}

/** The built-in error class named `name`, or `Error` where this realm has none (WebAssembly's, in an old browser). */
function builtIn(name: string, message: string): Error {
  const scope = (WEBASSEMBLY_ERRORS.has(name) ? globalThis.WebAssembly : globalThis) as unknown as Record<
    string,
    (new (message: string) => Error) | undefined
  >;
  const Class = scope?.[name];
  return typeof Class === 'function' ? new Class(message) : Object.assign(new Error(message), { name });
}

/** What the page throws for an error from the worker: the kind the adapter threw there, with the same message. */
function adapterThrown(error: EngineError): unknown {
  const { code, message } = error;
  if (code === TEXT) return message;
  if (code === cancelledError().code) return callCancelled();
  if (code.startsWith(MATERIALIZATION)) return new DocumentMaterializationError(code.slice(MATERIALIZATION.length));
  if (code.startsWith(CONTINUOUS))
    return new ContinuousMediaError(code.slice(CONTINUOUS.length) as ContinuousErrorCode, message);
  if (code.startsWith(CODED)) return Object.assign(new Error(message), { code: code.slice(CODED.length) });
  const js = code.startsWith(JS) ? JS_ERRORS.get(code.slice(JS.length)) : undefined;
  if (js) return builtIn(js, message);
  const dom = code.startsWith(DOM) ? DOM_ERRORS.get(code.slice(DOM.length)) : undefined;
  if (dom)
    return typeof DOMException === 'function'
      ? new DOMException(message, dom)
      : Object.assign(new Error(message), { name: dom });
  return new Error(message);
}

// ---------------------------------------------------------------------------------------------------------------
// Arguments

/** A resolution stamp and where its document is in the arguments: array indices and object keys, from the top. */
interface WireStamp {
  path: (string | number)[];
  stamp: ResolutionStamp;
}
/**
 * What a call of the document methods posts: the arguments as plain data, and beside them the resolution stamps
 * that a structured clone would drop and the resources the arguments share with the worker's store. What it answers:
 * the result, and the resources it shares back.
 */
type WireMethods = {
  [M in DocumentMethod]: {
    args: [args: DocumentMethods[M]['args'], stamps: WireStamp[], resources: WireResources];
    result: [result: DocumentMethods[M]['result'], shared: WireResource[]];
  };
};

const isPlainObject = (value: object): value is Record<string, unknown> => {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

/**
 * The page's copy of a call's arguments, for the structured clone: plain arrays and objects, read through any proxy,
 * with each resolution stamp found added to `stamps`. Other values are left to the clone, which copies bytes and
 * dates; the arguments are plain data, as the method table types them.
 */
function toWire(value: unknown, stamps: WireStamp[], path: (string | number)[] = []): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map((item, index) => toWire(item, stamps, [...path, index]));
  if (!isPlainObject(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) copy[key] = toWire(value[key], stamps, [...path, key]);
  const stamp = Object.hasOwn(value, RESOLVED_LABEL_DOCUMENT)
    ? (value as Record<symbol, ResolutionStamp>)[RESOLVED_LABEL_DOCUMENT]
    : undefined;
  if (stamp) stamps.push({ path, stamp: { ...stamp } });
  return copy;
}

/** The worker's side of `toWire`: attaches each stamp to its document again, as `continuous-media.ts` attached it. */
function restoreStamps(args: unknown, stamps: WireStamp[]): void {
  for (const { path, stamp } of stamps) {
    let target = args;
    for (const step of path)
      target = typeof target === 'object' && target !== null ? (target as Record<string, unknown>)[step] : undefined;
    if (typeof target !== 'object' || target === null || Object.hasOwn(target, RESOLVED_LABEL_DOCUMENT)) continue;
    Object.defineProperty(target, RESOLVED_LABEL_DOCUMENT, {
      value: Object.freeze(stamp),
      enumerable: false,
      configurable: false,
      writable: false,
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Worker and page

/** Worker to page, beside the host's messages: an event for the page's `diagnostics` callback. */
interface DiagnosticsMessage {
  type: 'sdk-diagnostics';
  event: SheetDiagnostic;
}
const isDiagnostics = (value: unknown): value is DiagnosticsMessage =>
  typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'sdk-diagnostics';

/**
 * What the engine worker's `load` gives when it compiled the module itself (story E2-29): the functions of the
 * instance, and the `WebAssembly.Module` they come from, which `ready` posts for the page to instantiate.
 */
export interface CompiledPrinterSdk {
  wasm: PrinterSdkWasm;
  module: WebAssembly.Module;
}

const isCompiled = (loaded: PrinterSdkWasm | CompiledPrinterSdk): loaded is CompiledPrinterSdk =>
  'module' in loaded && loaded.module instanceof WebAssembly.Module;

/**
 * Compiles the module a fetch gives, as the wasm-bindgen glue's `init()` does: while it downloads where the browser
 * can (`compileStreaming`), and from its bytes where `compileStreaming` is missing (Safari before 15) or refuses a
 * response the server did not send as `application/wasm`. A module sent as `application/wasm` that does not compile
 * fails as it is; so does a fetch that did not succeed.
 */
export async function compileModule(source: Response | PromiseLike<Response>): Promise<WebAssembly.Module> {
  const response = await source;
  if (!response.ok)
    throw new Error(`failed to fetch Wasm: ${response.status} ${response.statusText} fetching '${response.url}'`);
  if (typeof WebAssembly.compileStreaming === 'function')
    try {
      return await WebAssembly.compileStreaming(response.clone());
    } catch (error) {
      if (response.headers.get('Content-Type') === 'application/wasm') throw error;
    }
  return WebAssembly.compile(await response.arrayBuffer());
}

/** A Brother status frame with a valid header and a 62 mm roll: the warm-up's status reading. */
function warmUpStatus(): Uint8Array {
  const frame = new Uint8Array(32);
  frame.set([0x80, 0x20, 0x42, 0x34]);
  frame[10] = 62;
  return frame;
}

/**
 * Makes the calls the page makes on its own instance once, in the worker, before the module is posted: V8 compiles
 * each WebAssembly function on its first call and keeps the code in the module, so the page instantiates a module
 * whose functions are compiled already, and its first calls do not stall it (spike S3). These are `buildInfo`, which
 * `createPrinterSdk` called, the printer catalogue and, for one printer of each protocol, its media, its status plan
 * and a status reading. A call that fails has compiled what it ran all the same. `executePlan` is left out: it needs a
 * printer, and a print waits on the printer anyway.
 */
async function warmUp(sdk: BrowserSdk): Promise<void> {
  const attempt = async (call: () => Promise<unknown> | undefined) => {
    try {
      await call();
    } catch {
      // What the call ran is compiled all the same.
    }
  };
  const printers = await sdk.printerDefinitions().catch(() => []);
  const byProtocol = new Map(printers.map((printer) => [printer.protocols[0], printer]));
  for (const printer of byProtocol.values()) {
    await attempt(() => sdk.mediaPresets?.(printer));
    await attempt(() => sdk.statusPlan?.(printer));
    await attempt(() => sdk.parseStatus?.(printer, [warmUpStatus()]));
  }
}

/**
 * Serves today's adapter in the engine worker. `load` returns the printer SDK's module once its `init()` has run, or
 * that module with the `WebAssembly.Module` it compiled (`CompiledPrinterSdk`, story E2-29): then the worker makes the
 * page's calls once (`warmUp`) and posts the module in `ready`, for the page to instantiate instead of compiling it.
 * `serveEngine` listens before it is called, so a call the page posts meanwhile waits in the queue. If `load` fails,
 * every call fails with its error. `endpoint` is the worker's global scope unless a test passes a port.
 */
export function serveEngine(
  load: () => PrinterSdkWasm | CompiledPrinterSdk | Promise<PrinterSdkWasm | CompiledPrinterSdk>,
  endpoint: HostEndpoint = globalThis as unknown as HostEndpoint,
): HostDispatcher {
  const diagnostics = (event: SheetDiagnostic) => {
    try {
      endpoint.postMessage({ type: 'sdk-diagnostics', event } satisfies DiagnosticsMessage, []);
    } catch {
      // The page is gone: nobody reads the event, and the call goes on.
    }
  };
  const store = createResourceStore();
  return serveHost<WireMethods, SdkBuildInfo>(endpoint, async () => {
    let loaded: PrinterSdkWasm | CompiledPrinterSdk;
    try {
      loaded = await load();
    } catch (error) {
      throw adapterEngineError(error);
    }
    const { wasm, module } = isCompiled(loaded) ? loaded : { wasm: loaded, module: undefined };
    const sdk = createPrinterSdk(wasm, { diagnostics });
    if (module) await warmUp(sdk);
    const handler =
      (method: DocumentMethod) =>
      async ([args, stamps, resources]: [readonly unknown[], WireStamp[], WireResources]): Promise<unknown> => {
        // Throws `resource.missing`, an `EngineError` the host passes on as it is.
        const received = store.receive(args, resources);
        let value: unknown;
        try {
          restoreStamps(args, stamps);
          const call = sdk[method] as (...input: unknown[]) => Promise<unknown>;
          value = await call(...args);
        } catch (error) {
          throw adapterEngineError(error);
        }
        return [value, store.strip(value, received)];
      };
    const handlers = Object.fromEntries(DOCUMENT_METHODS.map((method) => [method, handler(method)]));
    return { buildInfo: sdk.buildInfo, module, handlers: handlers as unknown as HostHandlers<WireMethods> };
  });
}

/** The side of the engine worker the page uses: a `Worker`, or a port in tests. */
export interface EngineWorkerEndpoint extends HostEndpoint {
  /** `error`: the worker could not load or start. */
  addEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
}

/**
 * The methods whose byte arguments of 64 KiB or more are shared with the worker's store: the La Poste PDF, which the
 * workflow passes to the inspection and then to every slot. A one-off import (`importFirstPdfPage`) is copied, as
 * the store would keep it for nothing.
 */
const SHARED_BYTES = new Set<DocumentMethod>(['inspectLaPoste', 'laPosteSlotDocument']);

/** The page's counter of each call `onCall` reports, by method. */
const COUNTED: Partial<Record<DocumentMethod, PrinterSdkCall>> = {
  render: 'render',
  measure: 'measure',
  materializeRecord: 'materialize',
};

/**
 * The `BrowserSdk` the page uses: the document methods call `serveEngine` in the worker at `worker`, the printer
 * methods and `buildInfo` are `page`'s, an adapter of the page's own module. `options` are what `createPrinterSdk`
 * takes; the worker reports `diagnostics` through the page.
 *
 * Calls need not wait for the worker to start: it queues them. If the worker fails to load before it is ready, every
 * call fails with `engine.unknown` (E2-32 replaces a worker that stops later).
 *
 * The app uses `startWorkerSdk`, which makes `page` from the module the worker posts; `createWorkerSdk` serves tests
 * and hosts that need no compiled module from the worker.
 */
export function createWorkerSdk(
  worker: EngineWorkerEndpoint,
  page: BrowserSdk,
  options: PrinterSdkOptions = {},
): BrowserSdk {
  return connectWorker(worker, options).withPage(page);
}

/**
 * `createWorkerSdk` with the page's adapter made from the module the worker posts in `ready` (story E2-29), so the
 * page never compiles it: `instantiate` gets that module, or `undefined` where `ready` carries none or the worker
 * could not start, and then compiles the module itself. Resolves once the worker is ready and the page's adapter is
 * made; a worker that failed to start fails the document calls as `createWorkerSdk` says, and the printer calls run
 * on the page's own module.
 */
export async function startWorkerSdk(
  worker: EngineWorkerEndpoint,
  instantiate: (module: WebAssembly.Module | undefined) => Promise<BrowserSdk>,
  options: PrinterSdkOptions = {},
): Promise<BrowserSdk> {
  const connection = connectWorker(worker, options);
  const module = await connection.client.ready.then(
    (ready) => (ready.module instanceof WebAssembly.Module ? ready.module : undefined),
    () => undefined,
  );
  return connection.withPage(await instantiate(module));
}

/** The page's side of the worker: the host client, and the `BrowserSdk` made once the page's adapter is there. */
function connectWorker(worker: EngineWorkerEndpoint, options: PrinterSdkOptions) {
  const { diagnostics, onCall } = options;
  const client = createHostClient<WireMethods, SdkBuildInfo>(worker, { transferArguments: false });
  const resources = createResourceSender();
  let started = false;
  const settled = () => {
    started = true;
  };
  client.ready.then(settled, settled);
  worker.addEventListener('error', () => {
    if (!started) client.close(unknownError());
  });
  worker.addEventListener('message', (event) => {
    if (isDiagnostics(event.data)) diagnostics?.(event.data.event);
  });

  const call =
    <M extends DocumentMethod>(method: M) =>
    async (...args: DocumentParameters<M>): Promise<DocumentMethods[M]['result']> => {
      // The `SdkCall`, where the method takes one, stays here: only the arguments before it cross.
      const index: number | undefined = Object.hasOwn(CALL_PARAMETERS, method)
        ? CALL_PARAMETERS[method as keyof typeof CALL_PARAMETERS]
        : undefined;
      const input = index === undefined ? args : args.slice(0, index);
      const { signal } = (index === undefined ? undefined : (args[index] as SdkCall | undefined)) ?? {};
      if (signal?.aborted) throw callCancelled();
      const counted = COUNTED[method];
      if (counted) onCall?.(counted);
      try {
        // Copied in the turn of the call: what the caller changes later never crosses, a retry included.
        const stamps: WireStamp[] = [];
        const plain = toWire(input, stamps) as DocumentMethods[M]['args'];
        const pending = SHARED_BYTES.has(method) ? resources.digest(plain) : undefined;
        const digests = pending ? await pending : new Map<string, string>();
        for (let attempt = 0; ; attempt++) {
          // Shared and posted in one turn: a resource put here is held for every call posted after this one.
          const { resources: shared, local, serial } = resources.share(plain, digests);
          try {
            const [value, back] = await client.call(method, [plain, stamps, shared] as WireMethods[M]['args'], {
              signal,
            });
            resources.restore(value, back, local);
            return value;
          } catch (error) {
            // A cancelled call may never have run, so the worker may never have stored what it put: put it again
            // with the next call that needs it. A key a later call has put since stays held.
            if (isEngineError(error) && error.code === cancelledError().code)
              resources.forget(
                shared.puts.map((put) => put.key),
                serial,
              );
            if (!isEngineError(error) || error.code !== RESOURCE_MISSING) throw error;
            // Still missing after the retry: nothing the page can do, and no message of its own to show.
            if (attempt > 0) throw unknownError();
            // The worker lacks a resource the page thought it held: put the call's resources again, once, from the
            // same copy of the arguments, its emptied data written back.
            resources.forget(local.keys(), serial);
            resources.restore(plain, shared.shared, local);
          }
        }
      } catch (error) {
        throw adapterThrown(isEngineError(error) ? error : unknownError());
      }
    };
  const documentMethods = Object.fromEntries(DOCUMENT_METHODS.map((method) => [method, call(method)])) as {
    [M in DocumentMethod]: (...args: DocumentParameters<M>) => Promise<DocumentMethods[M]['result']>;
  };
  const withPage = (page: BrowserSdk): BrowserSdk => ({
    ...documentMethods,
    buildInfo: page.buildInfo,
    // The adapter's methods read only its closure, never `this`, so they are taken as they are.
    executePlan: page.executePlan,
    statusPlan: page.statusPlan,
    parseStatus: page.parseStatus,
    mediaPresets: page.mediaPresets,
    printerDefinitions: page.printerDefinitions,
  });
  return { client, withPage };
}
