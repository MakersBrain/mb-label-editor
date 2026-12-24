// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { batchJobs, MAX_PLAN_BYTES, pageBytes, refusesBatch } from '../src/engine/batch-jobs.js';
import { PrinterModuleError } from '../src/engine/printer-error.js';
import {
  createPrinterMethods,
  createPrinterSdk,
  parseBuildInfo,
  PRINT_PART_DOCUMENTS,
  type BrowserSdk,
  type PrinterSdkWasm,
  type SdkMonoPage,
  type SdkProtocolPlan,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { toSdkPlan } from '../src/engine/sdk-executor.js';
import { adaptSdkProtocolPlan, type PrinterDefinition } from '../src/engine/sdk-types.js';
import { StudioSdkError } from '../src/engine/studio-errors.js';
import { createWorkerSdk, serveEngine } from '../src/engine/worker-sdk.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';

/**
 * Stories E2-10 and E2-18: the editor prints by rendering each document to a page with the Studio module
 * (`renderMonoPage`) and planning the pages with the printer module (`plan`, with `batch: true` for a batch). The
 * printers-only printer module the editor loads has no call that renders and plans in one go, so the plans are
 * checked against the hashes that call recorded (E2-02), not against the call itself, which story E2-10 compared
 * them with while the pinned SDK still exported it.
 *
 * The cases are the plan records of story E2-02 (`fixtures/thermal-plan/records.json` in the Studio SDK): what the
 * editor sends to print, with the options the adapter writes, single and batch, every protocol, every continuous cut
 * mode and the mixed batches. Each runs through the adapter's `planPrint` (story E2-45a), which `plan` and `planBatch`
 * call, on the Node builds of both packages, twice: in one host (`createPrinterSdk`), and as the app runs it, in an
 * engine worker over a `MessageChannel` (`serveEngine`) that holds both modules, renders the pages and plans them, so
 * that only the documents cross to it, in parts, and the plan comes back with its writes transferred
 * (`createWorkerSdk`). The adapter is given a stand-in document per record
 * document and the Studio module the record's document
 * JSON in its place, so the module renders exactly the record's input; for the v5 corpus that JSON is what
 * `toThermalDocument` writes for the editor's document, which `npm run check:v5-corpus` checks byte for byte at the
 * pin. The plan must have the record's length and SHA-256, or the record's error. A document that does not render
 * fails with the Studio module's error (story E2-36): the code the record's text stands for in the Studio SDK's
 * `fixtures/engine-errors.json`, with that code's message, which the editor now shows in its place. A batch the printer module
 * refuses whatever its pages show is refused before any render (`refusesBatch`), and a batch over the page bytes of
 * one `plan` call is split into jobs (`batchJobs`).
 *
 * Since story E2-37 the printer module's `plan` returns the plan with each write's bytes as a `Uint8Array`, and
 * refuses with the wire error of the architecture review plan (8.2), which the adapter throws as a
 * `PrinterModuleError`. So the test writes each plan back as the plan JSON the module returned before, each write as a
 * JSON array of numbers, before it hashes it. Since story E2-45b the editor executes the plan object itself
 * (`toSdkPlan`), which the module reads without JSON: the test checks that it is the module's plan, its writes the
 * same `Uint8Array`s, and that written out the same way it is that very JSON.
 * A recorded error text names its code through the printer SDK's `fixtures/printer-errors.json`, whose cases give
 * the text each code stands for; an error of the Studio module keeps its text. The records stay the reference.
 *
 * Each fixture is read from the SDK checkout its linked package is built from, so it always belongs to the build under
 * test: the plan records, the documents they name and the WASM goldens from the Studio SDK (in CI, the checkout at
 * `.github/studio-sdk-ref`), which holds them since story E2-13, and `fixtures/protocol/page-plans.json` and
 * `fixtures/printer-errors.json` from the printer SDK (the checkout at `.github/printer-sdk-ref`), which keeps the
 * first after E2-22 removed its Studio fixtures.
 */

interface PlanRecord {
  name: string;
  call: 'single' | 'batch';
  documents: string[];
  model: string;
  options: string;
  plan: { length: number; sha256: string } | { error: string };
}
interface PagePlanCase {
  name: string;
  call: 'single' | 'batch';
  model: string;
  options: string;
  pages: {
    document: string;
    dpi: number;
    media: { widthUm: number; heightUm: number; continuous: boolean };
    raster: { width: number; height: number; packedMsbBase64: string };
  }[];
}
type Outcome = { length: number; sha256: string } | { error: string };

const require = createRequire(import.meta.url);
/**
 * The checkout an SDK package is linked from: its Node bindings are `pkg/node/<lib>.cjs` of `crates/<crate>`, four
 * levels below the checkout.
 */
const checkoutOf = (specifier: string) => join(dirname(realpathSync(require.resolve(specifier))), '../../../..');
const printerSdkRoot = checkoutOf('@makersbrain/printer-sdk/node');
const studioSdkRoot = checkoutOf('@makersbrain/studio-sdk/node');
const printerFixture = (path: string) => readFileSync(join(printerSdkRoot, path), 'utf8');
const fixture = (path: string) => readFileSync(join(studioSdkRoot, path), 'utf8');
const records = (JSON.parse(fixture('fixtures/thermal-plan/records.json')) as { records: PlanRecord[] }).records;
const pagePlans = (JSON.parse(printerFixture('fixtures/protocol/page-plans.json')) as { cases: PagePlanCase[] }).cases;
const printerErrors = JSON.parse(printerFixture('fixtures/printer-errors.json')) as {
  codes: { code: string; message: string }[];
  cases: { text: string; error: { code: string } }[];
};
/** The code of the printer module's error that a recorded error text stands for (story E2-37). */
function printerErrorCode(text: string): string {
  const found = printerErrors.cases.find((test) => test.text === text);
  if (!found) throw new Error(`No case of printer-errors.json has the text ${JSON.stringify(text)}`);
  return found.error.code;
}
/** The code each text the Studio module threw before story E2-36 stands for, and each code's message. */
const engineErrors = JSON.parse(fixture('fixtures/engine-errors.json')) as {
  codes: { code: string; message: string }[];
  cases: { text: string; error: { code: string } }[];
};
const codeOfText = new Map(engineErrors.cases.map((test) => [test.text, test.error.code]));
const messageOf = new Map(engineErrors.codes.map(({ code, message }) => [code, message]));
/**
 * Checks that `error` is the recorded error `text`, by code: the printer module's error of the code the text stands
 * for in the printer SDK's `printer-errors.json` (story E2-37), or the Studio module's of the code it stands for in
 * the Studio SDK's `engine-errors.json` (story E2-36), each with its code's fixed message.
 */
function expectRecordedError(error: unknown, text: string) {
  if (error instanceof PrinterModuleError) {
    const code = printerErrorCode(text);
    expect(error.code).toBe(code);
    expect(error.message).toBe(printerErrors.codes.find((item) => item.code === code)?.message);
  } else if (error instanceof StudioSdkError) {
    expect(error.code).toBe(codeOfText.get(text));
    expect(String(error)).toBe(messageOf.get(error.code));
  } else {
    expect(String(error)).toBe(text);
  }
}
/** What `call` throws. */
function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('The call did not throw.');
}
/** The plan JSON of a plan of the printer module: each write's bytes as a JSON array of numbers. */
const planJson = (plan: SdkProtocolPlan) =>
  JSON.stringify(plan, (_key, value: unknown) => (value instanceof Uint8Array ? Array.from(value) : value));
