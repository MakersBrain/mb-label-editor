// SPDX-License-Identifier: AGPL-3.0-or-later
import * as printerNode from '@makersbrain/printer-sdk/node';
import { describe, expect, it, vi } from 'vitest';
import {
  adaptSdkProtocolPlan,
  ContinuousPrintError,
  DeviceError,
  DirectPrintRoute,
  defaultDocument,
  executeBatch,
  inspectLaPosteSheet,
  resolveContinuousDocument,
  sdkPlanExecutor,
  selectedDocuments,
  validateContinuousPrintOptions,
  type DirectTransport,
  type LabelDocument,
  type PrinterDefinition,
  type PrinterSdk,
  type ProtocolPlan,
} from '../src/index.js';
import { createPrinterMethods, type PrinterSdkWasm } from '../src/engine/printer-sdk-adapter.js';
const printer: PrinterDefinition = {
  id: 'p',
  displayName: 'P',
  dpi: 203,
  protocols: ['test'],
  media: { minWidth: 1, maxWidth: 100, minHeight: 1, maxHeight: 100 },
};
const sdk = (plan?: ProtocolPlan): PrinterSdk => ({
  validateCanonical: vi.fn(),
  validate: vi.fn(),
  render: vi.fn(),
  exportPng: vi.fn(),
  exportPdf: vi.fn(),
  printerDefinitions: async () => [printer],
  importFirstPdfPage: vi.fn(),
  plan: async () => plan!,
  executePlan: sdkPlanExecutor(printerNode.executePlan),
  inspectLaPoste: vi.fn(),
  laPosteSlotDocument: vi.fn(),
});
it('classifies a rejected first write as potentially accepted', async () => {
  const transport: DirectTransport = {
    kind: 'usb',
    physicalWriteLimit: 64,
    connect: async () => {},
    disconnect: async () => {},
    write: async () => {
      throw new Error('transfer status unavailable');
    },
    subscribe: async () => {},
    waitResponse: async () => new Uint8Array([1]),
  };
  const route = new DirectPrintRoute(
    sdk({
      protocol: 'm-series',
      totalBytes: 1,
      actions: [
        {
          type: 'write',
          data: new Uint8Array([1]),
          chunkable: false,
          atomic: true,
          logicalChunkSize: 64,
          delayAfterMs: 0,
        },
      ],
    }),
    async () => transport,
    'usb',
  );
  const result = await route.print({ document: defaultDocument(), printer, copies: 1 });
  expect(result.outcome).toBe('outcome-unknown');
  expect(result.bytesSent).toBe(0);
});
describe('printing', () => {
  it('serializes and physically chunks direct writes', async () => {
    const writes: number[] = [];
    const transport: DirectTransport = {
      kind: 'bluetooth',
      physicalWriteLimit: 4,
      negotiatedAttMtu: 7,
      connect: async () => {},
      disconnect: async () => {},
      write: async (data) => {
        writes.push(data.length);
      },
      subscribe: async () => {},
      waitResponse: async () => new Uint8Array(),
    };
    const route = new DirectPrintRoute(
      sdk({
        protocol: 'm-series',
        totalBytes: 10,
        actions: [
          {
            type: 'write',
            data: new Uint8Array(10),
            chunkable: true,
            atomic: false,
            logicalChunkSize: 8,
            delayAfterMs: 0,
          },
        ],
      }),
      async () => transport,
      'bluetooth',
    );
    const result = await route.print({ document: defaultDocument(), printer, copies: 1 });
    expect(result.outcome).toBe('completed');
    expect(writes).toEqual([4, 4, 2]);
  });
  it('marks an ambiguous accepted write as outcome unknown', async () => {
    let count = 0;
    const transport: DirectTransport = {
      kind: 'usb',
      physicalWriteLimit: 4,
      connect: async () => {},
      disconnect: async () => {},
      write: async () => {
        if (count++) throw new Error('gone');
      },
      subscribe: async () => {},
      waitResponse: async () => new Uint8Array(),
    };
    const route = new DirectPrintRoute(
      sdk({
        protocol: 'm-series',
        totalBytes: 8,
        actions: [
          {
            type: 'write',
            data: new Uint8Array(8),
            chunkable: true,
            atomic: false,
            logicalChunkSize: 4,
            delayAfterMs: 0,
          },
        ],
      }),
      async () => transport,
      'usb',
    );
    expect((await route.print({ document: defaultDocument(), printer, copies: 1 })).outcome).toBe('outcome-unknown');
  });
});
it('keeps Brother USB commands whole, chunks raster at 64 bytes, and tolerates absent status', async () => {
  const writes: number[] = [];
  const transport: DirectTransport = {
    kind: 'usb',
    physicalWriteLimit: 64,
    commandWriteLimit: 1024,
    connect: async () => {},
    disconnect: async () => {},
    write: async (data) => {
      writes.push(data.length);
    },
    subscribe: async () => {},
    waitResponse: async () => {
      throw new DeviceError('response-timeout', 'no status');
    },
  };
  const route = new DirectPrintRoute(
    sdk({
      protocol: 'brother',
      totalBytes: 330,
      actions: [
        {
          type: 'write',
          data: new Uint8Array(200),
          chunkable: false,
          atomic: true,
          logicalChunkSize: 200,
          delayAfterMs: 0,
        },
        { type: 'wait-response', channel: 'printer', timeoutMs: 1, validate: 'brother-status32' },
        {
          type: 'write',
          data: new Uint8Array(130),
          chunkable: true,
          atomic: false,
          logicalChunkSize: 1024,
          delayAfterMs: 0,
        },
      ],
    }),
    async () => transport,
    'usb',
  );
  const result = await route.print({ document: defaultDocument(), printer, copies: 1 });
  expect(result.outcome).toBe('completed');
  expect(writes).toEqual([200, 64, 64, 2]);
});
it('adapts sibling SDK action names without losing pacing', () => {
  const plan = adaptSdkProtocolPlan('m-series', [
    { action: 'raster-write', bytes: [1, 2, 3], logical_chunk: 128, delay_after_each_physical_write_ms: 20 },
    { action: 'wait-for-response', timeout_ms: 500, fallback_delay_ms: 500, validation: 'any-notification' },
  ]);
  expect(plan.totalBytes).toBe(3);
  expect(plan.actions).toEqual([
    {
      type: 'write',
      data: new Uint8Array([1, 2, 3]),
      chunkable: true,
      atomic: false,
      logicalChunkSize: 128,
      delayAfterMs: 20,
    },
    { type: 'wait-response', channel: 'printer', timeoutMs: 500, fallbackDelayMs: 500, validate: 'any-notification' },
  ]);
});
describe('La Poste workflow', () => {
  it('normalizes SHEET and preserves slot order', async () => {
    const fake = sdk();
    fake.inspectLaPoste = async (_, format) => {
      expect(format).toBe('L24A_SHEET');
      return [
        {
          id: 'b',
          sourcePage: 2,
          slot: 1,
          occupied: true,
          widthMm: 63.5,
          heightMm: 33.9,
          preview: { width: 1, height: 1, rgba: new Uint8Array() },
        },
        {
          id: 'a',
          sourcePage: 1,
          slot: 3,
          occupied: true,
          widthMm: 63.5,
          heightMm: 33.9,
          preview: { width: 1, height: 1, rgba: new Uint8Array() },
        },
      ];
    };
    fake.laPosteSlotDocument = async (_, __, slot) => ({ ...defaultDocument(), id: slot.id });
    const inspection = await inspectLaPosteSheet(fake, new Uint8Array(), 'SHEET');
    expect((await selectedDocuments(fake, inspection)).map((doc) => doc.id)).toEqual(['a', 'b']);
  });
});
it('queries printer status through the status plan and decodes the reply', async () => {
  const writes: number[][] = [];
  const reply = new Uint8Array(32);
  reply.set([0x80, 0x20, 0x42]);
  reply[10] = 62;
  reply[11] = 0x0b;
  reply[17] = 29;
  const transport: DirectTransport = {
    kind: 'usb',
    physicalWriteLimit: 64,
    commandWriteLimit: 1024,
    connect: async () => {},
    disconnect: async () => {},
    write: async (data) => {
      writes.push([...data]);
    },
    subscribe: async () => {},
    waitResponse: async () => reply,
  };
  const fake = sdk();
  fake.statusPlan = async () => ({
    protocol: 'brother',
    totalBytes: 3,
    actions: [
      {
        type: 'write',
        data: new Uint8Array([0x1b, 0x69, 0x53]),
        chunkable: false,
        atomic: true,
        logicalChunkSize: 3,
        delayAfterMs: 0,
      },
      { type: 'wait-response', channel: 'printer', timeoutMs: 3000, validate: 'brother-status32' },
    ],
  });
  fake.parseStatus = async (definition, frames) => {
    const data = frames[frames.length - 1];
    return {
      protocol: 'brother',
      mediaWidthMm: data[10],
      mediaLengthMm: data[17],
      mediaType: 'die-cut',
      errors: [],
      raw: frames,
    };
  };
  const route = new DirectPrintRoute(fake, async () => transport, 'usb');
  const status = await route.queryStatus(printer);
  expect(writes).toEqual([[0x1b, 0x69, 0x53]]);
  expect(status.mediaWidthMm).toBe(62);
  expect(status.mediaLengthMm).toBe(29);
});
it('reports a missing status reply instead of silently succeeding', async () => {
  const transport: DirectTransport = {
    kind: 'usb',
    physicalWriteLimit: 64,
    commandWriteLimit: 1024,
    connect: async () => {},
    disconnect: async () => {},
    write: async () => {},
    subscribe: async () => {},
    waitResponse: async () => {
      throw new DeviceError('response-timeout', 'no status');
    },
  };
  const fake = sdk();
  fake.statusPlan = async () => ({
    protocol: 'brother',
    totalBytes: 3,
    actions: [
      {
        type: 'write',
        data: new Uint8Array([0x1b, 0x69, 0x53]),
        chunkable: false,
        atomic: true,
        logicalChunkSize: 3,
        delayAfterMs: 0,
      },
      { type: 'wait-response', channel: 'printer', timeoutMs: 5, validate: 'brother-status32' },
    ],
  });
  fake.parseStatus = async () => ({ protocol: 'brother', errors: [], raw: [] });
  const route = new DirectPrintRoute(fake, async () => transport, 'usb');
  await expect(route.queryStatus(printer)).rejects.toThrow(/did not return a status reply/);
});
it('collects one frame per Phomemo query and tolerates the ones that go unanswered', async () => {
  const answers = new Map([
    [0x08, [0x1a, 0x04, 0xa2]],
    [0x11, [0x1a, 0x06, 0x88]],
  ]);
  let pending: number[] | undefined;
  const transport: DirectTransport = {
    kind: 'bluetooth',
    physicalWriteLimit: 20,
    connect: async () => {},
    disconnect: async () => {},
    write: async (data) => {
      pending = answers.get(data[2]);
    },
    subscribe: async () => {},
    waitResponse: async () => {
      const reply = pending;
      pending = undefined;
      if (!reply) throw new DeviceError('response-timeout', 'no notification');
      return Uint8Array.from(reply);
    },
  };
  const fake = sdk();
  fake.statusPlan = async () => ({
    protocol: 'm110',
    totalBytes: 9,
    actions: [
      { type: 'subscribe', channel: 'printer' },
      ...[0x08, 0x12, 0x11].flatMap(
        (code) =>
          [
            {
              type: 'write',
              data: new Uint8Array([0x1f, 0x11, code]),
              chunkable: false,
              atomic: true,
              logicalChunkSize: 3,
              delayAfterMs: 0,
            },
            {
              type: 'wait-response',
              channel: 'printer',
              timeoutMs: 800,
              fallbackDelayMs: 100,
              validate: 'phomemo-notification',
            },
          ] as const,
      ),
    ],
  });
  fake.parseStatus = async (_, frames) => ({ protocol: 'm110', battery: frames.length, errors: [], raw: frames });
  const route = new DirectPrintRoute(fake, async () => transport, 'bluetooth');
  expect((await route.queryStatus(printer)).battery).toBe(2);
});
it('paces a raster after every physical transport fragment', async () => {
  vi.useFakeTimers();
  const writes: number[] = [];
  const transport: DirectTransport = {
    kind: 'bluetooth',
    physicalWriteLimit: 20,
    connect: async () => {},
    disconnect: async () => {},
    write: async (data) => {
      writes.push(data.length);
    },
    subscribe: async () => {},
    waitResponse: async () => new Uint8Array(),
  };
  const route = new DirectPrintRoute(
    sdk({
      protocol: 'm110',
      totalBytes: 256,
      actions: [
        {
          type: 'write',
          data: new Uint8Array(256),
          chunkable: true,
          atomic: false,
          logicalChunkSize: 128,
          delayAfterMs: 40,
        },
      ],
    }),
    async () => transport,
    'bluetooth',
  );
  const printing = route.print({ document: defaultDocument(), printer, copies: 1 });
  await vi.runAllTimersAsync();
  expect((await printing).outcome).toBe('completed');
  // Two 128-byte logical chunks become seven 20-byte writes each. The SDK
  // applies the reference delay to all fourteen physical fragments.
  expect(writes.length).toBe(14);
  expect(performance.now()).toBe(560);
  vi.useRealTimers();
});
it('asks for a streamed plan on serial and a paced one on bluetooth', async () => {
  const asked: Record<string, unknown>[] = [];
  const transport = (kind: 'serial' | 'bluetooth'): DirectTransport => ({
    kind,
    physicalWriteLimit: 64,
    connect: async () => {},
    disconnect: async () => {},
    write: async () => {},
    subscribe: async () => {},
    waitResponse: async () => new Uint8Array(),
  });
  const fake = sdk();
  fake.plan = async (_document, _printer, options) => {
    asked.push(options);
    return { protocol: 'm110', totalBytes: 0, actions: [] };
  };
  await new DirectPrintRoute(fake, async () => transport('serial'), 'serial').print({
    document: defaultDocument(),
    printer,
    copies: 1,
  });
  await new DirectPrintRoute(fake, async () => transport('bluetooth'), 'bluetooth').print({
    document: defaultDocument(),
    printer,
    copies: 1,
    compressRaster: true,
  });
  expect(asked[0]).toMatchObject({ streaming: true, lzo: undefined });
  expect(asked[1]).toMatchObject({ streaming: false, lzo: true });
});
it('reuses one explicit connection for status and printing until disconnect', async () => {
  const connect = vi.fn(async () => {});
  const disconnect = vi.fn(async () => {});
  const reply = new Uint8Array(32);
  reply.set([0x80, 0x20, 0x42]);
  const transport: DirectTransport = {
    kind: 'serial',
    physicalWriteLimit: 512,
    connect,
    disconnect,
    write: async () => {},
    subscribe: async () => {},
    waitResponse: async () => reply,
  };
  const fake = sdk({ protocol: 'brother', totalBytes: 0, actions: [] });
  fake.statusPlan = async () => ({
    protocol: 'brother',
    totalBytes: 0,
    actions: [{ type: 'wait-response', channel: 'printer', timeoutMs: 100, validate: 'brother-status32' }],
  });
  fake.parseStatus = async (_printer, frames) => ({ protocol: 'brother', errors: [], raw: frames });
  const route = new DirectPrintRoute(fake, async () => transport, 'serial');
  await route.connect();
  expect(route.connected).toBe(true);
  await route.queryStatus(printer);
  await route.print({ document: defaultDocument(), printer, copies: 1 });
  expect(connect).toHaveBeenCalledOnce();
  expect(disconnect).not.toHaveBeenCalled();
  await route.disconnect();
  expect(route.connected).toBe(false);
  expect(disconnect).toHaveBeenCalledOnce();
});

