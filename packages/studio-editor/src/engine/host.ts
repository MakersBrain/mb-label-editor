// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine message host (story E2-25): a page client and a worker dispatcher that speak the worker envelope of
 * `engine.ts` for any method table, so that a table of methods runs in a worker with cancellation, progress and
 * typed errors. The v6 `Engine` (`EngineMethods`) is one table, the v5 document methods of `BrowserSdk`
 * (`DocumentMethods` in `document-methods.ts`) another. Neither side loads a module: the worker passes its own
 * `start`, which E2-28 and E2-29 write (compile, instantiate, warm up).
 *
 * - `createHostClient` gives each call an id and keeps it pending until its result or error arrives. It transfers
 *   the buffer of every `Uint8Array` argument, sends `cancel` when the call's `AbortSignal` fires, hands `progress`
 *   to the call's callback and rejects only with an `EngineError`. A value that fails `isEngineError` becomes
 *   `unknownError()`, so it is never shown or logged as it is (mb-studio-sdk `docs/engine-api.md`, "Errors").
 * - `serveHost` answers on the worker's side. It runs one call at a time, first in, first out, and yields to the
 *   event loop before each, so that a `cancel` posted while an earlier call ran drops a queued call before it starts.
 *   A running call sees the cancel on its handler's `signal`; whatever it then returns, the answer is
 *   `engine.cancelled`.
 */
import {
  isEngineError,
  type BuildInfo,
  type EngineCall,
  type EngineError,
  type EngineProgress,
  type HostPageToWorker,
  type HostReady,
  type HostRequest,
  type HostWorkerToPage,
  type MethodOf,
  type MethodTable,
} from './engine.js';

// ---------------------------------------------------------------------------------------------------------------
// Errors and transfers

/** The error of a call whose `AbortSignal` fired, or that the worker dropped from its queue on `cancel`. */
export function cancelledError(): EngineError {
  return { version: 1, code: 'engine.cancelled', message: 'The call was cancelled.' };
}
/** What a host reports instead of a thrown or received value that is not an `EngineError`: never the value itself. */
export function unknownError(): EngineError {
  return { version: 1, code: 'engine.unknown', message: 'The engine failed with an error it did not describe.' };
}

/**
 * Whether the module trapped: an `unreachable` (a Rust panic), an access out of its memory and the like
 * (`WebAssembly.RuntimeError`), or the call stack ran out (V8's `RangeError` "Maximum call stack size exceeded",
 * Firefox's `InternalError` "too much recursion"). Its memory, its own stack and the borrows it holds may then be left
 * half-written, so no later call may run on it. Other `RangeError`s are the adapter's own, and stay as they are. The
 * worker (`worker-sdk.ts`) and the inline host (`inline-host.ts`) read it.
 */
export const isTrap = (error: unknown): boolean =>
  (typeof WebAssembly === 'object' &&
    typeof WebAssembly.RuntimeError === 'function' &&
    error instanceof WebAssembly.RuntimeError) ||
  (error instanceof RangeError && /call stack/i.test(error.message)) ||
  (error instanceof Error && error.name === 'InternalError' && /recursion/i.test(error.message));

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null;
};

/**
 * The buffers a sender gives up with `value`: the buffer of every `Uint8Array` in it, in arrays and plain objects at
 * any depth, each once. A view on part of a buffer, an empty or detached one, or a `SharedArrayBuffer` is copied
 * instead, so that a transfer never takes bytes the sender did not pass (a slice of a larger buffer, Node's pooled
 * buffers).
 */
export function transferablesOf(value: unknown): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  const seen = new Set<object>();
  const visit = (item: unknown) => {
    if (typeof item !== 'object' || item === null || seen.has(item)) return;
    seen.add(item);
    if (item instanceof Uint8Array) {
      const { buffer } = item;
      if (
        buffer instanceof ArrayBuffer &&
        buffer.byteLength > 0 &&
        item.byteOffset === 0 &&
        item.byteLength === buffer.byteLength
      )
        buffers.add(buffer);
    } else if (Array.isArray(item)) for (const entry of item) visit(entry);
    else if (isPlainObject(item)) for (const entry of Object.values(item)) visit(entry);
  };
  visit(value);
  return [...buffers];
}

