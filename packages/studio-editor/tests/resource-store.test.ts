// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serialize } from 'node:v8';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostEndpoint } from '../src/engine/host.js';
import {
  createPrinterMethods,
  createPrinterSdk,
  parseBuildInfo,
  type BrowserSdk,
  type PdfSdkWasm,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { createResourceSender, createResourceStore } from '../src/engine/resource-store.js';
import { fromSdkDocument } from '../src/engine/sdk-document.js';
import { createWorkerSdk, serveEngine, type EngineWorkerEndpoint, type PageSdk } from '../src/engine/worker-sdk.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';
import { materializeBatchPages } from '../src/output/print/batch-documents.js';
import { exportBatchPdf } from '../src/output/print/batch-pdf.js';

/**
 * Each resource sent to the engine worker once (src/engine/resource-store.ts, story E2-31), over a Node
 * `MessageChannel` with the SDKs' Node modules: the Studio module on the worker's side, whose calls take the resources,
 * and the printer module on the page's (story E2-34). A message's size is the length of its structured clone, as
 * `postMessage` writes it (`v8.serialize`).
 */

const FIXTURE = JSON.parse(
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../tests/fixtures/product-label.mbs.json'),
    'utf8',
  ),
) as { resources: { dataBase64: string }[] };
const wasm = studioNode as unknown as StudioSdkWasm;
const printerModule = printerNode as unknown as PrinterSdkWasm;
/** The page's side: its printer module, and the Studio build. */
const pageSide = (): PageSdk => ({
  ...createPrinterMethods(printerModule),
  buildInfo: parseBuildInfo(wasm.buildInfo()),
});
const label = () => fromSdkDocument(structuredClone(FIXTURE));
const record = (index: number) => ({
  name: `Produit ${index}`,
  price: '12.50',
  price_short: '12',
  ref: `REF-${index}`,
  batch: `L${index}`,
  qr: `https://example.test/p/${index}`,
});
const OPTIONS = { locale: 'fr-FR', currentDate: '2026-12-23' };

interface Traffic {
  /** The size of each message the page posted, in order. */
  sent: number[];
  /** The size of each message the worker posted, in order. */
  received: number[];
}
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

/** An endpoint that counts what it posts, and may change each message first. */
function counting<E extends HostEndpoint>(port: MessagePort, sizes: number[], edit?: (message: unknown) => unknown) {
  return {
    postMessage(message: unknown, transfer: Transferable[]) {
      const sent = edit ? edit(message) : message;
      sizes.push(serialize(sent).byteLength);
      port.postMessage(sent, transfer);
    },
    addEventListener: port.addEventListener.bind(port),
    removeEventListener: port.removeEventListener.bind(port),
    start: port.start.bind(port),
  } as unknown as E;
}

/**
 * The page's SDK and the worker's, counted; `module` is the Studio module the worker loads, and `pdf` the PDF module
 * it loads on the first import (E2-38).
 */
function connect(
  module: StudioSdkWasm = wasm,
  edit?: (message: unknown) => unknown,
  pdf: PdfSdkWasm = { normalizePdf: () => [], extractLaPostePdf: () => [] },
) {
  const traffic: Traffic = { sent: [], received: [] };
  const { port1, port2 } = new MessageChannel();
  const serve = () =>
    serveEngine(async () => ({ studio: module, loadPdf: async () => pdf }), counting(port2, traffic.received));
  let dispatcher = serve();
  const sdk = createWorkerSdk(counting<EngineWorkerEndpoint>(port1, traffic.sent, edit), pageSide());
  cleanups.push(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  /** A new worker on the same channel, which holds nothing yet (E2-32 replaces a crashed worker so). */
  const restart = () => {
    dispatcher.close();
    dispatcher = serve();
  };
  return { sdk, traffic, restart };
}

/** A copy of the module whose functions record the arguments they get. */
function spied<T extends object = StudioSdkWasm>(module: T = wasm as T) {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function' ? vi.fn(value as (...args: unknown[]) => unknown) : value,
  ]);
  return Object.fromEntries(entries) as T & Record<keyof T, ReturnType<typeof vi.fn>>;
}

