// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The engine layer: the boundary to the printer SDK (document translation, materialization, plan execution, the SDK
 * types and the adapter from its WebAssembly module), and the engine contract of the universal editor plan (3.3,
 * `engine.ts`: `Engine`, `PrinterClient`, `EngineError` and the worker message envelope), exported since story E2-40.
 *
 * Each name is exported from the layer that declares it: a name that a module re-exports from a lower layer is left
 * to that layer's entry point.
 */
// The setting and resource helpers editor-metadata.ts re-exports belong to core.
export {
  completeEditorMetadata,
  decodeEditorMetadata,
  encodeEditorMetadata,
  restoreElementMetadata,
  restoreTemplate,
  textRuns,
  type EditorMetadata,
  type ShapePaint,
} from './editor-metadata.js';
export * from './batch-jobs.js';
export * from './engine.js';
export * from './inline-host.js';
export * from './materialization.js';
export * from './printer-error.js';
export * from './printer-sdk-adapter.js';
export * from './resource-retainer.js';
export * from './sdk-document.js';
export * from './sdk-executor.js';
export * from './sdk-types.js';
export * from './text-runs-svg.js';
export * from './thermal-qr.js';
export * from './thermal-svg.js';
export * from './worker-sdk.js';
