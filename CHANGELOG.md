<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Changelog

All notable changes follow Keep a Changelog and Semantic Versioning.

## Unreleased

- **Prints are planned in the engine worker** (story E2-45a). The worker
  compiles the printer module beside the Studio module, warms it up and posts
  it to the page before `ready`; the page instantiates it for the catalogue,
  the status and execution, and compiles it only where none comes. A print
  renders and plans in the worker: the page sends the documents in parts of
  16 and gets the plan back with its writes transferred, so 1,000 labels in
  four jobs no longer block the page for 1.7 s a job at 4x CPU throttling.
  In the `/engine` exports, `PrinterSdk.planPrint`, `SdkPrintSource`,
  `PrintJobOptions`, `createPrintPlanner`, `createPrintMethods` (which now
  takes a `PrintPlanner`), `PrintPlanner` and `PRINT_PART_DOCUMENTS` are new; `warmUpPrinterMethods` takes `{ plan }` to plan one
  page per protocol too; `startWorkerSdk` hands the page both posted modules
  (`PostedModules`), and `serveEngine` takes the printer module's loader
  (`PrinterModules`). The v6 contract gains
  `Engine.planPrint`, `PrintSource`, `PrinterWorkerMethod`,
  `PrinterPageMethod` and the `EnginePrinterModule` message.
- **The engine keeps only the open documents' images and fonts** (story
  E2-47). Closing or replacing a document frees its resources in the label
  engine before the next document's are sent, so a long session of large
  images no longer grows the engine worker's memory without end: twenty
  documents of 50 MB each, one after another, take 11 % more memory than the
  first. Opening a file frees the open document before the file is checked,
  and a print, rendered in parts, and a print batch keep their labels until
  they end. Edits that replace or delete an image send the change within a
  second. In the `/engine`
  exports: `Engine.retainResources`, the
  `StudioValidator.retainResources` bridge, `InlineHost.retainResources`,
  `StudioSdkWasm.retainResources`, the code `resource.store_full` in
  `STUDIO_ERROR_CODES`, and the new `createResourceRetainer`,
  `documentHashes` and `holdResources`; in the print exports,
  `executeHeldBatch`; `openDocument` takes an optional `beforeCheck`, run
  once a file is chosen and before its check. A resource the engine has no
  room for is sent with each call instead.
- **`Engine.measureText` takes one frame's request** (story E2-41), in the
  `/engine` exports. `measureText(request: TextFrameRequest)` replaces
  `measureText(document, frame)`: the new `TextFrameRequest` type holds the
  frame, its story, the fonts the story names, an optional path, the
  profile's dpi for the `bitmap-8x8` face, and the selected record with the
  derived columns, locale and `currentDate`. Nothing implements or calls
  `measureText` yet; E4 adds it.
- **A batch starts printing at once** (story E2-45b). The executor passes the
  printer module the plan object, its writes still the module's
  `Uint8Array`s, instead of writing it out as plan JSON, and the printer SDK
  (pinned at its E2-45b commit) reads it without JSON. On a 255-label batch
  the page no longer stalls before the first write: 35 ms at 4x CPU
  throttling instead of 792 ms. The printer receives the same bytes. In the
  `/engine` exports, a breaking change: the first parameter of
  `SdkExecutePlan` is the new `SdkExecutionPlan` (with `SdkExecutionAction`
  and `SdkResponseValidation`) instead of plan JSON text, so a function
  typed with it now gets the plan object. The new `toSdkPlan` gives the
  plan the executor passes, and
  `toSdkPlanActions` gives each write its `Uint8Array` instead of an array
  of numbers. `toSdkPlanJson` is deprecated; the root entry keeps it until
  the v6 major release.
- **A Brother printer that cannot print stops the job.** Printing directly from
  the browser reads the reply to the status request before each job:
  with no roll, an open cover, a cutter jam or a similar fault, the job ends as
  `failed` with the printer's own words, before the label is sent, where it was
  reported as printed. The connection stays open for another try, and
  `PrintResult` has the faults as `printerErrors`. On a connection kept open,
  the job and **Refresh status** no longer take a report about earlier labels
  for the reply. Connecting to a printer without a roll leaves the size of the
  label alone, where it set the width to 0.
- **Printer module errors and byte plans** (story E2-37), in the `/engine`
  exports. The printer SDK's `plan` and `statusPlan` return the plan as an
  object whose writes hold their bytes as `Uint8Array`s, and every export it
  refuses a call with throws the wire error `{ version: 1, code, message,
  details? }`. `PrinterSdkWasm.plan` and `statusPlan` now return
  `SdkProtocolPlan` and `SdkStatusPlan` objects (new types) instead of plan
  JSON text, and `SdkPlanAction.bytes` is `number[] | Uint8Array`;
  `toSdkPlanJson` writes the bytes back as arrays of numbers, so
  `executePlan` gets the same plan JSON. The printer methods and
  `sdkPlanExecutor` throw the module's wire error as the new
  `PrinterModuleError`, an `Error` with the code's fixed English message,
  `code`, `details` and the wire error as `wire`; the new
  `PRINTER_ERROR_CODES` lists the codes. Where the editor showed the
  module's text, it shows that message.