const sum = (sizes: number[]) => sizes.reduce((total, size) => total + size, 0);

describe('resources sent to the engine worker once', () => {
  it("posts the product label's artwork once, and each later call in at most 4 KB, with the same output", async () => {
    const { sdk, traffic } = connect();
    const inline = createPrinterSdk(wasm, printerModule);
    const document = label();
    // A printer whose head is wide enough for the label.
    const printers = await inline.printerDefinitions();
    const plans = await Promise.allSettled(printers.map((printer) => inline.plan(document, printer, { copies: 1 })));
    const printer = printers[plans.findIndex(({ status }) => status === 'fulfilled')];
    expect(FIXTURE.resources[0].dataBase64.length).toBe(178_304);

    const first = await sdk.exportPng(document);
    expect(traffic.sent).toHaveLength(1);
    expect(traffic.sent[0]).toBeGreaterThan(178_304);
    expect(first).toEqual(await inline.exportPng(document));

    const calls: [string, (sdk: BrowserSdk) => Promise<unknown>][] = [
      ['exportPng', (sdk) => sdk.exportPng(document)],
      ['exportPdf', (sdk) => sdk.exportPdf([document])],
      ['measure', (sdk) => sdk.measure!(document)],
      ['validate', (sdk) => sdk.validate(document)],
      ['materializeRecord', (sdk) => sdk.materializeRecord(document, record(1), OPTIONS)],
      ['plan', (sdk) => sdk.plan(document, printer, { copies: 1 })],
    ];
    for (const [name, call] of calls) {
      traffic.sent.length = 0;
      traffic.received.length = 0;
      const [worker, page] = await Promise.all([call(sdk), call(inline)]);
      // A materialized record gets a new id each time.
      if (name === 'materializeRecord') (worker as LabelDocument).id = (page as LabelDocument).id;
      expect(worker, name).toEqual(page);
      expect(traffic.sent, name).toHaveLength(1);
      expect(traffic.sent[0], name).toBeLessThanOrEqual(4_096);
      // A materialized record comes back without the artwork too, and the page writes it back.
      if (name === 'materializeRecord') expect(traffic.received[0], name).toBeLessThanOrEqual(4_096);
    }
    // Takes 3.6 to 5.2 s on CI; the default limit is 5 s.
  }, 60_000);

  it('posts at most 15 MB in all for a batch of 1,000 records of the product label, exported to PDF', async () => {
    // Rendering 1,000 pages takes a minute: the module answers each export with as many blank pages.
    const blank = new Map<number, Uint8Array>();
    for (let count = 1; count <= 100; count++) {
      const pdf = await PDFDocument.create();
      for (let page = 0; page < count; page++) pdf.addPage([85, 57]);
      blank.set(count, await pdf.save());
    }
    const module = spied({
      ...wasm,
      // A copy, since the worker transfers it.
      renderBatchPdf: (input: string) => blank.get((JSON.parse(input) as unknown[]).length)!.slice(),
    });
    const { sdk, traffic } = connect(module);
    const document: LabelDocument = {
      ...label(),
      template: {
        fields: ['name', 'price', 'price_short', 'ref', 'batch', 'qr'],
        records: Array.from({ length: 1_000 }, (_, index) => record(index)),
        currentRecord: 0,
      },
    };
    // `materializeBatchPages` refuses this batch: its pages' JSON passes its 128 MiB cap at about 720 records, before
    // E2-31 and after. So the records are materialized one by one, as it would materialize them.
    await expect(materializeBatchPages(document, sdk, [])).rejects.toThrow('Batch too large.');
    traffic.sent.length = 0;
    traffic.received.length = 0;
    module.materializeRecord.mockClear();
    const layout = { ...document, template: { ...document.template!, records: [] } };
    const pages: { document: LabelDocument; copies: number }[] = [];
    for (const row of document.template!.records)
      pages.push({ document: await sdk.materializeRecord(layout, row, OPTIONS), copies: 1 });
    expect(pages[999].document.resources[0].data).toBe(FIXTURE.resources[0].dataBase64);
    await exportBatchPdf(sdk, pages);
    // The PDF the module built crosses back as it did; the documents and records are what counts.
    const pdfs = sum(module.renderBatchPdf.mock.results.map(({ value }) => (value as Uint8Array).byteLength));
    const total = sum(traffic.sent) + sum(traffic.received) - pdfs;
    // About 546 MB before E2-31: the artwork in and out of each materialization, and in again for the export.
    expect(total).toBeLessThanOrEqual(15_000_000);
    expect(module.materializeRecord).toHaveBeenCalledTimes(1_000);
    // The module was given each whole document, as on the page.
    const exported = module.renderBatchPdf.mock.calls.flatMap(([json]) => JSON.parse(json as string) as unknown[]);
    expect(exported).toHaveLength(1_000);
    for (const sent of exported)
      expect((sent as { resources: { dataBase64: string }[] }).resources[0].dataBase64).toBe(
        FIXTURE.resources[0].dataBase64,
      );
  }, 60_000);

  it('puts a resource once for calls made together', async () => {
    const { sdk, traffic } = connect();
    const document = label();
    await Promise.all([sdk.validate(document), sdk.validate(document), sdk.measure!(document)]);
    expect(traffic.sent.filter((size) => size > 100_000)).toHaveLength(1);
  });

  it('sends every resource again, once, to a worker that lacks it', async () => {
    const module = spied();
    const { sdk, traffic, restart } = connect(module);
    const document = label();
    await sdk.validate(document);
    restart();
    traffic.sent.length = 0;
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    // The call without the artwork, then the call again with it.
    expect(traffic.sent).toHaveLength(2);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
    expect(traffic.sent[1]).toBeGreaterThan(178_304);
    expect(module.validateDocument).toHaveBeenCalledTimes(2);
    traffic.sent.length = 0;
    await sdk.validate(document);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
  });

  it('sends every resource with the first call to a worker that replaces one that crashed, with no retry', async () => {
    const module = spied();
    const traffic: Traffic = { sent: [], received: [] };
    const ports: MessagePort[] = [];
    const startWorker = () => {
      const { port1, port2 } = new MessageChannel();
      const dispatcher = serveEngine(async () => ({ studio: module }), port2);
      ports.push(port1);
      cleanups.push(() => {
        dispatcher.close();
        port1.close();
        port2.close();
      });
      return counting<EngineWorkerEndpoint>(port1, traffic.sent);
    };
    const sdk = createWorkerSdk(startWorker(), pageSide(), { startWorker });
    const document = label();
    await sdk.validate(document);
    // The worker crashes: the page starts a new one for the next call, which holds nothing yet.
    ports[0].dispatchEvent(new Event('error'));
    traffic.sent.length = 0;
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
    expect(ports).toHaveLength(2);
    expect(traffic.sent).toHaveLength(1);
    expect(traffic.sent[0]).toBeGreaterThan(178_304);
    expect(module.validateDocument).toHaveBeenCalledTimes(2);
    traffic.sent.length = 0;
    await sdk.validate(document);
    expect(traffic.sent).toHaveLength(1);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
  });

  it('fails with an unknown error when the worker still lacks a resource after the retry', async () => {
    const module = spied();
    // Every put is lost on the way.
    const { sdk } = connect(module, (message) => {
      const call = message as { type: string; args: [unknown, unknown, { puts: unknown[] }] };
      if (call.type === 'call') call.args[2].puts = [];
      return message;
    });
    const error = await sdk.validate(label()).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe('The engine failed with an error it did not describe.');
    expect(module.validateDocument).not.toHaveBeenCalled();
  });

  it('sends a resource whose data differs from what was put under its hash as it is', async () => {
    const module = spied();
    const { sdk } = connect(module);
    const document = label();
    const damaged = label();
    damaged.resources[0].data = damaged.resources[0].data.replace(/^iVBOR/, 'AAAAA');
    await sdk.validate(document);
    const result = await sdk.validate(damaged);
    expect(result).toEqual(await createPrinterSdk(wasm, printerModule).validate(damaged));
    expect(result.valid).toBe(false);
    const sent = JSON.parse(module.validateDocument.mock.calls[1][0] as string) as {
      resources: { dataBase64: string }[];
    };
    expect(sent.resources[0].dataBase64.startsWith('AAAAA')).toBe(true);
    // The intact document still reads its own artwork.
    expect(await sdk.validate(document)).toEqual({ valid: true, errors: [] });
  });

  it('shares embedded fonts as it shares artwork', async () => {
    const module = spied();
    const { sdk, traffic } = connect(module);
    const document = defaultDocument();
    const data = 'A'.repeat(40_000);
    document.fonts = [
      {
        id: 'font-1',
        name: 'Font.ttf',
        mimeType: 'font/ttf',
        sha256: 'a'.repeat(64),
        data,
        family: 'Font',
        weight: 400,
        style: 'normal',
      },
    ];
    await sdk.validate(document);
    traffic.sent.length = 0;
    await sdk.validate(document);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
    expect(module.validateDocument.mock.calls[1][0]).toBe(module.validateDocument.mock.calls[0][0]);
    expect(module.validateDocument.mock.calls[1][0]).toContain(data);
  });

  it('sends a La Poste PDF once for its inspection and every slot', async () => {
    const module = spied<PdfSdkWasm>({ normalizePdf: () => [], extractLaPostePdf: () => [] });
    const { sdk, traffic } = connect(wasm, undefined, module);
    const pdf = new Uint8Array(200_000).map((_, index) => index % 251);
    await sdk.inspectLaPoste(pdf, 'L24A');
    const slot = { id: 'L24A:1:0', sourcePage: 1, slot: 0, occupied: true, widthMm: 63.5, heightMm: 33.9 };
    const slots = await Promise.allSettled([0, 1, 2].map(() => sdk.laPosteSlotDocument(pdf, 'L24A', slot as never)));
    expect(slots.map((result) => result.status === 'rejected' && (result.reason as Error).message)).toEqual(
      Array(3).fill('Selected La Poste slot is no longer available.'),
    );
    expect(traffic.sent.filter((size) => size > 100_000)).toHaveLength(1);
    expect(module.extractLaPostePdf).toHaveBeenCalledTimes(4);
    for (const [, bytes] of module.extractLaPostePdf.mock.calls) expect(bytes).toEqual(pdf);
    // The caller's bytes are neither emptied nor detached.
    expect(pdf.byteLength).toBe(200_000);
  });
});

