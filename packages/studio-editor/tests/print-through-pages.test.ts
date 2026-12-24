// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as nodeSdk from '@makersbrain/printer-sdk/node';
import { beforeAll, describe, expect, it } from 'vitest';
import { batchJobs, MAX_PLAN_BYTES, pageBytes, refusesBatch } from '../src/engine/batch-jobs.js';
import { createPrinterSdk, type BrowserSdk, type PrinterSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { adaptSdkProtocolPlan, type PrinterDefinition, type SdkPlanAction } from '../src/engine/sdk-types.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';

/**
 * Story E2-10: the editor prints by rendering each document to a page (`renderMonoPage`) and planning the pages
 * (`plan`, with `batch: true` for a batch), and plans the same bytes as the call that rendered and planned in one go
 * (`renderProtocolPlanWithOptions`, `renderProtocolBatchPlanWithOptions`), which the pinned SDK still exports.
 * E2-22 deletes those two calls and E2-23 switches this test to the recorded hashes alone; until E2-13 the fixtures
 * are read from the printer SDK checkout behind the linked package.
 *
 * The cases are the plan records of story E2-02 (`fixtures/thermal-plan/records.json` in the SDK): what the editor
 * sends to print, with the options the adapter writes, single and batch, every protocol, every continuous cut mode
 * and the mixed batches. Each runs through the adapter's own `plan` or `planBatch` on the Node build. The adapter is
 * given a stand-in document per record document and the module the record's document JSON in its place, so the
 * module renders exactly the record's input; for the v5 corpus that JSON is what `toThermalDocument` writes for the
 * editor's document, which `npm run check:v5-corpus` checks byte for byte at the pin. Both paths must give the
 * record's plan text, or its error text.
 *
 * The fixtures are read from the SDK checkout the linked package is built from, so they always belong to the build
 * under test (in CI, the checkout at `.github/sdk-ref`).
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
type MonoPage = ReturnType<PrinterSdkWasm['renderMonoPage']>;
type Outcome = { length: number; sha256: string } | { error: string };

const require = createRequire(import.meta.url);
/** `pkg/node/mb_printer_wasm.cjs` of `crates/mb-printer-wasm`, four levels below the SDK checkout. */
const sdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/printer-sdk/node'))), '../../../..');
const fixture = (path: string) => readFileSync(join(sdkRoot, path), 'utf8');
const records = (JSON.parse(fixture('fixtures/thermal-plan/records.json')) as { records: PlanRecord[] }).records;
const pagePlans = (JSON.parse(fixture('fixtures/protocol/page-plans.json')) as { cases: PagePlanCase[] }).cases;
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

const real = nodeSdk as unknown as PrinterSdkWasm;
const old = nodeSdk as unknown as {
  renderProtocolPlanWithOptions(input: string, model: string, optionsJson: string): string;
  renderProtocolBatchPlanWithOptions(input: string, model: string, optionsJson: string): string;
};
/** What the module was asked and gave through the adapter, for one call. */
interface Seen {
  rendered: string[];
  pages: MonoPage[];
  plans: { model: string; pages: MonoPage[]; options: string; text?: string }[];
}
let seen: Seen;
/**
 * The Node module, with the stand-in documents replaced by the record documents they name (a stand-in's title is the
 * record document's name, which `toThermalDocument` writes as `name`) and every `renderMonoPage` and `plan` call
 * recorded.
 */
const module: PrinterSdkWasm = {
  ...real,
  renderMonoPage(input) {
    const id = (JSON.parse(input) as { name: string }).name;
    seen.rendered.push(id);
    const page = real.renderMonoPage(documentJson(id));
    seen.pages.push(page);
    return page;
  },
  plan(model, pages, options) {
    const call: Seen['plans'][number] = { model, pages, options };
    seen.plans.push(call);
    call.text = real.plan(model, pages, options);
    return call.text;
  },
};
const sdk: BrowserSdk = createPrinterSdk(module);
let printers: PrinterDefinition[];
beforeAll(async () => {
  printers = await sdk.printerDefinitions();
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
function oldCall(record: PlanRecord): { text?: string; error?: string } {
  try {
    return {
      text:
        record.call === 'batch'
          ? old.renderProtocolBatchPlanWithOptions(
              JSON.stringify(record.documents.map((id) => JSON.parse(documentJson(id)) as unknown)),
              record.model,
              record.options,
            )
          : old.renderProtocolPlanWithOptions(documentJson(record.documents[0]), record.model, record.options),
    };
  } catch (error) {
    return { error: String(error) };
  }
}
/** Prints a record through the adapter: its `plan`, or its `planBatch` for a batch record. */
async function newPath(record: PlanRecord) {
  seen = { rendered: [], pages: [], plans: [] };
  const printer = printers.find((item) => item.id === record.model);
  if (!printer) throw new Error(`No printer ${record.model}`);
  const options = adapterOptions(record.options);
  try {
    const plan =
      record.call === 'batch'
        ? await sdk.planBatch!(record.documents.map(standIn), printer, options)
        : await sdk.plan(standIn(record.documents[0]), printer, options);
    return { plan, seen };
  } catch (error) {
    return { error: String(error), seen };
  }
}

describe('printing through the page and the plan (E2-10)', () => {
  it('reads every E2-02 plan record, each under its own name', () => {
    expect(records.length).toBeGreaterThanOrEqual(250);
    expect(new Set(records.map((record) => record.name)).size).toBe(records.length);
    expect(records.filter((record) => record.call === 'batch').length).toBeGreaterThan(0);
  });

  it.each(records)('$name gives the plan of the call that rendered and planned in one go', async (record) => {
    const before = oldCall(record);
    expect(before.text === undefined ? { error: before.error } : outcome(before.text), 'the old call').toEqual(
      record.plan,
    );
    const after = await newPath(record);
    // The adapter renders each document, in order, and plans their pages in one call with the record's options.
    expect(after.seen.rendered).toEqual(record.documents.slice(0, after.seen.rendered.length));
    const printer = printers.find(({ id }) => id === record.model)!;
    if (
      record.call === 'batch' &&
      refusesBatch(record.documents.map(standIn), printer, adapterOptions(record.options).copies)
    ) {
      // Except a batch the module refuses whatever its pages show, which is refused before any render.
      expect(before.error).toBeDefined();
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
    if (before.text === undefined) {
      expect(after.error).toBe(before.error);
    } else {
      expect(after.error).toBeUndefined();
      expect(after.seen.plans[0].text).toBe(before.text);
      const parsed = JSON.parse(before.text) as { protocol: string; source_commit?: string; actions: SdkPlanAction[] };
      expect(after.plan).toEqual(adaptSdkProtocolPlan(parsed.protocol, parsed.actions, parsed.source_commit));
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
    const after = await newPath(record!);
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

  it('refuses a batch of more documents than a job takes by count, with the old text, rendering none', async () => {
    const record: PlanRecord = {
      name: 'batch of 1,001',
      call: 'batch',
      documents: Array<string>(1_001).fill('v5/example-label'),
      model: 'ql-1100',
      options: '{"copies":1,"streaming":false,"lzo":false}',
      plan: { error: 'batch document count exceeds processing limit' },
    };
    const before = oldCall(record);
    expect(before.error).toBe('batch document count exceeds processing limit');
    const after = await newPath(record);
    expect(after.error).toBe(before.error);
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
  ])('refuses %s with the old text, rendering none', async (_, model, count, copies, error) => {
    const record: PlanRecord = {
      name: 'refused',
      call: 'batch',
      documents: Array<string>(count).fill('v5/example-label'),
      model,
      options: JSON.stringify({ copies, streaming: false, lzo: false }),
      plan: { error },
    };
    expect(oldCall(record).error).toBe(error);
    const after = await newPath(record);
    expect(after.error).toBe(error);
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
    const plain = createPrinterSdk({
      ...real,
      renderMonoPage(input) {
        const page = real.renderMonoPage(input);
        sizes.push(page.pixels.byteLength);
        return page;
      },
    });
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
    const page: MonoPage = {
      kind: 'mono',
      width: 732,
      height: 2_362,
      dpi: 300,
      pixels: new Uint8Array(pageBytes(document)),
      media: { widthUm: 62_000, heightUm: 200_000, continuous: true },
    };
    // A printer that cannot batch is refused once the pages are read, so nothing is planned from 50 MB of them.
    const read = (count: number) => () =>
      real.plan('m110', Array<MonoPage>(count).fill(page), JSON.stringify({ copies: 1, batch: true }));
    expect(read(231)).toThrow('pages exceed processing limit');
    expect(read(230)).toThrow('printer protocol does not support native variable-raster batches');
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
    const counting = createPrinterSdk({ ...real, renderMonoPage: (input) => (renders++, real.renderMonoPage(input)) });
    const small = [label(62, 29, 300), label(29, 90, 300)];
    await expect(counting.planBatch!(small, brother(), { copies: 1 })).rejects.toThrow(/mixed|media/i);
    expect(renders).toBe(0);
  });
});
