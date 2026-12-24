// SPDX-License-Identifier: AGPL-3.0-or-later
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it, vi } from 'vitest';
import corpus from '../../../../mb-studio-sdk/fixtures/template/corpus.json';
import type { EvaluationContext } from '../src/core/template/context.js';
import { evaluateTemplate } from '../src/core/template/evaluate.js';
import { isEngineError } from '../src/engine/engine.js';
import { createInlineHost, evaluationContextJson, type InlineResource } from '../src/engine/inline-host.js';
import type { StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';

/**
 * The inline host's `evaluate` (story E2-39) on the Studio module's Node build, which the PWA's workspace dependency
 * gives (tests/studio-sdk-wasm-types.ts), against the TypeScript evaluator the editor keeps until E3.
 *
 * The file runs in a time zone west of UTC, so that a `now` late in the evening is on another day there than in UTC:
 * `now` must become its UTC date, as the TypeScript evaluator reads it, never its local one. Node reads `TZ` again
 * when it is set, and nothing here has made a date before.
 */
process.env.TZ = 'America/New_York';

const host = createInlineHost(studioNode as unknown as StudioSdkWasm);

/**
 * The code of the Studio module's error for each failure of the TypeScript evaluator, by its message up to the first
 * colon: the module throws the wire error of story E2-36, whose fixed message is not the TypeScript evaluator's.
 */
const TEMPLATE_CODES: Record<string, string> = {
  'unclosed expression': 'template.unclosed',
  'unknown field': 'template.unknown_field',
  'unknown transform': 'template.unknown_transform',
  'template limit exceeded': 'template.too_large',
  'invalid numeric/date value': 'template.invalid_value',
};

/** What `run` gives: its result, or what it throws. */
function outcome(run: () => string): { value: string } | { error: unknown } {
  try {
    return { value: run() };
  } catch (error) {
    return { error };
  }
}

/**
 * Both evaluators on one template and context: the same result, or failures alike, the inline host's an
 * `EngineError` with the code of the TypeScript evaluator's message. Returns the TypeScript evaluator's outcome, its
 * failure as its message.
 */
function expectSameOutcome(source: string, context: EvaluationContext): { value: string } | { error: string } {
  const engine = outcome(() => host.evaluate(source, context));
  const typescript = outcome(() => evaluateTemplate(source, context));
  if ('value' in typescript) {
    expect(engine).toEqual(typescript);
    return typescript;
  }
  expect(typescript.error).toBeInstanceOf(Error);
  const message = (typescript.error as Error).message;
  expect(engine).toHaveProperty('error');
  const thrown = (engine as { error: unknown }).error;
  expect(isEngineError(thrown)).toBe(true);
  expect(thrown).toMatchObject({ code: TEMPLATE_CODES[message.split(':')[0]] });
  return { error: message };
}

/** A stand-in for the module whose functions defer to the real one. */
const module = () => ({
  buildInfo: vi.fn(() => studioNode.buildInfo()),
  evaluate: vi.fn((source: string, contextJson: string) => studioNode.evaluate(source, contextJson)),
  retainResources: vi.fn((keepJson: string) => studioNode.retainResources(keepJson)),
});

describe('the inline host evaluates templates as the TypeScript evaluator does', () => {
  it.each(corpus.cases)('$name of the SDK corpus', (entry) => {
    const result = expectSameOutcome(entry.template, {
      record: entry.fields as Record<string, string>,
      locale: entry.locale,
      currentDate: entry.date,
    });
    if (entry.error !== undefined) expect(result).toEqual({ error: expect.stringContaining(entry.error) as string });
    else expect(result).toEqual({ value: entry.output });
  });

  it('takes the date from now, its UTC date, where currentDate is absent; currentDate wins over it', () => {
    // 23:30 in New York on the 24th is the 25th in UTC; the local date would be the 24th.
    const now = new Date('2026-12-24T23:30:00-05:00');
    expect(now.getDate()).toBe(24);
    expect(expectSameOutcome('{{@date}}', { record: {}, now })).toEqual({ value: '2026-12-25' });
    expect(expectSameOutcome('{{@date}}', { record: {}, now, currentDate: '2027-01-02' })).toEqual({
      value: '2027-01-02',
    });
    expect(expectSameOutcome('{{@date|date:%d/%m/%Y}}', { record: {} })).toEqual({ value: '01/01/1970' });
  });

  it('leaves an invalid now out, which the TypeScript evaluator reads only for {{@date}}', () => {
    const now = new Date('not a date');
    expect(() => evaluationContextJson({ record: {}, now })).not.toThrow();
    expect(expectSameOutcome('{{a|upper}}', { record: { a: 'b' }, now })).toEqual({ value: 'B' });
    // There the TypeScript evaluator throws a RangeError, and the module gives its default date.
    expect(() => evaluateTemplate('{{@date}}', { record: {}, now })).toThrow(RangeError);
    expect(host.evaluate('{{@date}}', { record: {}, now })).toBe('1970-01-01');
  });

  it('reads the locale, and defaults to en', () => {
    expect(expectSameOutcome('{{n|number:1}}', { record: { n: '1.25' }, locale: 'fr-FR' })).toEqual({ value: '1,3' });
    expect(expectSameOutcome('{{n|number:1}}', { record: { n: '1.25' } })).toEqual({ value: '1.3' });
  });

  it('fails as the TypeScript evaluator does on unclosed expressions, unknown fields and transforms, bad values', () => {
    for (const source of ['{{name', '{{nobody}}', '{{name|eval}}', '{{name|number:2}}', '{{name|date:%Y}}'])
      expect(expectSameOutcome(source, { record: { name: 'Ada' } })).toHaveProperty('error');
  });
});

describe('the context the module takes', () => {
  it('is the record, the locale and currentDate, now becoming currentDate', () => {
    const now = new Date('2026-12-24T10:00:00Z');
    expect(JSON.parse(evaluationContextJson({ record: { a: 'b' }, locale: 'fr', now }))).toEqual({
      record: { a: 'b' },
      locale: 'fr',
      currentDate: '2026-12-24',
    });
    expect(JSON.parse(evaluationContextJson({ record: {}, now, currentDate: '2027-01-01' }))).toEqual({
      record: {},
      currentDate: '2027-01-01',
    });
    expect(JSON.parse(evaluationContextJson({ record: {} }))).toEqual({ record: {} });
  });
});

describe('createInlineHost', () => {
  it("makes its first evaluate calls as it starts, so the worker's warm-up compiles what they run", () => {
    const studio = module();
    const started = createInlineHost(studio);
    expect(studio.buildInfo).toHaveBeenCalledOnce();
    expect(studio.evaluate.mock.calls.length).toBeGreaterThan(0);
    expect(started.buildInfo.commit).toBe(host.buildInfo.commit);
    expect(started.resources.size).toBe(0);
    studio.evaluate.mockClear();
    expect(started.evaluate('{{a}}', { record: { a: 'b' }, locale: 'fr' })).toBe('b');
    expect(studio.evaluate.mock.calls).toEqual([['{{a}}', '{"record":{"a":"b"},"locale":"fr"}']]);
  });

  it('starts only where its first calls give what the TypeScript evaluator gives', () => {
    const studio = module();
    createInlineHost(studio);
    // The host started, so the module gave each call its expected result; the TypeScript evaluator gives the same.
    for (const [source, contextJson] of studio.evaluate.mock.calls) {
      const { record, locale, currentDate } = JSON.parse(contextJson) as EvaluationContext;
      expectSameOutcome(source, { record, locale, currentDate });
    }
  });

  it('throws the Engine error the module throws, and engine.unknown for any other value', () => {
    const studio = module();
    const started = createInlineHost(studio);
    expect(outcome(() => started.evaluate('{{nobody}}', { record: {} }))).toEqual({
      error: expect.objectContaining({ version: 1, code: 'template.unknown_field' }) as unknown,
    });
    studio.evaluate.mockImplementation(() => {
      throw 'unknown field: nobody';
    });
    expect(outcome(() => started.evaluate('{{nobody}}', { record: {} }))).toEqual({
      error: expect.objectContaining({ code: 'engine.unknown' }) as unknown,
    });
  });

  it("retains in the module's store and its own only the hashes listed, and keeps all on a refusal (E2-47)", () => {
    const studio = module();
    const started = createInlineHost(studio);
    const [a, b] = ['a', 'b'].map((digit) => digit.repeat(64));
    const resources = started.resources as Map<string, InlineResource>;
    for (const sha256 of [a, b]) resources.set(sha256, { mediaType: 'font/ttf', bytes: new Uint8Array(1) });
    started.retainResources([a]);
    expect(studio.retainResources.mock.calls).toEqual([[JSON.stringify([a])]]);
    expect([...started.resources.keys()]).toEqual([a]);
    expect(outcome(() => (started.retainResources(['A'.repeat(64)]), ''))).toEqual({
      error: expect.objectContaining({ version: 1, code: 'request.invalid_json' }) as unknown,
    });
    expect([...started.resources.keys()]).toEqual([a]);
    studio.retainResources.mockImplementation(() => {
      throw new WebAssembly.RuntimeError('unreachable');
    });
    expect(() => started.retainResources([])).toThrow(WebAssembly.RuntimeError);
    expect([...started.resources.keys()]).toEqual([a]);
  });

  it('does not start where the module evaluates differently, has no evaluate, or traps', () => {
    const wrong = module();
    wrong.evaluate.mockReturnValue('');
    expect(() => createInlineHost(wrong)).toThrow('The Studio module evaluates templates differently.');
    expect(() => createInlineHost({ buildInfo: () => studioNode.buildInfo() } as StudioSdkWasm)).toThrow(
      'The Studio module has no evaluate: its SDK predates story E2-39.',
    );
    for (const trap of [
      new WebAssembly.RuntimeError('unreachable'),
      new RangeError('Maximum call stack size exceeded'),
    ]) {
      const trapping = module();
      // The expected failure of the warm-up too: a trap is no template error.
      trapping.evaluate.mockImplementation((source: string, contextJson: string) => {
        if (source === '{{nobody}}') throw trap;
        return studioNode.evaluate(source, contextJson);
      });
      expect(() => createInlineHost(trapping)).toThrow(trap);
    }
  });
});