it('stops a shared batch immediately on an ambiguous outcome', async () => {
  const print = vi
    .fn()
    .mockResolvedValueOnce({ outcome: 'completed', lastCompletedAction: 1, bytesSent: 10 })
    .mockResolvedValueOnce({ outcome: 'outcome-unknown', lastCompletedAction: 0, bytesSent: 2 });
  const route = { id: 'test', label: 'Test', isSupported: () => true, print };
  const result = await executeBatch({
    documents: [defaultDocument(), defaultDocument(), defaultDocument()],
    route,
    printer,
    copies: 1,
  });
  expect(result).toMatchObject({ completed: 1, result: { outcome: 'outcome-unknown' } });
  expect(print).toHaveBeenCalledTimes(2);
});

it('never emulates cut-after-job with separate print jobs', async () => {
  const print = vi.fn();
  const route = { id: 'test', label: 'Test', isSupported: () => true, print };
  await expect(
    executeBatch({
      documents: [defaultDocument(), defaultDocument()],
      route,
      printer,
      copies: 1,
      continuous: { cutMode: 'after-job', extraFeedBeforeMm: 0, extraFeedAfterMm: 0, chainCopies: false },
    }),
  ).rejects.toThrow(/native batch support/i);
  expect(print).not.toHaveBeenCalled();
});