const goldens = (
  JSON.parse(fixture('fixtures/wasm/render-goldens.json')) as { cases: { name: string; document: unknown }[] }
).cases;

/** The JSON text of a record document, named as the records name them. */
const documents = new Map<string, string>();
function documentJson(id: string): string {
  let text = documents.get(id);
  if (text === undefined) {
    const [set, name] = id.split('/');
    if (set === 'golden') text = JSON.stringify(goldens.find((test) => test.name === name)?.document);
    else if (set === 'v5') text = fixture(`tools/convert-v5/fixtures/v5/${name}.thermal-input.json`);
    else if (set === 'thermal-plan') text = fixture(`fixtures/thermal-plan/${name}.json`);
    else if (set === 'derived') text = fixture(`fixtures/thermal-plan/derived/${name}.json`);
    if (text === undefined) throw new Error(`Unknown record document ${id}`);
    documents.set(id, text);
  }
  return text;
}

const studio = studioNode as unknown as StudioSdkWasm;
const printerModule = printerNode as unknown as PrinterSdkWasm;
/** What the modules were asked and gave through the adapter, for one call. */
interface Seen {
  rendered: string[];
  pages: SdkMonoPage[];
  plans: {
    model: string;
    pages: SdkMonoPage[];
    options: string;
    /** The module's plan; through the worker its writes are transferred to the page, and so emptied here. */
    plan?: SdkProtocolPlan;
    /** A copy of it, made before it left the module. */
    copy?: SdkProtocolPlan;
    text?: string;
  }[];
}
// The worker's printer warm-up (story E2-45a) plans before the first test.
let seen: Seen = { rendered: [], pages: [], plans: [] };
/**
 * The Node modules, with the stand-in documents replaced by the record documents they name (a stand-in's title is the
 * record document's name, which `toThermalDocument` writes as `name`) and every `renderMonoPage` and `plan` call
 * recorded. A page is recorded as a copy: through the worker its pixels are transferred to the page.
 */
