// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import * as pdfNode from '@makersbrain/studio-sdk/pdf/node';
import { afterAll, describe, expect, it } from 'vitest';
import { crashedError, isEngineError, type EngineError } from '../src/engine/engine.js';
import { cancelledError, unknownError } from '../src/engine/host.js';
import { DocumentMaterializationError, structuredMaterializationError } from '../src/engine/materialization.js';
import {
  createPrinterMethods,
  parseBuildInfo,
  type PdfSdkWasm,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { resourceMissingError } from '../src/engine/resource-store.js';
import type { SheetDiagnostic } from '../src/engine/sdk-types.js';
import { STUDIO_ERROR_CODES, StudioSdkError, studioError, withStudioErrors } from '../src/engine/studio-errors.js';
import { createWorkerSdk, serveEngine } from '../src/engine/worker-sdk.js';
import { defaultDocument, type LabelDocument } from '../src/model/model.js';

/**
 * Story E2-36: every export of the Studio module rejects with the safe wire error of the architecture review plan,
 * section 8.2, and the editor shows each code's fixed message where it showed the Rust error's text (question 9).
 *
 * The cases are mb-studio-sdk's `fixtures/engine-errors.json`, read from the checkout the linked package is built from
 * (in CI, the checkout at `.github/studio-sdk-ref`): each code with its message, and per case a request to an export,
 * with the marker `e2-36-marker` wherever a value of the request could reach a message, and the wire error it gets.
 * Each runs through the Node build, through the adapter, and some through the engine worker as the app runs it. The
 * cases of `normalizePdf` and `extractLaPostePdf` run in the PDF module (story E2-38), which throws the same errors.
 */

interface ErrorCase {
  name: string;
  export: string;
  args: unknown[];
  error: EngineError;
  /** A test-build feature the case needs (`small-store`, story E2-47): the shipped build skips it. */
  feature?: string;
}
interface ErrorFixture {
  codes: { code: string; message: string }[];
  /** The codes no export returns, which the hosts add. */
  hostCodes: { code: string; message: string }[];
  cases: ErrorCase[];
}

const MARKER = 'e2-36-marker';
const require = createRequire(import.meta.url);
/** The checkout the Studio SDK package is linked from: its Node bindings are `crates/<crate>/pkg/node/<lib>.cjs`. */
const studioSdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
const fixture = JSON.parse(readFileSync(join(studioSdkRoot, 'fixtures/engine-errors.json'), 'utf8')) as ErrorFixture;
const messages = new Map(fixture.codes.map(({ code, message }) => [code, message]));
/**
 * The cases the shipped build runs. A case that needs a test-build feature (`resource.store_full` needs `small-store`,
 * whose store holds 1 KiB) runs in the SDK's own tests; its code still counts as covered.
 */
const shipped = fixture.cases.filter((test) => test.feature === undefined);

const studio = studioNode as unknown as StudioSdkWasm & Record<string, (...args: unknown[]) => unknown>;
const pdf = pdfNode as unknown as PdfSdkWasm & Record<string, (...args: unknown[]) => unknown>;
/** The exports of the PDF module (story E2-38); every other export of the fixture is the Studio module's. */
const PDF_EXPORTS: readonly string[] = ['normalizePdf', 'extractLaPostePdf'];
/** The module that exports a case's function. */
const moduleOf = (test: ErrorCase) => (PDF_EXPORTS.includes(test.export) ? pdf : studio);
const isPlain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;

/** A case's arguments, with the fixture's forms read as the fixture's description gives them. */
function readForms(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(readForms);
  if (!isPlain(value)) return value;
  if ('$string' in value) return String(value.$string).repeat(Number(value.$times));
  if ('$repeat' in value) return Array.from({ length: Number(value.$times) }, () => readForms(value.$repeat));
  if ('$json' in value) return JSON.stringify(readForms(value.$json));
  if ('$bytes' in value) return Uint8Array.from(Buffer.from(String(value.$bytes), 'hex'));
  if ('$zeros' in value) return new Uint8Array(Number(value.$zeros));
  if ('$utf8' in value) return new TextEncoder().encode(String(value.$utf8));
  if ('$pdf' in value) return studio.renderPdf(JSON.stringify(readForms(value.$pdf)));
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, readForms(item)]));
}