it('uses stable capability error codes before continuous bytes can be sent', () => {
  const document = defaultDocument();
  document.media.shape = 'continuous';
  const resolved = resolveContinuousDocument(document).document;
  const options = { cutMode: 'after-job' as const, extraFeedBeforeMm: 0, extraFeedAfterMm: 0, chainCopies: false };
  expect(() => validateContinuousPrintOptions(resolved, printer, options)).toThrowError(
    expect.objectContaining({ code: 'continuous.unsupported_printer' } satisfies Partial<ContinuousPrintError>),
  );
  expect(() => validateContinuousPrintOptions(resolved, printer, undefined)).toThrowError(
    expect.objectContaining({ code: 'continuous.unsupported_printer' } satisfies Partial<ContinuousPrintError>),
  );
  const continuousPrinter: PrinterDefinition = {
    ...printer,
    continuousMedia: {
      supported: true,
      minimumLengthMm: 0.1,
      maximumLengthMm: 100,
      minimumExtraFeedMm: 0,
      maximumExtraFeedMm: 0,
      cutModes: ['after-each'],
      automaticCutter: true,
      supportsChainedRaster: false,
    },
  };
  expect(() => validateContinuousPrintOptions(resolved, continuousPrinter, options)).toThrowError(
    expect.objectContaining({ code: 'continuous.cut_mode_unsupported' } satisfies Partial<ContinuousPrintError>),
  );
  expect(() =>
    validateContinuousPrintOptions(resolved, continuousPrinter, {
      ...options,
      cutMode: 'after-each',
      extraFeedAfterMm: 1,
    }),
  ).toThrowError(
    expect.objectContaining({ code: 'continuous.feed_out_of_range' } satisfies Partial<ContinuousPrintError>),
  );
});

