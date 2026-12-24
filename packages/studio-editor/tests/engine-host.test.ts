// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  CALL_PARAMETERS,
  DOCUMENT_METHODS,
  type DocumentMethod,
  type DocumentMethods,
  type DocumentParameters,
} from '../src/engine/document-methods.js';
import {
  isEngineError,
  type BuildInfo,
  type EngineCall,
  type EngineError,
  type EngineMessage,
  type EngineMethods,
  type EnginePrinterModule,
  type HostMessage,
  type HostRequest,
  type IsStructuredClone,
  type MethodOf,
  type MethodTable,
  type ValidateOptions,
  type ValidationResult,
  type WorkerMethod,
} from '../src/engine/engine.js';
import {
  cancelledError,
  createHostClient,
  serveHost,
  transferablesOf,
  unknownError,
  type HostCallContext,
  type HostClientOptions,
  type HostEndpoint,
  type HostHandlers,
  type HostService,
} from '../src/engine/host.js';
import type { BrowserSdk, SdkBuildInfo, SdkMonoPage } from '../src/engine/printer-sdk-adapter.js';
import type { PrintJobOptions, PrinterDefinition, ProtocolPlan, SdkCall } from '../src/engine/sdk-types.js';
import type { LabelDocument } from '../src/model/model.js';
import type { StudioDocument } from '../src/model/generated.js';

/**
 * The engine message host of E2-25 (src/engine/host.ts) over a Node `MessageChannel`: the client on one port, the
 * dispatcher on the other, as the page and the engine worker will be. The type tests are checked by `npm run check`.
 */

type TestMethods = {
  echo: { args: [text: string]; result: string };
  wait: { args: [name: string]; result: string };
  bytes: { args: [bytes: Uint8Array]; result: Uint8Array };
  fail: { args: [thrown: unknown]; result: never };
  count: { args: [steps: number]; result: number };
};

const buildInfo: BuildInfo = { name: 'test-host', version: '0.0.0', commit: 'unknown', dirty: false };
const documentError: EngineError = {
  version: 1,
  code: 'document.reference',
  message: 'A reference names nothing of the kind it must name.',
  details: { page: 0, field: '/pages/0/elements/3/resource' },
};

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => (resolve = settle));
  return { promise, resolve };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** A page port and a worker port; every message the worker posts is also kept in `received`. */
function channel() {
  const { port1: page, port2: worker } = new MessageChannel();
  const received: unknown[] = [];
  page.addEventListener('message', (event) => received.push(event.data));
  cleanups.push(() => {
    page.close();
    worker.close();
  });
  return { page, worker, received };
}

/** An endpoint the test drives by hand: it keeps what the client posts and emits what the test gives it. */
function fakeEndpoint() {
  const target = new EventTarget();
  const posted: unknown[] = [];
  const endpoint: HostEndpoint = {
    postMessage: (message) => posted.push(message),
    addEventListener: (type, listener) => target.addEventListener(type, listener as EventListener),
    removeEventListener: (type, listener) => target.removeEventListener(type, listener as EventListener),
  };
  const emit = (type: 'message' | 'messageerror', data?: unknown) =>
    target.dispatchEvent(new MessageEvent(type, { data }));
  return { endpoint, emit, posted };
}

function connect<T extends MethodTable = TestMethods, Info extends BuildInfo = BuildInfo>(
  start: () => HostService<T, Info> | Promise<HostService<T, Info>>,
  options?: HostClientOptions,
) {
  const ports = channel();
  const dispatcher = serveHost<T, Info>(ports.worker, start);
  const client = createHostClient<T, Info>(ports.page, options);
  cleanups.unshift(() => {
    dispatcher.close();
    client.close(unknownError());
  });
  return { ...ports, client };
}

