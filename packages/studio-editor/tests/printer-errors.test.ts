// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as printerNode from '@makersbrain/printer-sdk/node';
import { describe, expect, it } from 'vitest';
import { isEngineError, type EngineError } from '../src/engine/engine.js';
import { printerModuleError } from '../src/engine/printer-calls.js';
import { PRINTER_ERROR_CODES, PrinterModuleError } from '../src/engine/printer-error.js';
import { createPrinterMethods, type PrinterSdkWasm } from '../src/engine/printer-sdk-adapter.js';
import { sdkPlanExecutor, type SdkExecutePlan } from '../src/engine/sdk-executor.js';
import type { PrinterDefinition, ProtocolExecutionTransport, SdkPlanAction } from '../src/engine/sdk-types.js';

/**
 * Story E2-37: the printer module refuses a call with the wire error of the architecture review plan (8.2), whose code
 * is one of the printer SDK's `fixtures/printer-errors.json`, and the adapter throws it again as a
 * `PrinterModuleError` with the code's fixed English message, which the editor shows where it showed the module's
 * text (question 9). The fixture is read from the printer SDK checkout the linked package is built from (in CI, the
 * checkout at `.github/printer-sdk-ref`), so it belongs to the build under test. Each case is a request to an export
 * that fails; its arguments are JSON, with the forms the fixture's description names for bytes, long strings,
 * repeated values and a transport.
 */

interface ErrorCase {
  name: string;
  export: string;
  args: unknown[];
  text: string;
  error: EngineError;
}
const require = createRequire(import.meta.url);
const printerSdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/printer-sdk/node'))), '../../../..');
const fixture = JSON.parse(readFileSync(join(printerSdkRoot, 'fixtures/printer-errors.json'), 'utf8')) as {
  codes: { code: string; message: string }[];
  cases: ErrorCase[];
  accepted: { name: string; export: string; args: unknown[]; sameAs: unknown[] }[];
};
const messages = new Map(fixture.codes.map(({ code, message }) => [code, message]));
/** A transport that records every write; its `payloadLimit` getter throws when the limit is `"$throws"`. */
type RecordingTransport = ProtocolExecutionTransport & { writes: number[][] };
const transport = (limit: number | '$throws'): RecordingTransport => {
  const writes: number[][] = [];
  return {
    writes,
    get payloadLimit(): number {
      if (limit === '$throws') throw new Error('e2-37-marker');
      return limit;
    },
    subscribeNotifications: async () => false,
    write: async (bytes) => void writes.push(Array.from(bytes)),
    waitForResponse: async () => ({ kind: 'timeout' }),
  };
};
/** A case's arguments as the export takes them. */
function decode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decode);
  if (value === null || typeof value !== 'object') return value;
  const form = value as Record<string, unknown>;
  if ('$bytes' in form) return Uint8Array.from(Buffer.from(form.$bytes as string, 'hex'));
  if ('$zeros' in form) return new Uint8Array(form.$zeros as number);
  if ('$string' in form) return (form.$string as string).repeat(form.$times as number);
  if ('$repeat' in form) return Array<unknown>(form.$times as number).fill(decode(form.$repeat));
  if ('$transport' in form) return transport((form.$transport as { payloadLimit: number | '$throws' }).payloadLimit);
  return Object.fromEntries(Object.entries(form).map(([key, item]) => [key, decode(item)]));
}
const exports = printerNode as unknown as Record<string, (...args: unknown[]) => unknown>;
/** What the export of a case rejects with. */
async function rejection(test: ErrorCase): Promise<unknown> {
  try {
    await exports[test.export](...(decode(test.args) as unknown[]));
  } catch (error) {
    return error;
  }
  throw new Error(`The case ${test.name} did not fail.`);
}
const printers = printerNode as unknown as PrinterSdkWasm;
const printer = (id: string): PrinterDefinition => ({
  id,
  displayName: id,
  dpi: 203,
  protocols: [],
  media: { minWidth: 0, maxWidth: 0, minHeight: 0, maxHeight: 0 },
});