it('uses the stable native-batch route error code', async () => {
  const route = { id: 'test', label: 'Test', isSupported: () => true, print: vi.fn() };
  await expect(
    executeBatch({
      documents: [defaultDocument()],
      route,
      printer,
      copies: 1,
      continuous: { cutMode: 'after-job', extraFeedBeforeMm: 0, extraFeedAfterMm: 0, chainCopies: false },
    }),
  ).rejects.toMatchObject({ code: 'continuous.batch_route_unsupported' });
});

it('uses one native route call when batch support is available', async () => {
  const print = vi.fn();
  const printBatch = vi.fn(async () => ({ outcome: 'completed' as const, lastCompletedAction: 4, bytesSent: 80 }));
  const route = { id: 'native', label: 'Native', isSupported: () => true, print, printBatch };
  const documents = [defaultDocument(), defaultDocument()];
  const result = await executeBatch({
    documents,
    route,
    printer,
    copies: 1,
    continuous: { cutMode: 'after-job', extraFeedBeforeMm: 0, extraFeedAfterMm: 0, chainCopies: false },
  });
  expect(result.completed).toBe(2);
  expect(printBatch).toHaveBeenCalledOnce();
  expect(print).not.toHaveBeenCalled();
});

it('direct native batch asks the SDK for one plan and executes it once', async () => {
  const transport: DirectTransport = {
    kind: 'usb',
    physicalWriteLimit: 64,
    commandWriteLimit: 64,
    connect: async () => {},
    disconnect: async () => {},
    write: async () => {},
    subscribe: async () => {},
    waitResponse: async () => new Uint8Array(),
  };
  const fake = sdk();
  let plannedHeights: number[] = [];
  const planBatch = vi.fn(async (documents: Parameters<NonNullable<PrinterSdk['planBatch']>>[0]) => {
    plannedHeights = documents.map((document) => document.media.height);
    return {
      protocol: 'brother',
      totalBytes: 1,
      actions: [
        {
          type: 'write' as const,
          data: new Uint8Array([1]),
          chunkable: false,
          atomic: true,
          logicalChunkSize: 1,
          delayAfterMs: 0,
        },
      ],
    };
  });
  fake.planBatch = planBatch;
  const route = new DirectPrintRoute(fake, async () => transport, 'usb');
  const second = defaultDocument();
  second.media.height = 45;
  second.media.printableBounds.height = 45;
  const documents = [defaultDocument(), second];
  expect((await route.printBatch!({ documents, printer, copies: 1 })).outcome).toBe('completed');
  expect(planBatch).toHaveBeenCalledOnce();
  expect(plannedHeights).toEqual([30, 45]);
});