- **Print shop** on Home starts a design at a VistaPrint size for France, the
  United Kingdom or the United States, with its bleed and safe area: business
  cards, flyers, postcards, stickers, product labels, hang tags and thank-you
  cards. The package exports the sizes as `PRINT_PRODUCTS`, with
  `PRINT_PRODUCT_KINDS`, `PRINT_REGIONS`, `printProductSizes` and
  `preferredPrintRegion`.
- **File → Export print PNG** downloads the design in colour at 300 DPI with its
  bleed. The package exports it as `exportPrintPng(source, { dpi })`.
- `exportSvg` takes `bleed`, `text` and `css` options, and an inverted image is
  now inverted in the SVG.
- The bleed guide on the canvas is a line and no longer tints the artwork inside
  the trim edge. Text that shrinks to fit no longer loses the edge of its last
  letter.
- Asset sources: This browser, My Drive, the MakersBrain library (`mbs-assets`)
  and other external connections answer the same search and insert calls,
  with keys of the form `source:account:itemId`. `searchSources` searches the
  connected ones in parallel and names skipped and failed sources. Drive
  connects only on request, and Save offline keeps the cached Drive copy.
- Inserted graphics and fonts record their asset key and source. `.mbs.json`
  files keep embedding the artwork and carry the origins in the optional
  `resourceOrigins` map of `makersbrain.editor:state`, with the account part
  of the key left empty so a shared file never names the Drive account.
  Older files open unchanged.
- Catalog server settings (URL and token) load through
  `loadExternalResourceSettings`, ready for a Storage and sync screen.
- The Assets page is now the Assets chooser over the real sources: This
  browser, My Drive (skipped until connected), the MakersBrain library and
  external sources. The Fonts tab searches the full font catalog in place,
  catalog previews load with the connection's token, items (catalog items
  included) can be starred and filtered with **Favourites only**, graphics
  take a Photo, Logo or Line art rendering, and graphics can be dragged onto
  the label. **Import files** sits under the chooser. Home opens the same
  chooser and gives focus back to the button that opened it. The kind
  switcher is a tab list that follows the arrow keys.
- A source that fails or does not answer within a few seconds no longer
  holds back the others or raises an alert: the chooser names it once in a
  quiet line with Retry and stops asking it until Retry or the browser
  comes back online.
- Removing a saved graphic or font asks first. Saved designs are no longer
  removable from the chooser; the template manager deletes them.
- Changing the catalog server URL clears its token, which must be entered
  again, so a token is never sent to another host.
- Documents, autosaves and assets kept in this browser store resource
  origins without the Drive account, as files do; only the open document
  keeps the full key.
- My Drive items already cached in this browser show as offline. The cache
  is per account and per library, keyed by file id and version.
- Storage and sync opened from Home cannot insert into the design hidden
  behind Home.
- Deferred: category facets in the chooser (the older Assets panel's
  category filter) are not ported yet.
- **Storage and sync**, reachable from the chooser, Home and the File menu,
  holds the MakersBrain library server URL and token, the external
  connections and the My Drive library setup, which moved there from the
  Assets page.
- `LabelEditor` takes `assetLibrary`, `assetRevision` and
  `onStorageSettings`. Without `assetSources` it offers This browser and
  `resourceProvider` in the chooser. `insertGraphic` accepts a drop point.
  `searchSources` also returns `skippedSources`, and `searchAssetSources`
  is built on it.
- Deprecated: `AssetPanel` and the `personalAssets` and `personalPanel`
  props of `LabelEditor`. Until the next major release `personalPanel` still
  renders under the chooser, headed by `personalAssets.label`.
- `searchAssetSources` takes `timeout`, `exclude` and `onProgress` and
  reports `excluded` and `pending`; `markUnreachable`, `isUnreachable` and
  `forgetUnreachable` track failed sources for the session. External sources
  take `favorites`, catalog searches and blobs take an `AbortSignal`,
  `AssetInsertRequest` carries `profile`, and `providerSourceKind` and the
  placement path take the connection manager so both insert paths record
  the same origin kind.
