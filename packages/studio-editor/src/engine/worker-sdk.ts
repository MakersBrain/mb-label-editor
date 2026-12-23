// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Today's printer SDK adapter in a worker (story E2-28). `serveEngine` runs in the engine worker: it adapts the
 * module its host loads there (`createPrinterSdk`) and serves the v5 document methods (`DOCUMENT_METHODS`) over the
 * dispatcher of `host.ts`. `createWorkerSdk` runs on the page: it returns a `BrowserSdk` whose document methods call
 * the worker through the host client, and whose printer methods (`executePlan`, `statusPlan`, `parseStatus`,
 * `mediaPresets`, `printerDefinitions`) and `buildInfo` are the page's own adapter's. The host loads the module on
 * both sides, because this package does not depend on the SDK (E0-16).
 *
 * What crosses, besides the arguments and results the method table types:
 *
 * - **Resolution stamps and proxies.** A continuous document resolved for output carries its stamp under a symbol
 *   (`RESOLVED_LABEL_DOCUMENT`), which a structured clone drops, and an argument held in Svelte state (`$state`) is
 *   a proxy, which `postMessage` cannot clone at all; the adapter on the page took both. So the page copies the
 *   arguments into plain arrays and objects, reading them as the adapter would, and writes each stamp under a string
 *   key that the worker turns back into the symbol before it calls the adapter.
 * - **Errors**, with today's text until E2-36 gives them fixed messages (question 9). The adapter throws
 *   `DocumentMaterializationError`s, `ContinuousMediaError`s, other `Error`s (some with the SDK's `code`, such as the
 *   sheet errors) and the Rust error's text as a string. The worker sends each as an `EngineError` whose code names
 *   the kind (`v5.materialization.<code>`, `v5.continuous.<code>`, `v5.error.<code>`, `v5.error`, `v5.text`) and
 *   whose message is the thrown message, and the page throws the same kind again: the class with its `code`, an
 *   `Error`, or the string itself. A string stays a string because two call sites read the difference
 *   (`LaPostePanel.svelte` shows `String(error)`, the Sheets review shows only an `Error`'s message). Anything
 *   else, and the host's own `engine.cancelled` and `engine.unknown`, become an `Error` with the code's message, so
 *   no call site shows "[object Object]". `DocumentMaterializationError.details` does not cross: nothing reads it.
 * - **Diagnostics.** The sheet methods report to the adapter's `diagnostics` callback, which cannot cross: the
 *   worker posts each event as a message of its own, before the call's answer, and the page calls the callback.
 * - **Call counts.** `onCall` counts on the page, before the call is posted.
 */
import { ContinuousMediaError, RESOLVED_LABEL_DOCUMENT, type ContinuousErrorCode } from '../core/continuous.js';
import { DOCUMENT_METHODS, type DocumentMethod, type DocumentMethods } from './document-methods.js';
import { isEngineError, type EngineError } from './engine.js';
import {
  createHostClient,
  serveHost,
  unknownError,
  type HostDispatcher,
  type HostEndpoint,
  type HostHandlers,
} from './host.js';
import { DocumentMaterializationError } from './materialization.js';
import {
  createPrinterSdk,
  type BrowserSdk,
  type PrinterSdkCall,
  type PrinterSdkOptions,
  type PrinterSdkWasm,
  type SdkBuildInfo,
} from './printer-sdk-adapter.js';
import type { SheetDiagnostic } from './sdk-types.js';

// ---------------------------------------------------------------------------------------------------------------
// Errors

const TEXT = 'v5.text';
const ERROR = 'v5.error';
const CODED = 'v5.error.';
const MATERIALIZATION = 'v5.materialization.';
const CONTINUOUS = 'v5.continuous.';
/** The longest message `isEngineError` accepts. */
const MAX_MESSAGE = 1_024;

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
  else if (error instanceof Error) {
    const own = (error as Error & { code?: unknown }).code;
    [kind, code, message] = [CODED, typeof own === 'string' ? own : undefined, error.message];
  } else if (typeof error === 'string') [kind, message] = [TEXT, error];
  else return unknownError();
  if (code !== undefined) {
    const coded = wireError(kind + code, message);
    if (isEngineError(coded)) return coded;
  }
  return wireError(kind === TEXT ? TEXT : ERROR, message);
}

/** What the page throws for an error from the worker: the kind the adapter threw there, with the same message. */
function adapterThrown(error: EngineError): unknown {
  const { code, message } = error;
  if (code === TEXT) return message;
  if (code.startsWith(MATERIALIZATION)) return new DocumentMaterializationError(code.slice(MATERIALIZATION.length));
  if (code.startsWith(CONTINUOUS))
    return new ContinuousMediaError(code.slice(CONTINUOUS.length) as ContinuousErrorCode, message);
  if (code.startsWith(CODED)) return Object.assign(new Error(message), { code: code.slice(CODED.length) });
  return new Error(message);
}