describe('a direct print through planPrint (E2-45a)', () => {
  const plan: ProtocolPlan = {
    protocol: 'brother',
    totalBytes: 1,
    actions: [
      { type: 'write', data: Uint8Array.of(1), chunkable: false, atomic: true, logicalChunkSize: 1, delayAfterMs: 0 },
    ],
  };
  const setup = () => {
    const transport: DirectTransport = {
      kind: 'usb',
      physicalWriteLimit: 64,
      connect: vi.fn(async () => {}),
      disconnect: vi.fn(async () => {}),
      write: vi.fn(async () => {}),
      subscribe: async () => {},
      waitResponse: async () => new Uint8Array(),
    };
    const fake = sdk(plan);
    const planPrint = vi.fn<NonNullable<PrinterSdk['planPrint']>>(async () => plan);
    fake.planPrint = planPrint;
    fake.plan = vi.fn(async () => plan);
    return { fake, transport, planPrint, route: new DirectPrintRoute(fake, async () => transport, 'usb') };
  };

  it('renders and plans a label and a batch in one call each, with the print signal, in place of plan and planBatch', async () => {
    const { fake, planPrint, route } = setup();
    const signal = new AbortController().signal;
    const documents = [defaultDocument(), defaultDocument()];
    expect((await route.print({ document: documents[0], printer, copies: 2, signal })).outcome).toBe('completed');
    expect((await route.printBatch!({ documents, printer, copies: 1, signal })).outcome).toBe('completed');
    expect(fake.plan).not.toHaveBeenCalled();
    expect(planPrint.mock.calls.map(([source, , options, call]) => [source.documents.length, options, call])).toEqual([
      [1, expect.objectContaining({ copies: 2, streaming: true }), { signal }],
      [2, expect.objectContaining({ copies: 1, streaming: true, batch: true }), { signal }],
    ]);
  });

  it('sends nothing where the print is stopped while the worker renders, and the call rejects', async () => {
    for (const batch of [false, true]) {
      const { planPrint, transport, route } = setup();
      const abort = new AbortController();
      planPrint.mockImplementation(async () => {
        abort.abort();
        throw new DOMException('The operation was aborted.', 'AbortError');
      });
      const request = {
        document: defaultDocument(),
        documents: [defaultDocument()],
        printer,
        copies: 1,
        signal: abort.signal,
      };
      expect(await (batch ? route.printBatch!(request) : route.print(request))).toMatchObject({
        outcome: 'cancelled-before-send',
        bytesSent: 0,
      });
      expect(transport.connect).not.toHaveBeenCalled();
      expect(transport.write).not.toHaveBeenCalled();
    }
  });
});

describe('a direct batch of labels too large for one plan', () => {
  // 217,304 bytes each: one `plan` call takes 230 of them.
  const label = () => {
    const document = defaultDocument();
    Object.assign(document.media, { width: 62, height: 200, dpi: 300 });
    return document;
  };
  const brother: PrinterDefinition = { ...printer, protocols: ['brother'] };
  const setup = () => {
    const transport: DirectTransport = {
      kind: 'usb',
      physicalWriteLimit: 64,
      connect: async () => {},
      disconnect: async () => {},
      write: vi.fn(async () => {}),
      subscribe: async () => {},
      waitResponse: async () => new Uint8Array(),
    };
    const fake = sdk();
    const planBatch = vi.fn(async (_documents: LabelDocument[]) =>
      adaptSdkProtocolPlan('brother', [{ action: 'command-write', name: 'print', bytes: [1], atomic: true }]),
    );
    fake.planBatch = planBatch;
    return { planBatch, transport, route: new DirectPrintRoute(fake, async () => transport, 'usb') };
  };

  it('prints as several jobs, every label once and in order', async () => {
    const { planBatch, transport, route } = setup();
    const documents = Array.from({ length: 240 }, label);
    await expect(executeBatch({ documents, route, printer: brother, copies: 1 })).resolves.toMatchObject({
      completed: 240,
      result: { outcome: 'completed' },
    });
    expect(planBatch.mock.calls.map(([labels]) => labels.length)).toEqual([230, 10]);
    expect(planBatch.mock.calls.flatMap(([labels]) => labels.map(({ id }) => id))).toEqual(
      documents.map(({ id }) => id),
    );
    expect(transport.write).toHaveBeenCalledTimes(2);
  });

  it('counts the labels of the first job when the second cannot be planned', async () => {
    const { planBatch, route } = setup();
    const plan = await planBatch([]);
    planBatch.mockResolvedValueOnce(plan).mockRejectedValueOnce(new Error('range: brother maximum rows'));
    const documents = Array.from({ length: 240 }, label);
    await expect(executeBatch({ documents, route, printer: brother, copies: 1 })).resolves.toMatchObject({
      completed: 230,
      result: { outcome: 'failed', error: 'range: brother maximum rows' },
    });
  });

  it('prints nothing when a label of a later job is unfit or the whole batch is refused', async () => {
    const { planBatch, transport, route } = setup();
    const documents = Array.from({ length: 240 }, label);
    documents[239].media.shape = 'continuous';
    await expect(executeBatch({ documents, route, printer: brother, copies: 1 })).rejects.toThrow();
    expect(planBatch).not.toHaveBeenCalled();
    planBatch.mockRejectedValueOnce(new Error('batch label count exceeds cut-every range'));
    const many = Array.from({ length: 240 }, label);
    await expect(executeBatch({ documents: many, route, printer: brother, copies: 2 })).resolves.toMatchObject({
      completed: 0,
      result: { outcome: 'failed', error: 'batch label count exceeds cut-every range' },
    });
    expect(planBatch.mock.calls.map(([labels]) => labels.length)).toEqual([240]);
    expect(transport.write).not.toHaveBeenCalled();
  });
});

