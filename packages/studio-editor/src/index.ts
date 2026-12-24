// SPDX-License-Identifier: AGPL-3.0-or-later
export * from './model/model.js';
export * from './core/commands.js';
export * from './core/geometry/boolean-operations.js';
export * from './core/geometry/path-operations.js';
export * from './core/text/text-outline.js';
export * from './core/history.js';
export * from './core/view.js';
export * from './core/layers.js';
export * from './core/print-products.js';
export * from './ui/store.svelte.js';
export * from './formats/files.js';
export * from './core/geometry/snapping.js';
export * from './output/continuous-media.js';
export * from './output/output-preparation.js';
export * from './sources/catalogue.js';
export * from './sources/asset-catalog/client.js';
export * from './sources/external-resources/types.js';
export * from './sources/types.js';
export * from './sources/memory-source.js';
export * from './sources/asset-chooser.js';
export { applyFontContent, graphicAspect, insertGraphic, templateDocument } from './sources/asset-insert.js';
export * from './sources/external-resources/manager.js';
export * from './sources/external-resources/asset-catalog-provider.js';
export * from './sources/external-resources/settings.js';
export * from './sources/registry.js';
export * from './sources/browser.js';
export * from './sources/external.js';
export { createAssetLibrary } from './ui/assets/asset-library.svelte.js';
export { createAssetPlacement } from './sources/asset-placement.js';
export * from './output/cloud-print/client.js';
export * from './core/geometry/zones.js';
export * from './ui/canvas/gestures.js';
export { exportPrintPng } from './ui/canvas/print-image.js';
export type { PrintImage } from './ui/canvas/print-image.js';
export * from './output/jobs.js';
export * from './formats/imports.js';
export { withThermalFallback } from './sources/fonts/bundled-fonts.js';
export * from './formats/browser-files.js';
export * from './formats/svg-export.js';
export * from './core/codes/encoders.js';
export * from './core/codes/machine-readable.js';
export * from './engine/materialization.js';
export * from './engine/sdk-document.js';
export * from './core/clipboard.js';
export * from './persistence/database.js';
export * from './preferences.js';
export * from './services.js';
export { getStudioServices, setStudioServices } from './ui/services-context.js';
export * from './core/template/csv.js';
export * from './data/source.js';
export type { DataDraft } from './data/mapping.js';
export { default as DataView } from './ui/data/DataView.svelte';
export { default as DataGrid } from './ui/data/DataGrid.svelte';
export { reviewQuantities } from './output/print/quantities.js';
export { documentInputs } from './core/template/placeholders.js';
export { emptyLayout } from './core/template/layout.js';
export * from './core/template/context.js';
export * from './core/template/evaluate.js';
export * from './core/template/materialize.js';
export * from './ui/shortcuts.js';
export * from './engine/sdk-types.js';
export * from './output/print-types.js';
export * from './output/print/stock.js';
export * from './engine/sdk-executor.js';
export * from './output/print/direct.js';
export { printLock } from './output/print/print-lock.js';
export * from './output/print/current-label.js';
export * from './output/print/local-api.js';
export * from './output/laposte/workflow.js';
export * from './output/print/cloud.js';
export * from './output/transports/browser-transports.js';
export { default as LabelEditor } from './ui/components/LabelEditor.svelte';
export { default as Canvas } from './ui/components/Canvas.svelte';
export { default as LaPostePanel } from './ui/components/LaPostePanel.svelte';
export { default as DataPanel } from './ui/components/DataPanel.svelte';
export { default as BatchPanel } from './ui/components/BatchPanel.svelte';
export { default as DirectPrintPanel } from './ui/components/DirectPrintPanel.svelte';
export { default as LocalServicePanel } from './ui/components/LocalServicePanel.svelte';
export { default as MediaPanel } from './ui/components/MediaPanel.svelte';
/** @deprecated The editor's Assets page is the Assets chooser; `AssetPanel` is kept until the next major release. */
export { default as AssetPanel } from './ui/components/AssetPanel.svelte';
export { default as AssetChooser } from './ui/components/AssetChooser.svelte';
export type { AssetInsertRequest } from './ui/components/AssetChooser.svelte';
export type { PersonalAssetContext, PersonalAssetPanel } from './ui/components/AssetPanel.svelte';
export { default as JobRecoveryPanel } from './ui/components/JobRecoveryPanel.svelte';
export { default as CloudPrintPanel } from './ui/components/CloudPrintPanel.svelte';
export { default as ExternalResourceConnectionsPanel } from './ui/components/ExternalResourceConnectionsPanel.svelte';
export { default as LibraryPanel } from './ui/components/LibraryPanel.svelte';
export { default as Modal } from './ui/components/Modal.svelte';
export { default as Panel } from './ui/components/Panel.svelte';
export { default as StatusBar } from './ui/components/StatusBar.svelte';
export { default as Menu } from './ui/components/Menu.svelte';
export { default as Icon } from './ui/components/Icon.svelte';
export { default as GuidesPanel } from './ui/components/GuidesPanel.svelte';
export * from './core/insert.js';
export * from './output/print/batch.js';
export * from './output/print/batch-pdf.js';
export * from './output/sheets/types.js';
export * from './output/sheets/catalogue.js';
export * from './output/sheets/normalize.js';
export * from './output/sheets/job.js';
export { default as SheetPanel } from './ui/components/SheetPanel.svelte';
export {
  allFieldNames,
  currentResolvedRecord,
  resolveRecord,
  resolvedRecords,
  validateDerivedField,
} from './core/template/derived.js';
export {
  FONT_GROUPS,
  fontStack,
  genericFor,
  supportsLocalFonts,
  queryLocalFontFamilies,
} from './sources/fonts/fonts.js';
