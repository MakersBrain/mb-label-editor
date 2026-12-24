// SPDX-License-Identifier: AGPL-3.0-or-later
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createPrinterSdk,
  type BrowserSdk,
  type PrinterSdkWasm,
  type SdkMonoPage,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { adaptSdkProtocolPlan, type PrinterDefinition, type SdkPlanAction } from '../src/engine/sdk-types.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';

/**
 * Stories E2-10 and E2-18: the editor prints by rendering each document to a page with the Studio module
 * (`renderMonoPage`) and planning the pages with the printer module (`plan`, with `batch: true` for a batch). The
 * printers-only printer module the editor loads has no call that renders and plans in one go, so the plans are
 * checked against the hashes that call recorded, not against the call itself.
 *
 * The cases are the plan records of story E2-02 (`fixtures/thermal-plan/records.json` in the printer SDK): what the
 * editor sends to print, with the options the adapter writes, single and batch, every protocol, every continuous cut
 * mode and the mixed batches. Each runs through the adapter's own `plan` or `planBatch` on the Node builds of both
 * packages. The adapter is given a stand-in document per record document and the Studio module the record's document
 * JSON in its place, so the module renders exactly the record's input; for the v5 corpus that JSON is what
 * `toThermalDocument` writes for the editor's document, which `npm run check:v5-corpus` checks byte for byte at the
 * pin. The plan must have the record's length and SHA-256, or the record's error text.
 *
 * This is the half of PR #72's test of the same name that needs neither the call that rendered and planned in one go
 * nor #72's batch splitting (`batch-jobs.ts`). When this branch is rebased onto #72, #72's file takes this one's place,
 * with its comparison against the old call dropped and its module split into these two.
 *
 * The fixtures are read from the printer SDK checkout the linked package is built from, so they always belong to the
 * build under test (in CI, the checkout at `.github/printer-sdk-ref`).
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
/** `pkg/node/mb_printer_wasm.cjs` of `crates/mb-printer-wasm`, four levels below the printer SDK checkout. */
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

const studio = studioNode as unknown as StudioSdkWasm;
const printerModule = printerNode as unknown as PrinterSdkWasm;
/** What the modules were asked and gave through the adapter, for one call. */
interface Seen {
  rendered: string[];
  pages: SdkMonoPage[];
  plans: { model: string; pages: SdkMonoPage[]; options: string; text?: string }[];
}
let seen: Seen;
/**
 * The Node modules, with the stand-in documents replaced by the record documents they name (a stand-in's title is the
 * record document's name, which `toThermalDocument` writes as `name`) and every `renderMonoPage` and `plan` call
 * recorded.
 */
const sdk: BrowserSdk = createPrinterSdk(
  {
    ...studio,
    renderMonoPage(input) {
      const id = (JSON.parse(input) as { name: string }).name;
      seen.rendered.push(id);
      const page = studio.renderMonoPage(documentJson(id));
      seen.pages.push(page);
      return page;
    },
  },
  {
    ...printerModule,
    plan(model, pages, options) {
      const call: Seen['plans'][number] = { model, pages, options };
      seen.plans.push(call);
      call.text = printerModule.plan(model, pages, options);
      return call.text;
    },
  },
);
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

  it.each(records)('$name gives the plan the E2-02 record holds', async (record) => {
    const after = await newPath(record);
    // The adapter renders each document, in order, and plans their pages in one call with the record's options.
    expect(after.seen.rendered).toEqual(record.documents.slice(0, after.seen.rendered.length));
    if (after.seen.plans.length) {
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
      expect(after.error).toBe(record.plan.error);
    } else {
      expect(after.error).toBeUndefined();
      const text = after.seen.plans[0].text!;
      expect(outcome(text)).toEqual(record.plan);
      const parsed = JSON.parse(text) as { protocol: string; source_commit?: string; actions: SdkPlanAction[] };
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
});