it('direct native batch reports document and copy coordinates with action bytes', async () => {
  const transport: DirectTransport = {
    kind: 'usb',
    physicalWriteLimit: 64,
    commandWriteLimit: 64,
    connect: async () => {},
    disconnect: async () => {},
    write: async () => {},
    subscribe: async () => {},
    waitResponse: async () => new Uint8Array(),
  };
  const actions = Array.from({ length: 4 }, () => [
    { action: 'command-write' as const, name: 'ESC i z print information', bytes: [1], atomic: true },
    { action: 'command-write' as const, name: 'print', bytes: [2], atomic: true },
  ]).flat();
  const plan = adaptSdkProtocolPlan('brother', actions);
  const fake = sdk();
  fake.planBatch = async () => plan;
  const progress: { item: number; copy: number; current: { bytesSent: number } }[] = [];
  const route = new DirectPrintRoute(fake, async () => transport, 'usb');
  expect(
    (
      await route.printBatch!({
        documents: [defaultDocument(), defaultDocument()],
        printer,
        copies: 2,
        onProgress: (value) => progress.push(value),
      })
    ).outcome,
  ).toBe('completed');
  expect(progress).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ item: 0, copy: 0 }),
      expect.objectContaining({ item: 0, copy: 1 }),
      expect.objectContaining({ item: 1, copy: 0 }),
      expect.objectContaining({ item: 1, copy: 1 }),
    ]),
  );
  expect(progress.at(-1)?.current.bytesSent).toBe(8);
});

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

function queuedRoute() {
  const started = deferred();
  const release = deferred();
  const writes: number[] = [];
  const plan = (...values: number[]): ProtocolPlan => ({
    protocol: 'brother',
    totalBytes: values.length,
    actions: values.map((value) => ({
      type: 'write',
      data: Uint8Array.of(value),
      chunkable: false,
      atomic: true,
      logicalChunkSize: 1,
      delayAfterMs: 0,
    })),
  });
  const transport: DirectTransport = {
    kind: 'usb',
    physicalWriteLimit: 64,
    connect: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {}),
    subscribe: async () => {},
    waitResponse: async () => Uint8Array.of(9),
    write: async (bytes) => {
      writes.push(bytes[0]);
      if (writes.length === 1) {
        started.resolve();
        await release.promise;
      }
    },
  };
  const fake = sdk(plan(1, 2));
  fake.planBatch = vi.fn(async () => plan(3, 4));
  fake.statusPlan = vi.fn(async (): Promise<ProtocolPlan> => ({
    ...plan(5),
    actions: [
      ...plan(5).actions,
      { type: 'wait-response', channel: 'printer', timeoutMs: 100, validate: 'any-notification' },
    ],
  }));
  fake.parseStatus = async (_printer, raw) => ({ protocol: 'brother', errors: [], raw });
  const route = new DirectPrintRoute(fake, async () => transport, 'usb');
  return { route, fake, transport, writes, started, release };
}

it('keeps single print, batch, status, and disconnect operations exclusive', async () => {
  const { route, transport, writes, started, release } = queuedRoute();
  await route.connect();
  const first = route.print({ document: defaultDocument(), printer, copies: 1 });
  await started.promise;
  const batch = route.printBatch({ documents: [defaultDocument()], printer, copies: 1 });
  const status = route.queryStatus(printer);
  const disconnect = route.disconnect();
  await Promise.resolve();
  expect(writes).toEqual([1]);
  expect(transport.disconnect).not.toHaveBeenCalled();
  release.resolve();
  expect((await first).outcome).toBe('completed');
  expect((await batch).outcome).toBe('completed');
  expect((await status).raw).toEqual([Uint8Array.of(9)]);
  await disconnect;
  expect(writes).toEqual([1, 2, 3, 4, 5]);
  expect(transport.connect).toHaveBeenCalledOnce();
  expect(transport.disconnect).toHaveBeenCalledOnce();
});

