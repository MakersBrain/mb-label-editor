// SPDX-License-Identifier: AGPL-3.0-or-later
import { isEngineError, type EngineError, type EngineErrorDetails } from './engine.js';

/**
 * What a printer call of the adapter rejects with when the printer module refuses it (story E2-37). The module throws
 * the wire error of the architecture review plan (8.2), an `EngineError` whose code is one of the printer SDK's
 * `fixtures/printer-errors.json`; the adapter throws it again as this `Error`, so that every call site that showed
 * the module's text (`error.message`) now shows the code's fixed English message (question 9), and none shows
 * "[object Object]". `code` and `details` are the wire error's.
 */
export class PrinterModuleError extends Error {
  readonly code: string;
  readonly details: EngineErrorDetails | undefined;

  constructor(error: EngineError) {
    super(error.message);
    this.name = 'PrinterModuleError';
    this.code = error.code;
    this.details = error.details;
  }
}

/** A value the printer module threw, as the adapter throws it on: an `EngineError` as a `PrinterModuleError`. */
export function printerModuleError(error: unknown): unknown {
  return isEngineError(error) ? new PrinterModuleError(error) : error;
}

/** `call`, whose `EngineError` is thrown as a `PrinterModuleError`. */
export function printerCall<T>(call: () => T): T {
  try {
    return call();
  } catch (error) {
    throw printerModuleError(error);
  }
}
