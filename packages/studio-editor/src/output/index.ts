// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The output layer: print routes and jobs, continuous media, batches, sheets, La Poste and the device transports.
 *
 * Each name is exported from the layer that declares it: a name that a module re-exports from a lower layer is left
 * to that layer's entry point. The generated OpenAPI schema types stay internal: the cloud print client is the public API.
 */
// The continuous document helpers continuous-media.ts re-exports belong to core, the measurer types to engine.
export {
  CONTINUOUS_LAYOUT_VERSION,
  GENERIC_CONTINUOUS_LIMITS,
  contentBounds,
  continuousLimitsForPrinter,
  documentLayoutFingerprint,
  normalizeContinuousMeasurementError,
  printableBoundsForResizedMedia,
  resolveContinuousBatch,
  resolveContinuousDocument,
  safeAreaForResizedMedia,
  validateContinuousMedia,
  type ContinuousMediaLimits,
  type ContinuousMediaWarning,
  type ContinuousResolution,
  type ContinuousWarningCode,
} from './continuous-media.js';
export * from './jobs.js';
export * from './output-preparation.js';
export * from './print-types.js';
export * from './cloud-print/client.js';
export * from './laposte/workflow.js';
export * from './print/batch-documents.js';
export * from './print/batch-pdf.js';
export * from './print/batch.js';
export * from './print/cloud.js';
export * from './print/current-label.js';
export * from './print/direct.js';
export * from './print/local-api.js';
export * from './print/print-lock.js';
export * from './print/quantities.js';
export * from './print/stock.js';
export * from './sheets/catalogue.js';
export * from './sheets/job.js';
export * from './sheets/normalize.js';
// The sheet contract sheets/types.ts re-exports belongs to engine.
export {
  isSheetLayoutPreset,
  isSheetPlanForRequest,
  type SheetLayoutPreset,
  type SheetOrientation,
  type SheetPaper,
  type SheetPreferencesV1,
} from './sheets/types.js';
export * from './transports/browser-transports.js';
