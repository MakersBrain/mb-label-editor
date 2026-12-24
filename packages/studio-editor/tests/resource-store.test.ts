// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serialize } from 'node:v8';
import { crc32, deflateSync } from 'node:zlib';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { PDFDocument } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HostEndpoint } from '../src/engine/host.js';
import {
  createPrinterMethods,
  createPrinterSdk,
  PRINT_PART_DOCUMENTS,
  parseBuildInfo,
  type BrowserSdk,
  type PdfSdkWasm,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { createHostClient } from '../src/engine/host.js';
import { createResourceRetainer } from '../src/engine/resource-retainer.js';
import type { PrinterDefinition } from '../src/engine/sdk-types.js';
import { openDocument, serializeDocument } from '../src/formats/files.js';
import type { PrintRoute } from '../src/output/print-types.js';
import { executeHeldBatch } from '../src/output/print/batch.js';
import { createResourceSender, createResourceStore } from '../src/engine/resource-store.js';
import { fromSdkDocument } from '../src/engine/sdk-document.js';
import { createWorkerSdk, serveEngine, type EngineWorkerEndpoint, type PageSdk } from '../src/engine/worker-sdk.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';
import { materializeBatchPages } from '../src/output/print/batch-documents.js';
import { exportBatchPdf } from '../src/output/print/batch-pdf.js';

/**
 * Each resource sent to the engine worker once (src/engine/resource-store.ts, story E2-31) and into the Studio module's
 * store once (story E2-35), over a Node `MessageChannel` with the SDKs' Node modules: the Studio module on the worker's
 * side, whose store holds the resources, and the printer module on the page's (story E2-34). A message's size is the
 * length of its structured clone, as `postMessage` writes it (`v8.serialize`); what enters WebAssembly is the text the
 * worker passes the module's functions.
 */

const FIXTURE = JSON.parse(
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../tests/fixtures/product-label.mbs.json'),
    'utf8',
  ),
) as { resources: { sha256: string; dataBase64: string }[] };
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
    serveEngine(
      async () => ({ studio: module, loadPdf: async () => pdf }),
      counting(port2, traffic.received),
      async () => ({ printers: printerModule }),
    );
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
/** The characters of text each call of a spied module's functions other than `putResource` was given, in order. */
function jsonIn(module: ReturnType<typeof spied>): number[] {
  return Object.entries(module)
    .filter(([name, value]) => name !== 'putResource' && vi.isMockFunction(value))
    .flatMap(([, value]) =>
      (value as ReturnType<typeof vi.fn>).mock.invocationCallOrder.map((order, index) => ({
        order,
        json: (value as ReturnType<typeof vi.fn>).mock.calls[index].reduce(
          (total: number, arg: unknown) => total + (typeof arg === 'string' ? arg.length : 0),
          0,
        ),
      })),
    )
    .sort((a, b) => a.order - b.order)
    .map(({ json }) => json);
}
const clearAll = (module: ReturnType<typeof spied>) =>
  Object.values(module).forEach((value) => vi.isMockFunction(value) && value.mockClear());