- New Studio documents and templates use `.mbs.json` for local exports and Drive.
- Added optional Google Drive **Open with** support for a single Studio document.
- Replaced the side-panel tabs and the wide-screen pinned column with one
  inspector. Properties and Layers are its tabs; the tool rail opens Assets,
  Records and Printer in their place, each with a way back. `initialTab`
  also accepts `properties`.
- Studio Home is the landing page and replaces the New dialog. It offers a
  blank design, a label with its stock settings, a template, starting from
  data, the design in progress, recent browser designs and Assets. A reload
  returns to the editor when the user left it there.
- A Design, Data and Review switch in the document bar replaces the separate
  Data button and the working copy's own Data and Review buttons. The SVG
  and thermal rendering toggle moved into the status bar, and the bar wraps
  its printer controls only when they would not fit.
- Review is now a page over the hidden editor instead of three dialogs. Its
  Output tabs hold label printing, label sheets, La Poste sheets and file
  export. Back to Design and Escape return to the same selection, zoom and
  inspector page, and the hidden editor ignores its shortcuts.
- Drag from the top or left ruler to add a guide, Shift+R shows or hides the
  rulers, and M (or View > Measurements) shows the selection's distance to each
  trim edge. Measurements never print.
- New labels on Home and Media & zones without a printer can look up label
  stock by printer. Choosing one sets the size, shape and resolution and
  selects that printer.
- Added the Assets chooser (`AssetChooser`) for graphics, fonts and templates
  across This browser, My Drive, the MakersBrain library, external sources and,
  when one exists, Team assets. It searches only connected sources, names the
  skipped ones with a Connect button, reports a failing source without hiding
  the others, pages each source separately and offers only the actions a
  source declares. `LabelEditor` shows it on the Assets page when the host
  passes `assetSources`, and keeps the older Assets panel otherwise. Studio
  Home opens it as a page from Assets and from the Template card. The app has
  no production asset sources yet, so it still shows the older panel.

- The footer's `sdk-<version>` label is the Studio SDK's build, and its
  tooltip names both SDK builds: "Studio SDK `<name>` `<version>`, commit
  `<commit>`. Printer SDK `<name>` `<version>`, commit `<commit>`.", each
  followed by "(modified tree)" when it was built from a modified tree. The
  editor loads the Studio SDK and the printer SDK without its Studio code,
  so the app downloads one full engine. Where the engine worker cannot
  start, the Studio build shows as unknown.
- Printing renders each label to a page with the Studio SDK and plans the
  pages with the printer SDK. The SDK's 16 MiB JSON limit now applies to
  each document rendered, not to a whole batch request, and the pages of one
  plan may hold at most 50 MB of packed pixels (400 million dots). The
  direct route prints a larger batch as several jobs, in order, except with
  one cut after the complete job, which it refuses before anything prints.
  A batch the SDK refuses whatever its pages show (over 1,000 documents or
  255 labels, mixed rolls, a printer that cannot batch natively) is refused
  before any label is rendered, with the SDK's text. Batch documents are
  validated as single prints are. The engine exports `batchJobs`,
  `refusesBatch`, `pageBytes` and `MAX_PLAN_BYTES`, and a print route may
  offer `batchJobs`.
- The engine worker loads only the Studio SDK, and the page loads the
  printer SDK: a print renders its pages in the worker and plans them on the
  page, and the page instantiates the Studio module the worker compiled as
  its inline host, which holds no resource yet. The page compiles the small
  printer module itself and makes its first printer calls once, each in a
  task of its own. The engine exports `createStudioMethods`,
  `createPrintMethods`, `createInlineHost` and `warmUpPrinterMethods`;
  `createPrinterMethods` also plans pages (`planPages`), and the modules
  `serveEngine` takes are the Studio module alone.
- The inline host evaluates templates in the Studio module, synchronously
  (`evaluate`, which sends `now` as `currentDate`), with the results of the
  TypeScript evaluator, which the editor keeps using until E3; where that
  evaluator throws, it throws the Studio module's `template.*` error. The
  engine worker's warm-up makes the inline host's first `evaluate` calls, so
  the page's first call does not compile the module's functions; an instance
  whose first calls give other results is no inline host. The engine exports
  `evaluationContextJson`.
- The engine worker validates v6 documents in the Studio module
  (`validateV6` of the worker SDK, typed as `Engine.validate`): the bytes of a
  flat `.mbs.json` file or of a package's `document.json` resolve with the
  document or with at most 100 `EngineError`s of the validation's codes, and
  the call rejects only with an `EngineError`. Nothing calls it before E3.
  A document over 16 MiB reaches the worker and the module as its first
  16 MiB and one byte, which the module refuses with the same
  `document.too_large` result, so the module's memory does not grow with it.
  `/engine` exports the engine contract (`engine.ts`): `Engine`,
  `PrinterClient`, `EngineError`, `isEngineError`, `crashedError`, their
  request and result types and the worker message types. Those types name
  the v6 model types (`StudioDocument` and others), which no entry point
  exports until E3. `createPrinterSdk`, `createWorkerSdk` and
  `startWorkerSdk` return a `BrowserSdk` with `validateV6`
  (`StudioValidator`). Both are provisional: E3 replaces them with the
  `Engine` object, whose `validate` this is.