const recordingStudio: StudioSdkWasm = {
  ...studio,
  renderMonoPage(input) {
    const id = (JSON.parse(input) as { name: string }).name;
    seen.rendered.push(id);
    const page = studio.renderMonoPage(documentJson(id));
    seen.pages.push({ ...page, pixels: page.pixels.slice() });
    return page;
  },
};
const recordingPrinters: PrinterSdkWasm = {
  ...printerModule,
  plan(model, pages, options) {
    const call: Seen['plans'][number] = { model, pages, options };
    seen.plans.push(call);
    const plan = printerModule.plan(model, pages, options);
    call.plan = plan;
    // A copy too: through the worker the plan's writes are transferred to the page (story E2-45a).
    call.copy = structuredClone(plan);
    // Today's plan JSON, rebuilt from the bytes (story E2-37).
    call.text = planJson(plan);
    return plan;
  },
};
const sdk: BrowserSdk = createPrinterSdk(recordingStudio, recordingPrinters);
/**
 * The same modules in their hosts (story E2-45a): both in an engine worker, which renders and plans each print, and the
 * printer module here too, for the catalogue.
 */
const channel = new MessageChannel();
const dispatcher = serveEngine(
  async () => ({ studio: recordingStudio }),
  channel.port2,
  async () => ({
    printers: recordingPrinters,
  }),
);
// The worker posts its printer module once the warm-up's plans are made, which the tests then do not count.
const printerPosted = new Promise<void>((resolve) =>
  channel.port1.addEventListener('message', ({ data }: MessageEvent<{ type?: string } | null>) => {
    if (data?.type === 'printer-module') resolve();
  }),
);
const workerSdk: BrowserSdk = createWorkerSdk(channel.port1, {
  ...createPrinterMethods(printerModule),
  buildInfo: parseBuildInfo(studio.buildInfo()),
});
afterAll(() => {
  dispatcher.close();
  channel.port1.close();
  channel.port2.close();
});
let printers: PrinterDefinition[];
beforeAll(async () => {
  printers = await sdk.printerDefinitions();
  await printerPosted;
});

/** A document of the editor that stands in for record document `id`. */
function standIn(id: string): LabelDocument {
  const document = defaultDocument();
  document.title = id;
  return document;
}
/** The adapter options that write a record's options JSON. */
function adapterOptions(json: string) {
  const options = JSON.parse(json) as {
    copies: number;
    density?: number;
    streaming: boolean;
    lzo: boolean;
    continuous?: {
      cutMode: 'after-each' | 'after-job' | 'none';
      extraFeedBeforeUm: number;
      extraFeedAfterUm: number;
      chainCopies: boolean;
    };
  };
  return {
    copies: options.copies,
    ...(options.density === undefined ? {} : { density: options.density }),
    streaming: options.streaming,
    lzo: options.lzo,
    ...(options.continuous
      ? {
          continuous: {
            cutMode: options.continuous.cutMode,
            extraFeedBeforeMm: options.continuous.extraFeedBeforeUm / 1_000,
            extraFeedAfterMm: options.continuous.extraFeedAfterUm / 1_000,
            chainCopies: options.continuous.chainCopies,
          },
        }
      : {}),
  };
}
const outcome = (text: string): Outcome => ({
  length: Buffer.byteLength(text),
  sha256: createHash('sha256').update(text).digest('hex'),
});
/** Prints a record through an adapter's `planPrint` (story E2-45a), with `batch` for a batch record. */
async function newPath(record: PlanRecord, sdk: BrowserSdk) {
  seen = { rendered: [], pages: [], plans: [] };
  const printer = printers.find((item) => item.id === record.model);
  if (!printer) throw new Error(`No printer ${record.model}`);
  const options = adapterOptions(record.options);
  try {
    const plan = await sdk.planPrint({ documents: record.documents.map(standIn) }, printer, {
      ...options,
      batch: record.call === 'batch',
    });
    return { plan, seen };
  } catch (error) {
    return { error: error as unknown, failed: true, seen };
  }
}

