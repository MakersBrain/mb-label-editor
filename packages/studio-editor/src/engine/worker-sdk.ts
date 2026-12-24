// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Today's SDK adapter in a worker (story E2-28), each module in its host (stories E2-34 and E2-45a). `serveEngine` runs
 * in the engine worker: it adapts the Studio module its host loads there (`createStudioMethods`) and the printer
 * module's plan (`createPrinterMethods`), and serves the v5 document methods and the print (`DOCUMENT_METHODS`) over
 * the dispatcher of `host.ts`. `createWorkerSdk` runs on the page: it returns a `BrowserSdk` whose document methods
 * call the worker through the host client, and whose printer methods (`executePlan`, `statusPlan`, `parseStatus`,
 * `mediaPresets`, `printerDefinitions`, `printerBuildInfo`) are the page's own, of its instance of the printer module
 * (`PageSdk`). A print runs in the worker, which holds both modules (`createPrintPlanner`): it renders each document
 * to a page and plans the pages, so the pages never cross, and transfers the plan's writes to the page; the page sends
 * the job's documents in parts (`createPrintMethods`). Its `buildInfo` is the Studio module's, as the worker reports it
 * in `ready`. The host loads the modules, because this package depends on neither SDK (E0-16).
 *
 * The worker compiles each module once (stories E2-29 and E2-45a). It compiles the printer module beside the Studio
 * module, makes the page's printer calls and a one-page plan on it (`warmUpPrinterMethods`), and posts it in a message
 * of its own (`EnginePrinterModule`) as soon as it is warm, apart from `ready`, which does not wait for it. It makes
 * the inline host's calls once on
 * the Studio module (`createInlineHost`) and posts it in `ready`. `startWorkerSdk` hands both to the page, which
 * instantiates them, the first for its printer methods, the second as the inline host, and compiles neither. Where the
 * printer module's message comes without it, or the worker could not start or stopped before it came, the page
 * compiles the printer module itself;
 * where `ready` carries no Studio module, the page has no inline host.
 *
 * PDF and La Poste imports run in the Studio SDK's PDF module (story E2-38), which only the worker loads, on the first
 * import (`EngineModules.loadPdf`): the page never fetches it, and neither does a worker before its first import.
 *
 * What crosses, besides the arguments and results the method table types:
 *
 * - **Resolution stamps and proxies.** The arguments are plain data, as the table types them. A continuous document
 *   resolved for output also carries its stamp under a symbol (`RESOLVED_LABEL_DOCUMENT`), which a structured clone
 *   drops, and an argument held in Svelte state (`$state`) is a proxy, which `postMessage` cannot clone at all; the
 *   adapter on the page took both. So the page copies the arguments into plain arrays and objects, reading them as
 *   the adapter would, and sends each stamp beside them with the path of its document; the worker attaches it again
 *   under the symbol before it calls the adapter. Nothing in the arguments themselves is renamed or read as a stamp.
 * - **Errors.** The Studio module throws the wire error of a code with its fixed message (story E2-36), which the
 *   adapter throws as a `StudioSdkError` (`studio-errors.ts`), or as a `DocumentMaterializationError` with the
 *   editor's own message for a materialization. The worker sends a `StudioSdkError` as the `EngineError` it was, and
 *   the page throws a `StudioSdkError` again, whose message, and `String(error)`, is the code's message (question 9).
 *   The adapter also throws `DocumentMaterializationError`s, `ContinuousMediaError`s, other `Error`s (some with a
 *   `code`; some built-in, such as a `TypeError` or a `DOMException` from the canvas) and strings. The worker sends each
 *   as an `EngineError` whose code names the kind (`v5.materialization.<code>`, `v5.continuous.<code>`,
 *   `v5.error.<code>`, `v5.js.<name>`, `v5.dom.<name>`, `v5.error`, `v5.text`) and whose message is the thrown
 *   message, and the page throws the same kind again: the class with its `code`, the built-in class of that name, an
 *   `Error`, or the string itself, so `String(error)` reads as it did. The host's own `engine.cancelled` becomes an
 *   `AbortError`, as on the page (`callCancelled`). Anything else, and `engine.unknown`, become an `Error` with the
 *   code's message, so no call site shows "[object Object]". `DocumentMaterializationError.details` does not cross:
 *   nothing reads it.
 * - **Cancellation** (story E2-30). The preview's and the batches' methods take a last `SdkCall` (`CALL_PARAMETERS`),
 *   which stays on the page: its `signal` cancels the host call, so a stale call still queued never reaches the
 *   module, and the page's promise rejects at once. A long job is a loop of such calls on the page (a chunk of a batch
 *   PDF or of a zone batch each), so whatever the page asks for while a chunk runs is queued before the next chunk.
 *   A cancelled call may never have run, so the resources it put are put again by the next call that needs them.
 * - **Resources**, once each (stories E2-31 and E2-35, `resource-store.ts`). A call posts its documents with the data
 *   of each resource and embedded font the worker already holds emptied, and a resource it does not hold yet beside
 *   them, once; a La Poste PDF of 64 KiB or more goes once too, for the inspection and every slot. The worker puts each
 *   resource into the Studio module's store once (`putResource`), which hashes it once, and calls the module with the
 *   documents as they came, their data empty: the module reads it from its store. A materialized record comes back
 *   without the template's artwork, which the page writes back. A call that names a resource the worker lacks fails
 *   with `resource.missing` before the adapter runs, and so does a call whose module answers `resource.missing`; the
 *   page sends the call again once, with the resources it names; still missing, it fails with `engine.unknown`. The
 *   module's `resource.missing` for data the page did not empty is the document's own, which the page throws as the
 *   `StudioSdkError` the inline host throws, without a retry. Its message is the same as the worker's own. A new
 *   worker (below) starts with an empty store and the page with an empty set of what it holds, so each resource goes
 *   to it again with the first call that needs it. `retainResources` (story E2-47) keeps in the module's store only
 *   the hashes it lists; once the module has, the worker forgets the keys it dropped and answers them, and the page
 *   forgets them too, so the next call that names one puts it again.
 * - **Crashes** (story E2-32). A worker that throws an error it does not catch, whose module traps, or that is
 *   terminated stops for good: the page fails every call pending there with `engine.crashed`, whose message ("The
 *   label engine stopped. Try again.") the page throws as an `Error`, and the next call starts a new worker the way
 *   the first one started (`startWorker`).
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
  boundDocument,
  CALL_PARAMETERS,
  DOCUMENT_METHODS,
  type DocumentMethod,
  type DocumentMethods,
  type DocumentParameters,
} from './document-methods.js';
import { crashedError, isEngineError, type EngineError, type EnginePrinterModule } from './engine.js';
import {
  cancelledError,
  createHostClient,
  isTrap,
  serveHost,
  unknownError,
  type HostClient,
  type HostDispatcher,
  type HostEndpoint,
  type HostHandlers,
} from './host.js';
import { createInlineHost } from './inline-host.js';
import { DocumentMaterializationError } from './materialization.js';
import { PrinterModuleError } from './printer-error.js';
import {
  createResourceSender,
  createResourceStore,
  RESOURCE_MISSING,
  resourceMissingError,
  type ReceivedCall,
  type ResourceSender,
  type WireResource,
  type WireResources,
} from './resource-store.js';
import {
  callCancelled,
  createPrinterMethods,
  createPrintMethods,
  createPrintPlanner,
  createStudioMethods,
  warmUpPrinterMethods,
  type BrowserSdk,
  type PagePlanner,
  type PrinterMethods,
  type PrinterSdkCall,
  type PrinterSdkWasm,
  type PrintPlanner,
  type PdfSdkWasm,
  type PrinterSdkOptions,
  type SdkBuildInfo,
  type StudioSdkWasm,
  type StudioValidator,
} from './printer-sdk-adapter.js';
import type { SdkCall, SheetDiagnostic } from './sdk-types.js';
import { STUDIO_ERROR_CODES, StudioSdkError } from './studio-errors.js';