/** Base64 text of `bytes`, and their SHA-256. */
const encoded = (bytes: Uint8Array) => ({
  data: Buffer.from(bytes).toString('base64'),
  sha256: createHash('sha256').update(bytes).digest('hex'),
});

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

  it("puts the product label's artwork into the module once, and each later call enters WebAssembly with at most 4 KB", async () => {
    const module = spied();
    const { sdk } = connect(module);
    const page = spied();
    const inline = createPrinterSdk(page, printerModule);
    const document = label();
    const printers = await inline.printerDefinitions();
    const plans = await Promise.allSettled(printers.map((printer) => inline.plan(document, printer, { copies: 1 })));
    const printer = printers[plans.findIndex(({ status }) => status === 'fulfilled')];
    const calls: [string, (sdk: BrowserSdk) => Promise<unknown>][] = [
      ['exportPng', (sdk) => sdk.exportPng(document)],
      ['exportPdf', (sdk) => sdk.exportPdf([document])],
      ['measure', (sdk) => sdk.measure!(document)],
      ['validate', (sdk) => sdk.validate(document)],
      ['materializeRecord', (sdk) => sdk.materializeRecord(document, record(1), OPTIONS)],
      ['plan', (sdk) => sdk.plan(document, printer, { copies: 1 })],
    ];
    // The first call puts the artwork; the module hashes it then, and only then.
    await sdk.exportPng(document);
    expect(module.putResource).toHaveBeenCalledOnce();
    const [sha256, mediaType, bytes] = module.putResource.mock.calls[0] as [string, string, Uint8Array];
    expect([sha256, mediaType]).toEqual([FIXTURE.resources[0].sha256, 'image/png']);
    expect(Buffer.from(bytes).toString('base64')).toBe(FIXTURE.resources[0].dataBase64);
    for (const [name, call] of calls) {
      clearAll(module);
      clearAll(page);
      const [worker, own] = await Promise.all([call(sdk), call(inline)]);
      if (name === 'materializeRecord') (worker as LabelDocument).id = (own as LabelDocument).id;
      expect(worker, name).toEqual(own);
      // On the page, each module call takes the whole document, 181,742 characters of it.
      expect(Math.max(...jsonIn(page)), name).toBeGreaterThan(178_304);
      expect(jsonIn(module).length, name).toBeGreaterThan(0);
      expect(Math.max(...jsonIn(module)), name).toBeLessThanOrEqual(4_096);
      expect(module.putResource, name).not.toHaveBeenCalled();
    }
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
    // The module was given each document without its artwork, which it read from its store, where it went once.
    const exported = module.renderBatchPdf.mock.calls.flatMap(([json]) => JSON.parse(json as string) as unknown[]);
    expect(exported).toHaveLength(1_000);
    for (const sent of exported) {
      const [resource] = (sent as { resources: { sha256: string; dataBase64: string }[] }).resources;
      expect([resource.sha256, resource.dataBase64]).toEqual([FIXTURE.resources[0].sha256, '']);
    }
    expect(module.putResource).toHaveBeenCalledOnce();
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
      const dispatcher = serveEngine(async () => ({ studio: module as StudioSdkWasm }), port2);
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

  it('shares embedded fonts as it shares artwork, into the module once', async () => {
    const module = spied();
    const { sdk, traffic } = connect(module);
    const document = defaultDocument();
    const bytes = new Uint8Array(30_000).map((_, index) => (index * 7) % 256);
    const { data, sha256 } = encoded(bytes);
    document.fonts = [
      {
        id: 'font-1',
        name: 'Font.ttf',
        mimeType: 'font/ttf',
        sha256,
        data,
        family: 'Font',
        weight: 400,
        style: 'normal',
      },
    ];
    const expected = await createPrinterSdk(wasm, printerModule).validate(document);
    expect(await sdk.validate(document)).toEqual(expected);
    traffic.sent.length = 0;
    expect(await sdk.validate(document)).toEqual(expected);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
    expect(module.putResource).toHaveBeenCalledOnce();
    expect(module.putResource.mock.calls[0].slice(0, 2)).toEqual([sha256, 'font/ttf']);
    expect(module.putResource.mock.calls[0][2]).toEqual(bytes);
    for (const [json] of module.validateDocument.mock.calls) {
      expect(json).not.toContain(data);
      expect((JSON.parse(json as string) as { resources: { dataBase64: string }[] }).resources[0].dataBase64).toBe('');
    }
  });

  it('puts a resource again into a module that answers resource.missing, and retries the call once', async () => {
    // A hash this test alone puts, so the module's store does not hold it already.
    const bytes = new Uint8Array(30_000).map((_, index) => (index * 11) % 256);
    const font = encoded(bytes);
    let lost = true;
    // The first put of the font is accepted and lost, as if the module had dropped it.
    const module = spied({
      ...wasm,
      putResource: (sha256: string, mediaType: string, bytes: Uint8Array) => {
        if (sha256 === font.sha256 && lost) lost = false;
        else wasm.putResource(sha256, mediaType, bytes);
      },
    });
    const { sdk, traffic } = connect(module);
    const document = label();
    document.fonts = [
      {
        id: 'font-lost',
        name: 'Font.ttf',
        mimeType: 'font/ttf',
        ...font,
        family: 'Font',
        weight: 400,
        style: 'normal',
      },
    ];
    expect(await sdk.measure!(document)).toEqual(await createPrinterSdk(wasm, printerModule).measure!(document));
    // The call, its retry with every resource put again, then nothing more.
    expect(module.measureDocument).toHaveBeenCalledTimes(2);
    expect(module.putResource.mock.calls.filter(([sha256]) => sha256 === font.sha256)).toHaveLength(2);
    traffic.sent.length = 0;
    await sdk.measure!(document);
    expect(traffic.sent).toHaveLength(1);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
  });

  it('puts again, in the one retry, every resource a module lost, not only the one it named', async () => {
    const fonts = [3, 5].map((seed) => encoded(new Uint8Array(30_000).map((_, index) => (index * seed + 1) % 256)));
    // The first put of each font is accepted and lost, as if the module had dropped both.
    const lost = new Set(fonts.map(({ sha256 }) => sha256));
    const module = spied({
      ...wasm,
      putResource: (sha256: string, mediaType: string, bytes: Uint8Array) => {
        if (!lost.delete(sha256)) wasm.putResource(sha256, mediaType, bytes);
      },
    });
    const { sdk } = connect(module);
    const document = label();
    document.fonts = fonts.map((font, index) => ({
      id: `font-lost-${index}`,
      name: `Font${index}.ttf`,
      mimeType: 'font/ttf',
      ...font,
      family: `Font${index}`,
      weight: 400,
      style: 'normal',
    }));
    expect(await sdk.measure!(document)).toEqual(await createPrinterSdk(wasm, printerModule).measure!(document));
    expect(module.measureDocument).toHaveBeenCalledTimes(2);
    for (const { sha256 } of fonts)
      expect(module.putResource.mock.calls.filter(([put]) => put === sha256)).toHaveLength(2);
  });

  it("passes on, without a retry, a module's resource.missing for data the page did not empty", async () => {
    const module = spied();
    const { sdk } = connect(module);
    // A resource without data that names bytes no one put: the page shares nothing, and the module's answer is the
    // document's own.
    const document = label();
    document.resources[0].data = '';
    document.resources[0].sha256 = '1'.repeat(64);
    const error = await sdk.validate(document).catch((thrown: unknown) => thrown);
    const inline = await createPrinterSdk(wasm, printerModule)
      .validate(document)
      .catch((thrown: unknown) => thrown);
    expect(inline).toMatchObject({ code: 'resource.missing', details: { field: '/resources/0/dataBase64' } });
    // Its message, as the page shows every error of the engine's, not `engine.unknown`'s, and no retry.
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe((inline as { message: string }).message);
    expect(module.validateDocument).toHaveBeenCalledOnce();
  });

  it('writes back the data the module refuses, so the module reads the document as it would with its data', async () => {
    const module = spied();
    const { sdk, traffic } = connect(module);
    const document = defaultDocument();
    // Base64 whose bytes do not have the resource's hash, and text that is not canonical base64.
    const [damaged, loose] = ['A'.repeat(40_000), `${'B'.repeat(39_999)}=`];
    document.fonts = [damaged, loose].map((data, index) => ({
      id: `font-${index}`,
      name: 'Font.ttf',
      mimeType: 'font/ttf',
      sha256: String(index).repeat(64),
      data,
      family: 'Font',
      weight: 400,
      style: 'normal' as const,
    }));
    const expected = await createPrinterSdk(wasm, printerModule).validate(document);
    expect(expected.valid).toBe(false);
    expect(await sdk.validate(document)).toEqual(expected);
    traffic.sent.length = 0;
    expect(await sdk.validate(document)).toEqual(expected);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
    // Put once and refused, as only bytes of canonical base64 are put; the data reaches the module each time.
    expect(module.putResource).toHaveBeenCalledOnce();
    expect(module.validateDocument.mock.calls[1][0]).toBe(module.validateDocument.mock.calls[0][0]);
    expect(module.validateDocument.mock.calls[1][0]).toContain(damaged);
    expect(module.validateDocument.mock.calls[1][0]).toContain(loose);
  });

  it('puts no resource over 50 MiB into the module, and writes its data back into the call', async () => {
    const module = spied();
    const { sdk } = connect(module);
    const MAX_RESOURCE_BYTES = 50 * 1024 * 1024;
    // One byte over the module's limit is refused in the worker, before the module is called; at the limit it is put.
    for (const [size, puts] of [
      [MAX_RESOURCE_BYTES + 1, 0],
      [MAX_RESOURCE_BYTES, 1],
    ]) {
      clearAll(module);
      const { data, sha256 } = encoded(new Uint8Array(size).fill(size % 251));
      const document = defaultDocument();
      document.fonts = [
        {
          id: 'font',
          name: 'Font.ttf',
          mimeType: 'font/ttf',
          sha256,
          data,
          family: 'Font',
          weight: 400,
          style: 'normal' as const,
        },
      ];
      await sdk.validate(document);
      expect(module.putResource, String(size)).toHaveBeenCalledTimes(puts);
      const json = (module.validateDocument.mock.calls[0][0] as string).length;
      // Refused, the data reaches the module in the call; put, the call names it with empty data.
      if (puts) expect(json, String(size)).toBeLessThan(data.length);
      else expect(json, String(size)).toBeGreaterThan(data.length);
    }
  }, 120_000);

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
    // The artwork the new worker put into its module is the one the call was made with.
    expect(sent.resources[0].dataBase64).toBe('');
    expect(module.putResource).toHaveBeenCalledTimes(2);
    expect(Buffer.from(module.putResource.mock.calls[1][2] as Uint8Array).toString('base64')).toBe(
      FIXTURE.resources[0].dataBase64,
    );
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
  it("leaves the dataBase64 of a version 4 document in the arguments, and shares a version 5 one's", () => {
    const sender = createResourceSender();
    const canonical = (version: number) => ({
      version,
      resources: [{ id: 'a', mediaType: 'image/png', sha256: 'f'.repeat(64), dataBase64: 'AAAA' }],
    });
    const v4 = [canonical(4)];
    expect(sender.share(v4, new Map()).resources).toEqual({ puts: [], shared: [] });
    expect(v4).toEqual([canonical(4)]);
    // The editor's own document is version 4 too, and names its data `data`: that is shared.
    const editor = [
      { version: 4, resources: [{ id: 'a', mimeType: 'image/png', sha256: 'f'.repeat(64), data: 'AAAA' }] },
    ];
    expect(sender.share(editor, new Map()).resources.puts).toHaveLength(1);
    const v5 = [canonical(5)];
    expect(sender.share(v5, new Map()).resources.shared).toEqual([
      { path: [0, 'resources', 0, 'dataBase64'], key: 'f'.repeat(64) },
    ]);
  });

  const resource = (sha: string, data: string) => ({
    resources: [{ id: sha, name: 'a.png', mimeType: 'image/png', sha256: sha, data }],
  });

  it('puts a hash under a new key once the page has dropped it, and the worker keeps the first data of a key', async () => {
    const sender = createResourceSender(1_000);
    // Not the hash of their data: the module refuses each, and the worker keeps what was put.
    const store = createResourceStore(wasm, 1_000);
    const [a, b] = ['a'.repeat(64), 'b'.repeat(64)];
    const send = async (value: unknown) => {
      const args = structuredClone(value);
      const { resources } = sender.share(args, new Map());
      await store.receive(args, resources);
      return { args, resources };
    };
    expect((await send(resource(a, 'x'.repeat(600)))).resources.puts.map(({ key }) => key)).toEqual([a]);
    expect((await send(resource(a, 'x'.repeat(600)))).resources.puts).toEqual([]);
    // B pushes A out of the page's set.
    expect((await send(resource(b, 'y'.repeat(600)))).resources.puts.map(({ key }) => key)).toEqual([b]);
    const again = await send(resource(a, 'z'.repeat(600)));
    expect(again.resources.puts.map(({ key }) => key)).toEqual([`${a}.1`]);
    expect(again.args).toEqual(resource(a, 'z'.repeat(600)));
  });

  it('puts a hash the module holds once, under each key the page gives it, and still puts other bytes under it', async () => {
    const sender = createResourceSender(4_000);
    const module = spied();
    const store = createResourceStore(module, 4_000);
    const digest = vi.spyOn(globalThis.crypto.subtle, 'digest');
    const pattern = (seed: number) => new Uint8Array(1_501).map((_, index) => (index * seed) % 251);
    const [a, b] = [encoded(pattern(7)), encoded(pattern(11))];
    const send = async (value: unknown) => {
      const args = structuredClone(value);
      const { resources } = sender.share(args, new Map());
      await store.receive(args, resources);
      return { args, keys: resources.puts.map(({ key }) => key) };
    };
    try {
      expect((await send([resource(a.sha256, a.data)])).keys).toEqual([a.sha256]);
      // B pushes A out of the page's set. Neither first put is hashed in the worker: the module hashes it.
      expect((await send([resource(b.sha256, b.data)])).keys).toEqual([b.sha256]);
      expect(digest).not.toHaveBeenCalled();
      // The page puts A again, under a new key: its SHA-256 is A's, so the worker leaves the module's bytes as they
      // are, and the call reads them from its store.
      const again = await send([resource(a.sha256, a.data)]);
      expect(again.keys).toEqual([`${a.sha256}.1`]);
      expect(again.args).toEqual([resource(a.sha256, '')]);
      expect(digest).toHaveBeenCalledOnce();
      expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256]);
      // Other bytes under A's hash, under the next new key: hashed, put, refused by the module, and written back into
      // the call.
      await send([resource(b.sha256, b.data)]);
      const damaged = Buffer.from(pattern(13)).toString('base64');
      const refused = await send([resource(a.sha256, damaged)]);
      expect(refused.keys).toEqual([`${a.sha256}.2`]);
      expect(refused.args).toEqual([resource(a.sha256, damaged)]);
      expect(module.putResource).toHaveBeenCalledTimes(3);
      expect(module.putResource.mock.calls[2][0]).toBe(a.sha256);
    } finally {
      digest.mockRestore();
    }
  });

  it('puts again every resource of a call whose module lost them, after resource.missing', async () => {
    const sender = createResourceSender();
    let lose = true;
    const module = spied({
      ...wasm,
      putResource: (sha256: string, mediaType: string, bytes: Uint8Array) => {
        if (!lose) wasm.putResource(sha256, mediaType, bytes);
      },
    });
    const store = createResourceStore(module);
    const [a, b] = [17, 19].map((seed) => encoded(new Uint8Array(2_000).map((_, index) => (index * seed + 3) % 256)));
    const args = () => [resource(a.sha256, a.data), resource(b.sha256, b.data)];
    const first = structuredClone(args());
    const shared = sender.share(first, new Map());
    const call = await store.receive(first, shared.resources);
    // The module answers resource.missing for A; it lost B too.
    expect(store.missing(call, a.sha256)).toEqual(
      expect.objectContaining({ code: 'resource.missing', details: { field: '/0/resources/0/data' } }),
    );
    lose = false;
    sender.forget(
      shared.resources.shared.map(({ key }) => key),
      shared.serial,
    );
    const retry = structuredClone(args());
    const { resources } = sender.share(retry, new Map());
    expect(resources.puts.map(({ key }) => key)).toEqual([`${a.sha256}.1`, `${b.sha256}.1`]);
    await store.receive(retry, resources);
    // Both go into the module again, B included.
    expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256, a.sha256, b.sha256]);
  });

  it('leaves the data the module holds empty, and lists it where a result has it empty too', async () => {
    const sender = createResourceSender();
    const module = spied();
    const store = createResourceStore(module);
    const { data, sha256 } = encoded(new Uint8Array(1_000).map((_, index) => index % 13));
    const send = async () => {
      const args = structuredClone([resource(sha256, data)]);
      const { resources } = sender.share(args, new Map());
      return { args, call: await store.receive(args, resources) };
    };
    await send();
    const { args, call } = await send();
    expect(args).toEqual([resource(sha256, '')]);
    expect(module.putResource).toHaveBeenCalledOnce();
    const result = { ...resource(sha256, ''), other: resource('e'.repeat(64), '') };
    expect(store.strip(result, call)).toEqual([{ path: ['resources', 0, 'data'], key: sha256 }]);
  });

  it('answers resource.missing with the field of the data it lacks', async () => {
    const store = createResourceStore(wasm);
    const args = [resource('c'.repeat(64), '')];
    await expect(
      store.receive(args, { puts: [], shared: [{ path: [0, 'resources', 0, 'data'], key: 'c' }] }),
    ).rejects.toEqual(expect.objectContaining({ code: 'resource.missing', details: { field: '/0/resources/0/data' } }));
  });

  it('leaves empty data and resources without a SHA-256 in the arguments, and shares short data', () => {
    const sender = createResourceSender();
    expect(sender.share([resource('d'.repeat(64), 'AA==')], new Map()).resources.puts).toHaveLength(1);
    const args = [resource('d'.repeat(64), ''), resource('not-a-hash', 'x'.repeat(600))];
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

describe('a worker without crypto.subtle (E2-46)', () => {
  const resource = (sha: string, data: string) => ({
    version: 4,
    resources: [{ id: sha, name: 'a.png', mimeType: 'image/png', sha256: sha, data }],
  });
  for (const mode of ['absent', 'rejects'] as const)
    it(`puts a re-put into the module when subtle is ${mode}, and the call reads the store`, async () => {
      const sender = createResourceSender(4_000);
      const module = spied();
      const store = createResourceStore(module, 4_000);
      const pattern = (seed: number) => new Uint8Array(1_501).map((_, index) => (index * seed + 1) % 251);
      const [a, b] = [encoded(pattern(23)), encoded(pattern(29))];
      const send = async (value: unknown) => {
        const args = structuredClone(value);
        const { resources } = sender.share(args, new Map());
        await store.receive(args, resources);
        return { args, keys: resources.puts.map(({ key }) => key) };
      };
      await send([resource(a.sha256, a.data)]);
      // B pushes A out of the page's set.
      await send([resource(b.sha256, b.data)]);
      if (mode === 'absent') vi.stubGlobal('crypto', {});
      else vi.spyOn(globalThis.crypto.subtle, 'digest').mockRejectedValue(new Error('refused'));
      try {
        // Without a SHA-256 of its own, the worker puts A again; the module accepts the bytes it holds.
        const again = await send([resource(a.sha256, a.data)]);
        expect(again.keys).toEqual([`${a.sha256}.1`]);
        expect(again.args).toEqual([resource(a.sha256, '')]);
        expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256, a.sha256]);
        // Other bytes under A's hash are refused by the module and written back into the call.
        const damaged = Buffer.from(pattern(31)).toString('base64');
        await send([resource(b.sha256, b.data)]);
        const refused = await send([resource(a.sha256, damaged)]);
        expect(refused.args).toEqual([resource(a.sha256, damaged)]);
      } finally {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
      }
    });
});