/** What `call` threw; the test fails if it returned. */
function thrown(call: () => unknown): unknown {
  try {
    call();
  } catch (error) {
    return error;
  }
  throw new Error('The call succeeded.');
}

describe('the Studio module rejects with codes and fixed messages (E2-36)', () => {
  it("lists every code of the pinned Studio SDK's fixture, in its order", () => {
    expect(fixture.codes.map(({ code }) => code)).toEqual([...STUDIO_ERROR_CODES]);
    for (const { code, message } of fixture.codes) {
      expect(isEngineError({ version: 1, code, message }), code).toBe(true);
      expect(message, code).not.toContain(MARKER);
    }
  });

  it("gives the host codes the fixture's messages: host.ts and engine.ts", () => {
    const made = [cancelledError(), unknownError(), crashedError()];
    expect(made.map(({ code, message }) => ({ code, message }))).toEqual(fixture.hostCodes);
    for (const error of made) expect(isEngineError(error), error.code).toBe(true);
    for (const { code } of fixture.hostCodes) expect(STUDIO_ERROR_CODES as readonly string[], code).not.toContain(code);
  });

  it("gives the worker's resource.missing the module's code and message (E2-35)", () => {
    const error = resourceMissingError(['resources', 0, 'data']);
    expect(isEngineError(error)).toBe(true);
    expect(error).toEqual({
      version: 1,
      code: 'resource.missing',
      message: messages.get('resource.missing'),
      details: { field: '/resources/0/data' },
    });
  });

  it('rejects every case with an EngineError of the fixture, which holds no value of the request', () => {
    const codes = new Set(fixture.cases.filter((test) => test.feature !== undefined).map((test) => test.error.code));
    for (const test of shipped) {
      const error = thrown(() => moduleOf(test)[test.export](...(readForms(test.args) as unknown[])));
      expect(isEngineError(error), test.name).toBe(true);
      expect(error, test.name).toEqual(test.error);
      const { code, message } = error as EngineError;
      expect(message, test.name).toBe(messages.get(code));
      expect(JSON.stringify(error), test.name).not.toContain(MARKER);
      codes.add(code);
    }
    expect([...codes].sort()).toEqual([...STUDIO_ERROR_CODES].sort());
  });

  it("throws each from the adapter as a StudioSdkError that reads as the code's message", () => {
    const adapted = { studio: withStudioErrors(studio), pdf: withStudioErrors(pdf) };
    for (const test of shipped) {
      const module = moduleOf(test) === pdf ? adapted.pdf : adapted.studio;
      const error = thrown(() => module[test.export](...(readForms(test.args) as unknown[])));
      expect(error, test.name).toBeInstanceOf(StudioSdkError);
      const studioError = error as StudioSdkError;
      // What the call sites show: `error instanceof Error ? error.message : String(error)`, and `String(error)`.
      expect(studioError.message, test.name).toBe(test.error.message);
      expect(String(studioError), test.name).toBe(test.error.message);
      expect(studioError.code, test.name).toBe(test.error.code);
      expect(studioError.toEngineError(), test.name).toEqual(test.error);
    }
  });

  it('keeps the messages the editor had for the codes of a materialization', () => {
    const materializations = fixture.cases.filter((test) => /^(materializeRecord|\w+ZoneBatch)$/.test(test.export));
    expect(materializations.length).toBeGreaterThan(0);
    const editorMessages: Record<string, string> = {
      'request.invalid_json': 'The materialization request is invalid.',
      'materialize.invalid_document': 'The label document is invalid.',
      'materialize.template': 'A template expression could not be evaluated.',
      'materialize.limit_exceeded': 'The materialized output exceeds the safe processing limits.',
      'batch.no_zones': 'Batch layout requires at least one zone.',
      'batch.duplicate_zone': 'A batch zone was selected more than once.',
      'batch.unknown_zone': 'A selected batch zone no longer exists.',
    };
    for (const test of materializations) {
      const error = structuredMaterializationError(studioError(test.error));
      expect(error, test.name).toBeInstanceOf(DocumentMaterializationError);
      // A code the editor had no message for keeps the general one, as before.
      const code = test.error.code in editorMessages ? test.error.code : 'materialize.unknown';
      expect(error.code, test.name).toBe(code);
      expect(error.message, test.name).toBe(editorMessages[code] ?? 'Document materialization failed.');
    }
  });

  it("leaves the host's own errors and values that are not wire errors as they are", () => {
    const cancelled = { version: 1, code: 'engine.cancelled', message: 'The call was cancelled.' };
    expect(studioError(cancelled)).toBe(cancelled);
    const trap = new WebAssembly.RuntimeError('unreachable');
    expect(studioError(trap)).toBe(trap);
    expect(studioError('text')).toBe('text');
    expect(studioError({ version: 1, code: 'pdf.invalid', message: 'x', extra: true })).not.toBeInstanceOf(
      StudioSdkError,
    );
  });
});

