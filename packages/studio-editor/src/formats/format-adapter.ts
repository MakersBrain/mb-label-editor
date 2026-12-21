// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The format adapter contract of the universal editor plan (5.2, story E1-10): one adapter per file format, found
 * through one `FormatRegistry` by the File menu, drag and drop, Drive "Open with", the Assets chooser and the Sheets
 * handoff. Types only, written against the generated v6 types. Nothing implements them yet, and no entry point
 * exports them until E5 moves today's paths into adapters one at a time (tests/layer-entry-points.test.ts lists the
 * file as internal).
 *
 * - `open` turns a file into a whole document: its structure and its resources as blobs by hash (plan 3.7), which
 *   persistence stores and the editor sends once to `Engine.putResource`. Not the document alone, as plan 5.2 first
 *   wrote it (Appendix D, P7, of docs/stories/e1-v6-schema.md).
 * - `import` turns a file into content placed on the current page, in the shape `Engine.importPdf` returns. The font
 *   adapter's `import` adds faces instead, and places nothing.
 * - `export` writes a document as one file. Several files, such as one SVG per page, come as one zip. It takes the
 *   document and its blobs, the same pair `open` returns, because the native formats and SVG write the resources'
 *   bytes themselves: a flat file inlines each as `dataBase64` (rule 7 of mb-printer-sdk's `schema/studio-v6.md`), a
 *   package stores `resources/<sha256>` (P15 of `schema/studio-package.md`), and `exportSvg` inlines them today
 *   (`formats/svg-export.ts:133`). The engine has no way to read a resource back. A parameter, not a reader on the
 *   context, because a map of `Blob`s is structured-cloneable and so reaches a worker adapter as is, and a `Blob`
 *   from IndexedDB is a handle that is read only when an adapter asks for its bytes.
 * - `fidelity` says how a file's content arrives, and is shown to the user before an import. An adapter that opens
 *   or imports content must declare it; the font adapter and an adapter that only exports cannot (`FormatAdapter`
 *   is the union of the three kinds).
 * - Every method rejects with an `EngineError` (engine/engine.ts), so a format error crosses a worker as the
 *   engine's do; the package reader uses the `package.*` codes of mb-printer-sdk's `schema/studio-package.md`.
 *
 * Today's paths and the adapter id that takes each over, checked on the E0 layout. `App.svelte` is
 * `apps/pwa/src/App.svelte`; `google-drive/` and `google-sheets/` are in `apps/pwa/src/integrations/`; any other path
 * not starting with `apps/` is in `packages/studio-editor/src/`.
 *
 * - `mbs-json` (flat `.mbs.json`, `editable`, open and export): `serializeDocument` and `parseDocument`
 *   (`formats/files.ts:15-26`, `:27-29`; `parseDocument` has no caller outside the tests), and the paths built on
 *   them: `parseDocumentStrict` (`:33-38`), `openDocument` (`:55-65`) and `saveDocument` (`:66-83`).
 * - `mbs` (the zip package of plan 5.1 and E1-07, `editable`, open and export): nothing reads or writes it yet.
 * - `image` (`placed`, import): `importAsset` (`formats/imports.ts:78`) for PNG, JPEG, WebP, GIF, BMP and AVIF.
 *   Today it re-encodes every raster type but PNG and JPEG as PNG (`:114-117`); plan 5.2 keeps the original bytes.
 * - `svg` (`editable`, import and export): `importAsset`'s SVG branch (`formats/imports.ts:105-111`, with
 *   `importedSvgElementFromSvg` at `:267`), which reads `placed` when called with `preserveSvg`; `exportSvg`
 *   (`formats/svg-export.ts:17`), behind Export SVG (`App.svelte:398-406`).
 * - `font` (import): `importFont` (`formats/imports.ts:330`, with `fontMimeType` at `:318`).
 * - `png` (export only): Export PNG (`App.svelte:391-392`, `exportPng` at `engine/printer-sdk-adapter.ts:187`).
 * - `pdf` (`raster` today, `editable` in plan 5.2; import and export): Export PDF (`App.svelte:391-392`, `exportPdf`
 *   at `engine/printer-sdk-adapter.ts:191`); batch PDF (`exportBatchPdf`, `output/print/batch-pdf.ts:15`);
 *   `importFirstPdfPage` (`engine/printer-sdk-adapter.ts:356`), which `importAsset` calls for a PDF
 *   (`formats/imports.ts:97-104`).
 * - `laposte` (`raster`, open, `explicit`): `inspectLaPosteSheet` and `selectedDocuments`
 *   (`output/laposte/workflow.ts:13`, `:33`), one page per stamp. Its PDF download (`exportLaPostePdf`, `:40`) is a
 *   `pdf` export, and `printLaPoste` (`:43`) is output. La Poste is two steps today
 *   (`ui/components/LaPostePanel.svelte:28-43`): inspecting the sheet gives slots, with occupied flags and previews the
 *   user toggles; then the selected slots become documents, which are printed or exported and never replace the
 *   editor's document. Recommended for E5: the panel keeps the first step and the selection, calling
 *   `Engine.importLaPoste` for the stamps and their previews; it then calls this adapter's `open` with the format and
 *   the selected stamps (`settings: { format, stamps: [{ sourcePage, slot }] }`) and hands the result to the `pdf`
 *   export or the printer, never to the editor. Selecting by deleting pages would turn a checkbox into an editing step,
 *   and calling the engine alone would leave La Poste outside the registry.
 *
 * Paths the story did not list, which the code shows. They map to the ids above; no other adapter is needed:
 * - `mbs-json`: Export JSON and Export JSON with records (`App.svelte:305-317`); the PWA's open and save service
 *   (`apps/pwa/src/app/document-files.ts:18-19`), behind Upload and Home's Open a file; Drive's open and Open with,
 *   template and library reads (`google-drive/session.svelte.ts:181`, `:144`, `:222`), Drive save (`:270`) and the
 *   Drive library size check (`fits`, `google-drive/assets.ts:200-202`); the Sheets template file
 *   (`google-sheets/templates.ts:12`); templates from asset sources (`templateDocument`,
 *   `sources/asset-insert.ts:141`).
 * - `pdf` export: the sheet PDF (`exportSheetPdf`, `ui/components/SheetPanel.svelte:161-176`), with a `label-sheet`
 *   profile, and its print window (`openPdfInNewWindow`, `:198`), a `pdf` export that the system output then shows.
 * - `image`, `svg` and `font` import: the Drive logo, Drive assets and the Drive browser (`importAsset` and
 *   `importFont` in `google-drive/session.svelte.ts:376`, `asset-source.ts:129-134`, `assets.ts:256-280` and
 *   `DriveBrowser.svelte:76-77`), and the asset sources and placement in `sources/`.
 *
 * Not adapters:
 * - Data files (CSV, XLSX, SQLite, Parquet, JSON and Sheets) stay in the `data` layer and its `data/workers/`.
 * - Private asset collections (`.mb-assets`, `ui/components/AssetPanel.svelte:228-245`) and Drive link files
 *   (`.mb-link.json`, `google-drive/assets.ts:56`) are catalogues of the `sources` layer, not documents or content.
 * - The `.mb-assets` download (`ui/components/AssetImport.svelte:70`, `AssetPanel.svelte:239-244`) is the same
 *   catalogue, written.
 * - `exportPng` for printing (`output/print/current-label.ts:42`, `google-sheets/thermal.ts:59`, `:78`), with the
 *   `importAsset` that turns the rotated PNG back into a resource to print (`current-label.ts:53`), the data
 *   mapping preview (`exportSvg` in `ui/data/DataMapping.svelte:86`) and the print serialisations (`toSdkDocument` in
 *   `output/print/direct.ts:112`, `local-api.ts:330`, `cloud.ts:142`, `:186`) produce no file for the user: they
 *   become `Engine.renderPage` and `PrinterClient` calls of the output layer (plan 3.7).
 *
 * Bytes: an import's resources are `Uint8Array`, because they come out of the engine as bytes (`Engine.importPdf`)
 * and go straight to `Engine.putResource`; an open's and an export's resources are `Blob`s, which persistence stores
 * as is and an adapter reads only when it needs the bytes.
 *
 * Open for E3 and E5:
 * - Adapters take a whole `File` and export a whole `Uint8Array`. That rules out plan 5.1's lazy Drive reads with
 *   HTTP range requests and makes the `mbs` export assemble the zip in memory. Acceptable for now; revisit when E3
 *   writes the package reader and writer and E5 the registry.
 * - A `runsIn: 'worker'` adapter cannot receive the page's `FormatContext`: the engine object, the `AbortSignal` and
 *   the `onProgress` callback do not cross `postMessage`. The registry needs a page-side stub that forwards the call,
 *   the cancellation and the progress, as the engine's envelope does (E5).
 */
