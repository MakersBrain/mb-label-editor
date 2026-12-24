// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The v5 document methods of `BrowserSdk` as a method table of the worker envelope (`engine.ts`, story E2-25): the
 * second instance of the envelope beside the v6 `Engine`. `worker-sdk.ts` (E2-28) serves these methods in the engine
 * worker over the dispatcher of `host.ts` and calls them through its client; the printer methods (`executePlan`,
 * `statusPlan`, `parseStatus`, `mediaPresets`, `printerDefinitions`) and `buildInfo` stay on the page. A print renders
 * and plans its pages here, where both modules are (story E2-45a, `PrintPlanner`): the page sends the job's documents
 * in parts (`renderPrintPart`), the last with the plan (`planPrintPart`), so `plan`, `planBatch` and
 * `planPrint` are not in the table: they are the page's, and call these. Their arguments cross as the adapter's
 * parameters are, except the `SdkCall` that the preview's, the batches' and the print's methods take last
 * (`CALL_PARAMETERS`, stories E2-30 and E2-45a), which stays on the page as the engine's `EngineCall` does.
 *
 * Today's callers keep the buffers they pass (`output/laposte/workflow.ts` passes one PDF to `inspectLaPoste` and then
 * to every `laPosteSlotDocument`), so a client of this table copies its arguments instead of transferring them
 * (`createHostClient(endpoint, { transferArguments: false })`).
 *
 * Errors: the v5 adapter throws `Error` instances, not `EngineError`s. They are the Studio module's own errors as
 * `StudioSdkError`s (`studio-errors.ts`, story E2-36: an `EngineError`'s code, fixed message and details),
 * `DocumentMaterializationError` (`materialization.ts`, with a `code` and `details`), `ContinuousMediaError`
 * (`core/continuous.ts`, from `assertDocumentReadyForOutput`), and fixed English errors such as "PDF contains no page."
 * and "Selected La Poste slot is no longer available." (`printer-sdk-adapter.ts`). Through `serveHost` every one of
 * them would become `engine.unknown`, so the worker of E2-28 (`worker-sdk.ts`) sends a `StudioSdkError` as its
 * `EngineError` and maps each other error to an `EngineError` that names its kind and carries its message; its page
 * proxy throws the same kind again with that message.
 */
import type { PrintPlanner, StudioMethods } from './printer-sdk-adapter.js';
import type { SdkCall } from './sdk-types.js';

/** What the engine worker serves: the Studio module's methods and the print, which also holds the printer module. */
type WorkerMethods = StudioMethods & PrintPlanner;

/**
 * The methods that take a document, a file or pages and run in the worker: the `BrowserSdk` methods of the Studio
 * module in the order the type lists them, then the print's (story E2-45a).
 */
export const DOCUMENT_METHODS = [
  'validateCanonical',
  'validate',
  'render',
  'exportPng',
  'exportPdf',
  'importFirstPdfPage',
  'inspectLaPoste',
  'laPosteSlotDocument',
  'measure',
  'materializeRecord',
  'planZoneBatch',
  'materializeZoneBatch',
  'planSheet',
  'exportSheetPdf',
  'planPages',
  'renderPrintPart',
  'planPrintPart',
  'dropPrint',
] as const satisfies readonly (keyof WorkerMethods)[];
export type DocumentMethod = (typeof DOCUMENT_METHODS)[number];

/**
 * The methods that take a last, optional `SdkCall` (story E2-30), and its index among their parameters. The call
 * stays on the page: its `signal` becomes the host's `cancel` message, and it is not part of the arguments.
 */
export const CALL_PARAMETERS = {
  render: 2,
  exportPdf: 1,
  measure: 1,
  materializeRecord: 3,
  materializeZoneBatch: 3,
  renderPrintPart: 3,
  planPrintPart: 5,
} as const satisfies Partial<Record<DocumentMethod, number>>;

/** A method's parameters without its last `SdkCall`, where it takes one. */
type WithoutCall<P extends readonly unknown[]> = P extends [...infer Args, (SdkCall | undefined)?] ? Args : P;
/** The parameters of document method `M` on the page, its `SdkCall` included. */
export type DocumentParameters<M extends DocumentMethod> = Parameters<NonNullable<WorkerMethods[M]>>;

/** The table: each method's parameters, less the `SdkCall`, as its arguments, and its awaited result. */
export type DocumentMethods = {
  [M in DocumentMethod]: {
    args: M extends keyof typeof CALL_PARAMETERS ? WithoutCall<DocumentParameters<M>> : DocumentParameters<M>;
    result: Awaited<ReturnType<NonNullable<WorkerMethods[M]>>>;
  };
};