// Story E2-47: the stores keep only what the open documents use, under a ceiling.

/** A 1x1 PNG of `grey`, padded to `size` bytes with a text chunk, and its SHA-256: a resource that renders. */
function smallPng(grey: number, size: number) {
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'latin1'), body])));
    return Buffer.concat([head, Buffer.from(type, 'latin1'), body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header.set([8, 0, 0, 0, 0], 8);
  const parts = [
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.from([0, grey]))),
  ];
  const end = chunk('IEND', Buffer.alloc(0));
  const used = parts.reduce((total, part) => total + part.length, 0) + end.length + 12;
  parts.push(chunk('tEXt', Buffer.from(`pad\0${'x'.repeat(Math.max(0, size - used - 4))}`, 'latin1')), end);
  return encoded(Buffer.concat(parts));
}

/** The product label with its one image replaced by `image`. */
function labelWith(image: { data: string; sha256: string }): LabelDocument {
  const document = label();
  document.resources = [{ ...document.resources[0], data: image.data, sha256: image.sha256 }];
  return document;
}

const STORE_FULL = {
  version: 1,
  code: 'resource.store_full',
  message: 'The label engine has no room for more images or fonts.',
};
/**
 * The Studio module with a store of `ceiling` bytes, as the SDK's `small-store` build has (1 KiB): the shipped module,
 * whose own store holds 256 MiB, refusing a put past the ceiling with the module's own wire error.
 */
