// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import * as printerNode from '@makersbrain/printer-sdk/node';
import * as studioNode from '@makersbrain/studio-sdk/node';
import { afterAll, describe, expect, it } from 'vitest';
import {
  crashedError,
  isEngineError,
  type EngineError,
  type ValidateOptions,
  type ValidationResult,
} from '../src/engine/engine.js';
import { MAX_DOCUMENT_BYTES } from '../src/engine/document-methods.js';
import { cancelledError, unknownError } from '../src/engine/host.js';
import {
  createPrinterMethods,
  createStudioMethods,
  parseBuildInfo,
  type PrinterSdkWasm,
  type StudioSdkWasm,
} from '../src/engine/printer-sdk-adapter.js';
import { createWorkerSdk, serveEngine, type EngineModules } from '../src/engine/worker-sdk.js';

/**
 * Story E2-40: `Engine.validate` for v6, over `mb_studio_render::model::validate` with both containers (E1-05), in the
 * Studio module (`validate`) and on the worker host (`validateV6` of the worker SDK, typed as `Engine.validate`).
 *
 * The cases are mb-studio-sdk's `fixtures/engine-errors.json`, read from the checkout the linked package is built from
 * (in CI, the checkout at `.github/studio-sdk-ref`): `validationCases` gives every v6 fixture of E1-05 with the result
 * `validate` returns, `{ valid: true }` (and the document) or the `EngineError`s of the codes it refuses it with. A
 * refused document is a result; the call rejects only with an `EngineError`.
 */

/** A request's argument as the fixture writes it: a JSON value, or one of its forms. */
type Form = Record<string, unknown>;
interface ValidationCase {
  name: string;
  args: [document: Form, options: { $json: ValidateOptions }];
  result: { valid: boolean; errors?: EngineError[] };
}
interface ErrorCase {
  name: string;
  export: string;
  args: unknown[];
  error: EngineError;
}

const MARKERS = /e2-36-marker|USERDATA-7f3a|7f3a/;
const require = createRequire(import.meta.url);
/** The checkout the Studio SDK package is linked from: its Node bindings are `crates/<crate>/pkg/node/<lib>.cjs`. */
const studioSdkRoot = join(dirname(realpathSync(require.resolve('@makersbrain/studio-sdk/node'))), '../../../..');
const fixture = JSON.parse(readFileSync(join(studioSdkRoot, 'fixtures/engine-errors.json'), 'utf8')) as {
  cases: ErrorCase[];
  validationCases: ValidationCase[];
};
const studio = studioNode as unknown as StudioSdkWasm;

/** The bytes of a case's document: a v6 fixture as a flat file or as a package's `document.json`, or inline bytes. */
function documentBytes(form: Form): Uint8Array {
  if (typeof form.$file === 'string') return new Uint8Array(readFileSync(join(studioSdkRoot, form.$file)));
  if (typeof form.$packaged === 'string') {
    const document = JSON.parse(readFileSync(join(studioSdkRoot, form.$packaged), 'utf8')) as {
      resources?: Record<string, unknown>[];
    };
    for (const resource of document.resources ?? []) delete resource.dataBase64;
    return new TextEncoder().encode(JSON.stringify(document));
  }
  if (typeof form.$utf8 === 'string') return new TextEncoder().encode(form.$utf8);
  if (typeof form.$zeros === 'number') return new Uint8Array(form.$zeros);
  throw new Error(`not a document form: ${JSON.stringify(form)}`);
}

/** The result without the document, as the case records it, after checking it. */
function recorded(name: string, result: ValidationResult): ValidationCase['result'] {
  if (result.valid) {
    expect(result.document, name).toMatchObject({ format: 'makersbrain.studio', version: 6 });
    return { valid: true };
  }
  for (const error of result.errors) expect(isEngineError(error), `${name}: ${JSON.stringify(error)}`).toBe(true);
  expect(JSON.stringify(result.errors), name).not.toMatch(MARKERS);
  return { valid: false, errors: result.errors };
}