describe('resources sent again', () => {
  it('puts each resource again once for calls that fail together on a new worker', async () => {
    const module = spied();
    const { sdk, traffic, restart } = connect(module);
    const document = label();
    await sdk.validate(document);
    restart();
    traffic.sent.length = 0;
    // One call per record, as the sheet and batch panels make them.
    const results = await Promise.all(Array.from({ length: 20 }, () => sdk.validate(document)));
    expect(results.every((result) => result.valid)).toBe(true);
    expect(traffic.sent.filter((size) => size > 100_000)).toHaveLength(1);
    expect(module.validateDocument).toHaveBeenCalledTimes(21);
    traffic.sent.length = 0;
    await sdk.validate(document);
    expect(traffic.sent).toHaveLength(1);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
  });

  it('retries with the arguments as they were when the call was made', async () => {
    const module = spied();
    const { sdk, restart } = connect(module);
    const document = label();
    await sdk.validate(document);
    restart();
    const validating = sdk.validate(document);
    const { title } = document;
    document.title = 'Changed after the call';
    document.resources[0].data = document.resources[0].data.replace(/^iVBOR/, 'AAAAA');
    expect(await validating).toEqual({ valid: true, errors: [] });
    expect(module.validateDocument).toHaveBeenCalledTimes(2);
    const sent = JSON.parse(module.validateDocument.mock.calls[1][0] as string) as {
      name: string;
      resources: { dataBase64: string }[];
    };
    expect(sent.name).toBe(title);
    expect(sent.resources[0].dataBase64).toBe(FIXTURE.resources[0].dataBase64);
  });

  it('shares the bytes a La Poste call was made with, whatever the caller changes later', async () => {
    const module = spied<PdfSdkWasm>({ normalizePdf: () => [], extractLaPostePdf: () => [] });
    const { sdk, traffic } = connect(wasm, undefined, module);
    const original = new Uint8Array(200_000).map((_, index) => index % 251);
    const pdf = original.slice();
    const inspecting = sdk.inspectLaPoste(pdf, 'L24A');
    pdf.fill(0);
    await inspecting;
    // A later call with the original bytes finds them held, under their own hash.
    await sdk.inspectLaPoste(original.slice(), 'L24A');
    // And one with the changed bytes puts those.
    await sdk.inspectLaPoste(pdf, 'L24A');
    expect(traffic.sent.map((size) => size > 100_000)).toEqual([true, false, true]);
    expect(module.extractLaPostePdf.mock.calls.map(([, bytes]) => (bytes as Uint8Array)[1])).toEqual([1, 1, 0]);
  });

  it('copies the bytes of a one-off PDF import instead of keeping them in the store', async () => {
    const module = spied<PdfSdkWasm>({ normalizePdf: () => [], extractLaPostePdf: () => [] });
    const { sdk, traffic } = connect(wasm, undefined, module);
    const pdf = new Uint8Array(200_000).map((_, index) => index % 251);
    for (let call = 0; call < 2; call++) await sdk.importFirstPdfPage(pdf, 203).catch(() => undefined);
    expect(traffic.sent.map((size) => size > 100_000)).toEqual([true, true]);
  });

  it('writes back a resource the module returns twice, at its own path and another', async () => {
    const twice = (json: string) => {
      const document = JSON.parse(json) as { resources: Record<string, unknown>[] };
      document.resources.push({ ...document.resources[0], id: 'res-copy' });
      return JSON.stringify(document);
    };
    const module = spied({
      ...wasm,
      materializeRecord: (document: string, record: string, options: string) =>
        twice(wasm.materializeRecord(document, record, options)),
    });
    const { sdk, traffic } = connect(module);
    const document = label();
    await sdk.validate(document);
    traffic.received.length = 0;
    const materialized = await sdk.materializeRecord(document, record(1), OPTIONS);
    const inline = await createPrinterSdk(module, printerModule).materializeRecord(document, record(1), OPTIONS);
    expect(materialized.resources.map(({ data }) => data)).toEqual([
      FIXTURE.resources[0].dataBase64,
      FIXTURE.resources[0].dataBase64,
    ]);
    expect({ ...materialized, id: '' }).toEqual({ ...inline, id: '' });
    expect(traffic.received[0]).toBeLessThanOrEqual(4_096);
  });
});