- Split structural and standalone editor styles so the reusable package remains
  independent of MakersBrain UI and no longer injects a theme on import.
- Added the optional MB UI/Shadcn semantic adapter and applied it, including the
  canonical brand lockup and native light/dark palettes, to the hosted PWA.
- Added clean-package and browser acceptance for both styling modes.
- Each layer of the editor package has an entry point:
  `@makersbrain/studio-editor/model`, `/core`, `/engine`, `/persistence`,
  `/formats`, `/output`, `/sources` and `/data`. One loads its layer and the
  layers below it, without the Svelte components. `/model` and `/core` load
  in plain Node; `/output` and `/sources`, like the root entry, import JSON
  and need a bundler. The root entry keeps every export.
- `LabelEditor` takes its services through Svelte context: the host calls
  `setStudioServices` with a `StudioServices` object, grouped as `printing`
  (`sdk`, `materializer`, `printers`, `printerId`, `onPrinter`), `assets`
  (`resourceProvider`, `sources`, `library`, `revision`) and `host`
  (`onStorageSettings`, `onOpenTemplate`, `onChooseData`, `persistData`).
  `getStudioServices` and `resolveServices` are exported too.
- Deprecated: the service props of `LabelEditor` (`sdk`, `materializer`,
  `resourceProvider`, `assetSources`, `assetLibrary`, `assetRevision`,
  `printers`, `printerId`, `onPrinter`, `onStorageSettings`,
  `onOpenTemplate`, `onChooseData` and `persistData`). They keep working
  until the next major release, and a prop wins over the same service given
  through `setStudioServices`.
- The adapter from the SDKs' WebAssembly modules is in `/engine`:
  `createPrinterSdk(studio, printers, { diagnostics, onCall })` adapts the
  Studio SDK's module and the printer SDK's module that the host loads
  (`StudioSdkWasm` and `PrinterSdkWasm` type them), and the package depends
  on neither `@makersbrain/studio-sdk` nor `@makersbrain/printer-sdk`.
  `createPrinterMethods(printers)` makes the printer methods of the printer
  module alone. `BrowserSdk.buildInfo` is the Studio SDK's build and
  `printerBuildInfo` the printer SDK's; `sdkBuildTitle` writes the footer's
  tooltip. On the unreleased layer entry points,
  `isSheetPlan`, `SheetPlan`, `SheetPlanInput`, `SheetOptions`,
  `SheetDefinition`, `SheetGridDefinition`, `SheetExplicitDefinition`,
  `SheetSlot`, `SheetFillOrder`, `SheetExporter` and `SheetDiagnostic`
  moved from `/output` to `/engine`, and `assertDocumentReadyForOutput` to
  `/core`. The root entry is unchanged.
- The data file readers are in the package. `/data` exports
  `openDataFile(file, signal, workers)` with its `DataFileWorkers` types,
  `dataFileAccept`, `maxDataFileBytes`, the data table limits and helpers
  (`maxRows`, `maxColumns`, `maxCells`, `maxCellLength`, `maxTables`,
  `checkShape`, `tableBuilder`, `normalizeTable`, `quotedIdentifier`) and
  the worker protocol (`FileRequest`, `FileReaderUrls`, `FileReply`,
  `FileRequestHandler`, `installFileWorker`, `replyToFileRequest`). The
  readers are worker entries that the host starts: `/data/workers/text`,
  `/excel`, `/parquet`, `/sqlite` and `/duckdb`. SQLite and DuckDB load
  their WebAssembly from URLs the host sends with each request.
  `@duckdb/duckdb-wasm`, `sql.js`, `hyparquet`, `hyparquet-compressors`,
  `ssf` and `fflate` are optional peer dependencies: install the ones of
  the readers you start.

## 0.1.0 - 2026-08-29

- Added the reusable Svelte 5 editor and installable offline PWA.
- Added canonical v4 SDK adapters, persistence, templates, and print routes.
- Added the synthetic licensed catalogue and publication policy checks.
- Added a usable IndexedDB document library, editable guides and view controls.
- Made pending WebUSB response reads cooperatively cancellable.
- Added aspect-preserving resize, template transform controls, capability-based
  media limits, library rename/delete, themes, private collection export, and
  offline PDF/File System Access browser acceptance.
- Added package-consumer, notices, PWA update, checksum, and release gates.