/** Handlers of the test table; `wait` resolves when the test releases its name. */
function testHandlers(log: string[] = []) {
  const gates = new Map<string, ReturnType<typeof deferred<void>>>();
  const gate = (name: string) => {
    if (!gates.has(name)) gates.set(name, deferred());
    return gates.get(name)!;
  };
  const handlers: HostHandlers<TestMethods> = {
    echo: ([text]) => {
      log.push(`echo ${text}`);
      return text.toUpperCase();
    },
    wait: async ([name], context) => {
      log.push(`wait ${name}`);
      await Promise.race([
        gate(name).promise,
        new Promise((resolve) => context.signal.addEventListener('abort', resolve)),
      ]);
      log.push(`${context.signal.aborted ? 'aborted' : 'done'} ${name}`);
      return name;
    },
    bytes: ([bytes]) => bytes.map((byte) => byte + 1),
    fail: ([thrown]) => {
      throw thrown;
    },
    count: async ([steps], context) => {
      for (let done = 1; done <= steps; done++) {
        await Promise.resolve();
        context.progress({ done, total: steps });
      }
      return steps;
    },
  };
  return { handlers, release: (name: string) => gate(name).resolve() };
}

describe('engine host', () => {
  it('answers ready with the build, and each call with its result', async () => {
    const { client } = connect(() => ({ buildInfo, handlers: testHandlers().handlers }));
    expect(await client.ready).toEqual({ type: 'ready', buildInfo });
    expect(await client.call('echo', ['label'])).toBe('LABEL');
    expect(await Promise.all([client.call('echo', ['a']), client.call('count', [0])])).toEqual(['A', 0]);
  });

  it('posts the compiled module in ready', async () => {
    const module = new WebAssembly.Module(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
    const { client } = connect(() => ({ buildInfo, module, handlers: testHandlers().handlers }));
    const ready = await client.ready;
    expect(ready.module).toBeInstanceOf(WebAssembly.Module);
    expect(WebAssembly.Module.exports(ready.module!)).toEqual([]);
  });

  it('queues the calls posted while the module starts, and runs them first in, first out', async () => {
    const started = deferred<HostService<TestMethods>>();
    const log: string[] = [];
    const { handlers, release } = testHandlers(log);
    const { client } = connect(() => started.promise);
    const first = client.call('wait', ['first']);
    const second = client.call('echo', ['second']);
    const third = client.call('wait', ['third']);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(log).toEqual([]);

    started.resolve({ buildInfo, handlers });
    await client.ready;
    await vi.waitFor(() => expect(log).toEqual(['wait first']));
    release('third');
    release('first');
    expect(await Promise.all([first, second, third])).toEqual(['first', 'SECOND', 'third']);
    expect(log).toEqual(['wait first', 'done first', 'echo second', 'wait third', 'done third']);
  });

  it('rejects with the EngineError a handler throws', async () => {
    const { client } = connect(() => ({ buildInfo, handlers: testHandlers().handlers }));
    const error = await client.call('fail', [documentError]).catch((reason: unknown) => reason);
    expect(error).toEqual(documentError);
    expect(isEngineError(error)).toBe(true);
  });

  it.each([
    ['an Error with document text', new Error('Label "Secret recipe" failed at /pages/0')],
    ['a string', 'Secret recipe'],
    ['an object that is not an EngineError', { ...documentError, document: 'Secret recipe' }],
    ['undefined', undefined],
  ])('reports %s that a handler throws as an unknown error, without the value', async (_name, thrown) => {
    const { client } = connect(() => ({ buildInfo, handlers: testHandlers().handlers }));
    const error = await client.call('fail', [thrown]).catch((reason: unknown) => reason);
    expect(error).toEqual(unknownError());
    expect(JSON.stringify(error)).not.toContain('Secret');
  });

  it('reports an error message that fails the guard as an unknown error, and ignores what it does not know', async () => {
    const { page, worker } = channel();
    const client = createHostClient<TestMethods>(page);
    cleanups.unshift(() => client.close(unknownError()));
    worker.addEventListener('message', (event) => {
      const message = event.data as HostRequest<TestMethods>;
      worker.postMessage(null);
      worker.postMessage({ type: 'result', id: 999, method: 'echo', value: 'stray' });
      worker.postMessage({ type: 'error', id: message.id, error: 'Secret recipe' });
    });
    worker.start();
    const error = await client.call('echo', ['x']).catch((reason: unknown) => reason);
    expect(error).toEqual(unknownError());
  });

  it('answers a method the worker does not serve with an unknown error', async () => {
    const { page, worker, received } = channel();
    const dispatcher = serveHost<TestMethods>(worker, () => ({ buildInfo, handlers: testHandlers().handlers }));
    cleanups.unshift(() => dispatcher.close());
    page.start();
    page.postMessage({ type: 'call', id: 7, method: 'toString', args: [] });
    await vi.waitFor(() => expect(received).toContainEqual({ type: 'error', id: 7, error: unknownError() }));
  });

  it('drops a queued call on cancel, rejecting it with engine.cancelled', async () => {
    const log: string[] = [];
    const { handlers, release } = testHandlers(log);
    const { client, received } = connect(() => ({ buildInfo, handlers }));
    await client.ready;
    const running = client.call('wait', ['running']);
    const controller = new AbortController();
    const queued = client.call('wait', ['queued'], { signal: controller.signal });
    const after = client.call('echo', ['after']);
    await vi.waitFor(() => expect(log).toEqual(['wait running']));

    controller.abort();
    const error = await queued.catch((reason: unknown) => reason);
    expect(error).toEqual(cancelledError());
    expect(error).toMatchObject({ code: 'engine.cancelled' });
    expect(isEngineError(error)).toBe(true);
    // The worker dropped it from its queue and answered it so.
    await vi.waitFor(() => expect(received).toContainEqual({ type: 'error', id: 2, error: cancelledError() }));

    release('running');
    expect(await running).toBe('running');
    expect(await after).toBe('AFTER');
    expect(log).toEqual(['wait running', 'done running', 'echo after']);
  });

  it('cancels a running call through its signal, and answers engine.cancelled whatever the handler returns', async () => {
    const log: string[] = [];
    const { client, received } = connect(() => ({ buildInfo, handlers: testHandlers(log).handlers }));
    const controller = new AbortController();
    const call = client.call('wait', ['long'], { signal: controller.signal });
    await vi.waitFor(() => expect(log).toEqual(['wait long']));
    controller.abort();
    await expect(call).rejects.toEqual(cancelledError());
    await vi.waitFor(() => expect(log).toEqual(['wait long', 'aborted long']));
    await vi.waitFor(() => expect(received).toContainEqual({ type: 'error', id: 1, error: cancelledError() }));
    expect(received.some((message) => (message as EngineMessage).type === 'result')).toBe(false);
    expect(await client.call('echo', ['next'])).toBe('NEXT');
  });

  it('rejects a call whose signal has already fired without posting it', async () => {
    const log: string[] = [];
    const { client } = connect(() => ({ buildInfo, handlers: testHandlers(log).handlers }));
    await expect(client.call('echo', ['never'], { signal: AbortSignal.abort() })).rejects.toEqual(cancelledError());
    expect(await client.call('echo', ['now'])).toBe('NOW');
    expect(log).toEqual(['echo now']);
  });

  it('delivers progress to the call, in order, before its result', async () => {
    const { client } = connect(() => ({ buildInfo, handlers: testHandlers().handlers }));
    const events: string[] = [];
    const result = await client.call('count', [5], {
      onProgress: ({ done, total }) => events.push(`${done}/${total}`),
    });
    events.push(`result ${result}`);
    expect(events).toEqual(['1/5', '2/5', '3/5', '4/5', '5/5', 'result 5']);
  });

  it('transfers the buffers of the arguments and of the result, which detaches them on the sender', async () => {
    let kept: Uint8Array | undefined;
    const handlers: HostHandlers<TestMethods> = {
      ...testHandlers().handlers,
      bytes: ([bytes]) => (kept = bytes.map((byte) => byte + 1)),
    };
    const { client } = connect(() => ({ buildInfo, handlers }));
    const bytes = new Uint8Array([1, 2, 3]);
    const call = client.call('bytes', [bytes]);
    expect(bytes.byteLength).toBe(0);
    expect(await call).toEqual(new Uint8Array([2, 3, 4]));
    expect(kept!.byteLength).toBe(0);
  });

  it('copies the arguments when told to, and copies a view on part of a buffer', async () => {
    const { client } = connect(() => ({ buildInfo, handlers: testHandlers().handlers }), { transferArguments: false });
    const kept = new Uint8Array([1, 2, 3]);
    expect(await client.call('bytes', [kept])).toEqual(new Uint8Array([2, 3, 4]));
    expect(kept).toEqual(new Uint8Array([1, 2, 3]));

    const transferring = connect(() => ({ buildInfo, handlers: testHandlers().handlers }));
    const whole = new Uint8Array([5, 6, 7, 8]);
    const part = whole.subarray(1, 3);
    expect(await transferring.client.call('bytes', [part])).toEqual(new Uint8Array([7, 8]));
    expect(whole).toEqual(new Uint8Array([5, 6, 7, 8]));
  });

  it('keeps calling when a progress callback throws', async () => {
    const { client } = connect(() => ({ buildInfo, handlers: testHandlers().handlers }));
    const seen: number[] = [];
    const result = await client.call('count', [3], {
      onProgress: ({ done }) => {
        seen.push(done);
        throw new Error('The progress bar is gone.');
      },
    });
    expect(result).toBe(3);
    expect(seen).toEqual([1, 2, 3]);
  });

  it('posts ready without the module when the module cannot be posted, and serves the calls', async () => {
    const { page, worker } = channel();
    const module = new WebAssembly.Module(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));
    const endpoint: HostEndpoint = {
      postMessage(message, transfer) {
        if ((message as EngineMessage).type === 'ready' && 'module' in (message as object))
          throw new DOMException('The module cannot be cloned.', 'DataCloneError');
        worker.postMessage(message, transfer);
      },
      addEventListener: (type, listener) => worker.addEventListener(type, listener),
      removeEventListener: (type, listener) => worker.removeEventListener(type, listener),
      start: () => worker.start(),
    };
    const dispatcher = serveHost<TestMethods>(endpoint, () => ({
      buildInfo,
      module,
      handlers: testHandlers().handlers,
    }));
    const client = createHostClient<TestMethods>(page);
    cleanups.unshift(() => {
      dispatcher.close();
      client.close(unknownError());
    });
    expect(await client.ready).toEqual({ type: 'ready', buildInfo });
    expect(await client.call('echo', ['served'])).toBe('SERVED');
  });

  it('rejects ready with an unknown error when a message before it cannot be deserialized', async () => {
    const { endpoint, emit } = fakeEndpoint();
    const client = createHostClient<TestMethods>(endpoint);
    const call = client.call('echo', ['x']);
    emit('messageerror');
    await expect(client.ready).rejects.toEqual(unknownError());
    await expect(call).rejects.toEqual(unknownError());
  });

  it('rejects every pending call when a later message cannot be deserialized, and goes on', async () => {
    const { endpoint, emit, posted } = fakeEndpoint();
    const client = createHostClient<TestMethods>(endpoint);
    emit('message', { type: 'ready', buildInfo });
    await client.ready;
    const first = client.call('echo', ['a']);
    const second = client.call('count', [2]);
    emit('messageerror');
    await expect(first).rejects.toEqual(unknownError());
    await expect(second).rejects.toEqual(unknownError());

    const later = client.call('echo', ['b']);
    emit('message', { type: 'result', id: (posted.at(-1) as { id: number }).id, method: 'echo', value: 'B' });
    expect(await later).toBe('B');
    expect(await client.ready).toEqual({ type: 'ready', buildInfo });
  });

  it('reports a start failure in place of ready, and answers every call with it', async () => {
    const started = deferred();
    const startError: EngineError = { version: 1, code: 'engine.start', message: 'The module could not start.' };
    const { client } = connect(async () => {
      await started.promise;
      throw startError;
    });
    const queued = client.call('echo', ['queued']);
    started.resolve();
    await expect(client.ready).rejects.toEqual(startError);
    await expect(queued).rejects.toEqual(startError);
    await expect(client.call('echo', ['later'])).rejects.toEqual(startError);
  });

  it('reports a start failure that is not an EngineError as an unknown error', async () => {
    const { client } = connect(() => {
      throw new Error('Secret path /home/maker/label.wasm');
    });
    await expect(client.ready).rejects.toEqual(unknownError());
    await expect(client.call('echo', ['x'])).rejects.toEqual(unknownError());
  });

  it('rejects the pending and later calls once the client is closed', async () => {
    const { client } = connect(() => ({ buildInfo, handlers: testHandlers().handlers }));
    await client.ready;
    const pending = client.call('wait', ['forever']);
    const closed: EngineError = { version: 1, code: 'engine.closed', message: 'The engine stopped.' };
    client.close(closed);
    await expect(pending).rejects.toEqual(closed);
    await expect(client.call('echo', ['x'])).rejects.toEqual(closed);
  });

  it('serves the engine table: a rendered page comes back with its pixels transferred', async () => {
    const document = { format: 'makersbrain.studio', version: 6 } as StudioDocument;
    const handlers = {
      renderPage: ([received, page, options]: [StudioDocument, string, { dpi: number }]) => {
        expect(received).toEqual(document);
        expect(page).toBe('p1');
        return { width: 1, height: 1, dpi: options.dpi, pixels: new Uint8Array([0, 0, 0, 255]) };
      },
    } as unknown as HostHandlers<EngineMethods>;
    const { client } = connect<EngineMethods>(() => ({ buildInfo, handlers }));
    expect(await client.call('renderPage', [document, 'p1', { dpi: 203, profile: 'o1' }])).toEqual({
      width: 1,
      height: 1,
      dpi: 203,
      pixels: new Uint8Array([0, 0, 0, 255]),
    });
  });
});