describe('Engine.validate in the Studio module (E2-40)', () => {
  it('has a validation case for every v6 fixture, the valid and invalid ones as a flat file and as a package', () => {
    const named = new Set(fixture.validationCases.flatMap(({ args: [document] }) => document.$file ?? []));
    const packaged = new Set(fixture.validationCases.flatMap(({ args: [document] }) => document.$packaged ?? []));
    for (const kind of ['valid', 'marked', 'invalid', 'invalid-semantic'])
      for (const file of readdirSync(join(studioSdkRoot, 'fixtures/v6', kind))) {
        const path = `fixtures/v6/${kind}/${file}`;
        expect(named.has(path), path).toBe(true);
        expect(packaged.has(path), `${path} as a package`).toBe(kind !== 'invalid-semantic');
      }
    const containers = new Set(fixture.validationCases.map(({ args: [, options] }) => options.$json.container));
    expect([...containers].sort()).toEqual(['flat', 'package']);
  });

  it('accepts every valid v6 fixture and refuses every invalid one with its codes, in the Node build', () => {
    for (const test of fixture.validationCases) {
      const [document, options] = test.args;
      const result = JSON.parse(studio.validate(documentBytes(document), JSON.stringify(options.$json)));
      expect(recorded(test.name, result as ValidationResult), test.name).toEqual(test.result);
      const path = String(document.$file ?? document.$packaged ?? '');
      expect(result.valid, test.name).toBe(/^fixtures\/v6\/(valid|marked)\//.test(path));
    }
  });

  it('gives the same results through the adapter in one host', async () => {
    const methods = createStudioMethods(studio);
    for (const test of fixture.validationCases) {
      const [document, options] = test.args;
      expect(recorded(test.name, await methods.validateV6(documentBytes(document), options.$json)), test.name).toEqual(
        test.result,
      );
    }
  });
});

describe('Engine.validate through the engine worker (E2-40)', () => {
  /** The page and worker over a channel; `posted` gets the byte length of each buffer the page posts. */
  const connect = (load: () => EngineModules, posted?: number[]) => {
    const { port1, port2 } = new MessageChannel();
    if (posted) {
      const post = port1.postMessage.bind(port1) as (message: unknown, transfer?: Transferable[]) => void;
      const buffers = (value: unknown, depth = 0): void => {
        if (ArrayBuffer.isView(value)) posted.push(value.buffer.byteLength);
        else if (value instanceof ArrayBuffer) posted.push(value.byteLength);
        else if (typeof value === 'object' && value !== null && depth < 8)
          for (const item of Object.values(value)) buffers(item, depth + 1);
      };
      port1.postMessage = ((message: unknown, transfer?: Transferable[]) => {
        buffers(message);
        post(message, transfer);
      }) as typeof port1.postMessage;
    }
    const dispatcher = serveEngine(load, port2);
    const sdk = createWorkerSdk(port1, {
      ...createPrinterMethods(printerNode as unknown as PrinterSdkWasm),
      buildInfo: parseBuildInfo(studio.buildInfo()),
    });
    const close = () => {
      dispatcher.close();
      port1.close();
      port2.close();
    };
    return { sdk, close };
  };
  const { sdk, close } = connect(() => ({ studio }));
  afterAll(close);
  const failure = (pending: Promise<unknown>) =>
    pending.then(
      () => {
        throw new Error('The call succeeded.');
      },
      (error: unknown) => error,
    );

  it('returns every validation case, the document of an accepted one as the module writes it', async () => {
    for (const test of fixture.validationCases) {
      const [document, options] = test.args;
      const bytes = documentBytes(document);
      const result = await sdk.validateV6(bytes, options.$json);
      expect(recorded(test.name, result), test.name).toEqual(test.result);
      if (result.valid)
        expect(result.document, test.name).toEqual(
          JSON.parse(studio.validate(bytes, JSON.stringify(options.$json))).document,
        );
    }
  });

  it('rejects options the module refuses with its EngineError, as it is', async () => {
    const bytes = new TextEncoder().encode('{"title": "e2-36-marker"}');
    const cases: [ValidateOptions, string][] = [
      [{ container: 'e2-36-marker' } as unknown as ValidateOptions, 'request.invalid_json'],
      [{ container: 'e2-36-marker'.repeat(1_398_102) } as unknown as ValidateOptions, 'request.too_large'],
    ];
    for (const [options, code] of cases) {
      const error = await failure(sdk.validateV6(bytes, options));
      expect(isEngineError(error), code).toBe(true);
      expect(error, code).toEqual(fixture.cases.find((test) => test.error.code === code)!.error);
      expect(JSON.stringify(error)).not.toMatch(MARKERS);
    }
    // The module's own cases of the export, which tests/engine-errors.test.ts also runs.
    expect(fixture.cases.filter((test) => test.export === 'validate').map((test) => test.error.code)).toEqual([
      'request.too_large',
      'request.invalid_json',
      'request.invalid_json',
      'request.invalid_json',
    ]);
  });

  it('rejects a cancelled call with engine.cancelled, in the worker and in one host', async () => {
    const controller = new AbortController();
    controller.abort();
    const bytes = new TextEncoder().encode('{}');
    expect(await failure(sdk.validateV6(bytes, { container: 'flat' }, { signal: controller.signal }))).toEqual(
      cancelledError(),
    );
    const methods = createStudioMethods(studio);
    expect(await failure(methods.validateV6(bytes, { container: 'flat' }, { signal: controller.signal }))).toEqual(
      cancelledError(),
    );
  });

  it('rejects with engine.crashed when the module traps in the worker, and rethrows the trap in one host', async () => {
    const trap = new WebAssembly.RuntimeError('unreachable');
    const trapping = {
      ...studio,
      validate: () => {
        throw trap;
      },
    };
    const worker = connect(() => ({ studio: trapping }));
    try {
      const error = await failure(worker.sdk.validateV6(new Uint8Array(2), { container: 'package' }));
      expect(error).toEqual(crashedError());
    } finally {
      worker.close();
    }
    expect(await failure(createStudioMethods(trapping).validateV6(new Uint8Array(2), { container: 'package' }))).toBe(
      trap,
    );
  });

  it('rejects anything else the module throws with engine.unknown, without its text, in the worker and in one host', async () => {
    for (const thrown of [new Error('e2-36-marker'), 'e2-36-marker']) {
      const throwing = {
        ...studio,
        validate: () => {
          throw thrown;
        },
      };
      const worker = connect(() => ({ studio: throwing }));
      const errors: unknown[] = [];
      try {
        errors.push(await failure(worker.sdk.validateV6(new Uint8Array(2), { container: 'flat' })));
      } finally {
        worker.close();
      }
      errors.push(await failure(createStudioMethods(throwing).validateV6(new Uint8Array(2), { container: 'flat' })));
      for (const error of errors) {
        expect(error, String(thrown)).toEqual(unknownError());
        expect(error).not.toBeInstanceOf(Error);
        expect([JSON.stringify(error), String(error)].join(' ')).not.toMatch(MARKERS);
      }
    }
  });

  it('gives the module at most 16 MiB and one byte of a longer document, refused alike, and posts no more', async () => {
    const bytes = new Uint8Array(MAX_DOCUMENT_BYTES + 4096).fill(0x20);
    const expected = JSON.parse(studio.validate(bytes, '{"container":"flat"}')) as ValidationResult;
    expect(expected.valid).toBe(false);
    expect(!expected.valid && expected.errors.map((error) => error.code)).toEqual(['document.too_large']);
    const received: number[] = [];
    const recording = {
      ...studio,
      validate: (json: Uint8Array, options: string) => {
        received.push(json.byteLength);
        return studio.validate(json, options);
      },
    };
    expect(await createStudioMethods(recording).validateV6(bytes, { container: 'flat' })).toEqual(expected);
    const posted: number[] = [];
    const worker = connect(() => ({ studio: recording }), posted);
    try {
      expect(await worker.sdk.validateV6(bytes, { container: 'flat' })).toEqual(expected);
    } finally {
      worker.close();
    }
    expect(received).toEqual([MAX_DOCUMENT_BYTES + 1, MAX_DOCUMENT_BYTES + 1]);
    expect(posted.length).toBeGreaterThan(0);
    expect(Math.max(...posted)).toBe(MAX_DOCUMENT_BYTES + 1);
    // A document at the limit reaches the module whole.
    received.length = 0;
    await createStudioMethods(recording).validateV6(bytes.subarray(0, MAX_DOCUMENT_BYTES), { container: 'flat' });
    expect(received).toEqual([MAX_DOCUMENT_BYTES]);
  });
});
