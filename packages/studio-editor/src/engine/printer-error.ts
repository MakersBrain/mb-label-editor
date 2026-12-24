// SPDX-License-Identifier: AGPL-3.0-or-later
import type { EngineError, EngineErrorDetails } from './engine.js';

/**
 * Every code the printer module's exports reject with, in the order of the printer SDK's
 * `fixtures/printer-errors.json` (story E2-37). `tests/printer-errors.test.ts` checks the list against the fixture of
 * the pinned SDK, so a code the module gains or loses fails the test until the editor follows.
 */
export const PRINTER_ERROR_CODES = [
  'request.too_large',
  'request.invalid_json',
  'request.invalid_argument',
  'printer.unknown_model',
  'printer.status_unsupported',
  'page.invalid',
  'plan.page_too_large',
  'plan.pages_too_large',
  'plan.media_dependent_head',
  'plan.single_page_count',
  'plan.batch_page_count',
  'plan.batch_unsupported',
  'plan.batch_mixed',
  'plan.batch_label_count',
  'plan.continuous_unsupported',
  'plan.continuous_length',
  'plan.continuous_options',
  'plan.extra_feed_range',
  'plan.copy_count_range',
  'plan.out_of_range',
  'plan.unsupported',
  'plan.too_large',
  'status.too_large',
  'status.invalid_reply',
  'ipp.invalid',
  'ipp.too_large',
  'execute.invalid_plan',
  'execute.invalid_timing',
  'execute.invalid_transport',
] as const;

/**
 * What a printer call of the adapter rejects with when the printer module refuses it (story E2-37). The module throws
 * the wire error of the architecture review plan (8.2), an `EngineError` whose code is one of `PRINTER_ERROR_CODES`;
 * the adapter throws it again as this `Error`, so that every call site that showed the module's text (`error.message`)
 * now shows the code's fixed English message (question 9), and none shows "[object Object]". `code` and `details` are
 * the wire error's, and `wire` is the wire error itself, for `PrinterClient` (story E2-40).
 */
export class PrinterModuleError extends Error {
  readonly code: string;
  readonly details: EngineErrorDetails | undefined;
  readonly wire: EngineError;

  constructor(error: EngineError) {
    super(error.message);
    this.name = 'PrinterModuleError';
    this.code = error.code;
    this.details = error.details;
    this.wire = error;
  }
}