// ---------------------------------------------------------------------------------------------------------------
// Errors

const TEXT = 'v5.text';
const ERROR = 'v5.error';
const CODED = 'v5.error.';
const MATERIALIZATION = 'v5.materialization.';
const CONTINUOUS = 'v5.continuous.';
const JS = 'v5.js.';
const DOM = 'v5.dom.';
const PRINTER = 'v5.printer.';
/** The codes of the Studio module's own errors, which cross as they are (story E2-36). */
const STUDIO_CODES: ReadonlySet<string> = new Set(STUDIO_ERROR_CODES);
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
 * The `EngineError` the worker answers with for a value the v5 adapter threw. The Studio module's own error (a
 * `StudioSdkError`) is the wire error it was. Any other has its kind in the code and its message as it is (cut to 1,024
 * characters, the most the wire carries). A code the wire cannot carry falls back to the kind without it; a value of no
 * known kind becomes `engine.unknown`.
 */
function adapterEngineError(error: unknown): EngineError {
  // The worker's own (`engine.unknown`, or the error of a printer module that could not load) is passed on as it is,
  // and so is the module's wire error that `validateV6` rejects with (story E2-40).
  if (isEngineError(error)) return error;
  if (error instanceof StudioSdkError) {
    const wire = error.toEngineError();
    if (isEngineError(wire) && STUDIO_CODES.has(wire.code)) return wire;
  }
  // The printer module's own error (story E2-37), which a print plans with in the worker since story E2-45a: its code
  // under a kind of its own, since the two modules share some codes, with its message and details.
  if (error instanceof PrinterModuleError) {
    const wire: EngineError = {
      ...wireError(PRINTER + error.code, error.message),
      ...(error.details && { details: error.details }),
    };
    if (isEngineError(wire)) return wire;
  }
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

/**
 * What the page throws for an error from the worker: the kind the adapter threw there, with the same message, and a
 * `StudioSdkError` for the Studio module's own error.
 */
function adapterThrown(error: EngineError): unknown {
  const { code, message } = error;
  if (STUDIO_CODES.has(code)) return new StudioSdkError(error);
  if (code.startsWith(PRINTER)) return new PrinterModuleError({ ...error, code: code.slice(PRINTER.length) });
  // The Studio module no longer throws strings (story E2-36): only an adapter or test that throws one reaches this.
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
 * the result, the resources it shares back, and for `retainResources` the keys the worker dropped (story E2-47).
 */
type WireMethods = {
  [M in DocumentMethod]: {
    args: [args: DocumentMethods[M]['args'], stamps: WireStamp[], resources: WireResources];
    result: [result: DocumentMethods[M]['result'], shared: WireResource[], dropped?: string[]];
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
const isPrinterModule = (value: unknown): value is EnginePrinterModule =>
  typeof value === 'object' && value !== null && (value as { type?: unknown }).type === 'printer-module';

/**
 * What the engine worker's `load` gives (story E2-34): the functions of its instance of the Studio module, and, where
 * it compiled the module itself (story E2-29), that `WebAssembly.Module`, which `ready` posts for the page to
 * instantiate as the inline host. It also gives how to load the PDF module (story E2-38), which `serveEngine` calls
 * only once a PDF or La Poste import needs it.
 */
export interface EngineModules {
  studio: StudioSdkWasm;
  /** The compiled Studio module. */
  module?: WebAssembly.Module;
  /**
   * Fetches, compiles and initialises the PDF module, and gives its functions. `serveEngine` calls it on the first
   * import and keeps what it gives for the later ones; after a load that failed, the next import calls it again.
   */
  loadPdf?: () => Promise<PdfSdkWasm>;
}

/**
 * What the engine worker's `loadPrinters` gives (story E2-45a): the functions of its instance of the printer module,
 * and the compiled `WebAssembly.Module`, which the worker posts for the page to instantiate for its printer methods.
 */
export interface PrinterModules {
  printers: PrinterSdkWasm;
  /** The compiled printer module. */
  module?: WebAssembly.Module;
}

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

/**
 * Makes the calls the inline host makes on its own instance once, in the worker, before the module is posted: V8
 * compiles each WebAssembly function on its first call and keeps the code in the module, so the page instantiates a
 * module whose functions are compiled already, and its first calls do not stall it (spike S3). The inline host makes
 * its calls as it starts (`createInlineHost`): `buildInfo`, and `evaluate` (story E2-39) on templates that run every
 * transform and a failure; E4 adds `measureText` there. A call that fails has compiled what it ran all the same.
 */
function warmUp(studio: StudioSdkWasm): void {
  try {
    createInlineHost(studio);
  } catch {
    // What the call ran is compiled all the same.
  }
}

/** A `resource.missing` the module threw, and the `sha256` of the resource its field names in the call's JSON. */
interface ModuleMissing {
  error: EngineError;
  sha256: string | undefined;
}

/** The `sha256` of the resource whose data `field` (a JSON pointer) names in one of the JSON texts of `args`. */
function sha256Named(args: unknown[], field: string | undefined): string | undefined {
  const steps = field
    ?.split('/')
    .slice(1, -1)
    .map((step) => step.replaceAll('~1', '/').replaceAll('~0', '~'));
  if (!steps) return undefined;
  for (const arg of args) {
    if (typeof arg !== 'string') continue;
    let value: unknown;
    try {
      value = JSON.parse(arg);
    } catch {
      continue;
    }
    for (const step of steps) value = typeof value === 'object' && value !== null ? (value as never)[step] : undefined;
    const sha256 = (value as { sha256?: unknown } | undefined)?.sha256;
    if (typeof sha256 === 'string') return sha256;
  }
  return undefined;
}

/**
 * Whether `error`, a `resource.missing`, is the worker's: it has no field (a path too long to name) or names the path
 * of data the call shared.
 */
function sharedField(shared: readonly WireResource[], error: EngineError): boolean {
  const field = error.details?.field;
  return field === undefined || shared.some(({ path }) => resourceMissingError(path).details?.field === field);
}

/**
 * The functions of `module`, each of which keeps the `resource.missing` it throws (story E2-35), for `take`: the
 * adapter turns a module error into a `StudioSdkError` (story E2-36) or one of its own (`materialize.unknown`), and the
 * page retries only on the code. So the watch wraps the module itself, inside the adapter's `withStudioErrors`, where
 * the error is still the module's plain wire error.
 */
function missingWatch<T extends object>(module: T): { module: T; take(): ModuleMissing | undefined } {
  let missing: ModuleMissing | undefined;
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          try {
            return (value as (...input: unknown[]) => unknown)(...args);
          } catch (error) {
            if (isEngineError(error) && error.code === RESOURCE_MISSING)
              missing ??= { error, sha256: sha256Named(args, error.details?.field) };
            throw error;
          }
        }
      : value,
  ]);
  return {
    module: Object.fromEntries(entries) as T,
    take() {
      const taken = missing;
      missing = undefined;
      return taken;
    },
  };
}

/**
 * The trap of a module whose functions `guard` wraps: once one of them traps, the guard keeps the error, and every
 * later call of any of them throws `engine.crashed` without running. A trap is caught where the function returns,
 * before the adapter can wrap it in an error of its own (`materialize.unknown`, for one).
 */
interface TrapGuard {
  readonly trap: unknown;
  readonly trapped: boolean;
  guard<T extends object>(module: T): T;
  /** Counts `error` as a trap where it is one, though no guarded function threw it (the adapter ran out of stack). */
  note(error: unknown): void;
}
function trapGuard(): TrapGuard {
  let trapped = false;
  let trap: unknown;
  const caught = (error: unknown) => {
    if (!trapped && isTrap(error)) [trapped, trap] = [true, error];
    return error;
  };
  return {
    get trap() {
      return trap;
    },
    get trapped() {
      return trapped;
    },
    note: caught,
    guard(module) {
      const entries = Object.entries(module).map(([name, value]) => [
        name,
        typeof value === 'function'
          ? (...args: unknown[]) => {
              if (trapped) throw crashedError();
              let result: unknown;
              try {
                result = (value as (...input: unknown[]) => unknown)(...args);
              } catch (error) {
                throw caught(error);
              }
              return result instanceof Promise
                ? result.catch((error: unknown) => {
                    throw caught(error);
                  })
                : result;
            }
          : value,
      ]);
      return Object.fromEntries(entries) as typeof module;
    },
  };
}

/**
 * Loads the printer module for the worker's prints, warms it up, and posts it to the page (story E2-45a): `load`
 * gives its functions, with its `WebAssembly.Module` where it compiled it. The worker makes the page's printer calls
 * and a one-page plan once on it (`warmUpPrinterMethods`), so the module it posts carries their compiled code, then
 * posts it (`EnginePrinterModule`). Where it could not load the module, a warm-up call trapped, or the module cannot be
 * posted, it posts the message without the module, and the page compiles its own. Resolves with the guarded functions
 * the prints call, or rejects with the `EngineError` every print then fails with.
 */
async function startPrinters(
  load: () => PrinterModules | Promise<PrinterModules>,
  guard: TrapGuard,
  post: (message: EnginePrinterModule) => void,
): Promise<PrinterSdkWasm> {
  let loaded: PrinterModules;
  try {
    loaded = await load();
    // Its own guard: a trap in the warm-up fails the prints, not the Studio module's calls.
    const warm = trapGuard();
    await warmUpPrinterMethods(createPrinterMethods(warm.guard(loaded.printers)), { plan: true });
    if (warm.trapped) throw warm.trap;
  } catch (error) {
    post({ type: 'printer-module' });
    throw adapterEngineError(error);
  }
  const module = loaded.module instanceof WebAssembly.Module ? loaded.module : undefined;
  try {
    post({ type: 'printer-module', ...(module && { module }) });
  } catch {
    // The module cannot be posted from here: the page compiles its own.
    post({ type: 'printer-module' });
  }
  return guard.guard(loaded.printers);
}

/**
 * Serves today's adapter in the engine worker. `load` returns the Studio module once its `init()` has run, with its
 * `WebAssembly.Module` where it compiled it (`EngineModules`, stories E2-29 and E2-34): then the worker makes the
 * inline host's calls once (`warmUp`) and posts that module in `ready`, for the page to instantiate as the inline host
 * instead of compiling it. `ready` reports the Studio module's build.
 * `serveEngine` listens before it is called, so a call the page posts meanwhile waits in the queue. If `load` fails,
 * every call fails with its error. `endpoint` is the worker's global scope unless a test passes a port.
 *
 * `loadPrinters` loads the printer module the prints plan with (story E2-45a, `PrinterModules`). `serveEngine` calls it
 * at once, beside `load`, and posts the module, warm, as soon as it is (`startPrinters`), without waiting for the
 * Studio module, and `ready` does not wait for it: a print that comes first waits for the module. Without
 * `loadPrinters`, or where it fails, the message carries no module, and every print fails with the load's error (an
 * `engine.unknown` without `loadPrinters`); the other calls are served as before.
 *
 * A call in which the module traps fails with `engine.crashed` (story E2-32), and so does every later call, without
 * touching the module: the page then replaces the worker. A trap in the warm-up fails the start with the trap's
 * error, as a module that could not load does, so the page does not replace that worker again and again. The PDF
 * module, loaded on the first import (`EngineModules.loadPdf`, story E2-38), is guarded the same way: a trap in it
 * stops the worker too, and the new worker loads the PDF module again on its first import.
 */
export function serveEngine(
  load: () => EngineModules | Promise<EngineModules>,
  endpoint: HostEndpoint = globalThis as unknown as HostEndpoint,
  loadPrinters?: () => PrinterModules | Promise<PrinterModules>,
): HostDispatcher {
  const diagnostics = (event: SheetDiagnostic) => {
    try {
      endpoint.postMessage({ type: 'sdk-diagnostics', event } satisfies DiagnosticsMessage, []);
    } catch {
      // The page is gone: nobody reads the event, and the call goes on.
    }
  };
  const guard = trapGuard();
  // Started before the Studio module loads, and apart from it: its message goes as soon as the printer module is warm,
  // before or after `ready`, which does not wait for it. Without a loader the message goes at once, without a module,
  // so that the page compiles its own. A dispatcher closed meanwhile posts nothing.
  let closed = false;
  const postPrinters = (message: EnginePrinterModule) => {
    if (!closed) endpoint.postMessage(message, []);
  };
  const printerSide: Promise<PrinterSdkWasm> = loadPrinters
    ? startPrinters(loadPrinters, guard, postPrinters)
    : Promise.reject(unknownError());
  if (!loadPrinters) postPrinters({ type: 'printer-module' });
  // Read by the prints.
  printerSide.catch(() => undefined);
  // The prints' planner, once the printer module is warm: a print that comes sooner waits for it.
  const printerPlanner: Promise<PagePlanner> = printerSide.then(createPrinterMethods, (error: unknown) => {
    throw isEngineError(error) ? error : unknownError();
  });
  printerPlanner.catch(() => undefined);
  const dispatcher = serveHost<WireMethods, SdkBuildInfo>(endpoint, async () => {
    let loaded: EngineModules;
    try {
      loaded = await load();
    } catch (error) {
      throw adapterEngineError(error);
    }
    const module = loaded.module instanceof WebAssembly.Module ? loaded.module : undefined;
    // The Studio module keeps the resource store (story E2-35); the PDF module reads no document and has none: a La
    // Poste PDF that calls share stays in the bytes the worker keeps itself.
    const watch = missingWatch(loaded.studio);
    const studio = guard.guard(watch.module);
    const store = createResourceStore(studio);
    const { loadPdf } = loaded;
    // The PDF module, once an import has loaded it; a load that failed is forgotten, so the next import tries again.
    let pdf: Promise<PdfSdkWasm> | undefined;
    const pdfModule =
      loadPdf &&
      (() =>
        (pdf ??= loadPdf().then(
          (functions) => guard.guard(functions),
          (error: unknown) => {
            pdf = undefined;
            throw error;
          },
        )));
    const sdk = createStudioMethods(studio, { diagnostics, loadPdf: pdfModule });
    if (module) warmUp(studio);
    if (guard.trapped) throw adapterEngineError(guard.trap);
    const planner: PagePlanner = {
      planPages: async (...args) => (await printerPlanner).planPages(...args),
    };
    // The print renders with the Studio module and plans with the printer module, both here (story E2-45a).
    const methods: StudioMethodsInWorker = { ...sdk, ...createPrintPlanner(sdk, planner) };
    const handler =
      (method: DocumentMethod) =>
      async ([args, stamps, resources]: [readonly unknown[], WireStamp[], WireResources]): Promise<unknown> => {
        if (guard.trapped) throw crashedError();
        let received: ReceivedCall;
        try {
          // Rejects with `resource.missing`, an `EngineError` the host passes on as it is. The host runs one handler at a
          // time, so no other call puts or reads the store while this one awaits a hash.
          received = await store.receive(args, resources);
        } catch (error) {
          // The module trapped while it stored a resource.
          if (guard.trapped) throw crashedError();
          throw error;
        }
        let value: unknown;
        watch.take();
        try {
          restoreStamps(args, stamps);
          const call = methods[method] as (...input: unknown[]) => Promise<unknown>;
          value = await call(...args);
        } catch (error) {
          // The adapter may have wrapped the trap in an error of its own: the guard saw it first.
          guard.note(error);
          if (guard.trapped) throw crashedError();
          // The module lacks a resource the call left to its store: the page puts the call's resources again, under
          // new keys, as for the worker's own. Any other is the document's own error, passed on as it is.
          const missing = watch.take();
          if (!missing) throw adapterEngineError(error);
          throw store.missing(received, missing.sha256) ?? missing.error;
        }
        // The module kept only the list (story E2-47): the worker forgets what it dropped, and tells the page.
        if (method === 'retainResources') return [value, [], store.retain(new Set(args[0] as readonly string[]))];
        return [value, store.strip(value, received)];
      };
    const handlers = Object.fromEntries(DOCUMENT_METHODS.map((method) => [method, handler(method)]));
    return { buildInfo: sdk.buildInfo, module, handlers: handlers as unknown as HostHandlers<WireMethods> };
  });
  return {
    close() {
      closed = true;
      dispatcher.close();
    },
  };
}

/** What the worker's handlers call: the Studio module's methods and the print. */
type StudioMethodsInWorker = ReturnType<typeof createStudioMethods> & PrintPlanner;

/** The side of the engine worker the page uses: a `Worker`, or a port in tests. */
export interface EngineWorkerEndpoint extends HostEndpoint {
  /** `error`: the worker could not load or start, or later threw an error it did not catch. */
  addEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
  /** Stops the worker, once the page has given it up. A port in tests may have none. */
  terminate?(): void;
}

/** What `createWorkerSdk` takes: the adapter's options, and how to start a worker that replaces one that stopped. */
export interface WorkerSdkOptions extends PrinterSdkOptions {
  /**
   * Starts a new engine worker, the same way as the first (story E2-32). Given it, the call after a worker stopped
   * runs in a new one; without it, every later call fails as the pending calls did.
   */
  startWorker?: () => EngineWorkerEndpoint;
}

/** Workers replaced as soon as a call needs one, after they stopped with no call answered in between. */
const QUICK_RESTARTS = 3;
/** Past those, the least time between two worker starts, in milliseconds; a call meanwhile fails at once. */
const RESTART_INTERVAL_MS = 5_000;

/** One engine worker as the page sees it: its host client, the resources it holds, and why it stopped. */
interface Connection {
  endpoint: EngineWorkerEndpoint;
  client: HostClient<WireMethods, SdkBuildInfo>;
  resources: ResourceSender;
  /** The error of every call to the worker once it stopped. */
  stopped?: EngineError;
  /** Stops listening to the worker. */
  release(): void;
}

/**
 * The methods whose byte arguments of 64 KiB or more are shared with the worker's store: the La Poste PDF, which the
 * workflow passes to the inspection and then to every slot. A one-off import (`importFirstPdfPage`) is copied, as
 * the store would keep it for nothing.
 */
const SHARED_BYTES = new Set<DocumentMethod>(['inspectLaPoste', 'laPosteSlotDocument']);

/**
 * The methods typed as the v6 `Engine`'s (story E2-40): they reject with the `EngineError` the worker answers with, as
 * `engine.ts` types them, and with `engine.cancelled` for a cancelled call, rather than with the v5 adapter's errors.
 */
const ENGINE_METHODS: ReadonlySet<DocumentMethod> = new Set<DocumentMethod>(['validateV6', 'retainResources']);

/** The page's counter of each call `onCall` reports, by method. */
const COUNTED: Partial<Record<DocumentMethod, PrinterSdkCall>> = {
  render: 'render',
  measure: 'measure',
  materializeRecord: 'materialize',
};

/**
 * What the page holds of its own: the printer methods of its instance of the printer module (`createPrinterMethods`),
 * which plans nothing since story E2-45a, and the Studio module's build. A `PrinterMethods` will do: its `planPages`
 * is not used.
 */
export type PageSdk = Omit<PrinterMethods, 'planPages'> & Pick<BrowserSdk, 'buildInfo'>;

/**
 * What the first engine worker posts, for the page to instantiate (stories E2-29 and E2-45a): each promise settles
 * once, and neither rejects.
 */
export interface PostedModules {
  /**
   * The printer module the worker posts once it has warmed it up, apart from `ready`: `undefined` where its message
   * has none, or where the worker could not start, stopped first, or posted a message the page could not read. The page
   * then compiles the module itself.
   */
  printers: Promise<WebAssembly.Module | undefined>;
  /**
   * Once the worker is ready: the Studio module `ready` posts, where it carries one, and the build it reports. Both
   * are absent where the worker could not start.
   */
  studio: Promise<{ module?: WebAssembly.Module; buildInfo?: SdkBuildInfo }>;
}

/**
 * The `BrowserSdk` the page uses: the document methods call `serveEngine` in the worker at `worker`, the printer
 * methods and both builds are `page`'s, and a print renders its pages in the worker and plans them with `page`
 * (story E2-34). `options` are what `createPrinterSdk` takes; the worker reports `diagnostics` through the page.
 *
 * Calls need not wait for the worker to start: it queues them. A worker stops (story E2-32) when it reports an `error`
 * (it threw an error it did not catch) or answers `engine.crashed` (its module trapped, `serveEngine`): the page
 * terminates it, and every call pending there, running or queued, fails with `engine.crashed`. An `error` before the
 * worker is ready means it could not start, and its calls fail with `engine.unknown`. With `startWorker`, the next
 * call starts a new worker, which holds no resource yet, so the page puts each again as a call needs it. The first
 * three workers that stop with no call answered in between are replaced at once; after that, one starts at most
 * every 5 seconds, and a call meanwhile fails with the stopped worker's error. A worker whose module failed to load
 * (`start-failed`) answers every call with that error, and is not replaced.
 *
 * The app uses `startWorkerSdk`, which makes `page` from the module the worker posts; `createWorkerSdk` serves tests
 * and hosts that need no compiled module from the worker.
 */
export function createWorkerSdk(
  worker: EngineWorkerEndpoint,
  page: PageSdk,
  options: WorkerSdkOptions = {},
): BrowserSdk & StudioValidator {
  return connectWorker(worker, options).withPage(page);
}

/**
 * `createWorkerSdk` with the modules the first worker posts: `instantiate` makes the page's side from them, and is
 * called at once, so that the page can instantiate the printer module as soon as it comes, apart from `ready` (story
 * E2-45a). It gets the printer module, which the page instantiates for its printer methods and otherwise compiles
 * itself, and, once the worker is ready, the Studio module, which the page instantiates as its inline host (stories
 * E2-29 and E2-34) and otherwise goes without, with the build `ready` reports, absent where the worker could not start
 * (the app then shows it as unknown). Resolves once the page's methods are made; a worker that failed to start fails
 * the document calls and the prints as `createWorkerSdk` says, and the printer calls run on the page's own module.
 * Only the first worker's modules are used: a worker that replaces one that stopped (story E2-32) posts its own, which
 * the page ignores, as it keeps its instances.
 */
export async function startWorkerSdk(
  worker: EngineWorkerEndpoint,
  instantiate: (posted: PostedModules) => Promise<PageSdk>,
  options: WorkerSdkOptions = {},
): Promise<BrowserSdk & StudioValidator> {
  const connection = connectWorker(worker, options);
  const studio = connection.ready.then(
    (ready) => ({
      ...(ready.module instanceof WebAssembly.Module && { module: ready.module }),
      buildInfo: ready.buildInfo,
    }),
    () => ({}),
  );
  return connection.withPage(await instantiate({ printers: connection.printers, studio }));
}

/**
 * The page's side of the engine workers: the first worker's `ready`, and the `BrowserSdk` made once the page's adapter
 * is there, whose document methods go to the current worker, a new one where the last stopped.
 */
function connectWorker(worker: EngineWorkerEndpoint, options: WorkerSdkOptions) {
  const { diagnostics, onCall, startWorker } = options;
  // The first worker's printer module (story E2-45a); a later message, or one of a new worker, changes nothing.
  let postPrinters!: (module: WebAssembly.Module | undefined) => void;
  const printers = new Promise<WebAssembly.Module | undefined>((resolve) => (postPrinters = resolve));
  const onMessage = (event: MessageEvent) => {
    if (isDiagnostics(event.data)) diagnostics?.(event.data.event);
    else if (isPrinterModule(event.data))
      postPrinters(event.data.module instanceof WebAssembly.Module ? event.data.module : undefined);
  };
  // Workers that stopped since a call was last answered, and when the last one started.
  let stops = 0;
  let startedAt = 0;
  const stop = (connection: Connection, error: EngineError) => {
    if (connection.stopped) return;
    if (connection === first) postPrinters(undefined);
    connection.stopped = error;
    stops++;
    connection.release();
    connection.client.close(error);
    try {
      connection.endpoint.terminate?.();
    } catch {
      // Gone already.
    }
  };
  const connect = (endpoint: EngineWorkerEndpoint): Connection => {
    const client = createHostClient<WireMethods, SdkBuildInfo>(endpoint, { transferArguments: false });
    let started = false;
    const settled = () => {
      started = true;
    };
    client.ready.then(settled, settled);
    const onError = () => stop(connection, started ? crashedError() : unknownError());
    const connection: Connection = {
      endpoint,
      client,
      resources: createResourceSender(),
      release() {
        endpoint.removeEventListener('error', onError);
        endpoint.removeEventListener('message', onMessage);
      },
    };
    endpoint.addEventListener('error', onError);
    endpoint.addEventListener('message', onMessage);
    return connection;
  };
  let current = connect(worker);
  // `startWorkerSdk` makes the page's adapter from the first worker's modules only. The worker posts its printer
  // module apart from `ready`, before or after it; none comes where the worker could not start, stopped first, or
  // posted a message the page could not read.
  const first = current;
  const { ready } = current.client;
  const none = () => postPrinters(undefined);
  ready.catch(none);
  worker.addEventListener('messageerror', none);
  /** The worker a call goes to: the current one, or a new one where it stopped. Throws when none may start yet. */
  const live = (): Connection => {
    const { stopped } = current;
    if (!stopped || !startWorker) return current;
    if (stops > QUICK_RESTARTS && Date.now() - startedAt < RESTART_INTERVAL_MS) throw stopped;
    startedAt = Date.now();
    let endpoint: EngineWorkerEndpoint;
    try {
      endpoint = startWorker();
    } catch {
      stops++;
      throw unknownError();
    }
    return (current = connect(endpoint));
  };

  /**
   * Calls `method` in the current worker, or a new one where it stopped; with `pin`, in the worker `pin.connection`
   * names, or the current one where it names none, which `pin.connection` then names (a print job's, story E2-45a).
   */
  const callIn = async <M extends DocumentMethod>(
    method: M,
    args: DocumentParameters<M>,
    pin?: { connection?: Connection },
  ): Promise<DocumentMethods[M]['result']> => {
    // The `SdkCall`, where the method takes one, stays here: only the arguments before it cross.
    const index: number | undefined = Object.hasOwn(CALL_PARAMETERS, method)
      ? CALL_PARAMETERS[method as keyof typeof CALL_PARAMETERS]
      : undefined;
    const input = index === undefined ? args : args.slice(0, index);
    // A v6 document over 16 MiB crosses as its first 16 MiB and one byte, which the module refuses alike.
    if (method === 'validateV6') input[0] = boundDocument(input[0] as Uint8Array, true);
    const { signal } = (index === undefined ? undefined : (args[index] as SdkCall | undefined)) ?? {};
    const engine = ENGINE_METHODS.has(method);
    if (signal?.aborted) throw engine ? cancelledError() : callCancelled();
    const counted = COUNTED[method];
    if (counted) onCall?.(counted);
    try {
      // Copied in the turn of the call: what the caller changes later never crosses, a retry included.
      const stamps: WireStamp[] = [];
      const plain = toWire(input, stamps) as DocumentMethods[M]['args'];
      // Hashing reads none of the worker's resources: any worker's sender hashes alike.
      const pending = SHARED_BYTES.has(method) ? current.resources.digest(plain) : undefined;
      const digests = pending ? await pending : new Map<string, string>();
      // The retry goes to the same worker: if it stops meanwhile, the call fails with the others. A pinned call
      // goes to its worker even once it stopped, and fails there with the others.
      const connection = pin?.connection ?? live();
      if (pin) pin.connection = connection;
      const { client, resources } = connection;
      for (let attempt = 0; ; attempt++) {
        // Shared and posted in one turn: a resource put here is held for every call posted after this one.
        const { resources: shared, local, serial } = resources.share(plain, digests);
        try {
          const [value, back, dropped] = await client.call(method, [plain, stamps, shared] as WireMethods[M]['args'], {
            signal,
          });
          stops = 0;
          // After the worker's retain (story E2-47), the page forgets what it no longer holds.
          if (method === 'retainResources')
            resources.retain(new Set(plain[0] as readonly string[]), dropped ?? [], serial);
          resources.restore(value, back, local);
          return value;
        } catch (error) {
          // The module trapped: the worker stops, and its other calls fail with this one.
          if (isEngineError(error) && error.code === crashedError().code) stop(connection, error);
          // Any other answer of a worker that still runs shows that it works, as a result does. A cancel may not
          // be the worker's answer, so it does not count.
          else if (!connection.stopped && !(isEngineError(error) && error.code === cancelledError().code)) stops = 0;
          // A cancelled call may never have run, so the worker may never have stored what it put: put it again
          // with the next call that needs it. A key a later call has put since stays held.
          if (isEngineError(error) && error.code === cancelledError().code)
            resources.forget(
              shared.puts.map((put) => put.key),
              serial,
            );
          if (!isEngineError(error) || error.code !== RESOURCE_MISSING) throw error;
          // A resource.missing of the module for data the page did not empty is the document's own (story E2-35).
          if (!sharedField(shared.shared, error)) throw error;
          // Still missing after the retry: nothing the page can do, and no message of its own to show.
          if (attempt > 0) throw unknownError();
          // The worker lacks a resource the page thought it held: put the call's resources again, once, from the
          // same copy of the arguments, its emptied data written back.
          resources.forget(local.keys(), serial);
          resources.restore(plain, shared.shared, local);
        }
      }
    } catch (error) {
      const wire = isEngineError(error) ? error : unknownError();
      throw engine ? wire : adapterThrown(wire);
    }
  };
  const call =
    <M extends DocumentMethod>(method: M) =>
    (...args: DocumentParameters<M>) =>
      callIn(method, args);
  const documentMethods = Object.fromEntries(DOCUMENT_METHODS.map((method) => [method, call(method)])) as {
    [M in DocumentMethod]: (...args: DocumentParameters<M>) => Promise<DocumentMethods[M]['result']>;
  };
  const {
    planPages: _planPages,
    renderPrintPart: _renderPrintPart,
    planPrintPart: _planPrintPart,
    dropPrint: _dropPrint,
    ...studioMethods
  } = documentMethods;
  // Each print job's calls go to the worker its first call went to (story E2-45a): a worker that stops between two
  // parts fails the rest of the job, which a new worker could not plan, holding none of its pages.
  const jobs = new Map<number, { connection?: Connection }>();
  const pinned = (job: number, start?: number) => {
    let pin = jobs.get(job);
    if (!pin || start === 0) jobs.set(job, (pin = {}));
    return pin;
  };
  const printPlanner: PrintPlanner = {
    planPages: documentMethods.planPages,
    renderPrintPart: (...args) => callIn('renderPrintPart', args, pinned(args[0], args[1])),
    // The pin goes once the job is planned. A job that fails keeps it, so that `dropPrint` reaches the worker that
    // holds its pages: the page sends `dropPrint` after every failure, a last part's included.
    async planPrintPart(...args) {
      const plan = await callIn('planPrintPart', args, pinned(args[0], args[1]));
      jobs.delete(args[0]);
      return plan;
    },
    async dropPrint(job) {
      const pin = jobs.get(job);
      jobs.delete(job);
      if (pin?.connection && !pin.connection.stopped) await callIn('dropPrint', [job], pin);
    },
  };
  const withPage = (page: PageSdk): BrowserSdk & StudioValidator => ({
    ...studioMethods,
    // The worker renders the pages and plans them.
    ...createPrintMethods(printPlanner),
    buildInfo: page.buildInfo,
    printerBuildInfo: page.printerBuildInfo,
    // The adapter's methods read only its closure, never `this`, so they are taken as they are.
    executePlan: page.executePlan,
    statusPlan: page.statusPlan,
    parseStatus: page.parseStatus,
    mediaPresets: page.mediaPresets,
    printerDefinitions: page.printerDefinitions,
  });
  return { ready, printers, withPage };
}