// ---------------------------------------------------------------------------------------------------------------
// Arguments

/** The string key a resolution stamp crosses under. No document field has this name. */
const STAMP = 'makersbrain.resolutionStamp';

const isPlainObject = (value: object): value is Record<string, unknown> => {
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

/**
 * The page's copy of a call's arguments: plain arrays and objects, read through any proxy, with each resolution stamp
 * under `STAMP`. Bytes, dates and other values are left for the structured clone, which copies them.
 */
function toWire(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) return value.map(toWire);
  if (!isPlainObject(value)) return value;
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(value)) copy[key] = toWire(value[key]);
  if (Object.hasOwn(value, RESOLVED_LABEL_DOCUMENT))
    copy[STAMP] = { ...(value as Record<symbol, object>)[RESOLVED_LABEL_DOCUMENT] };
  return copy;
}

/** The worker's side of `toWire`, in place: each stamp under `STAMP` goes back under the symbol, as it was attached. */
function fromWire<T>(value: T): T {
  if (typeof value !== 'object' || value === null) return value;
  if (Array.isArray(value)) for (const item of value) fromWire(item);
  else if (isPlainObject(value)) {
    for (const key of Object.keys(value)) if (key !== STAMP) fromWire(value[key]);
    if (Object.hasOwn(value, STAMP)) {
      const stamp = value[STAMP] as object;
      delete value[STAMP];
      Object.defineProperty(value, RESOLVED_LABEL_DOCUMENT, {
        value: Object.freeze(stamp),
        enumerable: false,
        configurable: false,
        writable: false,
      });
    }
  }
  return value;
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
 * Serves today's adapter in the engine worker. `load` returns the printer SDK's module once its `init()` has run;
 * `serveEngine` listens before it is called, so a call the page posts meanwhile waits in the queue. If `load` fails,
 * every call fails with its error. `endpoint` is the worker's global scope unless a test passes a port.
 */
export function serveEngine(
  load: () => PrinterSdkWasm | Promise<PrinterSdkWasm>,
  endpoint: HostEndpoint = globalThis as unknown as HostEndpoint,
): HostDispatcher {
  const diagnostics = (event: SheetDiagnostic) => {
    try {
      endpoint.postMessage({ type: 'sdk-diagnostics', event } satisfies DiagnosticsMessage, []);
    } catch {
      // The page is gone: nobody reads the event, and the call goes on.
    }
  };
  return serveHost<DocumentMethods, SdkBuildInfo>(endpoint, async () => {
    let wasm: PrinterSdkWasm;
    try {
      wasm = await load();
    } catch (error) {
      throw adapterEngineError(error);
    }
    const sdk = createPrinterSdk(wasm, { diagnostics });
    const handler =
      (method: DocumentMethod) =>
      async (args: readonly unknown[]): Promise<unknown> => {
        try {
          const call = sdk[method] as (...input: unknown[]) => Promise<unknown>;
          return await call(...fromWire([...args]));
        } catch (error) {
          throw adapterEngineError(error);
        }
      };
    const handlers = Object.fromEntries(DOCUMENT_METHODS.map((method) => [method, handler(method)]));
    return { buildInfo: sdk.buildInfo, handlers: handlers as unknown as HostHandlers<DocumentMethods> };
  });
}

/** The side of the engine worker the page uses: a `Worker`, or a port in tests. */
export interface EngineWorkerEndpoint extends HostEndpoint {
  /** `error`: the worker could not load or start. */
  addEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'messageerror' | 'error', listener: (event: MessageEvent) => void): void;
}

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
 */
export function createWorkerSdk(
  worker: EngineWorkerEndpoint,
  page: BrowserSdk,
  options: PrinterSdkOptions = {},
): BrowserSdk {
  const { diagnostics, onCall } = options;
  const client = createHostClient<DocumentMethods, SdkBuildInfo>(worker, { transferArguments: false });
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
    async (...args: DocumentMethods[M]['args']): Promise<DocumentMethods[M]['result']> => {
      const counted = COUNTED[method];
      if (counted) onCall?.(counted);
      try {
        return await client.call(method, toWire(args) as DocumentMethods[M]['args']);
      } catch (error) {
        throw adapterThrown(isEngineError(error) ? error : unknownError());
      }
    };
  const documentMethods = Object.fromEntries(DOCUMENT_METHODS.map((method) => [method, call(method)])) as {
    [M in DocumentMethod]: (...args: DocumentMethods[M]['args']) => Promise<DocumentMethods[M]['result']>;
  };
  return {
    ...documentMethods,
    buildInfo: page.buildInfo,
    // The adapter's methods read only its closure, never `this`, so they are taken as they are.
    executePlan: page.executePlan,
    statusPlan: page.statusPlan,
    parseStatus: page.parseStatus,
    mediaPresets: page.mediaPresets,
    printerDefinitions: page.printerDefinitions,
  };
}
