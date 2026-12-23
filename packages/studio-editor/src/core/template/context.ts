// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * What a `{{field}}` template is evaluated against. The engine contract (`engine/engine.ts`) takes this type for
 * `Engine.evaluate`, so it lives apart from the TypeScript evaluator (`evaluate.ts`) that E3 deletes.
 */
export interface EvaluationContext {
  /** The record's fields by name. */
  record: Record<string, string>;
  /** The locale of the number transforms; `en` when absent. */
  locale?: string;
  /**
   * Page only: the TypeScript evaluator takes `{{@date}}` from it, as its UTC date, when `currentDate` is absent.
   * The WebAssembly evaluator takes `currentDate` only (mb-printer-sdk
   * `crates/mb-printer-wasm/src/wasm/bindings.rs`, `evaluateTemplateContext`), so a caller of the engine passes
   * `currentDate`.
   */
  now?: Date;
  /** The `{{@date}}` value, `YYYY-MM-DD`. In the TypeScript evaluator it wins over `now`, and both absent give `1970-01-01`. */
  currentDate?: string;
}
