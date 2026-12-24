// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The errors of the Studio module (story E2-36). Every export of `@makersbrain/studio-sdk` that can fail throws the
 * wire error of the architecture review plan, section 8.2: a plain `EngineError` with a code of mb-studio-sdk's
 * `fixtures/engine-errors.json`, the code's fixed English message, and details of indices and a JSON pointer. It never
 * holds a value from the request, so the editor may show its message.
 *
 * The adapter turns each into a `StudioSdkError` as it leaves the module (`studioError`), so that the call sites, which
 * show `error instanceof Error ? error.message : String(error)`, show the code's message where they showed the Rust
 * error's text before (question 9 of the E2 stories). The engine worker sends it on as the `EngineError` it is, and the
 * page throws a `StudioSdkError` again (`worker-sdk.ts`). Where the editor has a fixed message of its own for a code,
 * it keeps it: a materialization's codes become a `DocumentMaterializationError` (`materialization.ts`).
 */
import { isEngineError, type EngineError, type EngineErrorDetails } from './engine.js';

/**
 * Every code the Studio module's exports reject with, in the order of mb-studio-sdk's `fixtures/engine-errors.json`.
 * `tests/engine-errors.test.ts` checks the list against the fixture of the pinned SDK, so a code the module gains or
 * loses fails the test until the editor follows.
 */
export const STUDIO_ERROR_CODES = [
  'request.too_large',
  'request.invalid_json',
  'request.empty_batch',
  'request.too_many_documents',
  'document.invalid',
  'document.limit_exceeded',
  'render.too_large',
  'render.resource',
  'render.barcode',
  'render.qr',
  'render.font',
  'template.unclosed',
  'template.unknown_field',
  'template.unknown_transform',
  'template.too_large',
  'template.invalid_value',
  'materialize.invalid_document',
  'materialize.template',
  'materialize.limit_exceeded',
  'batch.no_zones',
  'batch.duplicate_zone',
  'batch.unknown_zone',
  'sheet.invalid_dpi',
  'sheet.empty_job',
  'sheet.empty_layout',
  'sheet.invalid_layout_id',
  'sheet.invalid_paper',
  'sheet.invalid_grid',
  'sheet.slot_outside_paper',
  'sheet.overlapping_slots',
  'sheet.invalid_first_slot',
  'sheet.label_size_mismatch',
  'sheet.raster_too_large',
  'sheet.limit_exceeded',
  'sheet.geometry_overflow',
  'sheet.invalid_document',
  'sheet.render_failed',
  'pdf.too_large',
  'pdf.encrypted',
  'pdf.invalid',
  'pdf.empty',
  'laposte.unknown_format',
  'laposte.not_a4',
  'laposte.no_stamps',
  'resource.missing',
  'resource.hash_mismatch',
  'resource.too_large',
  'resource.store_full',
] as const;

/**
 * An error the Studio module threw: its `EngineError` as an `Error`, whose message is the code's fixed message.
 * `String(error)` is the message alone, as the Rust error's text that it replaces read: the La Poste panel shows
 * `String(error)`.
 */
export class StudioSdkError extends Error {
  readonly code: string;
  readonly details?: EngineErrorDetails;

  constructor(error: EngineError) {
    super(error.message);
    this.name = 'StudioSdkError';
    this.code = error.code;
    if (error.details) this.details = { ...error.details };
  }

  /** The error as the wire error it was, for the engine worker to send on. */
  toEngineError(): EngineError {
    return {
      version: 1,
      code: this.code,
      message: this.message,
      ...(this.details ? { details: { ...this.details } } : {}),
    };
  }

  override toString(): string {
    return this.message;
  }
}

/**
 * What the adapter throws for a value a function of the Studio module threw: a `StudioSdkError` for its wire error, and
 * any other value as it is (a trap, which the worker counts as one, or the host's own `engine.*` error).
 */
export function studioError(error: unknown): unknown {
  return isEngineError(error) && !error.code.startsWith('engine.') ? new StudioSdkError(error) : error;
}

/**
 * The Studio module with each function throwing `studioError` of what it threw. Other members are left as they are.
 */
export function withStudioErrors<T extends object>(module: T): T {
  const entries = Object.entries(module).map(([name, value]) => [
    name,
    typeof value === 'function'
      ? (...args: unknown[]) => {
          try {
            return (value as (...input: unknown[]) => unknown)(...args);
          } catch (error) {
            throw studioError(error);
          }
        }
      : value,
  ]);
  return Object.fromEntries(entries) as T;
}