describe('the store on each side', () => {
  const resource = (sha: string, data: string) => ({
    resources: [{ id: sha, name: 'a.png', mimeType: 'image/png', sha256: sha, data }],
  });

  it('puts a hash under a new key once the page has dropped it, and the worker keeps the first data of a key', () => {
    const sender = createResourceSender(1_000);
    const store = createResourceStore(1_000);
    const [a, b] = ['a'.repeat(64), 'b'.repeat(64)];
    const send = (value: unknown) => {
      const args = structuredClone(value);
      const { resources } = sender.share(args, new Map());
      store.receive(args, resources);
      return { args, resources };
    };
    expect(send(resource(a, 'x'.repeat(600))).resources.puts.map(({ key }) => key)).toEqual([a]);
    expect(send(resource(a, 'x'.repeat(600))).resources.puts).toEqual([]);
    // B pushes A out of the page's set.
    expect(send(resource(b, 'y'.repeat(600))).resources.puts.map(({ key }) => key)).toEqual([b]);
    const again = send(resource(a, 'z'.repeat(600)));
    expect(again.resources.puts.map(({ key }) => key)).toEqual([`${a}.1`]);
    expect(again.args).toEqual(resource(a, 'z'.repeat(600)));
  });

  it('answers resource.missing with the field of the data it lacks', () => {
    const store = createResourceStore();
    const args = [resource('c'.repeat(64), '')];
    expect(() => store.receive(args, { puts: [], shared: [{ path: [0, 'resources', 0, 'data'], key: 'c' }] })).toThrow(
      expect.objectContaining({ code: 'resource.missing', details: { field: '/0/resources/0/data' } }),
    );
  });

  it('leaves short data and resources without a SHA-256 in the arguments', () => {
    const sender = createResourceSender();
    const args = [resource('d'.repeat(64), 'short'), resource('not-a-hash', 'x'.repeat(600))];
    const copy = structuredClone(args);
    expect(sender.share(copy, new Map()).resources).toEqual({ puts: [], shared: [] });
    expect(copy).toEqual(args);
  });
});