describe('a batch sent to the engine worker in parts (E2-45a)', () => {
  it('gives the same bytes as one host, from one plan of every page', async () => {
    const record = records.find(
      (item) =>
        item.call === 'batch' &&
        item.documents.length > 1 &&
        !('error' in item.plan) &&
        printers.find(({ id }) => id === item.model)?.protocols.includes('brother'),
    )!;
    const printer = printers.find(({ id }) => id === record.model)!;
    const options = { ...adapterOptions(record.options), batch: true };
    // More documents than three parts hold: two parts of 16 and a last one.
    const names = Array.from({ length: 40 }, (_, index) => record.documents[index % record.documents.length]);
    seen = { rendered: [], pages: [], plans: [] };
    const worker = await workerSdk.planPrint({ documents: names.map(standIn) }, printer, options);
    const parted = seen;
    seen = { rendered: [], pages: [], plans: [] };
    const inline = await sdk.planPrint({ documents: names.map(standIn) }, printer, options);
    expect(PRINT_PART_DOCUMENTS * 2).toBeLessThan(names.length);
    expect(parted.rendered).toEqual(names);
    // One plan of the module, of all 40 pages in order, as in one host.
    expect(parted.plans).toHaveLength(1);
    expect(parted.plans[0].pages).toHaveLength(40);
    expect(parted.plans[0].text).toBe(seen.plans[0].text);
    expect(planJson(toSdkPlan(worker))).toBe(planJson(toSdkPlan(inline)));
  });
});