describe('transferablesOf', () => {
  it('finds each whole buffer once, at any depth, and leaves out what it must copy', () => {
    const a = new Uint8Array([1]);
    const b = new Uint8Array([2, 3]);
    const shared = new Uint8Array(new SharedArrayBuffer(4));
    const part = new Uint8Array(8).subarray(2, 4);
    const value = {
      pages: [{ pixels: a }, { pixels: a }],
      nested: { deeper: [[b]] },
      skipped: [shared, part, new Uint8Array(0), new Uint16Array(2), new Date()],
    };
    expect(transferablesOf(value)).toEqual([a.buffer, b.buffer]);
    expect(transferablesOf('text')).toEqual([]);
  });
});

describe('engine host types', () => {
  type CloneTable<T extends MethodTable> = {
    [M in MethodOf<T>]: [IsStructuredClone<T[M]['args']>, IsStructuredClone<T[M]['result']>];
  };

  it('carries only structured-clone data in every request and result of both tables', () => {
    expectTypeOf<CloneTable<EngineMethods>>().toEqualTypeOf<{ [M in WorkerMethod]: [true, true] }>();
    expectTypeOf<CloneTable<DocumentMethods>>().toEqualTypeOf<{ [M in DocumentMethod]: [true, true] }>();
    expectTypeOf<IsStructuredClone<LabelDocument>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<HostMessage<EngineMethods>>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<HostMessage<DocumentMethods, SdkBuildInfo>>>().toEqualTypeOf<true>();
    expectTypeOf<IsStructuredClone<HostCallContext>>().toEqualTypeOf<false>();
  });

  it('takes a Worker or a MessagePort as the endpoint', () => {
    expectTypeOf<Worker>().toMatchTypeOf<HostEndpoint>();
    expectTypeOf<MessagePort>().toMatchTypeOf<HostEndpoint>();
  });

  it('makes the engine envelope one instance of the generic envelope, with the printer module (E2-45a)', () => {
    expectTypeOf<EngineMessage>().toEqualTypeOf<HostMessage<EngineMethods> | EnginePrinterModule>();
    expectTypeOf<IsStructuredClone<EnginePrinterModule>>().toEqualTypeOf<true>();
    expectTypeOf<EngineMethods['putResource']['args']>().toEqualTypeOf<
      [sha256: string, mediaType: string, bytes: Uint8Array]
    >();
    expectTypeOf<EngineMethods['putResource']['result']>().toEqualTypeOf<void>();
  });

  it('puts every document method of BrowserSdk in the v5 table, and leaves the printer methods on the page', () => {
    type Methods<T> = {
      [K in keyof T]-?: NonNullable<T[K]> extends (...args: never[]) => unknown ? K : never;
    }[keyof T];
    // A print renders and plans its pages in the worker (E2-45a), in calls the page's print methods make.
    expectTypeOf<Exclude<Methods<BrowserSdk>, DocumentMethod>>().toEqualTypeOf<
      | 'executePlan'
      | 'statusPlan'
      | 'parseStatus'
      | 'mediaPresets'
      | 'printerDefinitions'
      | 'plan'
      | 'planBatch'
      | 'planPrint'
    >();
    // The v6 validation (E2-40) is the worker's too, typed as `Engine.validate`, and so are a print's render and plan and
    // the retain (E2-47), typed as `Engine.retainResources`.
    expectTypeOf<Exclude<DocumentMethod, Methods<BrowserSdk>>>().toEqualTypeOf<
      'planPages' | 'renderPrintPart' | 'planPrintPart' | 'dropPrint' | 'validateV6' | 'retainResources'
    >();
    expectTypeOf<DocumentMethods['retainResources']>().toEqualTypeOf<EngineMethods['retainResources']>();
    expectTypeOf<DocumentMethods['validateV6']>().toEqualTypeOf<{
      args: [json: Uint8Array, options: ValidateOptions];
      result: ValidationResult;
    }>();
    expectTypeOf<DocumentMethods['validateV6']>().toEqualTypeOf<EngineMethods['validate']>();
    expectTypeOf<DocumentMethods['renderPrintPart']>().toEqualTypeOf<{
      args: [job: number, start: number, documents: LabelDocument[]];
      result: number;
    }>();
    expectTypeOf<DocumentMethods['planPrintPart']>().toEqualTypeOf<{
      args: [
        job: number,
        start: number,
        documents: LabelDocument[],
        printer: PrinterDefinition,
        options: PrintJobOptions,
      ];
      result: ProtocolPlan;
    }>();
    expectTypeOf<DocumentMethods['planPages']['args'][1]>().toEqualTypeOf<SdkMonoPage[]>();
    expect(new Set(DOCUMENT_METHODS).size).toBe(DOCUMENT_METHODS.length);
    expectTypeOf<DocumentMethods['exportPdf']>().toEqualTypeOf<{
      args: [documents: LabelDocument[]];
      result: Uint8Array;
    }>();
    expectTypeOf<Extract<HostRequest<DocumentMethods>, { method: 'measure' }>['args']>().toEqualTypeOf<
      [document: LabelDocument]
    >();
  });

  it('finds the SdkCall where CALL_PARAMETERS says, and leaves it out of the arguments that cross (E2-30)', () => {
    type Calls = typeof CALL_PARAMETERS;
    expectTypeOf<{ [M in keyof Calls]: DocumentParameters<M>[Calls[M]] }>().toEqualTypeOf<{
      [M in keyof Calls]: M extends 'validateV6' | 'retainResources' ? EngineCall | undefined : SdkCall | undefined;
    }>();
    expectTypeOf<{ -readonly [M in keyof Calls]: DocumentMethods[M]['args']['length'] }>().toEqualTypeOf<{
      render: 1 | 2;
      exportPdf: 1;
      measure: 1;
      materializeRecord: 2 | 3;
      materializeZoneBatch: 3;
      renderPrintPart: 3;
      planPrintPart: 5;
      validateV6: 2;
      retainResources: 1;
    }>();
    expectTypeOf<DocumentMethods['render']['args']>().toEqualTypeOf<
      [document: LabelDocument, options?: { exactThermal?: boolean; record?: number }]
    >();
  });
});