describe('through the engine worker (E2-36)', () => {
  const events: SheetDiagnostic[] = [];
  const { port1, port2 } = new MessageChannel();
  const dispatcher = serveEngine(async () => ({ studio, loadPdf: async () => pdf }), port2);
  const sdk = createWorkerSdk(
    port1,
    {
      ...createPrinterMethods(printerNode as unknown as PrinterSdkWasm),
      buildInfo: parseBuildInfo(studio.buildInfo()),
    },
    { diagnostics: (event) => events.push(event) },
  );
  afterAll(() => {
    dispatcher.close();
    port1.close();
    port2.close();
  });
  const failure = (pending: Promise<unknown>) =>
    pending.then(
      () => {
        throw new Error('The call succeeded.');
      },
      (error: unknown) => error,
    );
  const expectStudioError = (error: unknown, code: string) => {
    expect(error).toBeInstanceOf(StudioSdkError);
    expect(error).toMatchObject({ code, message: messages.get(code) });
    expect(String(error)).toBe(messages.get(code));
    expect(JSON.stringify((error as StudioSdkError).toEngineError())).not.toContain(MARKER);
  };

  it("shows the code's message of a PDF import and a La Poste inspection", async () => {
    const notPdf = new TextEncoder().encode(`${MARKER} is not a PDF`);
    expectStudioError(await failure(sdk.importFirstPdfPage(notPdf, 203)), 'pdf.invalid');
    expectStudioError(await failure(sdk.inspectLaPoste(notPdf, 'L24A')), 'pdf.invalid');
    const pdf = await sdk.exportPdf([defaultDocument()]);
    expectStudioError(await failure(sdk.inspectLaPoste(pdf, MARKER as never)), 'laposte.unknown_format');
  });

  it('shows the code of a failed sheet export, with its message, and passes the code to diagnostics', async () => {
    const layout = {
      kind: 'explicit' as const,
      id: MARKER,
      paperWidthUm: 210_000,
      paperHeightUm: 297_000,
      slots: [{ xUm: 0, yUm: 0, widthUm: 50_000, heightUm: 30_000 }],
    };
    const error = await failure(sdk.exportSheetPdf([], layout, { firstSlot: 0, dpi: 0 }));
    expectStudioError(error, 'sheet.invalid_dpi');
    expect(events).toContainEqual(
      expect.objectContaining({ operation: 'export', outcome: 'failed', errorCode: 'sheet.invalid_dpi' }),
    );
  });

  it("throws a materialization's error with the editor's own message", async () => {
    const document: LabelDocument = defaultDocument();
    document.elements = [
      {
        id: 'text',
        name: 'text',
        visible: true,
        locked: false,
        zIndex: 0,
        transform: { x: 2, y: 2, width: 20, height: 8, rotation: 0 },
        type: 'text',
        text: `{{${MARKER}|${MARKER}}}`,
        fontFamily: 'sans-serif',
        fontSize: 3,
        fontWeight: 400,
        horizontalAlign: 'left',
        verticalAlign: 'top',
        overflow: 'clip',
      },
    ];
    const error = await failure(sdk.materializeRecord(document, { [MARKER]: MARKER }));
    expect(error).toBeInstanceOf(DocumentMaterializationError);
    expect(error).toMatchObject({
      code: 'materialize.template',
      message: 'A template expression could not be evaluated.',
    });
  });
});