describe('cancelled calls and resources (E2-30)', () => {
  it('forgets what a call cancelled while queued put: the next call puts it once and is not retried', async () => {
    const module = spied();
    const traffic: Traffic = { sent: [], received: [] };
    const { port1, port2 } = new MessageChannel();
    // The worker starts only when the test lets it: the calls posted meanwhile wait in its queue.
    let start!: () => void;
    const started = new Promise<void>((resolve) => (start = resolve));
    const dispatcher = serveEngine(
      async () => {
        await started;
        return { studio: module };
      },
      counting(port2, traffic.received),
    );
    const sdk = createWorkerSdk(counting<EngineWorkerEndpoint>(port1, traffic.sent), pageSide());
    cleanups.push(() => {
      dispatcher.close();
      port1.close();
      port2.close();
    });
    const document = label();
    const controller = new AbortController();
    const cancelled = sdk.measure!(document, { signal: controller.signal });
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
    start();
    expect((await sdk.measure!(document)).elements.length).toBeGreaterThan(0);
    // The cancelled call with the artwork, its cancel, then the next call with the artwork again: no retry.
    expect(traffic.sent).toHaveLength(3);
    expect(traffic.sent[0]).toBeGreaterThan(178_304);
    expect(traffic.sent[2]).toBeGreaterThan(178_304);
    expect(module.measureDocument).toHaveBeenCalledOnce();
    traffic.sent.length = 0;
    await sdk.measure!(document);
    expect(traffic.sent).toHaveLength(1);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
  });

  it('keeps the call on the page and its signal on the retry of a call the worker could not resolve', async () => {
    const module = spied();
    let calls = 0;
    let controller = new AbortController();
    // Aborts as the retry is posted, when `abortOnRetry` says so.
    let abortOnRetry = false;
    // How many arguments each call posted: the call options never cross.
    const posted: number[] = [];
    const { sdk, restart } = connect(module, (message) => {
      const call = message as { type: string; args: [unknown[]] };
      if (call.type !== 'call') return message;
      posted.push(call.args[0].length);
      if (++calls === 2 && abortOnRetry) controller.abort();
      return message;
    });
    const document = label();
    await sdk.validate(document);
    // A new worker lacks the artwork: the call fails with resource.missing, and the page retries it once.
    restart();
    calls = 0;
    const materialized = await sdk.materializeRecord(document, record(1), OPTIONS, { signal: controller.signal });
    expect(calls).toBe(2);
    const inline = await createPrinterSdk(wasm, printerModule).materializeRecord(document, record(1), OPTIONS);
    // Each materialization gets a new id; the rest is the same.
    expect({ ...materialized, id: '' }).toEqual({ ...inline, id: '' });

    restart();
    calls = 0;
    abortOnRetry = true;
    controller = new AbortController();
    const error = await sdk
      .materializeRecord(document, record(2), OPTIONS, { signal: controller.signal })
      .catch((thrown: unknown) => thrown);
    expect(calls).toBe(2);
    expect(posted.slice(-4)).toEqual([3, 3, 3, 3]);
    expect(error).toBeInstanceOf(DOMException);
    expect(error).toMatchObject({ name: 'AbortError', message: 'The call was cancelled.' });
  });
});
