// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The inline host (plan 3.3, story E2-34): the page's own instance of the Studio module, for the small synchronous
 * calls of the canvas. The engine worker compiles the module, makes the inline host's calls once and posts the module
 * in `ready`; the page only instantiates it (`startWorkerSdk`), and never compiles it: where `ready` carries no module,
 * the page has no inline host. The host loads the module, because this package depends on neither SDK (E0-16).
 *
 * The inline host evaluates templates (`evaluate`, story E2-39), synchronously, in the module's `evaluate`. The editor
 * keeps the TypeScript evaluator (`core/template/evaluate.ts`) until E3 switches to the engine's and deletes it. Its
 * resource store, keyed by SHA-256, holds the fonts its calls read (`putResource` takes the media type), and so stays
 * empty until `measureText` arrives in E4. `retainResources` (story E2-47) keeps in it, and in the module's own store,
 * only the hashes the editor lists, as the engine worker does in its own.
 */
import type { EvaluationContext } from '../core/template/context.js';
import { isEngineError } from './engine.js';
import { isTrap, unknownError } from './host.js';
import { parseBuildInfo, type SdkBuildInfo, type StudioSdkWasm } from './printer-sdk-adapter.js';

/** A resource the inline host holds: its bytes and media type. */
export interface InlineResource {
  mediaType: string;
  bytes: Uint8Array;
}

export interface InlineHost {
  /** The build of the page's instance of the Studio module. */
  readonly buildInfo: SdkBuildInfo;
  /** The resources the inline host holds, by SHA-256: none in E2. */
  readonly resources: ReadonlyMap<string, InlineResource>;
  /**
   * `Engine.evaluate`: evaluates a `{{field}}` template against a record in the module, synchronously, with the result
   * of the TypeScript evaluator (`evaluateTemplate`). `now` is sent as `currentDate` (`evaluationContextJson`). It
   * throws an `EngineError`: the module's wire error (story E2-36), a `template.*` code where the TypeScript evaluator
   * throws, or `engine.unknown` for any other value; a trap is rethrown as it is, and the instance may not be used
   * again.
   */
  evaluate(source: string, context: EvaluationContext): string;
  /**
   * `Engine.retainResources` in this host (story E2-47): keeps in `resources` and in the module's store only the hashes
   * in `keep`. It throws the module's `EngineError`, `request.invalid_json` for a list that is not one of SHA-256s,
   * and then keeps everything; a trap is rethrown as it is.
   */
  retainResources(keep: readonly string[]): void;
}

/**
 * The first calls the inline host makes, as it starts: in the worker's warm-up (`serveEngine`), they make V8 compile
 * the functions `evaluate` runs before the module is posted, so the page's first call does not stall it (spike S3).
 * Between them they run every transform and a failure, and each must give its result, or the host does not start: the
 * text, or `throws` and the code of the error.
 */
const WARM_UP: readonly { source: string; context: EvaluationContext; result: string }[] = [
  {
    source:
      '{{name|trim|upper|lower|ascii|prefix:"<"|suffix:">"}} {{missing|default:"-"}} {{empty|if-empty:none:some}} ' +
      '{{name|trim|if-eq:Ada:yes:no}} {{amount|number:2}} {{amount|decimals:1}} {{@date|date:%d/%m/%Y %%}}',
    context: { record: { name: ' Ada ', empty: '', amount: '2.675' }, locale: 'fr', currentDate: '2026-12-24' },
    result: '<ada> - none yes 2,68 2,7 24/12/2026 %',
  },
  // An unknown field fails: the module builds and throws its error.
  { source: '{{nobody}}', context: { record: {} }, result: 'throws template.unknown_field' },
];

/**
 * The JSON context the Studio module's `evaluate` takes: the record, the locale and `currentDate`, which is `now`'s
 * UTC date where `currentDate` is absent, as the TypeScript evaluator reads them; the module takes no `now`. Absent
 * values stay absent, and the module then uses `en` and `1970-01-01`, as the TypeScript evaluator does. An invalid
 * `now` is left out: the TypeScript evaluator reads `now` only for `{{@date}}`, so a template without it gives the
 * same result.
 */
export function evaluationContextJson(context: EvaluationContext): string {
  const { now } = context;
  const today = now && Number.isFinite(now.getTime()) ? now.toISOString().slice(0, 10) : undefined;
  const currentDate = context.currentDate ?? today;
  return JSON.stringify({ record: context.record, locale: context.locale, currentDate });
}

/** Makes the inline host of an initialised instance of the Studio module, and makes the calls it makes as it starts. */
export function createInlineHost(
  studio: Pick<StudioSdkWasm, 'buildInfo' | 'evaluate' | 'retainResources'>,
): InlineHost {
  const buildInfo = parseBuildInfo(studio.buildInfo());
  if (typeof studio.evaluate !== 'function')
    throw new Error('The Studio module has no evaluate: its SDK predates story E2-39.');
  const evaluate = (source: string, context: EvaluationContext) => {
    try {
      return studio.evaluate(source, evaluationContextJson(context));
    } catch (error) {
      if (isTrap(error) || isEngineError(error)) throw error;
      throw unknownError();
    }
  };
  for (const { source, context, result } of WARM_UP) {
    let value: string;
    try {
      value = evaluate(source, context);
    } catch (error) {
      // A trap is no template error: the instance may not be used again.
      if (isTrap(error)) throw error;
      value = `throws ${isEngineError(error) ? error.code : ''}`;
    }
    if (value !== result) throw new Error('The Studio module evaluates templates differently.');
  }
  const resources = new Map<string, InlineResource>();
  const retainResources = (keep: readonly string[]) => {
    try {
      studio.retainResources(JSON.stringify(keep));
    } catch (error) {
      if (isTrap(error) || isEngineError(error)) throw error;
      throw unknownError();
    }
    const kept = new Set(keep);
    for (const sha256 of [...resources.keys()]) if (!kept.has(sha256)) resources.delete(sha256);
  };
  return { buildInfo, resources, evaluate, retainResources };
}