import type {
  Engine,
  EngineCall,
  EngineError,
  ExportRequest,
  ImportedContent,
  ImportedResource,
} from '../engine/engine.js';
import type { Font, Sha256, StudioDocument } from '../model/generated.js';

/**
 * How a file's content arrives in the document, shown to the user before an import (plan 5.2).
 * - `editable`: as native elements, pages and paths the user edits, such as a `.mbs` file or an SVG's shapes.
 * - `placed`: the file kept whole as one resource, its original bytes shown by an image or SVG element.
 * - `raster`: the file drawn to pixels at a resolution, such as a PDF page today. Its vectors and text are lost.
 */
export type Fidelity = 'editable' | 'placed' | 'raster';

/** What an adapter is called with: the engine, and the page-side abort signal and progress callback of the call. */
export interface FormatContext extends EngineCall {
  /** The Studio engine, for validation, rendering, export and PDF import. Passed on as the engine call's options. */
  readonly engine: Engine;
}

/** Options of `open` and `import`. */
export interface ReadOptions {
  /**
   * At most the adapter's `fidelity`: `placed` keeps an SVG whole (today's `preserveSvg`), `raster` draws a PDF page.
   * An adapter that cannot read at that fidelity rejects. Absent: the adapter's.
   */
  fidelity?: Fidelity;
  /** Resolution of a `raster` read. Absent: the adapter's default (300 for a PDF page today, `importAsset`). */
  dpi?: number;
  /** 1-based pages of a multi-page source. Absent: every page for `open`, the first page for `import`. */
  pages?: number[];
  /** The adapter's own settings, which its `readOptionsSchema` describes, such as the La Poste format and stamps. */
  settings?: Record<string, unknown>;
}