/**
 * The side of a `Worker`, a worker's global scope or a `MessagePort` that a host uses. All three emit `messageerror`
 * for a message that arrived but could not be deserialized; an endpoint that never emits it may ignore the listener.
 */
export interface HostEndpoint {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: 'message' | 'messageerror', listener: (event: MessageEvent) => void): void;
  removeEventListener(type: 'message' | 'messageerror', listener: (event: MessageEvent) => void): void;
  /** A `MessagePort` delivers nothing to `addEventListener` until it is started. */
  start?(): void;
}

// ---------------------------------------------------------------------------------------------------------------
// Page client

export interface HostClientOptions {
  /**
   * Transfer the buffer of every `Uint8Array` argument, which detaches the caller's arrays (the default, as the
   * engine contract says), or copy them, for callers that keep their buffers (`DocumentMethods`).
   */
  transferArguments?: boolean;
}

/** The page's side of a worker host that serves table `T`. */
export interface HostClient<T extends MethodTable, Info extends BuildInfo = BuildInfo> {
  /**
   * Resolves with the worker's `ready` message and rejects with its `start-failed` error. Calls need not wait for it:
   * the worker queues them until it has started, and answers them with the start error if it could not start.
   */
  readonly ready: Promise<HostReady<Info>>;
  /**
   * Calls a method in the worker. Rejects only with an `EngineError`; with `engine.cancelled` as soon as
   * `call.signal` fires, without waiting for the worker.
   */
  call<M extends MethodOf<T>>(method: M, args: T[M]['args'], call?: EngineCall): Promise<T[M]['result']>;
  /** Stops listening, and rejects `ready` if it is pending, every pending call and every later call with `error`. */
  close(error: EngineError): void;
}

interface PendingCall {
  resolve(value: unknown): void;
  reject(error: EngineError): void;
  onProgress?: (progress: EngineProgress) => void;
  release(): void;
}

const engineErrorOf = (value: unknown) => (isEngineError(value) ? value : unknownError());

