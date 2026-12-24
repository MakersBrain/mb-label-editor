// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * How the adapter throws on what the printer module throws (story E2-37): the module's wire error as a
 * `PrinterModuleError`, anything else as it was. Internal to the engine layer: the adapter (`printer-sdk-adapter.ts`)
 * and the executor (`sdk-executor.ts`) use it, and the engine entry point exports only `PrinterModuleError` and
 * `PRINTER_ERROR_CODES`.
 */
import { isEngineError } from './engine.js';
import { PrinterModuleError } from './printer-error.js';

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
