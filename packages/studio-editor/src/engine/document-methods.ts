// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The v5 document methods of `BrowserSdk` as a method table of the worker envelope (`engine.ts`, story E2-25): the
 * second instance of the envelope beside the v6 `Engine`. `worker-sdk.ts` (E2-28) serves these methods in the engine
 * worker over the dispatcher of `host.ts` and calls them through its client; the printer methods (`executePlan`,
 * `statusPlan`, `parseStatus`, `mediaPresets`, `printerDefinitions`) and `buildInfo` stay on the page. Unlike the
 * engine's methods, these take no `EngineCall`: their arguments cross as the adapter's parameters are.
 *
 * Today's callers keep the buffers they pass (`output/laposte/workflow.ts` passes one PDF to `inspectLaPoste` and then
 * to every `laPosteSlotDocument`), so a client of this table copies its arguments instead of transferring them
 * (`createHostClient(endpoint, { transferArguments: false })`).
 *
 * Errors: the v5 adapter throws `Error` instances and strings, not `EngineError`s. They are
 * `DocumentMaterializationError` (`materialization.ts:37`, with a `code` and `details`), `ContinuousMediaError`
 * (`core/continuous.ts`, from `assertDocumentReadyForOutput`), fixed English errors such as "PDF contains no page."
 * and "Selected La Poste slot is no longer available." (`printer-sdk-adapter.ts:358`, `:390`), the SDK's sheet errors
 * (an `Error` with a `code`), and the Rust error's text as a string. Through `serveHost` every one of them would become
 * `engine.unknown`, so the worker of E2-28 (`worker-sdk.ts`) maps each to an `EngineError` that names its kind and
 * carries today's message, and its page proxy throws the same kind again with that message. The keys of
 * `DocumentMaterializationError.details` fail the `isEngineError` guard (it allows only `item`, `page`, `action` and
 * `field`), and nothing reads them.
 */
import type { BrowserSdk } from './printer-sdk-adapter.js';

/** The `BrowserSdk` methods that take a document or a file and run in the worker, in the order the type lists them. */
export const DOCUMENT_METHODS = [
  'validateCanonical',
  'validate',
  'render',
  'exportPng',
  'exportPdf',
  'plan',
  'planBatch',
  'importFirstPdfPage',
  'inspectLaPoste',
  'laPosteSlotDocument',
  'measure',
  'materializeRecord',
  'planZoneBatch',
  'materializeZoneBatch',
  'planSheet',
  'exportSheetPdf',
] as const satisfies readonly (keyof BrowserSdk)[];
export type DocumentMethod = (typeof DOCUMENT_METHODS)[number];

/** The table: each method's parameters as its arguments, and its awaited result. `planBatch` is optional on the type. */
export type DocumentMethods = {
  [M in DocumentMethod]: {
    args: Parameters<NonNullable<BrowserSdk[M]>>;
    result: Awaited<ReturnType<NonNullable<BrowserSdk[M]>>>;
  };
};