/** What `open` returns: the structure and its resources as blobs by hash (plan 3.7), not the document alone. */
export interface OpenResult {
  /**
   * The structure. It lists every resource and carries none of their bytes: a flat `.mbs.json` file's `dataBase64`
   * moves to `blobs`, so a document opened from either native format is the same value.
   */
  document: StudioDocument;
  /**
   * The bytes of every resource `document` lists, keyed by the SHA-256 the adapter checked them against. A `Blob`,
   * which persistence stores as is and a package reader may slice from a stored entry without copying it.
   */
  blobs: ReadonlyMap<Sha256, Blob>;
  /** How faithfully the file arrived: the adapter's `fidelity` or less. */
  fidelity: Fidelity;
  /** What the reader ignored without refusing the file, such as the package notices P16 to P18. */
  notices: EngineError[];
}

/** What a content adapter's `import` returns: the source's pages, to place on the current page. */
export interface ImportResult extends ImportedContent {
  /** How faithfully the content arrived: an SVG the editable subset cannot parse arrives `placed`. */
  fidelity: Fidelity;
  notices: EngineError[];
}

/** What the font adapter's `import` returns: faces to add to the document, and nothing placed on a page. */
export interface FontImportResult {
  /** One face per font file; a collection (`.ttc`) can hold several. Each `source.resource` is in `resources`. */
  fonts: Font[];
  resources: ImportedResource[];
  notices: EngineError[];
}

/**
 * Options of `export`: what `Engine.export` takes, less the format, which is the adapter's. Absent `profile`: the
 * document's `defaultOutput`, else its first output. The native formats ignore the profile, pages and copies, and
 * store the records as the document's `data.records` (today's Export JSON with records).
 */
export interface ExportOptions extends Partial<Omit<ExportRequest, 'format'>> {
  /** The adapter's own settings, which its `optionsSchema` describes and the export dialog collects. */
  settings?: Record<string, unknown>;
}

/** What `export` returns: one file. Several files come as one zip. */
export interface ExportResult {
  /** The suggested file name, such as `studioFileName`'s `Label.mbs.json` or `label.pdf`. */
  name: string;
  mediaType: string;
  bytes: Uint8Array;
  /** What the format could not keep, such as what an SVG export leaves out. */
  notices: EngineError[];
}

/** Where an adapter runs: on the page, in the engine's worker, or as calls into the render module. */
export type FormatRuntime = 'main' | 'worker' | 'render-wasm';