describe.each([
  ['in one host', sdk],
  ['with the render and the plan in the engine worker (E2-45a)', workerSdk],
])('printing through the page and the plan (E2-10), %s', (host, sdk) => {
  it('reads every E2-02 plan record, each under its own name', () => {
    expect(records.length).toBeGreaterThanOrEqual(250);
    expect(new Set(records.map((record) => record.name)).size).toBe(records.length);
    expect(records.filter((record) => record.call === 'batch').length).toBeGreaterThan(0);
  });

  it.each(records)('$name gives the plan the E2-02 record holds', async (record) => {
    const after = await newPath(record, sdk);
    // The adapter renders each document, in order, and plans their pages in one call with the record's options.
    expect(after.seen.rendered).toEqual(record.documents.slice(0, after.seen.rendered.length));
    const printer = printers.find(({ id }) => id === record.model)!;
    if (
      record.call === 'batch' &&
      refusesBatch(record.documents.map(standIn), printer, adapterOptions(record.options).copies)
    ) {
      // Except a batch the module refuses whatever its pages show, which is refused before any render.
      expect('error' in record.plan).toBe(true);
      expect(after.seen.rendered).toEqual([]);
      expect(after.seen.plans).toHaveLength(1);
    } else if (after.seen.plans.length) {
      expect(after.seen.rendered).toEqual(record.documents);
      expect(after.seen.plans).toHaveLength(1);
      const [call] = after.seen.plans;
      expect(call.model).toBe(record.model);
      expect(call.pages).toEqual(after.seen.pages);
      expect(call.options).toBe(
        record.call === 'batch' ? JSON.stringify({ ...JSON.parse(record.options), batch: true }) : record.options,
      );
    }
    if ('error' in record.plan) {
      expect('failed' in after).toBe(true);
      // A document that does not render fails before the plan (story E2-36).
      if ('error' in after && after.error instanceof StudioSdkError) expect(after.seen.plans).toEqual([]);
      expectRecordedError(after.error, record.plan.error);
    } else {
      expect('failed' in after).toBe(false);
      const [{ plan, copy, text }] = after.seen.plans;
      expect(outcome(text!)).toEqual(record.plan);
      expect(after.plan).toEqual(adaptSdkProtocolPlan(copy!.protocol, copy!.actions, copy!.source_commit));
      // The editor executes the recorded plan byte for byte: `executePlan` gets the module's plan object, whose JSON
      // is this text (story E2-45b). In one host it is the module's own object; through the worker, its clone.
      const executed = toSdkPlan(after.plan!);
      if (host === 'in one host') expect(executed.actions).toBe(plan!.actions);
      else expect(executed.actions).toEqual(copy!.actions);
      expect(planJson(executed)).toBe(text);
    }
  });

  it('plans through plan and planBatch as through planPrint', async () => {
    for (const record of [
      records.find((item) => item.call === 'single' && !('error' in item.plan))!,
      records.find((item) => item.call === 'batch' && item.documents.length > 1 && !('error' in item.plan))!,
    ]) {
      const printer = printers.find(({ id }) => id === record.model)!;
      const options = adapterOptions(record.options);
      const documents = record.documents.map(standIn);
      const viaPrint = (await newPath(record, sdk)).plan;
      const viaPlan =
        record.call === 'batch'
          ? await sdk.planBatch!(documents, printer, options)
          : await sdk.plan(documents[0], printer, options);
      expect(planJson(toSdkPlan(viaPlan))).toBe(planJson(toSdkPlan(viaPrint!)));
    }
  });

  it.each(pagePlans)('$name sends the pages that page-plans.json records', async (test) => {
    const record = records.find(
      (item) =>
        item.name === test.name &&
        item.model === test.model &&
        item.call === test.call &&
        item.options === test.options,
    );
    expect(record, 'a plan record of the same case').toBeDefined();
    const after = await newPath(record!, sdk);
    expect(after.seen.rendered).toEqual(test.pages.map((page) => page.document));
    expect(
      after.seen.pages.map((page) => ({
        dpi: page.dpi,
        media: page.media,
        raster: {
          width: page.width,
          height: page.height,
          packedMsbBase64: Buffer.from(page.pixels).toString('base64'),
        },
      })),
    ).toEqual(
      test.pages.map(({ dpi, media, raster }) => ({
        dpi,
        media,
        raster: { width: raster.width, height: raster.height, packedMsbBase64: raster.packedMsbBase64 },
      })),
    );
    expect(after.seen.pages.every((page) => page.kind === 'mono' && page.pixels instanceof Uint8Array)).toBe(true);
  });

  it('refuses a batch of more documents than a job takes by count, with the recorded error, rendering none', async () => {
    const record: PlanRecord = {
      name: 'batch of 1,001',
      call: 'batch',
      documents: Array<string>(1_001).fill('v5/example-label'),
      model: 'ql-1100',
      options: '{"copies":1,"streaming":false,"lzo":false}',
      plan: { error: 'batch document count exceeds processing limit' },
    };
    const after = await newPath(record, sdk);
    expectRecordedError(after.error, 'batch document count exceeds processing limit');
    expect(after.seen.rendered).toEqual([]);
    expect(after.seen.plans).toHaveLength(1);
    expect(after.seen.plans[0].pages).toHaveLength(1_001);
  });

  it.each([
    ['more labels than the cutter counts', 'ql-1100', 256, 1, 'batch label count exceeds cut-every range'],
    ['more labels with their copies', 'ql-1100', 100, 3, 'batch label count exceeds cut-every range'],
    [
      'a printer without native batches',
      'm110',
      3,
      1,
      'printer protocol does not support native variable-raster batches',
    ],
  ])('refuses %s with the recorded error, rendering none', async (_, model, count, copies, error) => {
    const record: PlanRecord = {
      name: 'refused',
      call: 'batch',
      documents: Array<string>(count).fill('v5/example-label'),
      model,
      options: JSON.stringify({ copies, streaming: false, lzo: false }),
      plan: { error },
    };
    const after = await newPath(record, sdk);
    expectRecordedError(after.error, error);
    expect(after.seen.rendered).toEqual([]);
  });
});