describe('the errors of the printer module (E2-37)', () => {
  it('knows every code of the pinned module, and reads a case of each, with its fixed English message', () => {
    expect(fixture.codes.map(({ code }) => code)).toEqual([...PRINTER_ERROR_CODES]);
    expect(new Set(fixture.cases.map((test) => test.error.code))).toEqual(new Set(PRINTER_ERROR_CODES));
  });

  it.each(fixture.accepted)('$name: both requests resolve alike and write the same bytes', async (test) => {
    const [args, sameAs] = [decode(test.args), decode(test.sameAs)] as [unknown[], unknown[]];
    const [result, expected] = [await exports[test.export](...args), await exports[test.export](...sameAs)];
    expect(result).toMatchObject({ status: 'completed' });
    expect(result).toEqual(expected);
    const [written, reference] = [args[1], sameAs[1]] as [RecordingTransport, RecordingTransport];
    expect(written.writes.length).toBeGreaterThan(0);
    expect(written.writes).toEqual(reference.writes);
  });

  it.each(fixture.cases)('$name rejects with its wire error', async (test) => {
    const error = await rejection(test);
    expect(isEngineError(error)).toBe(true);
    expect(Object.getPrototypeOf(error)).toBe(Object.prototype);
    expect(error).toEqual(test.error);
    expect((error as EngineError).message).toBe(messages.get(test.error.code));
    expect(JSON.stringify(error)).not.toContain('e2-37-marker');
  });

  it.each(fixture.cases.filter((test) => ['plan', 'statusPlan', 'mediaPresets', 'parseStatus'].includes(test.export)))(
    '$name rejects through the adapter with a PrinterModuleError of its code',
    async (test) => {
      const methods = createPrinterMethods(printers);
      const [model, ...rest] = decode(test.args) as [string, ...unknown[]];
      const call = {
        plan: () => {
          const [pages, options] = rest as [Parameters<PrinterSdkWasm['plan']>[1], string];
          // The adapter writes the options from the print options, so the case's options JSON goes to the module.
          return createPrinterMethods({
            ...printers,
            plan: (id, given) => printers.plan(id, given, options),
          }).planPages(printer(model), pages, { copies: 1 }, false);
        },
        statusPlan: () => methods.statusPlan!(printer(model)),
        mediaPresets: () => methods.mediaPresets!(printer(model)),
        parseStatus: () => methods.parseStatus!(printer(model), rest[0] as Uint8Array[]),
      }[test.export as 'plan' | 'statusPlan' | 'mediaPresets' | 'parseStatus'];
      const error = await call().then(
        () => undefined,
        (thrown: unknown) => thrown,
      );
      expect(error).toBeInstanceOf(PrinterModuleError);
      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({ name: 'PrinterModuleError', code: test.error.code, message: test.error.message });
      expect((error as PrinterModuleError).details).toEqual(test.error.details);
      expect((error as PrinterModuleError).wire).toEqual(test.error);
      expect(String(error)).toBe(`PrinterModuleError: ${messages.get(test.error.code)}`);
    },
  );

  it('rejects an executed plan through the adapter with a PrinterModuleError of its code', async () => {
    const test = fixture.cases.find((item) => item.error.code === 'execute.invalid_transport')!;
    const execute = sdkPlanExecutor(printerNode.executePlan as unknown as SdkExecutePlan);
    const [planJson, given] = decode(test.args) as [string, ProtocolExecutionTransport];
    const plan = JSON.parse(planJson) as { protocol: string; source_commit: string; actions: SdkPlanAction[] };
    const error = await execute(
      {
        protocol: plan.protocol,
        actions: [],
        totalBytes: 0,
        sdkSourceCommit: plan.source_commit,
        sdkActions: plan.actions,
      },
      given,
    ).then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(PrinterModuleError);
    expect(error).toMatchObject({ code: 'execute.invalid_transport', message: test.error.message });
  });

  it('throws anything else on as it was', () => {
    const thrown = new TypeError('not a function');
    expect(printerModuleError(thrown)).toBe(thrown);
    expect(printerModuleError('unknown printer')).toBe('unknown printer');
    expect(printerModuleError({ version: 1, code: 'Not A Code', message: 'm' })).toEqual({
      version: 1,
      code: 'Not A Code',
      message: 'm',
    });
  });
});