function ceilingModule(ceiling: number): StudioSdkWasm {
  const sizes = new Map<string, number>();
  const total = () => [...sizes.values()].reduce((sum, size) => sum + size, 0);
  return {
    ...wasm,
    putResource(sha256, mediaType, bytes) {
      if (!sizes.has(sha256) && bytes.byteLength > ceiling - total()) throw { ...STORE_FULL };
      wasm.putResource(sha256, mediaType, bytes);
      sizes.set(sha256, bytes.byteLength);
    },
    retainResources(keepJson) {
      wasm.retainResources(keepJson);
      const keep = new Set(JSON.parse(keepJson) as string[]);
      for (const sha256 of [...sizes.keys()]) if (!keep.has(sha256)) sizes.delete(sha256);
    },
  };
}

/** The SDK's Studio module built with `small-store`, where `MB_STUDIO_SDK_SMALL_STORE` names its Node bindings. */
const smallStoreBuild = process.env.MB_STUDIO_SDK_SMALL_STORE;

describe('retaining only the open documents resources (E2-47)', () => {
  const resource = (sha: string, data: string) => ({
    resources: [{ id: sha, name: 'a.png', mimeType: 'image/png', sha256: sha, data }],
  });

  it('forgets on both sides what a retain drops, so the next call puts it again, and keeps the rest', async () => {
    const sender = createResourceSender();
    const module = spied();
    const store = createResourceStore(module);
    const [a, b] = [smallPng(10, 2_000), smallPng(20, 2_000)];
    const send = async (value: unknown) => {
      const args = structuredClone(value);
      const { resources } = sender.share(args, new Map());
      await store.receive(args, resources);
      return { args, keys: resources.puts.map(({ key }) => key) };
    };
    await send([resource(a.sha256, a.data), resource(b.sha256, b.data)]);
    // The module keeps A alone; the worker then forgets B, and the page with it.
    module.retainResources(JSON.stringify([a.sha256]));
    const keep = new Set([a.sha256]);
    const dropped = store.retain(keep);
    expect(dropped).toEqual([b.sha256]);
    // A call that still names B's key, as a page that had not forgotten it would send: the worker lacks it.
    const stale = structuredClone([resource(b.sha256, '')]);
    await expect(
      store.receive(stale, { puts: [], shared: [{ path: [0, 'resources', 0, 'data'], key: b.sha256 }] }),
    ).rejects.toEqual(expect.objectContaining({ code: 'resource.missing', details: { field: '/0/resources/0/data' } }));
    sender.retain(keep, dropped, 1);
    const next = await send([resource(a.sha256, a.data), resource(b.sha256, b.data)]);
    expect(next.keys).toEqual([`${b.sha256}.1`]);
    expect(next.args).toEqual([resource(a.sha256, ''), resource(b.sha256, '')]);
    expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256, b.sha256]);
  });

  it('keeps on the page a key a later share put, as the worker runs the retain before it', () => {
    const sender = createResourceSender();
    const [a, b] = ['a'.repeat(64), 'b'.repeat(64)];
    const first = sender.share([resource(a, 'x'.repeat(600))], new Map());
    const later = sender.share([resource(b, 'y'.repeat(600))], new Map());
    expect(later.serial).toBeGreaterThan(first.serial);
    // A retain of serial between the two, which lists neither: A goes, B stays.
    sender.retain(new Set(), [], first.serial);
    expect(sender.share([resource(a, 'x'.repeat(600))], new Map()).resources.puts.map(({ key }) => key)).toEqual([
      `${a}.1`,
    ]);
    expect(sender.share([resource(b, 'y'.repeat(600))], new Map()).resources.puts).toEqual([]);
  });

  it('retains through the engine worker, and leaves both sides as they were on a refused list', async () => {
    const module = spied();
    const { sdk, traffic } = connect(module);
    const document = label();
    const [artwork] = document.resources;
    await sdk.validate(document);
    expect(module.putResource).toHaveBeenCalledOnce();
    // Not a list of SHA-256s: the module's error, as `Engine.retainResources` types it, and nothing is forgotten.
    await expect(sdk.retainResources(['e2-47'])).rejects.toEqual(
      expect.objectContaining({ version: 1, code: 'request.invalid_json' }),
    );
    traffic.sent.length = 0;
    await sdk.validate(document);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
    // Kept: the next call still names it.
    await sdk.retainResources([artwork.sha256]);
    traffic.sent.length = 0;
    await sdk.validate(document);
    expect(traffic.sent[0]).toBeLessThanOrEqual(4_096);
    expect(module.putResource).toHaveBeenCalledOnce();
    // Dropped: the next call puts it again, with no retry.
    await sdk.retainResources([]);
    traffic.sent.length = 0;
    expect(await sdk.validate(document)).toEqual(await createPrinterSdk(wasm, printerModule).validate(document));
    expect(traffic.sent).toHaveLength(1);
    expect(traffic.sent[0]).toBeGreaterThan(178_304);
    expect(module.putResource).toHaveBeenCalledTimes(2);
    expect(module.retainResources.mock.calls).toEqual([['["e2-47"]'], [JSON.stringify([artwork.sha256])], ['[]']]);
  });

  it("frees the replaced document's resources in the module before the next document's are put", async () => {
    const module = spied();
    const { sdk: worker } = connect(module);
    const retainer = createResourceRetainer({ retain: (keep) => worker.retainResources(keep) });
    const sdk = retainer.wrap(worker);
    const [a, b] = [smallPng(40, 3_000), smallPng(200, 3_000)];
    const open = { session: 1, document: labelWith(a) };
    retainer.open(() => open);
    await sdk.validate(open.document);
    open.session = 2;
    open.document = labelWith(b);
    await sdk.validate(open.document);
    const order = (name: 'putResource' | 'retainResources', index: number) =>
      module[name].mock.invocationCallOrder[index];
    // The list of the open document went first, B's alone, and only then B's put.
    expect(module.retainResources.mock.calls.map(([json]) => json)).toEqual([
      JSON.stringify([a.sha256]),
      JSON.stringify([b.sha256]),
    ]);
    expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256]);
    expect(order('retainResources', 1)).toBeLessThan(order('putResource', 1));
    // A, opened again, is put again: no call of B named it.
    open.session = 3;
    open.document = labelWith(a);
    await sdk.validate(open.document);
    expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256, a.sha256]);
    retainer.dispose();
  });

  it("answers a call naming only a key a retain dropped with the worker's resource.missing, before the module", async () => {
    const module = spied();
    const { port1, port2 } = new MessageChannel();
    const dispatcher = serveEngine(async () => ({ studio: module as StudioSdkWasm }), port2);
    const client = createHostClient<Record<string, { args: unknown[]; result: unknown }>>(port1, {
      transferArguments: false,
    });
    cleanups.push(() => {
      dispatcher.close();
      port1.close();
      port2.close();
    });
    const image = smallPng(90, 2_000);
    const path = [0, 'resources', 0, 'data'];
    const put = { puts: [{ key: image.sha256, data: image.data }], shared: [{ path, key: image.sha256 }] };
    await client.call('validate', [[labelWith(image)], [], put]);
    expect(module.putResource).toHaveBeenCalledOnce();
    await client.call('retainResources', [[[]], [], { puts: [], shared: [] }]);
    module.validateDocument.mockClear();
    const document = labelWith({ ...image, data: '' });
    await expect(
      client.call('validate', [[document], [], { puts: [], shared: [{ path, key: image.sha256 }] }]),
    ).rejects.toEqual(expect.objectContaining({ code: 'resource.missing', details: { field: '/0/resources/0/data' } }));
    expect(module.validateDocument).not.toHaveBeenCalled();
  });

  it('frees the current document before a file that replaces it is checked, and keeps it on a failed open', async () => {
    const module = spied();
    const { sdk: worker } = connect(module);
    const retainer = createResourceRetainer({ retain: (keep) => worker.retainResources(keep) });
    const sdk = retainer.wrap(worker);
    const [a, b] = [smallPng(40, 3_000), smallPng(200, 3_000)];
    const open = { session: 1, document: labelWith(a) };
    const source = () => open;
    retainer.open(source);
    await sdk.validate(open.document);
    // The open path: `replacing`, then the file's check (`validateCanonical`), then the replace.
    const leaving = retainer.replacing(source);
    const file = new File([serializeDocument(labelWith(b))], 'next.mbs.json', { type: 'application/json' });
    const opened = await openDocument(file, sdk);
    open.session = 2;
    open.document = opened.document;
    leaving();
    await sdk.validate(open.document);
    const order = (name: 'putResource' | 'retainResources', index: number) =>
      module[name].mock.invocationCallOrder[index];
    expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256]);
    expect(module.retainResources.mock.calls[1]).toEqual(['[]']);
    expect(order('retainResources', 1)).toBeLessThan(order('putResource', 1));
    expect(module.retainResources.mock.calls.at(-1)).toEqual([JSON.stringify([b.sha256])]);
    // An open that fails keeps the current document again: its next call puts its resources again, once.
    const failing = retainer.replacing(source);
    await expect(openDocument(new File(['{'], 'broken.mbs.json'), sdk)).rejects.toThrow();
    failing();
    await sdk.validate(open.document);
    await sdk.validate(open.document);
    expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256, b.sha256]);
    retainer.dispose();
  });

  /** A retainer over the worker whose `method` opens another document after its first call: a list sent mid-job. */
  function midJob(module: ReturnType<typeof spied<StudioSdkWasm>>, method: 'exportPdf' | 'materializeRecord') {
    const { sdk: worker } = connect(module);
    const open = { session: 1, document: label() as unknown };
    let first = true;
    const call = worker[method] as (...args: unknown[]) => Promise<unknown>;
    // A short debounce: the list after the job comes in 10 ms, not a second.
    const retainer = createResourceRetainer({ retain: (keep) => worker.retainResources(keep), interval: 10 });
    const sdk = retainer.wrap({
      ...worker,
      [method]: async (...args: unknown[]) => {
        const value = await call(...args);
        if (first) {
          first = false;
          open.session = 2;
          open.document = defaultDocument();
          retainer.changed();
        }
        return value;
      },
    });
    retainer.open(() => open);
    cleanups.push(() => retainer.dispose());
    return sdk;
  }

  it('keeps the labels of an export running while another document opens', async () => {
    const module = spied();
    const sdk = midJob(module, 'exportPdf');
    // Two chunks: the labels' JSON passes the 4 MiB of one request.
    const jobs = Array.from({ length: 30 }, () => ({ document: label(), copies: 1 }));
    await exportBatchPdf(sdk, jobs);
    expect(module.renderBatchPdf).toHaveBeenCalledTimes(2);
    // The lists sent before the export ended, the one between the chunks included, kept the artwork: the second chunk
    // put nothing.
    const kept = [JSON.stringify([FIXTURE.resources[0].sha256])];
    expect(module.retainResources.mock.calls).toEqual([kept, kept]);
    expect(module.putResource).toHaveBeenCalledOnce();
    // Once the export ended, the artwork goes with the next list.
    await vi.waitFor(() => expect(module.retainResources.mock.calls.at(-1)).toEqual(['[]']), { timeout: 2_000 });
    // 30 labels rendered into two PDFs: about 3 s here, more on a loaded runner.
  }, 20_000);

  it('keeps the template of a batch materializing while another document opens', async () => {
    const module = spied();
    const sdk = midJob(module, 'materializeRecord');
    const document: LabelDocument = {
      ...label(),
      template: {
        fields: ['name', 'price', 'price_short', 'ref', 'batch', 'qr'],
        records: Array.from({ length: 3 }, (_, index) => record(index)),
        currentRecord: 0,
      },
    };
    await materializeBatchPages(document, sdk, []);
    expect(module.materializeRecord).toHaveBeenCalledTimes(3);
    expect(module.putResource).toHaveBeenCalledOnce();
  }, 20_000);

  it('keeps the labels of a print rendered in parts while another document opens between two parts', async () => {
    const module = spied();
    const { sdk: worker } = connect(module);
    const retainer = createResourceRetainer({ retain: (keep) => worker.retainResources(keep), interval: 10 });
    cleanups.push(() => retainer.dispose());
    const sdk = retainer.wrap(worker);
    const open = { session: 1, document: label() as unknown };
    retainer.open(() => open);
    const inline = createPrinterSdk(wasm, printerModule);
    // A Brother printer, which plans a batch, whose head is wide enough for the label.
    const printers = (await inline.printerDefinitions()).filter((printer) => printer.protocols.includes('brother'));
    const plans = await Promise.allSettled(printers.map((printer) => inline.plan(label(), printer, { copies: 1 })));
    const printer = printers[plans.findIndex(({ status }) => status === 'fulfilled')];
    expect(printer).toBeDefined();
    // Two parts (E2-45a): another document replaces the open one while the first renders, so its list goes before the
    // second part.
    const render = module.renderMonoPage.getMockImplementation()!;
    let replaced = false;
    module.renderMonoPage.mockImplementation((input: string) => {
      if (!replaced) {
        replaced = true;
        open.session = 2;
        open.document = defaultDocument();
        retainer.changed();
      }
      return render(input);
    });
    const documents = Array.from({ length: PRINT_PART_DOCUMENTS + 4 }, () => label());
    await sdk.planBatch!(documents, printer, { copies: 1 });
    expect(replaced).toBe(true);
    // The list sent between the parts kept the labels' artwork: the second part put nothing.
    expect(module.retainResources.mock.calls.at(-1)).toEqual([JSON.stringify([FIXTURE.resources[0].sha256])]);
    expect(module.putResource).toHaveBeenCalledOnce();
    // Once the print has ended, the artwork goes with the next list.
    await vi.waitFor(() => expect(module.retainResources.mock.calls.at(-1)).toEqual(['[]']), { timeout: 2_000 });
    // 20 labels rendered and planned, and every printer's plan of one: about 3 s here, more on a loaded runner.
  }, 20_000);

  it('keeps the labels of a print batch until its last job', async () => {
    const retain = vi.fn((_keep: string[]) => Promise.resolve());
    const retainer = createResourceRetainer({ retain, interval: 10 });
    const open = { session: 1, document: defaultDocument() as unknown };
    retainer.open(() => open);
    const sdk = retainer.wrap({});
    const labels = [label(), label()];
    let during: string[] | undefined;
    const route = {
      id: 'test',
      label: 'Test',
      printBatch: async () => {
        open.session = 2;
        retainer.changed();
        during = retain.mock.calls.at(-1)?.[0];
        return { outcome: 'completed' as const, lastCompletedAction: 0, bytesSent: 1 };
      },
    } as unknown as PrintRoute;
    const printer = { id: 'p', protocols: ['brother'] } as unknown as PrinterDefinition;
    await executeHeldBatch(sdk, { documents: labels, route, printer, copies: 1 });
    expect(during).toEqual([FIXTURE.resources[0].sha256]);
    retainer.changed();
    await vi.waitFor(() => expect(retain.mock.calls.at(-1)).toEqual([[]]), { timeout: 2_000 });
    retainer.dispose();
  });

  for (const build of ['emulated', 'small-store'] as const)
    it.skipIf(build === 'small-store' && !smallStoreBuild)(
      `renders from inline data what a full store refuses, and puts it once a retain frees room (${build})`,
      async () => {
        const small =
          build === 'emulated'
            ? ceilingModule(1_024)
            : (createRequire(import.meta.url)(smallStoreBuild!) as StudioSdkWasm);
        const module = spied(small);
        const { sdk, traffic } = connect(module);
        const [a, b] = [smallPng(40, 600), smallPng(200, 600)];
        const [first, second] = [labelWith(a), labelWith(b)];
        const inline = createPrinterSdk(wasm, printerModule);
        expect(await sdk.exportPng(first)).toEqual(await inline.exportPng(first));
        // B does not fit beside A: refused with the module's code, and rendered from the data the worker writes back.
        traffic.sent.length = 0;
        expect(await sdk.exportPng(second)).toEqual(await inline.exportPng(second));
        const withData = traffic.sent[0];
        expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256]);
        expect(module.putResource.mock.results[1]).toEqual({
          type: 'throw',
          value: expect.objectContaining({ code: 'resource.store_full' }) as unknown,
        });
        const renders = module.renderPng.mock.calls.length;
        expect(module.renderPng.mock.calls[renders - 1][0]).toContain(b.data);
        // Again: still from inline data, and the page posts only the key.
        traffic.sent.length = 0;
        expect(await sdk.exportPng(second)).toEqual(await inline.exportPng(second));
        expect(traffic.sent[0]).toBeLessThanOrEqual(withData - b.data.length);
        expect(module.putResource).toHaveBeenCalledTimes(2);
        // A retain that frees A: the worker answers B's refused key, so the next call puts B in its one message, which
        // now fits, and the module reads it from its store.
        await sdk.retainResources([b.sha256]);
        traffic.sent.length = 0;
        expect(await sdk.exportPng(second)).toEqual(await inline.exportPng(second));
        expect(traffic.sent).toHaveLength(1);
        expect(module.putResource.mock.calls.map(([sha256]) => sha256)).toEqual([a.sha256, b.sha256, b.sha256]);
        expect(module.putResource.mock.results[2].type).toBe('return');
        expect(module.renderPng.mock.calls.at(-1)![0]).not.toContain(b.data);
        // Every call answered in the one worker: none stopped.
        expect(module.buildInfo.mock.calls.length).toBeLessThanOrEqual(1);
      },
    );
});