describe('the pages one batch job holds', () => {
  const brother = () => printers.find(({ id }) => id === 'ql-1100')!;
  const label = (width: number, height: number, dpi: number, shape: LabelDocument['media']['shape'] = 'rectangle') => {
    const document = defaultDocument();
    Object.assign(document.media, { width, height, dpi, shape, printableBounds: { x: 0, y: 0, width, height } });
    return document;
  };

  it('knows the bytes of a page before it is rendered', async () => {
    const sizes: number[] = [];
    const plain = createPrinterSdk(
      {
        ...studio,
        renderMonoPage(input) {
          const page = studio.renderMonoPage(input);
          sizes.push(page.pixels.byteLength);
          return page;
        },
      },
      printerModule,
    );
    const printer = brother();
    const documents = [
      label(62, 29, 300),
      label(29.05, 90.3, 300),
      label(50, 30, 203),
      label(102.5, 51.17, 300),
      label(0.9, 12.345, 203),
    ];
    for (const document of documents) await plain.plan(document, printer, { copies: 1 }).catch(() => undefined);
    expect(sizes).toEqual(documents.map(pageBytes));
  });

  it('splits a batch exactly where the module refuses one more page', () => {
    // 732 x 2,362 dots, 217,304 bytes: a QL-1100 roll of 62 mm in labels of 200 mm.
    const document = label(62, 200, 300, 'continuous');
    const jobs = batchJobs(Array<LabelDocument>(255).fill(document), brother(), 1);
    expect(jobs.map((job) => job.length)).toEqual([230, 25]);
    const page: SdkMonoPage = {
      kind: 'mono',
      width: 732,
      height: 2_362,
      dpi: 300,
      pixels: new Uint8Array(pageBytes(document)),
      media: { widthUm: 62_000, heightUm: 200_000, continuous: true },
    };
    // A printer that cannot batch is refused once the pages are read, so nothing is planned from 50 MB of them.
    const read = (count: number) => () =>
      printerModule.plan('m110', Array<SdkMonoPage>(count).fill(page), JSON.stringify({ copies: 1, batch: true }));
    expect(thrown(read(231))).toMatchObject({ code: printerErrorCode('pages exceed processing limit') });
    expect(thrown(read(230))).toMatchObject({
      code: printerErrorCode('printer protocol does not support native variable-raster batches'),
    });
  });

  it('keeps the order, leaves a small batch whole and gives a page over the limit its own job', () => {
    const small = Array.from({ length: 255 }, () => label(62, 29, 300));
    expect(batchJobs(small, brother(), 1)).toEqual([small]);
    const huge = label(62, 50_000, 300);
    expect(pageBytes(huge)).toBeGreaterThan(MAX_PLAN_BYTES);
    const mixed = [small[0], huge, small[1], small[2]];
    expect(batchJobs(mixed, brother(), 1)).toEqual([[small[0]], [huge], [small[1], small[2]]]);
  });

  it('leaves a batch whole that the module refuses, so that none of it prints', async () => {
    const long = Array<LabelDocument>(240).fill(label(62, 200, 300, 'continuous'));
    expect(batchJobs(long, brother(), 1)).toHaveLength(2);
    expect(batchJobs(long, brother(), 2)).toEqual([long]);
    expect(batchJobs([...long, ...long], brother(), 1)).toHaveLength(1);
    expect(
      batchJobs(
        long,
        printers.find(({ id }) => id === 'm110')!,
        1,
      ),
    ).toEqual([long]);
    const rolls = [...long, label(29, 200, 300, 'continuous')];
    expect(batchJobs(rolls, brother(), 1)).toEqual([rolls]);
    // The module's own refusal, from the media alone.
    let renders = 0;
    const counting = createPrinterSdk(
      { ...studio, renderMonoPage: (input) => (renders++, studio.renderMonoPage(input)) },
      printerModule,
    );
    const small = [label(62, 29, 300), label(29, 90, 300)];
    await expect(counting.planBatch!(small, brother(), { copies: 1 })).rejects.toMatchObject({
      name: 'PrinterModuleError',
      code: 'plan.batch_mixed',
    });
    expect(renders).toBe(0);
  });
});