/** Makes the page client of a worker host. The worker side is `serveHost` with the same table. */
export function createHostClient<T extends MethodTable, Info extends BuildInfo = BuildInfo>(
  endpoint: HostEndpoint,
  options: HostClientOptions = {},
): HostClient<T, Info> {
  const transferArguments = options.transferArguments ?? true;
  const pending = new Map<number, PendingCall>();
  let nextId = 1;
  let closed: EngineError | undefined;
  let started = false;
  let resolveReady!: (message: HostReady<Info>) => void;
  let rejectReady!: (error: EngineError) => void;
  const ready = new Promise<HostReady<Info>>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  // A start failure also rejects every call, so a caller that only makes calls need not handle `ready`.
  ready.catch(() => undefined);

  const settle = (id: number) => {
    const call = pending.get(id);
    if (call) {
      pending.delete(id);
      call.release();
    }
    return call;
  };
  const listener = (event: MessageEvent) => {
    const message = event.data as HostWorkerToPage<T, Info> | null;
    if (typeof message !== 'object' || message === null) return;
    switch (message.type) {
      case 'ready':
        if (!started) resolveReady(message);
        started = true;
        break;
      case 'start-failed':
        if (!started) rejectReady(engineErrorOf(message.error));
        started = true;
        break;
      case 'result':
        settle(message.id)?.resolve(message.value);
        break;
      case 'error':
        settle(message.id)?.reject(engineErrorOf(message.error));
        break;
      case 'progress':
        try {
          pending.get(message.id)?.onProgress?.(message.progress);
        } catch {
          // Progress is advisory: a callback that throws must not throw out of the listener, and the call goes on.
        }
        break;
    }
  };
  // A message from the worker that could not be deserialized. Before `ready` settles it can only have been `ready`
  // (a module this page cannot receive), `start-failed`, or the engine worker's printer module (story E2-45a), so
  // `ready` rejects. After that it was a call's answer or progress, or that printer module, and the event does not say
  // which: every pending call rejects with `unknownError()` rather than one of them waiting forever. Later calls go on
  // as usual.
  const deserializeFailed = () => {
    if (!started) rejectReady(unknownError());
    started = true;
    for (const id of [...pending.keys()]) settle(id)?.reject(unknownError());
  };
  endpoint.addEventListener('message', listener);
  endpoint.addEventListener('messageerror', deserializeFailed);
  endpoint.start?.();

  return {
    ready,
    call(method, args, call = {}) {
      if (closed) return Promise.reject(closed);
      const { signal, onProgress } = call;
      if (signal?.aborted) return Promise.reject(cancelledError());
      const id = nextId++;
      return new Promise((resolve, reject) => {
        const abort = () => {
          if (!settle(id)) return;
          reject(cancelledError());
          try {
            endpoint.postMessage({ type: 'cancel', id } satisfies HostPageToWorker<T>, []);
          } catch {
            // The worker is gone: nothing runs the call any more.
          }
        };
        pending.set(id, {
          resolve: resolve as (value: unknown) => void,
          reject,
          onProgress,
          release: () => signal?.removeEventListener('abort', abort),
        });
        signal?.addEventListener('abort', abort, { once: true });
        const request = { type: 'call', id, method, args } as HostRequest<T>;
        try {
          endpoint.postMessage(request, transferArguments ? transferablesOf(args) : []);
        } catch {
          // An argument that cannot be cloned: the error names it, so it is not passed on.
          settle(id);
          reject(unknownError());
        }
      });
    },
    close(error) {
      if (closed) return;
      closed = error;
      endpoint.removeEventListener('message', listener);
      endpoint.removeEventListener('messageerror', deserializeFailed);
      if (!started) rejectReady(error);
      started = true;
      for (const id of [...pending.keys()]) settle(id)?.reject(error);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Worker dispatcher

/** What a handler gets besides its arguments. */
export interface HostCallContext {
  /** Fires when the page cancels the call. A long handler checks it between chunks and stops. */
  readonly signal: AbortSignal;
  /**
   * Posts the call's progress to the page, while the call runs and is not cancelled. Each call posts one message:
   * throttling is the handler's job, at most a few times a second (between chunks, for example).
   */
  progress(progress: EngineProgress): void;
}
/**
 * One handler per method of table `T`. A handler rejects with an `EngineError` to fail the call; any other value is
 * reported as `unknownError()`. The worker transfers the buffer of every `Uint8Array` in a result, so a handler
 * returns only bytes it gives up, never a buffer it keeps (a cache, the module's memory).
 */
export type HostHandlers<T extends MethodTable> = {
  [M in MethodOf<T>]: (args: T[M]['args'], context: HostCallContext) => T[M]['result'] | Promise<T[M]['result']>;
};
/** What the worker's `start` gives once its module is ready: the build it reports, the module to post, the handlers. */
export interface HostService<T extends MethodTable, Info extends BuildInfo = BuildInfo> {
  buildInfo: Info;
  /** The compiled module, posted in `ready` for the page to instantiate. Absent where the page compiles it itself. */
  module?: WebAssembly.Module;
  handlers: HostHandlers<T>;
}
export interface HostDispatcher {
  /** Stops listening, drops the queue and cancels the running call's `signal`. Nothing more is posted. */
  close(): void;
}

type Outcome = { ok: true; value: unknown } | { ok: false; error: EngineError };

/**
 * Serves table `T` on `endpoint`, from the worker. It listens at once, so that no call posted while `start` runs is
 * lost, and queues the calls until `start` resolves. Then it posts `ready` and runs the queue; if `start` fails, it
 * posts `start-failed` and answers every call, queued or later, with the same error. If the module cannot be posted,
 * `ready` goes without it, and the page compiles the module itself (E2-29).
 *
 * A handler holds the queue until it returns: nothing else runs in the worker meanwhile, a preview included. So a
 * long job, such as a batch export (E2-30), posts each chunk as its own call, and other calls run between chunks.
 */
export function serveHost<T extends MethodTable, Info extends BuildInfo = BuildInfo>(
  endpoint: HostEndpoint,
  start: () => HostService<T, Info> | Promise<HostService<T, Info>>,
): HostDispatcher {
  const queue: HostRequest<T>[] = [];
  let handlers: HostHandlers<T> | undefined;
  let startError: EngineError | undefined;
  let running: { id: number; controller: AbortController } | undefined;
  let closed = false;

  const post = (message: HostWorkerToPage<T, Info>, transfer: ArrayBuffer[] = []) => {
    if (!closed) endpoint.postMessage(message, transfer);
  };
  const fail = (id: number, error: EngineError) => post({ type: 'error', id, error });

  // A macrotask between calls, so that the messages that arrived meanwhile, a cancel among them, are read first.
  // A timer would be clamped to 4 ms once nested; a message to a channel of its own is not.
  const tick = new MessageChannel();
  let scheduled = false;
  const schedule = () => {
    if (scheduled || closed) return;
    scheduled = true;
    tick.port2.postMessage(null);
  };
  // `run` catches what a handler throws; a post that throws means the endpoint is gone, and nothing is left to tell.
  const ignore = () => undefined;
  tick.port1.onmessage = () => {
    scheduled = false;
    runNext().catch(ignore);
  };
  // Under Node the channel would keep the process alive by itself; the endpoint is what should.
  for (const port of [tick.port1, tick.port2]) (port as MessagePort & { unref?: () => void }).unref?.();

  const run = async (call: HostRequest<T>, context: HostCallContext): Promise<Outcome> => {
    try {
      const handler = Object.hasOwn(handlers!, call.method) ? handlers![call.method] : undefined;
      if (typeof handler !== 'function') return { ok: false, error: unknownError() };
      return { ok: true, value: await handler(call.args, context) };
    } catch (error) {
      return { ok: false, error: engineErrorOf(error) };
    }
  };
  const runNext = async () => {
    if (running || closed) return;
    if (startError) {
      for (const call of queue.splice(0)) fail(call.id, startError);
      return;
    }
    if (!handlers) return;
    const call = queue.shift();
    if (!call) return;
    const controller = new AbortController();
    const current = { id: call.id, controller };
    running = current;
    const outcome = await run(call, {
      signal: controller.signal,
      progress({ done, total }) {
        if (running === current && !controller.signal.aborted)
          post({ type: 'progress', id: call.id, progress: { done, total } });
      },
    });
    running = undefined;
    if (closed) return;
    if (controller.signal.aborted) fail(call.id, cancelledError());
    else if (!outcome.ok) fail(call.id, outcome.error);
    else {
      const result = { type: 'result', id: call.id, method: call.method, value: outcome.value };
      try {
        post(result as HostWorkerToPage<T, Info>, transferablesOf(outcome.value));
      } catch {
        // A result that cannot be cloned.
        fail(call.id, unknownError());
      }
    }
    schedule();
  };

  const listener = (event: MessageEvent) => {
    const message = event.data as HostPageToWorker<T> | null;
    if (typeof message !== 'object' || message === null || !Number.isSafeInteger(message.id)) return;
    if (message.type === 'call') {
      queue.push(message);
      schedule();
    } else if (message.type === 'cancel') {
      const index = queue.findIndex((call) => call.id === message.id);
      if (index >= 0) {
        queue.splice(index, 1);
        fail(message.id, cancelledError());
      } else if (running?.id === message.id) running.controller.abort();
    }
  };
  endpoint.addEventListener('message', listener);
  endpoint.start?.();

  const ready = (service: HostService<T, Info>) => {
    const message: HostReady<Info> = { type: 'ready', buildInfo: service.buildInfo };
    if (service.module !== undefined)
      try {
        post({ ...message, module: service.module });
        return;
      } catch {
        // The module cannot be posted from here: the handlers are ready all the same, and the page compiles it.
      }
    post(message);
  };
  (async () => {
    try {
      const service = await start();
      if (closed) return;
      handlers = service.handlers;
      ready(service);
    } catch (error) {
      startError = engineErrorOf(error);
      post({ type: 'start-failed', error: startError });
    }
    schedule();
  })().catch(ignore);

  return {
    close() {
      if (closed) return;
      closed = true;
      endpoint.removeEventListener('message', listener);
      tick.port1.close();
      tick.port2.close();
      queue.length = 0;
      running?.controller.abort();
    },
  };
}