/** What every adapter declares, whatever it reads or writes. */
export interface FormatAdapterInfo {
  /** Stable id, such as `mbs`, `mbs-json`, `image`, `svg`, `font`, `png`, `pdf` or `laposte`. */
  readonly id: string;
  /** Lower-case file name endings without the leading dot, longest first: `mbs.json` before `json`. */
  readonly extensions: readonly string[];
  readonly mimeTypes: readonly string[];
  /**
   * Whether the first bytes (at most 4,096) are this format, for a file whose name and media type do not settle it
   * (plan 3.7: chosen by extension and content).
   */
  sniff?(head: Uint8Array): boolean;
  /**
   * Chosen by id only, never by extension, media type or content: the La Poste adapter reads PDFs that the `pdf`
   * adapter also reads, and only the La Poste panel asks for it.
   */
  readonly explicit?: true;
  /** Describes `ExportOptions.settings`, and drives the export dialog. */
  readonly optionsSchema?: unknown;
  /** Describes `ReadOptions.settings`. */
  readonly readOptionsSchema?: unknown;
  readonly runsIn: FormatRuntime;
  /** Writes a document in this format. */
  export?: ExportMethod;
}

/** Writes the document, with the bytes of the resources it lists (the pair `open` returns), as one file. */
export type ExportMethod = (
  document: StudioDocument,
  blobs: ReadonlyMap<Sha256, Blob>,
  options: ExportOptions,
  context: FormatContext,
) => Promise<ExportResult>;
/** The file becomes a document: the editor's, except for `laposte`, whose document goes to output. */
export type OpenMethod = (file: File, options: ReadOptions, context: FormatContext) => Promise<OpenResult>;
/** The file's content is placed on the current page. */
export type ImportMethod = (file: File, options: ReadOptions, context: FormatContext) => Promise<ImportResult>;

/** What a content adapter declares besides its methods. */
export interface ContentAdapterInfo extends FormatAdapterInfo {
  /** The best fidelity the adapter reads at, shown before an import. */
  readonly fidelity: Fidelity;
}
/** An adapter that opens or imports content, or both, and may also export. It must say how faithfully. */
export type ContentAdapter = ContentAdapterInfo &
  ({ open: OpenMethod; import?: ImportMethod } | { open?: OpenMethod; import: ImportMethod });

/**
 * The font adapter: its `import` adds faces. It places no content, so it has no fidelity and does not open. Its
 * `ReadOptions.settings` carry the family, weight and style a caller already knows, as `importFont`'s `details` do.
 */
export interface FontAdapter extends FormatAdapterInfo {
  readonly fidelity?: never;
  open?: never;
  import(file: File, options: ReadOptions, context: FormatContext): Promise<FontImportResult>;
}

/** An adapter that only writes, such as `png`. */
export interface ExportAdapter extends FormatAdapterInfo {
  readonly fidelity?: never;
  open?: never;
  import?: never;
  export: ExportMethod;
}

/** A format adapter: one of the three kinds. */
export type FormatAdapter = ContentAdapter | FontAdapter | ExportAdapter;

/** An adapter of any kind that exports. */
export type ExportingAdapter = FormatAdapter & { export: ExportMethod };

/** The adapters that can read a file: the content adapters and the font adapter. */
export type ReadingAdapter = ContentAdapter | FontAdapter;

/**
 * The one registry every open, import and export goes through (plan 5.2). It picks the adapter by extension, then
 * media type, then `sniff`, and never picks an `explicit` adapter on its own. Each method rejects with an
 * `EngineError` when no adapter takes the file or the id.
 */
export interface FormatRegistry {
  /** Every adapter, in the order they were registered. */
  readonly adapters: readonly FormatAdapter[];
  get(id: string): FormatAdapter | undefined;
  /** The adapters that can take the file for the operation, best first. Reads the file's first bytes for `sniff`. */
  match(file: File, operation: 'open'): Promise<ContentAdapter[]>;
  match(file: File, operation: 'import'): Promise<ReadingAdapter[]>;
  /** The adapters that export, for the File menu's Export and the export dialog. */
  exporters(): ExportingAdapter[];
  /** Opens with the adapter `id`, or else the best match. */
  open(file: File, options: ReadOptions, context: FormatContext, id?: string): Promise<OpenResult>;
  /** Imports with the adapter `id`, or else the best match. */
  import(
    file: File,
    options: ReadOptions,
    context: FormatContext,
    id?: string,
  ): Promise<ImportResult | FontImportResult>;
  export(
    id: string,
    document: StudioDocument,
    blobs: ReadonlyMap<Sha256, Blob>,
    options: ExportOptions,
    context: FormatContext,
  ): Promise<ExportResult>;
}
