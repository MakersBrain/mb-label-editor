// SPDX-License-Identifier: AGPL-3.0-or-later
import * as studioNode from '@makersbrain/studio-sdk/node';
import { describe, expect, it, vi } from 'vitest';
import corpus from '../../../../mb-studio-sdk/fixtures/template/corpus.json';
import type { EvaluationContext } from '../src/core/template/context.js';
import { evaluateTemplate } from '../src/core/template/evaluate.js';
import { createInlineHost, evaluationContextJson } from '../src/engine/inline-host.js';
import type { StudioSdkWasm } from '../src/engine/printer-sdk-adapter.js';

/**
 * The inline host's `evaluate` (story E2-39) on the Studio module's Node build, which the PWA's workspace dependency
 * gives (tests/studio-sdk-wasm-types.ts), against the TypeScript evaluator the editor keeps until E3.
 */

const host = createInlineHost(studioNode as unknown as StudioSdkWasm);

/**
 * The code of the Studio module's error for each failure of the TypeScript evaluator, by its message up to the first
 * colon: the module throws the Rust error's text, the TypeScript evaluator's message, until E2-36 gives its errors
 * these codes and fixed messages.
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
 * Both evaluators on one template and context: the same result, or failures alike, the module's with the TypeScript
 * evaluator's message or with the code of that message. Returns the TypeScript evaluator's outcome, its failure as
 * its message.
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
  if (typeof thrown === 'string') expect(thrown).toBe(message);
  else expect(thrown).toMatchObject({ code: TEMPLATE_CODES[message.split(':')[0]] });
  return { error: message };
}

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
    const now = new Date('2026-12-24T23:30:00-05:00');
    expect(expectSameOutcome('{{@date}}', { record: {}, now })).toEqual({ value: '2026-12-25' });
    expect(expectSameOutcome('{{@date}}', { record: {}, now, currentDate: '2027-01-02' })).toEqual({
      value: '2027-01-02',
    });
    expect(expectSameOutcome('{{@date|date:%d/%m/%Y}}', { record: {} })).toEqual({ value: '01/01/1970' });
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
  /** A stand-in for the module whose `evaluate` defers to the real one. */
  const module = () => ({
    buildInfo: vi.fn(() => studioNode.buildInfo()),
    evaluate: vi.fn((source: string, contextJson: string) => studioNode.evaluate(source, contextJson)),
  });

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

  it('does not start where the module evaluates differently, has no evaluate, or traps', () => {
    const wrong = module();
    wrong.evaluate.mockReturnValue('');
    expect(() => createInlineHost(wrong)).toThrow('The Studio module evaluates templates differently.');
    expect(() => createInlineHost({ buildInfo: () => studioNode.buildInfo() } as StudioSdkWasm)).toThrow();
    const trapping = module();
    trapping.evaluate.mockImplementation(() => {
      throw new WebAssembly.RuntimeError('unreachable');
    });
    expect(() => createInlineHost(trapping)).toThrow(WebAssembly.RuntimeError);
  });
});