it('skips cancelled jobs and status queries waiting behind a print', async () => {
  const { route, fake, writes, started, release } = queuedRoute();
  const first = route.print({ document: defaultDocument(), printer, copies: 1 });
  await started.promise;
  const controller = new AbortController();
  const request = { printer, copies: 1, signal: controller.signal };
  const single = route.print({ ...request, document: defaultDocument() });
  const batch = route.printBatch({ ...request, documents: [defaultDocument()] });
  const status = expect(route.queryStatus(printer, request)).rejects.toMatchObject({ name: 'AbortError' });
  controller.abort();
  release.resolve();
  await first;
  expect(await single).toMatchObject({ outcome: 'cancelled-before-send', bytesSent: 0 });
  expect(await batch).toMatchObject({ outcome: 'cancelled-before-send', bytesSent: 0 });
  await status;
  expect(writes).toEqual([1, 2]);
  expect(fake.planBatch).not.toHaveBeenCalled();
  expect(fake.statusPlan).not.toHaveBeenCalled();
});

it('releases exclusivity after a rejected status query', async () => {
  const { route, fake, started, release } = queuedRoute();
  fake.statusPlan = async () => {
    throw new Error('status unavailable');
  };
  const status = expect(route.queryStatus(printer)).rejects.toThrow('status unavailable');
  const printing = route.print({ document: defaultDocument(), printer, copies: 1 });
  await status;
  await started.promise;
  release.resolve();
  expect((await printing).outcome).toBe('completed');
});

it('does not send queued jobs after an ambiguous print outcome', async () => {
  const { route, fake } = queuedRoute();
  fake.executePlan = vi.fn(async () => ({
    status: 'outcome-unknown' as const,
    bytesWritten: 1,
    lastCompletedAction: 0,
    potentiallyAcceptedWrite: true,
  }));
  const first = route.print({ document: defaultDocument(), printer, copies: 1 });
  const second = route.print({ document: defaultDocument(), printer, copies: 1 });
  const batch = route.printBatch({ documents: [defaultDocument()], printer, copies: 1 });
  expect((await first).outcome).toBe('outcome-unknown');
  expect(await second).toMatchObject({ outcome: 'failed', bytesSent: 0 });
  expect(await batch).toMatchObject({ outcome: 'failed', bytesSent: 0 });
  expect(fake.executePlan).toHaveBeenCalledOnce();
});

for (const batch of [false, true]) {
  const mode = batch ? 'batch' : 'single';
  it(`${mode} planning failure releases the operation without acquiring a transport`, async () => {
    const { fake, transport } = queuedRoute();
    const failure = vi.fn(async (): Promise<ProtocolPlan> => {
      throw new Error('planning failed');
    });
    fake.plan = failure;
    fake.planBatch = failure;
    const acquire = vi.fn(async () => transport);
    const route = new DirectPrintRoute(fake, acquire, 'usb');
    const request = { document: defaultDocument(), documents: [defaultDocument()], printer, copies: 1 };
    const print = () => (batch ? route.printBatch(request) : route.print(request));
    expect(await print()).toMatchObject({ outcome: 'failed', bytesSent: 0, error: 'planning failed' });
    expect(await print()).toMatchObject({ outcome: 'failed', bytesSent: 0 });
    expect(failure).toHaveBeenCalledTimes(2);
    expect(acquire).not.toHaveBeenCalled();
  });

  it(`${mode} cancellation after a write cleans up and prohibits queued sends`, async () => {
    const { fake, transport } = queuedRoute();
    const abort = new AbortController();
    transport.write = vi.fn(async () => {
      abort.abort();
    });
    const route = new DirectPrintRoute(fake, async () => transport, 'usb');
    const request = {
      document: defaultDocument(),
      documents: [defaultDocument()],
      printer,
      copies: 1,
      signal: abort.signal,
    };
    const first = batch ? route.printBatch(request) : route.print(request);
    const queued = route.print({ document: defaultDocument(), printer, copies: 1 });
    expect(await first).toMatchObject({ outcome: 'cancelled-partial', bytesSent: 1 });
    expect(await queued).toMatchObject({
      outcome: 'failed',
      bytesSent: 0,
      error: expect.stringContaining('retry is prohibited'),
    });
    expect(transport.write).toHaveBeenCalledOnce();
    expect(transport.disconnect).toHaveBeenCalledOnce();
  });

  it(`${mode} cancellation during planning sends nothing and cleans up the acquired transport`, async () => {
    const { fake, transport } = queuedRoute();
    const abort = new AbortController();
    const plan = await fake.plan(defaultDocument(), printer, { copies: 1 });
    const cancelPlan = async () => {
      abort.abort();
      return plan;
    };
    fake.plan = cancelPlan;
    fake.planBatch = cancelPlan;
    const route = new DirectPrintRoute(fake, async () => transport, 'usb');
    const request = {
      document: defaultDocument(),
      documents: [defaultDocument()],
      printer,
      copies: 1,
      signal: abort.signal,
    };
    expect(await (batch ? route.printBatch(request) : route.print(request))).toMatchObject({
      outcome: 'cancelled-before-send',
      bytesSent: 0,
    });
    expect(transport.connect).not.toHaveBeenCalled();
    expect(transport.disconnect).toHaveBeenCalledOnce();
  });
}

describe('what a Brother printer replies before a job', () => {
  /** A status frame: its type (0 answers a status request, 1 printed, 2 error, 6 phase) and its two error bytes. */
  const frame = (type: number, first = 0, second = 0) => {
    const bytes = new Uint8Array(32);
    bytes.set([0x80, 0x20, 0x42, 0x34, 0x43, 0x30]);
    bytes[8] = first;
    bytes[9] = second;
    bytes[10] = 62;
    bytes[11] = 0x0a;
    bytes[18] = type;
    return bytes;
  };
  const noMedia = [0x01, 0] as const;
  const coverOpen = [0, 0x10] as const;
  const brother: PrinterDefinition = { ...printer, id: 'ql-1110nwb', protocols: ['brother'] };
  const request = [0x1b, 0x69, 0x53];
  const label = [
    { action: 'command-write' as const, name: 'ESC i S status request', bytes: request, atomic: true },
    {
      action: 'wait-for-response' as const,
      timeout_ms: 60,
      fallback_delay_ms: 0,
      validation: 'brother-status32' as const,
    },
    { action: 'raster-write' as const, bytes: [7, 7], logical_chunk: 64, delay_after_each_physical_write_ms: 0 },
  ];
  /** A route to a printer that has `reads` to say, one for each read, then stays silent. */
  const setup = (reads: Uint8Array[], copies = 1) => {
    const writes: number[][] = [];
    const transport: DirectTransport = {
      kind: 'usb',
      physicalWriteLimit: 64,
      connect: async () => {},
      disconnect: async () => {},
      subscribe: async () => {},
      write: async (data) => {
        writes.push([...data]);
      },
      waitResponse: async () => {
        const next = reads.shift();
        if (next) return next;
        throw new DeviceError('response-timeout', 'Printer response timed out.');
      },
    };
    const plan = adaptSdkProtocolPlan('brother', Array(copies).fill(label).flat());
    const fake = sdk(plan);
    fake.planBatch = async () => plan;
    fake.statusPlan = async () => adaptSdkProtocolPlan('brother', label.slice(0, 2));
    fake.parseStatus = createPrinterMethods(printerNode as unknown as PrinterSdkWasm).parseStatus;
    const route = new DirectPrintRoute(fake, async () => transport, 'usb');
    return { route, writes, print: () => route.print({ document: defaultDocument(), printer: brother, copies }) };
  };

  it('stops before the label when the printer cannot print', async () => {
    const { print, writes } = setup([frame(0, ...noMedia)]);
    await expect(print()).resolves.toMatchObject({
      outcome: 'failed',
      error: 'The printer reports: no media. This job was not printed.',
      printerErrors: ['no media'],
    });
    expect(writes).toEqual([request]);
  });

  it('prints again on the same route once the printer is ready', async () => {
    const { print, writes } = setup([frame(0, ...coverOpen), frame(0)]);
    expect((await print()).outcome).toBe('failed');
    const printed = await print();
    expect(printed.outcome).toBe('completed');
    expect(printed.printerErrors).toBeUndefined();
    expect(writes).toEqual([request, request, [7, 7]]);
  });

  it('reads past the reports of the labels before, whatever they say', async () => {
    const stale = [frame(6), frame(1), frame(6)];
    const empty = setup([...stale, frame(0, ...noMedia)]);
    expect((await empty.print()).printerErrors).toEqual(['no media']);
    // An error of the last job that someone has seen to since.
    const ready = setup([...stale, frame(2, ...noMedia), frame(0)]);
    expect((await ready.print()).outcome).toBe('completed');
    // Several frames in one read.
    const joined = new Uint8Array([...frame(1), ...frame(6), ...frame(0, ...noMedia)]);
    expect((await setup([joined]).print()).printerErrors).toEqual(['no media']);
  });

  it('takes the last report for the reply when no reply comes', async () => {
    expect((await setup([frame(6), frame(2, ...noMedia)]).print()).printerErrors).toEqual(['no media']);
    expect((await setup([frame(6)]).print()).outcome).toBe('completed');
    expect((await setup([]).print()).outcome).toBe('completed');
  });

  it('does not stop for what passes by itself', async () => {
    // Busy with earlier labels; part of an earlier job lost.
    expect((await setup([frame(0, 0x10)]).print()).outcome).toBe('completed');
    expect((await setup([frame(0, 0, 0x06)]).print()).outcome).toBe('completed');
    expect((await setup([frame(0, 0x11)]).print()).printerErrors).toEqual(['no media']);
  });

  it('leaves the outcome open when copies went out before the error', async () => {
    const { print, writes } = setup([frame(0), frame(0, ...noMedia)], 2);
    await expect(print()).resolves.toMatchObject({
      outcome: 'outcome-unknown',
      error: 'The printer reports: no media. Check which copies were printed.',
      printerErrors: ['no media'],
    });
    expect(writes).toEqual([request, [7, 7], request]);
  });

  it('stops a batch in several jobs and counts the jobs before', async () => {
    const { route } = setup([frame(0), frame(6), frame(1), frame(0, ...noMedia)]);
    const documents = Array.from({ length: 5 }, () => defaultDocument());
    route.batchJobs = ({ documents: labels }) => [labels.slice(0, 3), labels.slice(3)];
    await route.connect();
    await expect(executeBatch({ documents, route, printer: brother, copies: 1 })).resolves.toMatchObject({
      completed: 3,
      result: { outcome: 'failed', printerErrors: ['no media'] },
    });
  });

  it('shows the present state in a status query, not a report of the last job', async () => {
    const { route } = setup([frame(1), frame(6), frame(0, ...coverOpen)]);
    await expect(route.queryStatus(brother)).resolves.toMatchObject({
      errors: ['cover opened while printing'],
      statusType: 'reply to status request',
    });
  });
});
