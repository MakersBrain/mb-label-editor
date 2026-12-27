<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Studio as a universal design editor

**Goal.** Studio opens, creates and edits any fixed-layout design, such as a
label, a sheet of labels, a card, a flyer, a poster, a multi-page leaflet or a
cut file. It exports each one to the formats that design needs and prints it
on any supported output. Thermal labels stay one output among several and
keep working exactly as today.

**Later: a flow mode.** Long text that flows across pages, such as a letter,
an invoice or a booklet, becomes a second mode of the same document (section
2.1). It is not a separate word-processor product. The first release builds
only the model it needs.

**Out of scope.** Tracked changes, a spreadsheet and pixel painting. Data
already comes from CSV, Excel, SQLite, Parquet, JSON and Google Sheets, and
that does not change.

This plan replaces the **Add pages** and **Export and edit PDFs** stages of
[step 4 of the Studio roadmap](mb-studio-plan.md#4-open-and-edit-pdf-and-illustrator-files).
The **Edit artwork** and **Fill and sign forms** stages stay there. They
become format adapters (section 5).

## 1. What ties Studio to labels today

| Area | Current state | Where |
| --- | --- | --- |
| Document | `LabelDocument` v4 has one `media` and one flat element list. It has no pages. | [model.ts](../packages/studio-editor/src/model/model.ts) |
| Page and printer | `media` mixes page geometry (size, bleed, safe area) with printer facts (`dpi`, `printableBounds`, `shape: round/continuous`, `continuousSettings`). | `Media` in model.ts |
| Units | Millimetres only (`unit: 'mm'`). | model.ts, `assertV4Document` |
| File format | `.mbs.json` is the SDK v5 canonical projection plus editor metadata. Resources are embedded as base64. The whole document, artwork included, goes into the SDK as one JSON request, so batch PDF export has to split requests to stay under 16 MiB. | [files.ts](../packages/studio-editor/src/formats/files.ts), [sdk-document.ts](../packages/studio-editor/src/engine/sdk-document.ts), [batch-pdf.ts](../packages/studio-editor/src/output/print/batch-pdf.ts) |
| Import | PNG, JPEG and SVG are kept. Other images are rasterised to PNG. An SVG becomes one path, QR code or barcode. Only the first PDF page is imported, as a raster image. PPTX conversion is a separate Python tool. | [imports.ts](../packages/studio-editor/src/formats/imports.ts), `importFirstPdfPage`, [pptx-to-label](../tools/pptx-to-label/) |
| Rendering | The SDK renders to a grey raster, then dithers it to a 1-bit `MonoRaster`. It already uses resvg, hayro and rustybuzz. | `mb-printer-sdk/crates/mb-printer-core/src/render.rs` |
| Export | SVG is vector, written in TypeScript. PNG and PDF come from the SDK and are monochrome rasters. Batch PDFs merge these with pdf-lib. | [svg-export.ts](../packages/studio-editor/src/formats/svg-export.ts), batch-pdf.ts |
| Printing | SDK protocol plans for Phomemo M110 and Brother, sent over Web Bluetooth/WebUSB, the local `mb-printer` API or `mb-print-cloud`. Classic A4/Letter label sheets go through PDF. The SDK has an IPP codec, SNMP and discovery, but no job submission. | [print/](../packages/studio-editor/src/output/print/), [sheets/](../packages/studio-editor/src/output/sheets/), `mb-printer-core/src/ipp.rs` |
| SDK crate | `mb-printer-core` holds the document schema, the template materialiser, the renderer, PDF import, export, sheets and La Poste. It also holds the printer protocols, capabilities, IPP, SNMP, discovery and probing. | `mb-printer-core/src/lib.rs` |
| Two document models | The editor's `LabelDocument` v4 is richer than the SDK's v5 `Document`. The SDK has no paths, polygons, stars, gradients, patterns, dashes or rounded corners. `sdk-document.ts` (645 lines) and `editor-metadata.ts` (593) translate between the two, and store editor-only data in `extensions["makersbrain.editor:state"]`. `thermal-svg.ts` (192) and `thermal-qr.ts` (40) turn shapes the SDK cannot draw into SVG resources before printing. | `packages/studio-editor/src/engine/`, `mb-printer-core/src/document.rs` |
| Logic written twice | Template evaluation is in `template/evaluate.ts` and in Rust `template.rs`. Record materialisation is in `template/materialize.ts` and in `materialize.rs`. SVG output is in TypeScript (`svg-export.ts`, `text-runs-svg.ts`), while PNG and PDF are in Rust. | `template/`, `svg-export.ts` |
| WASM boundary | About 30 functions take the whole document as a JSON string, with its base64 artwork, and run on the main thread. | `mb-printer-wasm/src/lib.rs`, `apps/pwa/src/sdk.ts` |
| Code organisation | One package entry exports about 100 symbols. `Canvas.svelte` has 2,546 lines, `App.svelte` 1,474, `LabelEditor.svelte` 1,147 with about 30 props (some deprecated), and `Inspector.svelte` 969. The `PrinterSdk` interface mixes validation, rendering, export, protocol planning, status, PDF import and La Poste. | `src/index.ts`, `ui/components/`, `engine/sdk-types.ts` |
| UI | Media, dithering, density and printer panels are always shown, and the copy talks about labels. | `LabelEditor.svelte`, `MediaPanel.svelte`, `Inspector.svelte` |

Elements are already general: text with styled runs, images, SVGs, shapes,
paths with boolean operations, barcodes, QR codes and groups. Data batches
and templates are also general. Most of this work is in the document model,
rendering and I/O, not in the canvas.

## 2. Document model v6

Agree the schema with `../mb-printer-sdk` before changing the native file, as
the roadmap requires. Per [step 3](mb-studio-plan.md#3-rename-to-studio-before-the-ui-port),
there is no compatibility with older files. Known v5 files are converted
once, and Studio does not open v5 files (decision D6).

- [ ] **Pages.** `StudioDocument { pages: Page[]; stories: Story[]; resources; fonts; swatches; template?; outputs: OutputProfile[] }`.
      Each `Page` has its own `size`, `bleed`, `safeArea`, `background`,
      `paperColor`, `zones` and `elements`. A label is a one-page document.
      A record batch still multiplies pages at output time and is not stored
      as pages.
- [ ] **Separate the page from the printer.** Move `dpi`, `printableBounds`,
      continuous media settings, density and dithering defaults into an
      `OutputProfile` (section 6). The page describes only geometry and
      artwork, so a design can go to a thermal printer, an office printer
      and a PDF without being edited. The trim shape (rectangle or round)
      stays on the page, because a round sticker is round in a PDF too
      (decision W1).
- [ ] **Units.** Store micrometres internally, as the sheet code already does.
      Let each document choose the units it displays: mm, cm, in, pt or px at
      a stated DPI.
- [ ] **Colour.** Swatches and colour values as in section 4.
- [ ] **Rename.** `LabelDocument` becomes `StudioDocument`, `LabelElement`
      becomes `Element` and `LabelEditor` becomes `StudioEditor`. Do this in
      the same change as v6 so the names change only once.

### 2.1 Prepare for flow mode, build it later

Apple Pages has the same split: a document is either "page layout" or "word
processing". InDesign and Affinity Publisher get the same result with
threaded frames and a primary text frame on a master page. Studio can follow
the same pattern without a second editor:

- **Store text in stories, not inside frames.** A `Story` holds paragraphs
  and runs. A text frame shows part of one story, and frames can be threaded
  together. Today's text box is a story with one frame. v6 should already
  store text this way, so flow mode needs no format change.
- **Master pages.** A page can follow a master page, which supplies headers,
  footers, page numbers and the main text frame.
- **Flow mode** turns on automatic pages: when the main story overflows,
  Studio adds pages from the master. It also adds paragraph and character
  styles, lists, simple tables and inline images.
- **One layout engine.** Pagination must be the same on screen, in the PDF
  and in print. Today the canvas uses the browser's text layout and the SDK
  uses rustybuzz. Flow mode needs one engine in the render crate, for example
  parley or cosmic-text (both MIT/Apache-2.0). The canvas would then draw
  the lines that engine produces.

Fixed layout ships first. Flow mode starts only when invoices, letters or
booklets are a real workflow.

## 3. Code architecture

This builds on the completed [code refactoring plan](code-refactoring-plan.md),
which already extracted the download, print execution, persistence, asset
and metadata boundaries. Four rules drive the target structure:

1. **One schema.** The v6 JSON Schema is the only definition of a document.
   Rust and TypeScript types are generated from it. The editor edits that
   document directly, with no translation layer.
2. **One implementation of each rule.** Text layout, template evaluation,
   materialisation, imposition, colour conversion and every output format
   are written once, in Rust. TypeScript calls them. The browser canvas is
   the only other renderer, and it is used only for editing.
3. **Dependencies point one way.** The model and the editing logic are at the
   bottom, then services, then the UI, then the app. A lower layer never
   imports a higher one, and lint enforces it.
4. **A registry wherever the product grows.** Element kinds, formats, output
   targets, printer languages, transports, asset sources and data sources
   plug in without changing the code around them.

### 3.1 Refactoring map

| Today | Problem | Becomes |
| --- | --- | --- |
| Editor `model.ts` (v4) and SDK `document.rs` (v5), joined by `sdk-document.ts`, `editor-metadata.ts`, `thermal-svg.ts` and `thermal-qr.ts` (about 1,500 lines) | Two models. Data hidden in an extension. Shapes printed as SVG pictures. | One v6 schema with generated types. The renderer draws every element kind natively. The four files are deleted. |
| `template/evaluate.ts` and `template.rs`, `template/materialize.ts` and `materialize.rs` | Two implementations that must agree. | Rust only. The canvas calls the engine synchronously for live previews (3.3). |
| `svg-export.ts`, `text-runs-svg.ts` | Output written outside the renderer. | SVG backend in the render crate. |
| `PrinterSdk` interface and `apps/pwa/src/sdk.ts` (538) | One interface for unrelated jobs. The adapter lives in the app. | `Engine` (rendering) and `PrinterClient` (printers), both in the package. The PWA only configures them. |
| WASM functions taking whole-document JSON on the main thread | Artwork sent with every call. The 16 MiB budget workaround. The UI blocks during exports. | Resources registered once by hash. Heavy calls run in a worker (3.3). |
| `files.ts`, `imports.ts`, `browser-files.ts`, the PWA's `document-files.ts`, and the export functions in `App.svelte` | One code path per format. | `formats/` registry (section 5). |
| `print/`, `cloud-print/`, `continuous-media.ts`, `sheets/`, `laposte/`, and the print-route state in `App.svelte` | Output logic spread between the package and the app. | `output/`: profiles, targets and jobs. Sheet planning is already in Rust (`sheet.rs`). TypeScript keeps only the presets. |
| `src/index.ts` with about 100 exports | No visible layers. | One subpath export per layer (3.4). |
| `Canvas.svelte`, `LabelEditor.svelte`, `Inspector.svelte`, `App.svelte` | Very large components. Element types handled in `switch` statements. | Element kind registry, a split canvas and services passed in through context (3.5, 3.6). |
| `AssetPanel.svelte` (1,086) and the deprecated `LabelEditor` props | Deprecated. | Deleted in the v6 major release. |
| `mb-printer-core` | Rendering and printers in one crate. | `mb-studio-render` and `mb-printer-core` (3.2). |

### 3.2 Rust repositories and crates

Two SDK repositories (settled 2026-12-20). Neither depends on the other.
The model sits behind a cargo feature, so a consumer that only validates documents does not compile
the renderer.

```text
mb-studio-sdk/                   new; extracted from mb-printer-sdk with history
  schema/studio-v6.schema.json   the only document definition, including OutputProfile
  fixtures/                      documents, scenes, PDF/SVG/PNG outputs
  tools/convert-v5               one-time converter (D6), deleted after the conversion
  crates/
    mb-studio-render             feature "model": types, validation, limits
                                 default features add layout, templates, scene, backends,
                                 import, imposition and colour
    mb-studio-wasm               bindings, published as @makersbrain/studio-sdk (large, loaded when needed)

mb-printer-sdk/                  keeps its name; printers only, never sees a document
  fixtures/                      protocol plans, captures, hardware matrix
  crates/
    mb-printer-core              capabilities, media, rasters and dithering, page languages,
                                 status, IPP, SNMP, discovery
    mb-printer-executor          unchanged
    mb-printer-native            unchanged
    mb-printer-agent(-proto)     unchanged
    mb-printer-wasm              bindings, still @makersbrain/printer-sdk (small)
```

| Consumer | Pins |
| --- | --- |
| Studio editor (`mb-studio`) | both SDKs. Its `output/` layer is the browser job glue. |
| `mb-printer-cli` | both, because its document commands render. |
| `mb-printer-agent`, `mb-printer-emulator`, `mb-printer-research` | `mb-printer-sdk` only. The agent receives rendered pages from the cloud (section 6). |
| A future cloud preview or Drive thumbnail service | `mb-studio-sdk` only. |

Rules for the boundary between the two repositories:

- [ ] **No normal dependency in either direction.** `mb-printer-core` defines
      its input pages as plain buffers (width, height, stride, pixel format,
      bytes). The job glue wraps the renderer's output in them without
      copying.
- [ ] **The document owns the profile, the printer owns its meaning.**
      `OutputProfile` is part of the v6 schema in `mb-studio-sdk`. Its printer
      fields (model id, media preset id, density) are strings that
      `mb-printer-core` validates when the job is prepared.
- [ ] **End-to-end fixtures live in `mb-studio-sdk`.** That repository takes a
      pinned dev-dependency on `mb-printer-core` for its tests only. The
      thermal byte-identical check (document to packed raster) runs there.
- [ ] **Each repository has its own versions and pin process.** Generalise
      `scripts/pin-sdk.mjs` and `.github/sdk-ref` to two named refs, and do the
      same for `mb-printer-cli/scripts/pin_sdk.sh`. The workflows still refuse
      a pin that is not on each SDK's `main`.
- [ ] **Extract with history.** Move `document`, `template`, `materialize`,
      `render`, `export`, `importer`, `pdf_import`, `resources`, `sheet` and
      `laposte`, the v5 and v6 schemas, `tools/convert-v5` and their
      fixtures into `mb-studio-sdk` with `git filter-repo`, so blame and
      history survive.
      Add the repository as a submodule of the root `makersbrain` repository.

`mb-studio-render` modules:

```text
model/      generated types, validation, limits, resource store by hash
template/   expressions, derived fields, record materialisation
layout/     shaping and line breaking, frames, auto-height and shrink-to-fit;
            later threading and pagination (flow mode)
scene/      Scene: pages of positioned paths, glyph runs, images and clips,
            with colours converted for the output profile
impose/     sheets, n-up, crop and registration marks, bleed
backend/    raster (RGBA), pdf, svg, cut (DXF, SVG layers)
import/     pdf (hayro, later PdfCraft), svg (usvg), laposte
colour/     swatches, spot channels, ICC conversion
```

Every output follows one pipeline:

```text
Document + record + OutputProfile
  -> template::materialize   fields resolved
  -> layout                  text broken into lines, frames sized
  -> scene                   one PageScene per page, colours converted
  -> impose (optional)       pages placed on sheets, with marks
  -> backend                 RGBA raster | PDF | SVG | cut file
```

The scene is an intermediate representation of each page. Every backend
draws the same scene, so a PDF, a PNG and a printed label match. Tests can
compare scenes instead of pixels. If flow mode needs it later, the canvas
can draw from the same scene.

`mb-printer-core` modules:

```text
capabilities/, media/   models, presets, media matching
raster/                 grey and mono rasters, dithering (the only place it happens)
language/               trait PageLanguage: brother, phomemo; later zpl, tspl, escpos
plan/                   Plan and actions (today's protocol.rs)
status/, ipp/, snmp/, discovery/, probe/
```

```rust
pub enum PrinterPage { Mono(MonoRaster), Grey(GrayRaster), Rgba(RgbaRaster), Pdf(Vec<u8>) }

pub trait PageLanguage {
    fn id(&self) -> LanguageId;
    fn accepts(&self) -> PageKinds; // which PrinterPage variants it can plan
    fn plan(&self, pages: &[PrinterPage], options: &JobOptions) -> Result<Plan, PlanError>; // each page carries its media
    fn status_plan(&self) -> Option<Plan>;
    fn parse_status(&self, frames: &[&[u8]]) -> Result<PrinterStatus, StatusError>;
}
```

Transports stay where they are: in `mb-printer-native` for Rust and in
`browser-transports.ts` for the browser. A transport never knows the
page language.

- [ ] **Job glue, not a crate.** The CLI and the WASM bindings each hold a
      short `job` module: render the pages for the profile, prepare them
      (`raster::prepare` dithers for thermal), plan them with the page
      language, then execute the plan.
- [ ] **Move `mb-printer-cli`** from `mb_printer_core::{Document, export}`
      and its `pdf_import`, `laposte`, `template` and `sheet` imports to
      `mb-studio-render`. Its protocol, capabilities, raster, SNMP and limits
      imports stay on `mb-printer-core`.
- [ ] **Generate the types.** Rust types come from the generator behind
      today's `schema_types_generated.rs`. TypeScript types come from
      json-schema-to-typescript and go to `src/model/generated.ts`. CI fails
      when either is out of date.
- [ ] **Two WASM packages.** The render package is large because of fonts,
      hayro and resvg. The printer package is small. The PWA loads each one
      only when it is needed.

Rendering rules:

- [ ] Render each page to **RGBA** at any DPI. Thermal output stays
      byte-identical for text in the bitmap face (`bitmap-8x8`) and for every
      element that is not text: check it against the SDK's shared
      packed-raster fixtures. Text in an outline font is laid out by the new
      engine (spike S2), which changes line breaks and no longer rounds font
      sizes to whole dots, so its fixtures are re-baselined once, in phase 4,
      and stay byte-identical from then on (decided 2026-12-21).
      Each output profile has a page `raster` default (`dither`, `threshold`)
      for `raster::prepare`; an image's `rasterHint` overrides it for that
      image.
- [ ] Add a **vector PDF backend**, for example krilla (MIT/Apache-2.0). It
      must support multiple pages, physical page sizes, selectable text with
      embedded font subsets, paths, gradients, images, spot colours and output
      intents (section 4). Embed the Studio package so Studio can reopen the
      PDF with full editing.
- [ ] Draw every v6 element kind natively in the scene, including paths,
      polygons, stars, gradients, patterns, dashes and rounded corners.

### 3.3 Engine API across WASM

The 31 JSON-string functions become a small stateful API. Artwork crosses the
boundary once. The document structure, which is small without the artwork,
travels with each call. The contract is
`packages/studio-editor/src/engine/engine.ts` (types only, internal until E2),
and mb-studio-sdk's `docs/engine-api.md` names the Rust export behind each
method and maps each of today's 31 functions to a method or drops it (E1-09).

```ts
interface Engine {
  readonly buildInfo: BuildInfo;
  putResource(sha256: Sha256, mediaType: string, bytes: Uint8Array, call?: EngineCall): Promise<void>; // once, transferred
  // Inline host: synchronous, small, for the canvas while editing
  evaluate(source: string, context: EvaluationContext): string;
  measureText(request: TextFrameRequest): TextMetrics; // frame, story, fonts, dpi, record (E2-41)
  // Worker host: asynchronous, heavy
  validate(json: Uint8Array, options: ValidateOptions, call?: EngineCall): Promise<ValidationResult>;
  measure(document: StudioDocument, options: MeasureOptions, call?: EngineCall): Promise<MeasureResult>;
  renderPage(document: StudioDocument, page: Id, options: RenderOptions, call?: EngineCall): Promise<RgbaImage>;
  export(document: StudioDocument, request: ExportRequest, call?: EngineCall): Promise<Uint8Array>; // pdf, svg, png, cut
  materialize(document: StudioDocument, request: MaterializeRequest, call?: EngineCall): Promise<StudioDocument[]>;
  planZoneBatch(document: StudioDocument, request: ZoneBatchRequest, call?: EngineCall): Promise<ZoneBatchPlan>;
  materializeZoneBatch(document: StudioDocument, request: ZoneBatchMaterializeRequest, call?: EngineCall): Promise<StudioDocument[]>;
  planSheet(request: SheetPlanRequest, call?: EngineCall): Promise<SheetPlan>;
  importPdf(bytes: Uint8Array, options: PdfImportOptions, call?: EngineCall): Promise<ImportedContent>;
  importLaPoste(bytes: Uint8Array, options: LaPosteImportOptions, call?: EngineCall): Promise<LaPosteStamp[]>;
}

interface PrinterClient {
  readonly buildInfo: PrinterBuildInfo;
  definitions(): Promise<PrinterDefinition[]>;
  mediaPresets(model: string): Promise<MediaPreset[]>;
  matchMedia(model: string, reported: { widthMm: number; lengthMm: number }): Promise<MediaPreset | undefined>;
  prepare(pages: PrinterPage[], raster: RasterSettings): Promise<PrinterPage[]>;
  // Each PrinterPage carries its media, which plan checks against the model's.
  plan(model: string, pages: PrinterPage[], options: JobOptions): Promise<ProtocolPlan>;
  statusPlan(model: string): Promise<ProtocolPlan | undefined>;
  parseStatus(model: string, frames: Uint8Array[]): Promise<PrinterStatus>;
  execute: ProtocolPlanExecutor;
}
```

- [ ] **What the editor calls today.** Beyond the first draft of this API:
      `validate`, `measure` (fit-content continuous labels), the zone batches,
      `planSheet` for the sheet preview, `importLaPoste` and `buildInfo` on both
      clients, plus `matchMedia` on `PrinterClient`. `measureText` takes the
      frame, the story it shows, the fonts that story names, the profile's dpi
      for the `bitmap-8x8` face and the selected record's values, not the
      document: reading a 200-page document alone costs about the 16 ms
      keystroke budget at 4x ([E2-41](spikes/e2-41-measure-text.md)). `plan`
      takes the printer model, which the draft left out. `prepare` turns pages
      into the dots that print, for the thermal preview, because dithering
      happens only in `mb-printer-core` (3.2). `materialize` takes record
      indices or rows, because a job's rows need not be saved with the design
      (W13). `JobOptions` carries the operator's extra feed before and after
      each continuous label (`extraFeedBefore`, `extraFeedAfter`), which the
      print panels send today and which is not the profile's layout margins.
- [ ] **Two hosts, one module.** The same WASM module runs inline on the main
      thread for small synchronous calls, such as template previews while
      typing and text metrics, and in a worker for renders, exports, imports
      and batches. Each host keeps its own resource store, keyed by hash: the
      inline host keeps the fonts its calls read (`putResource` takes the
      media type), the worker every resource. The worker compiles the module,
      makes each inline call once, then posts the compiled module to the
      page, which only instantiates it (spike S3); until Firefox and Safari
      are proven, the inline host may compile the module itself.
      PDF import (hayro) is a second module that only the worker loads.
      `PrinterClient` runs on the page, where the transports are.
- [ ] **Worker messages** carry only structured-clone data and transferable
      buffers: requests, cancellation, progress, results and errors. An
      `AbortSignal` and a progress callback stay on the page (`EngineCall`).
      A type test checks every message; proving the worker host in every X1
      browser is E2's work.
- [ ] Errors use the typed codes in section 8.2 of the
      [architecture review plan](label-printing-editor-architecture-plan.md):
      every method rejects (or, inline, throws) an `EngineError`, which
      `isEngineError` checks.
- [ ] **Open for E2 and E4.** An image's `rasterHint` overrides the
      profile's `raster` for that image, but `prepare` and `plan` take one
      setting per call; the fuller fix is an optional list of regions, each
      with its own setting, on grey and RGBA `PrinterPage`s. `measureText`
      no longer sends the whole document: E2-41 narrowed it to one frame's
      request (`TextFrameRequest`). `prepare` and `plan` run on the page:
      measure a 1,000-record batch, and if it stalls, run the printer module
      in the worker too and keep only `execute` on the page.
      Contract fixtures cover every exported error code (8.2).
      `EvaluationContext` lives in `core/template/context.ts` (E2-26), apart
      from `core/template/evaluate.ts`, which E3 deletes.

### 3.4 TypeScript layers

Keep **one npm package**. Studio has one developer, and separate packages
would add release steps and the stale-`dist` problem recorded in the
[refactoring progress](code-refactoring-progress.md). Split the package into
layer folders, enforce the import rules with lint, and give each layer its own
subpath export.

```text
packages/studio-editor/src/
  model/        generated v6 types, ids, document index, units, invariants
  core/         commands, history, selection, geometry, paths, booleans, snapping,
                text runs, clipboard codec, element kinds (data part)
  engine/       Engine and PrinterClient, the two WASM hosts, resource store
  persistence/  IndexedDB: documents (structure only), blobs by hash, autosave,
                jobs, preferences
  formats/      FormatRegistry and adapters
  output/       OutputProfile, ExportService, PrintService, PrintTarget
                implementations, transports, job journal and recovery
  sources/      asset sources, registry, external resources, catalog client, fonts
  data/         data sources, query, mapping, file workers (the host app starts them)
  services.ts   StudioServices: the one object the UI receives
  ui/           Svelte only: EditorStore, canvas, panels, dialogs, element views
```

| Layer | May import | Runs in |
| --- | --- | --- |
| `model` | nothing | Node and the browser |
| `core` | `model` | Node and the browser. No DOM. |
| `engine`, `persistence` | `model`, `core` | browser |
| `formats` | `model`, `core`, `engine`, `persistence` | browser, no Svelte |
| `sources`, `output`, `data` | `model`, `core`, `engine`, `persistence`, `formats` | browser, no Svelte |
| `ui` | all of the above. Services come through `services.ts`. | browser |
| `apps/pwa` | the package's public entry points only | browser |

- [ ] Enforce the table with ESLint `no-restricted-imports` overrides for
      each folder. ESLint already supports this, so no new dependency is
      needed. Unit tests for `model` and `core` run in Node.
- [ ] Only `ui` may import Svelte or a runes module (`.svelte.ts`). A lower
      layer that needs reactive state uses a plain interface, and the
      reactive wrapper lives in `ui`.
- [ ] The data file workers live in `data/workers/`, and the host app starts
      them with its bundler. Their heavy readers (DuckDB, sql.js, hyparquet)
      are optional peer dependencies.
- [ ] A `core` function that needs measurement or rendering takes it as a
      parameter, for example `measure: TextMeasurer`. It never imports
      `engine`.
- [ ] Entry points: `@makersbrain/studio-editor` (UI and services), plus
      `/model`, `/core`, `/engine`, `/persistence`, `/formats`, `/output`,
      `/sources` and `/data`, and `/data/workers/*` for the worker entries.
- [ ] Publish a layer as its own package only when a second consumer needs it
      without the UI, for example a Node export tool or a cloud preview worker.

### 3.5 Element kinds and the editor UI

Each element type is registered once. Adding a table, a form field or a
threaded text frame then needs one new entry, with no edits to the
`switch` statements in Canvas, Inspector or the commands.

```ts
// core/kinds/: data only, no Svelte
interface ElementKindModel<E extends Element> {
  type: E['type'];
  create(defaults: ToolDefaults, at: Point): E;
  bounds?(element: E): Bounds;                     // when the transform is not enough
  commands?: Record<string, CommandFactory<E>>;    // path nodes, text runs, ...
}
// ui/kinds/: views
interface ElementKindView<E extends Element> {
  type: E['type'];
  view: Component<{ element: E; context: CanvasContext }>;
  inspector: Component<{ element: E; editor: EditorStore }>;
  tool?: ToolDefinition;                           // tool rail entry and drawing behaviour
}
```

```text
ui/canvas/
  Viewport.svelte          zoom, pan, rulers, fit
  PageView.svelte          one page: background, paper colour, bleed, safe area, zones
  ElementLayer.svelte      draws each element through its kind's view
  overlays/                selection and handles, node editor, pen, guides, measure
  interaction.svelte.ts    today's canvas-interaction.svelte.ts
  ProofPreview.svelte      today's ThermalPreview, generalised: the engine render
                           for the selected output profile
```

- [ ] `EditorStore` gains `activePageId`. Selection belongs to a page and
      history to the document. Commands take a page id, which defaults to
      the active page. Element ids are unique across the document, and the
      document index maps each id to its page.
- [ ] `StudioEditor` (today's `LabelEditor`) receives `services: StudioServices`
      through Svelte context, plus a few layout props and snippets. This
      replaces about 30 props.
- [ ] The Inspector shows the sections of the selected element kinds, then the
      sections for the output profile (thermal, print marks, spot channels).

### 3.6 PWA composition

`App.svelte` is the composition root today. It also holds print routes, the
cloud session, the local API and continuous-print preferences. Split it so
that integrations register into the registries and `App.svelte` only lays
out the page.

```text
apps/pwa/src/
  main.ts
  app/
    create-app.svelte.ts  builds StudioServices: engine, printer client, registries,
                          persistence, preferences
    routes.svelte.ts      Home, Design, Data, Review, Assets
  integrations/
    google-drive/         a storage location, an asset source, the Open with launch
    google-sheets/        a data source and the Review handoff
    local-agent/          print targets for the mb-printer agent
    cloud-print/          the cloud print target
  home/, review/, storage/
  App.svelte              layout only
```

### 3.7 Data flow

```text
Open      file, Drive or template
            -> FormatRegistry.open (adapter chosen by extension and content)
            -> StudioDocument structure + blobs
            -> persistence stores blobs by hash; engine.putResource
            -> EditorStore.replace -> history

Edit      UI -> command (core) -> new immutable document -> history
            -> canvas, and autosave of the structure only

Output    document + pages, records and copies + OutputProfile
            -> OutputService
               file      engine.export -> download or Drive save
               thermal   engine.renderPage -> PrinterClient.plan -> Bluetooth, USB, agent or cloud
               system    engine.export(pdf) -> browser print dialog
               IPP, raw  engine.export or renderPage -> agent
```

### 3.8 Extension points

| Extension | Lives in | Today |
| --- | --- | --- |
| Element kind | `core/kinds/`, `ui/kinds/` | `switch` statements in Canvas, Inspector and `sdk-document.ts` |
| Format adapter | `formats/` | `imports.ts`, `files.ts`, `App.svelte` |
| Output target | `output/targets/` | Print routes in `App.svelte` |
| Render backend | `mb-studio-render/backend/` | `export.rs`, monochrome only |
| Printer language | `mb-printer-core/language/` | One protocol module per vendor |
| Transport | `browser-transports.ts`, `mb-printer-native` | Exists |
| Asset source | `sources/` | Exists |
| Data source | `data/` | Exists |

## 4. Colour

### 4.1 Where colour spaces and profiles are used

| Space or profile | Used for |
| --- | --- |
| **sRGB** | Web, most screens and phone photos. Consumer inkjet and laser drivers expect it, and Canva and Figma work in it by default. |
| **Display P3** | Apple devices and recent phones (wide gamut). Figma offers it per file, and CSS has `color(display-p3 ...)`. |
| **Adobe RGB, ProPhoto RGB** | Photographers: high-end photo printing and raw editing. |
| **CMYK with a printing-condition profile** | Offset and digital print shops. The profile depends on the press and the paper. In Europe: FOGRA39 (ISO Coated v2), FOGRA51 and FOGRA52 (PSO Coated v3, PSO Uncoated v3, from ECI). In the US: GRACoL 2013 (CRPC6) and SWOP for magazines. In Japan: Japan Color 2001. |
| **Grey (Gray Gamma 2.2, dot gain)** | Black-and-white print and newspapers. |
| **1-bit** | Thermal labels, laser engraving, stencils, screen-print films. |
| **Spot colours** | Brand colours, one- and two-colour jobs, screen printing, foil, varnish and white ink. Pantone (graphics), RAL (paints and industry) and HKS (Germany). Print-and-cut cutters use a spot named `CutContour` for the cut path. |
| **Lab and OKLCH** | Device-independent values used to convert and compare colours. CSS has `lab()` and `oklch()`. |
| **Vendor profiles** | Sublimation, DTF and decal printing use a profile from the ink or paper vendor for each printer. |

### 4.2 What other software offers

- **Adobe Illustrator and InDesign:** RGB or CMYK documents, working spaces,
  assign and convert profile, process, global and spot swatches, Pantone books
  (an extra subscription since 2022), soft proofing, overprint and separations
  preview, and PDF/X export with an output intent and a rendering intent.
- **Affinity Designer and Publisher:** RGB, CMYK, Lab or grey for each
  document, a profile for each document, global and spot colours, overprint,
  and PDF/X-1a, X-3 and X-4.
- **Scribus:** full CMYK, spot colours and PDF/X through LittleCMS.
  **Inkscape** works in sRGB, so CMYK print usually goes through Scribus.
- **Canva:** RGB editing. Paid plans can export a CMYK PDF for print.
- **Figma:** sRGB or Display P3, no CMYK.
- **Label software** (BarTender, NiceLabel, ZebraDesigner): monochrome for
  thermal printers, colour for colour inkjet label printers (Epson ColorWorks,
  Primera), and spot colours for multi-colour thermal-transfer ribbons.
- **Cricut Design Space, Silhouette Studio, LightBurn:** colour or layer
  stands for an operation (print, cut, score, engrave), with registration
  marks for print-and-cut.

### 4.3 What Studio should do

- [ ] **Store** colours as CSS Color 4 values: sRGB by default, with
      `oklch()` and `display-p3` allowed. Add **global swatches** that hold a
      name, an sRGB value and optionally a CMYK value, a spot name with its
      book, and a Lab value.
- [ ] **Convert at output, not while editing.** The output profile chooses
      the colour space: mono, grey, sRGB, CMYK with an ICC profile, plus spot
      channels. Evaluate a pure-Rust colour engine that builds for WASM (moxcms
      or qcms) against the `lcms2` bindings before choosing.
- [ ] **Special channels** are spot channels with a meaning: white ink,
      varnish, foil, `CutContour`, perforation, score, engrave. In PDF they
      become Separation colour spaces. In cut and laser exports they become
      layers or operations.
- [ ] **Proof:** a read-only view of the output profile's result, opened from
      **Proof** in the meta bar, so an edit never lands on a proof (U6,
      decided 2026-12-21). It replaces today's paper colour and thermal
      preview, and labels call it Proof too once they open as v6 designs.
- [ ] **Licensing.** Ship only profiles that may be redistributed, such as
      ECI's FOGRA profiles. Do not ship Pantone libraries: users name a spot
      colour and give its fallback colour.
- [ ] **First release:** sRGB, grey, mono, global swatches and spot channels.
      CMYK, PDF/X and soft proofing follow when a print shop needs them.

## 5. Native file and format registry

### 5.1 Native file: a zip package

Base64 grows files by a third, has to be decoded as one large string, and
every save, autosave, Drive thumbnail and SDK call reads it all. Make the
native file a zip package, like `.docx`, `.pptx`, ODF, EPUB and 3MF.

```text
design.mbs (zip)
  mimetype              "application/vnd.makersbrain.studio+zip", first entry, stored (like EPUB and ODF)
  document.json         structure only: pages, stories, elements, swatches, outputs, template
  resources/<sha256>    images, SVGs, PDFs and fonts, named by hash, stored without compression
  thumbnail.png         for Drive grid view and file managers
  meta.json             app version, schema version, created and modified times
```

The contract is
[`schema/studio-package.md`](https://github.com/MakersBrain/mb-studio-sdk/blob/main/schema/studio-package.md)
in mb-studio-sdk (E1-07): the layout, rules P1 to P19, the limits from X3
and X6, the reading order and the error and notice codes. The package
fixtures in
[`fixtures/package/`](https://github.com/MakersBrain/mb-studio-sdk/tree/main/fixtures/package)
and the reference reader in `mb-studio-render`'s tests are the oracle E3's
TypeScript reader must agree with.

- [ ] **Content-addressed resources.** Elements refer to resources by hash.
      Duplicates are stored once, and every entry is checked against its hash
      on load.
- [ ] **Load lazily.** Read the zip directory first, then only the entries that
      are needed. A Drive file can be read with HTTP range requests.
      Already-compressed images and fonts are stored without recompression,
      so they can be read without decompressing.
- [ ] **Store resources as blobs in the editor and in IndexedDB.** Keep
      resources keyed by hash, outside the document object. Autosave then
      writes only `document.json` and new blobs, and never re-encodes artwork.
- [ ] **Send resources to WASM once.** Register each resource with the render
      module by hash, then send only the structure. This removes the 16 MiB
      request budget workaround in batch PDF export.
- [ ] **Set limits.** Check entry counts, sizes and compression ratios before
      extracting, as the SDK's `limits` module does for other inputs.
- [ ] Keep `document.json` as JSON. Without the artwork it is small and fast
      to parse. Switch to CBOR only if profiling shows a need.
- [ ] **Flat `.mbs.json`** stays for test fixtures and small templates, such as
      the Sheets templates. Studio can open it and offers it under
      **Export > Flat JSON**.

**Media type and extension (C4, E1-20).** Decided on 2026-12-21 (question 9
of the [E1 stories](stories/e1-v6-schema.md#decisions-on-the-open-questions)):
the package has the media type `application/vnd.makersbrain.studio+zip` and
the extension `.mbs`. The contract's `mimetype` entry holds exactly these 38
bytes (P12). The flat file keeps the extension `.mbs.json` and plain
`application/json`. The type is in the vendor tree with the `+zip` suffix of
RFC 6839, like `application/epub+zip`. It is registered with Drive only, in
the Drive UI integration of each Google Cloud project, when E3 ships;
registering it with IANA waits until other programs open Studio files. Drive
and browsers do not know the type, so a `.mbs` that a user uploads to Drive
may arrive as `application/zip` or `application/octet-stream` ("If the MIME
type can't be detected, the MIME type is set to application/octet-stream",
[Google's upload guide](https://developers.google.com/workspace/drive/api/guides/manage-uploads)). E3 therefore
registers the `mbs` extension as well as the type, sets the type on the
files Studio creates, and trusts the `mimetype` entry rather than the type
Drive reports.

- Drive: the console change is a manual step for the project owner, made
  with E3's release ([DEPLOYMENT.md](../DEPLOYMENT.md#open-with-makersbrain-studio-in-drive)).
  Opening a package through **Open with** needs no scope beyond `drive.file`
  and `drive.install`
  ([OAuth plan](studio-google-oauth-verification.md#studio-packages-mbs)).
  Google documents no thumbnail made from a zip's contents, and Drive uses
  an app's hint whenever it cannot make its own, so a save attaches the grid
  thumbnail as `contentHints.thumbnail`, as the
  [thumbnails plan](studio-drive-thumbnails-plan.md#studio-packages-mbs)
  proposes for flat files.
- What E3 changes, because today everything names only `.mbs.json` and
  `application/json`. In `packages/studio-editor/src/formats/files.ts`:
  `studioFileName`, `isStudioFileName`, `labelFileTypes` (the
  `showOpenFilePicker` and `showSaveFilePicker` types) and the download
  type of `saveDocument`, with `packages/studio-editor/tests/studio-files.test.ts`;
  and the read path, because `openDocument` and `parseDocumentStrict` read
  the file as text and parse it as JSON.
  In `apps/pwa/src`: the
  `accept` of the open inputs in `App.svelte` and `home/StudioHome.svelte`
  and the export type in `App.svelte`; in `integrations/google-drive/`, the
  **Open with** check and its messages in `session.svelte.ts` (name
  `.mbs.json`, types `application/json`, `application/octet-stream` and
  `text/plain`), the blob type of a Drive save there, the Picker's `label`
  types in `google.ts`, the `mimeType` that `create` sets in `index.ts`, the
  library's Studio-file check and 8 MiB `labelLimit` in `assets.ts`, and the
  message in `DriveDialogs.svelte`. Sheets templates stay flat under C3: the
  template inputs in `google-sheets/Review.svelte` and
  `TemplatePicker.svelte` and `pickTemplate` in `session.svelte.ts` keep
  `.mbs.json` and must refuse a package with a clear message. The browser
  tests (`tests/browser/google-drive.spec.ts`,
  `google-drive-library.spec.ts:204-205`, `mock-drive.ts`),
  `packages/studio-editor/tests/routes.test.ts:440-443` (the `.mbs.json`
  launch message) and the user guide (the file note at line 20 and the Drive
  section) follow, and so does mb-infra: its registration file
  `environments/studio-google-drive.json` has one `primaryExtension`
  (`mbs.json`), one `secondaryExtension` (`json`) and no media types, and
  `docs/google-oauth-clients.md` repeats them. The web app manifest has no
  `file_handlers`, so nothing changes there; letting the installed app open
  `.mbs` from the desktop is a separate choice.

### 5.2 Format registry

Replace the ad-hoc branches in `imports.ts`, `files.ts` and the export menu
with one registry. Each format is an adapter. The contract is
`packages/studio-editor/src/formats/format-adapter.ts` (types only, internal
until E5 moves the formats to it, E1-10).

```ts
type Fidelity = 'editable' | 'placed' | 'raster';           // shown to the user before import

interface FormatContext extends EngineCall {                // signal and onProgress, as engine.ts
  readonly engine: Engine;
}

interface FormatAdapterInfo {
  readonly id: string;                      // 'mbs', 'mbs-json', 'image', 'svg', 'font', 'png', 'pdf', 'laposte', ...
  readonly extensions: readonly string[];   // 'mbs.json' before 'json'
  readonly mimeTypes: readonly string[];
  sniff?(head: Uint8Array): boolean;        // chosen by extension, then content (3.7)
  readonly explicit?: true;                 // chosen by id only, such as 'laposte'
  readonly optionsSchema?: unknown;         // drives the export dialog
  readonly readOptionsSchema?: unknown;
  readonly runsIn: 'main' | 'worker' | 'render-wasm';
  export?: ExportMethod;
}

// Writes the document, with the bytes of its resources (the pair open returns), as one file or a zip.
type ExportMethod = (
  document: StudioDocument,
  blobs: ReadonlyMap<Sha256, Blob>,
  options: ExportOptions,
  context: FormatContext,
) => Promise<ExportResult>;
// The file becomes a document: its structure and its resources as blobs by hash (3.7).
type OpenMethod = (file: File, options: ReadOptions, context: FormatContext) => Promise<OpenResult>;
// The file's content is placed on the current page.
type ImportMethod = (file: File, options: ReadOptions, context: FormatContext) => Promise<ImportResult>;

interface ContentAdapterInfo extends FormatAdapterInfo {
  readonly fidelity: Fidelity;
}
type ContentAdapter = ContentAdapterInfo &
  ({ open: OpenMethod; import?: ImportMethod } | { open?: OpenMethod; import: ImportMethod });
interface FontAdapter extends FormatAdapterInfo {          // adds faces, places nothing
  readonly fidelity?: never;
  open?: never;
  import(file: File, options: ReadOptions, context: FormatContext): Promise<FontImportResult>;
}
interface ExportAdapter extends FormatAdapterInfo {        // only writes, such as 'png'
  readonly fidelity?: never;
  open?: never;
  import?: never;
  export: ExportMethod;
}
type FormatAdapter = ContentAdapter | FontAdapter | ExportAdapter;
type ReadingAdapter = ContentAdapter | FontAdapter;
type ExportingAdapter = FormatAdapter & { export: ExportMethod };

interface OpenResult {
  document: StudioDocument;                 // no dataBase64: the bytes are in blobs
  blobs: ReadonlyMap<Sha256, Blob>;
  fidelity: Fidelity;
  notices: EngineError[];                   // such as the package notices P16 to P18
}
interface ImportResult extends ImportedContent { fidelity: Fidelity; notices: EngineError[] }    // pages, resources, stories, fonts, swatches
interface FontImportResult { fonts: Font[]; resources: ImportedResource[]; notices: EngineError[] }
interface ReadOptions { fidelity?: Fidelity; dpi?: number; pages?: number[]; settings?: Record<string, unknown> }
interface ExportOptions extends Partial<Omit<ExportRequest, 'format'>> { settings?: Record<string, unknown> }
interface ExportResult { name: string; mediaType: string; bytes: Uint8Array; notices: EngineError[] }

interface FormatRegistry {
  readonly adapters: readonly FormatAdapter[];
  get(id: string): FormatAdapter | undefined;
  match(file: File, operation: 'open'): Promise<ContentAdapter[]>;
  match(file: File, operation: 'import'): Promise<ReadingAdapter[]>;
  exporters(): ExportingAdapter[];
  open(file: File, options: ReadOptions, context: FormatContext, id?: string): Promise<OpenResult>;
  import(file: File, options: ReadOptions, context: FormatContext, id?: string): Promise<ImportResult | FontImportResult>;
  export(id: string, document: StudioDocument, blobs: ReadonlyMap<Sha256, Blob>, options: ExportOptions, context: FormatContext): Promise<ExportResult>;
}
```

- [ ] **`open` returns the structure and the blobs**, not the document alone
      (3.7): persistence stores the blobs by hash and the editor sends each to
      `engine.putResource` once. A flat file's `dataBase64` moves to the blobs,
      so both native formats open to the same value.
- [ ] **`export` takes the same pair.** The native formats and SVG write the
      resources' bytes themselves (`dataBase64` in a flat file, rule 7 of
      `studio-v6.md`; `resources/<sha256>` in a package, P15; inline data in
      today's `exportSvg`), and the engine cannot read a resource back. The
      blobs are a parameter, not a reader on the context, because a map of
      `Blob`s crosses to a worker as is and a `Blob` from IndexedDB is read
      only when an adapter needs it. Imports keep the engine's `Uint8Array`,
      which goes straight to `engine.putResource`.
- [ ] **Fidelity is declared, and reported.** A content adapter declares the
      best fidelity it reads at; each result says what it achieved, so an SVG
      outside the editable subset arrives `placed`. The font adapter and an
      export-only adapter have none. The types refuse a content adapter
      without a fidelity, or with neither `open` nor `import`.
- [ ] **Errors** are the engine's `EngineError`, so a worker adapter's error
      crosses like the engine's; the package reader uses the `package.*`
      codes of `schema/studio-package.md`.
- [ ] **Imports carry text and colours.** `ImportedContent` (3.3) carries,
      besides pages and resources, the stories its text frames show, their
      fonts and the swatches its colours name (spot and cut colours of an SVG
      or PDF).
- [ ] **La Poste stays two steps.** The panel inspects the sheet with
      `engine.importLaPoste` and keeps the stamp selection; it then opens the
      selected stamps through the `laposte` adapter (`settings: { format,
      stamps }`) and sends the result to the `pdf` export or the printer,
      never to the editor.
- [ ] **Open for E3 and E5.** Adapters take a whole `File` and export a
      whole `Uint8Array`, which rules out 5.1's lazy Drive reads with range
      requests and makes the `mbs` export build the zip in memory; revisit
      with the package reader and writer (E3) and the registry (E5). A
      `runsIn: 'worker'` adapter cannot receive the page's context (the
      engine, the signal, the progress callback), so the registry needs a
      page-side stub that forwards them, as the engine's envelope does (E5).

Today's paths and the adapter that takes each over. The file's comment gives
the line of each.

| Today | Adapter |
| --- | --- |
| `serializeDocument`, `parseDocument` (`formats/files.ts:15-29`), `parseDocumentStrict`, `openDocument`, `saveDocument`; Export JSON (with records); the PWA's open and save service; Drive open, Open with, template, library and save; the Sheets template file; templates from asset sources | `mbs-json` |
| The zip package (5.1, E1-07): nothing reads or writes it yet | `mbs` |
| `importAsset` (`formats/imports.ts:78`) for PNG, JPEG, WebP, GIF, BMP and AVIF | `image` |
| `importAsset`'s SVG branch, `placed` with `preserveSvg`; `exportSvg` (`formats/svg-export.ts:17`) | `svg` |
| `importFont` (`formats/imports.ts:330`) | `font` |
| Export PNG (`App.svelte:391-392`) | `png` |
| Export PDF (`App.svelte:391-392`), batch PDF (`exportBatchPdf`), the sheet PDF and its print window, the La Poste PDF download; `importFirstPdfPage` | `pdf` |
| La Poste: `inspectLaPosteSheet`, `selectedDocuments` | `laposte` |
| Data files (CSV, XLSX, SQLite, Parquet, JSON, Sheets) | none: the `data` layer |
| Private asset collections (`.mb-assets`), Drive link files (`.mb-link.json`) | none: the `sources` layer |
| `exportPng` for printing, with the `importAsset` that turns its PNG back into a resource; the data mapping preview; the print serialisations | none: output, through `engine.renderPage` and `PrinterClient` |

The File menu, drag and drop, Drive **Open with**, the Assets chooser and the
Sheets handoff all use the registry. Adapters run in the browser and offline.
There is no conversion service.

| Format | Open / import | Export | Notes |
| --- | --- | --- | --- |
| `.mbs` (zip), `.mbs.json` (flat) | editable | yes | Native formats. |
| SVG (with Inkscape layers) | editable groups, not just one path | per page | Extend `importedSvgElementFromSvg` to a full tree. |
| PDF | editable pages (vector, text, images) | vector, multi-page, optional PDF/X later | Roadmap step 4. Evaluate PdfCraft and VectorCraft first. hayro already renders PDFs in the SDK. |
| Illustrator `.ai` | editable when it has PDF content | no | Roadmap step 4. |
| PPTX | editable slides as pages | later | Port `tools/pptx-to-label` to a TypeScript worker. |
| PNG, JPEG, WebP, AVIF, GIF | placed | PNG, JPEG, WebP at a chosen DPI | Keep the original bytes when the browser can show them. Do not rasterise them to PNG. |
| TTF, OTF, WOFF, WOFF2 | font | embedded in PDF | Already supported. |
| Cut and engrave (SVG, DXF) | no | yes | Paths on cut, score and engrave layers, from the spot channels. |
| CSV, XLSX, SQLite, Parquet, JSON, Sheets | data | no | Already supported: the file readers are in the package's `data/workers/` (E0-17), Sheets in the PWA's Drive integration. No change. |

EPS and DOCX are out of scope. Add an adapter only when a user workflow
needs it.

## 6. Output profiles and printing

An `OutputProfile` describes where the design goes. A document can have
several, for example "M110 50×30" and "A4 office print". The contract is the
`outputProfile` definition of the v6 schema, and mb-printer-sdk's
`schema/studio-output-profile.md` says who checks each field and which
printer models and media presets the printer fields may name (story E1-08).

```ts
// Stored in the document: the intent only (decision D4).
interface OutputProfile {
  id: string;
  name: string;                                   // "M110 50×30", "A4 office print"
  kind: 'thermal' | 'label-sheet' | 'page-print' | 'pdf' | 'image' | 'cut';
  pages?: string[];                               // absent: every page
  colour: { space: 'mono' | 'grey' | 'srgb' | 'cmyk'; icc?: string; spots?: 'separate' | 'process' | 'omit' };
  dpi?: number;                                   // required for thermal and image
  raster?: { dither; threshold };                 // page default of a mono output
  media?: { preset?; printableBounds?; continuous? };          // the trim shape stays on the page (W1)
  imposition?: { sheet; firstSlot?; fillOrder? };              // n-up, labels on A4
  marks?: { crop?: boolean; bleed?: boolean; registration?: 'none' | 'generic' | 'silhouette' };
  printer?: { model?: string; density?: number };              // a printer model, never a device
}

// Kept on the device, in preferences, one per document and profile (E1 question 6).
// Never saved in the document. mb-studio: src/output/output-binding.ts.
interface OutputBinding {
  documentId: string;                             // the document's id
  profileId: string;                              // one of that document's profiles
  route: 'web-bluetooth' | 'web-usb' | 'web-serial' | 'local-api' | 'cloud-api' | 'browser-print' | 'download';
  printerId?: string;                             // agent connection or cloud printer
}
```

The routes are today's route ids: `web-bluetooth`, `web-usb` and `web-serial`
for direct browser printing, `local-api` for the local agent and `cloud-api`
for `mb-print-cloud`. `browser-print` (the system print dialog) and
`download` come with E6a. The agent's transports of section 6.1 (TCP 9100,
IPP, CUPS and the Windows spooler) are printers behind `local-api`, not routes
of their own.

A shared file never names a device, account or token. When a document has no
binding for a profile, on another device or on first use, Studio proposes the
printer last used for a profile of the same kind and printer model, then
asks once.

Where today's settings go when E3 moves the editor to v6 (E1 changes no
preference module):

- `defaultPrinterId` and `defaultRoute` (`preferences.ts:15-16`) become the
  first binding of a thermal profile. `defaultPrinterId` is a printer model
  id, so it chooses the profile, the one with that model or else one with no
  model, and the binding's printer is the one the route saved (the agent's
  connection or the cloud printer).
- `continuousPrint` (per printer) stays a job option.
- `sheet` preferences become the defaults Home offers for a `label-sheet`
  profile (E7).
- `media.dpi`, `printableBounds` and `continuousSettings` move to the
  profile.
- The round trim and the bleed stay on the page (W1).

### 6.1 Separate the page language from the transport

Today a protocol means both the printer's command language and how bytes
reach the printer. Split them, so every language can use every transport
that suits it.

| Page language | Printers | Notes |
| --- | --- | --- |
| Phomemo, Brother raster | Existing | Keep. |
| **ZPL II** (and EPL2) | Zebra. Honeywell, TSC and others can emulate it. | Start by sending the page as a raster with `^GF`, which is exact. Later, use native barcodes and stored formats (`^DF`/`^XF`) so large batches send only the changing fields. |
| **TSPL / TSPL2** | TSC and many low-cost 4×6 shipping-label printers (Xprinter, Munbyn, iDPRT and others) | Covers many makers' shipping printers. |
| **ESC/POS** | Receipt printers (Epson, Star in emulation, many generic ones) | Receipts and tickets at markets and fairs. Fits Odoo point of sale. |
| **Epson ESC/Label** | ColorWorks colour label printers | Full-colour product labels. Consider it after the colour pipeline. |
| DYMO LabelWriter, Niimbot | Popular among makers | Add as SDK providers when users ask. Newer DYMO models only accept their own RFID-tagged labels. |
| **IPP Everywhere** (PDF, PWG raster, JPEG), AirPrint (URF), Mopria | Almost every network printer since about 2015 | Driverless. |
| HP-GL/2, GP-GL, G-code | Vinyl cutters, plotters, laser engravers (GRBL) | Later. SVG and DXF export cover these first. |

| Transport | Reaches | From the browser? |
| --- | --- | --- |
| Web Bluetooth, WebUSB | Phomemo, Brother, Niimbot and some USB label printers | Yes. Check WebUSB access per device. |
| Web Serial | Serial and some USB-serial receipt and label printers | Yes, Chromium only. |
| Raw TCP 9100 (AppSocket/JetDirect) | Network ZPL, TSPL and ESC/POS printers | No. Goes through the local agent. |
| IPP / IPPS, found by mDNS (`_ipp._tcp`) | Office printers | No. Goes through the local agent. |
| CUPS (Linux, macOS), Windows print spooler | Any printer that has an installed driver | No. Goes through the local agent. |
| Browser print dialog | Any printer the computer can print to | Yes. Uses the vector PDF at its exact size. |
| `mb-print-cloud` | Any of the above at a workshop | Yes. |

### 6.2 Order of work

Release 1.0 (flyers and leaflets, price tags; decision D3):

1. **Browser print dialog** with the vector PDF. No setup.
2. **General imposition:** n-up and label sheets on any paper, with crop and
   registration marks.

Release 1.1 (shipping labels, print-and-cut):

3. **ZPL and TSPL** as rasters, through the agent over TCP 9100 and USB, and
   over WebUSB or Web Serial where the device allows it.
4. **Print-and-cut and cut exports:** a `CutContour` spot channel in the PDF,
   registration marks for the cutters chosen in spike S10, and SVG and DXF
   cut files.

Later:

5. **IPP Everywhere** through the agent, using the existing IPP codec, with
   CUPS and the Windows spooler as fallbacks.
6. **ESC/POS** when receipts become a workflow.
7. Direct cutter languages (HP-GL/2, GP-GL, G-code) if users ask.

- [ ] Turn `PrinterSdk` into a `PrintTarget` interface with capabilities
      (colour, media sizes, DPI, cutter, continuous) and `prepare → preview →
      submit`. The editor hides options that the selected target cannot use.
- [ ] Extend the `mb-print-cloud` job contract so it can carry rendered pages
      and a profile, not only label documents. Update `mb-printer-cli` and
      the Sheets add-on together, because they share the contract.

## 7. Editor and PWA changes

- [ ] **Home.** "New" offers Label, Label sheet, Page (A4/Letter/A5),
      Card, Poster, Custom size, and recent templates. Each sets up the page
      size and a default output profile.
- [ ] **Pages panel.** Thumbnails, add, duplicate, delete, reorder by drag,
      keyboard and touch, and a different size per page. An added page takes
      the size of the current page. One undo history per document: undoing a
      change on another page goes to that page. Selection is per page, and
      the clipboard is shared, so elements paste in place on another page
      (U2, decided 2026-12-21).
- [ ] **Panels that depend on the profile.** Dithering and its threshold
      appear for every black and white output (U4, decided 2026-12-21).
      Density, continuous length and printer presets appear only for thermal
      profiles. Bleed, crop marks and spot channels appear for print, PDF and
      cutter profiles.
- [ ] **Swatches panel** with global colours and spot channels.
- [ ] **One export dialog.** Choose a format from the registry, set its
      options from `optionsSchema` and see a preview. Pages, records and
      copies are chosen in the same way for every format.
- [ ] **Copy.** Replace "label" with "design" or "page" where the text is not
      specific to labels. Update the user guide and the device guide.
- [ ] **Batches (decision D5).** Each record produces a full copy of every
      page. The same batch can go to a PDF, to n-up sheets or to a thermal
      job. n-up imposition takes single-page designs first. Duplex printing
      is out of release 1.

## 8. Order of work

Each phase ships on its own, keeps thermal labels working and passes the
browser suite. Commit each move separately from behaviour changes, as the
[refactoring plan](code-refactoring-plan.md) did.

0. **Layers, with no behaviour change.** Move the files into the layer folders
   (3.4), add the lint rules and the subpath exports. Split `Canvas.svelte`
   (3.5) and `App.svelte` (3.6). Replace the `LabelEditor` props with
   `StudioServices`.
1. **Contracts.** With the SDK owner, agree the v6 schema (pages, stories,
   swatches, every element kind), the `.mbs` package layout, `OutputProfile`,
   `FormatAdapter` and the `Engine` API. Generate the Rust and TypeScript
   types. Put the schema, its fixtures and the one-time v5 to v6 converter
   (`tools/convert-v5`) in `mb-printer-sdk`, where the converter can use the
   v5 types without a dependency between the two repositories. Phase 2 moves
   all three to `mb-studio-sdk` with their history.
2. **SDK split, still on v5.** Extract `mb-studio-sdk` with
   `mb-studio-render`, and keep `mb-printer-sdk` for printers (3.2). Set up
   the second pin in the editor and the CLI. Build the two WASM packages, the
   resource store by hash and the worker host. Thermal fixtures stay
   byte-identical. Leave the v3 import (`import_v3`, `import_v3_json`) out of
   both repositories: the editor stopped calling it on `main`.
3. **Editor on v6.** Switch the editor to the generated types. Add pages,
   profiles, the zip package and the blob store. Delete `sdk-document.ts`,
   `editor-metadata.ts`, `thermal-svg.ts` and `thermal-qr.ts`. Evaluate
   templates through the inline engine and delete the TypeScript copies.
   Convert every known v5 file (D6): the existing Studio file, the Sheets integration
   templates such as `atelier-products.mbs.json`, the test fixtures, and any
   v5 files in the team's own Drive folders. When someone opens a v5 file
   later, Studio says that the file uses an old format and cannot be opened.
   Then delete the converter. Decided 2026-12-21: documents stored in the
   browser (library, autosaves, recent list and the
   `makersbrain.sheets.layout` key) are not migrated, converted or
   exported. Studio v6 clears that storage, since it does not open v5
   content (D6). Users start from their v6 files and choose Sheets library
   templates again, because mappings saved against them stop working
   ([Sheets template contract](../integrations/google-sheets/README.md#template-contract-for-v6-c3)).
4. **Scene and backends.** Add the scene, native drawing of every element
   kind, RGBA rendering, the vector PDF backend with sRGB, grey and spot
   channels, and the SVG backend. Delete `svg-export.ts` and
   `text-runs-svg.ts`. Move dithering to `mb-printer-core`. Re-baseline,
   once, the thermal fixtures that hold outline-font text (3.2).
5. **Registries.** Add the element kind registry. Move the current imports
   and exports into format adapters. Then add a full SVG tree import, keep
   original image bytes, add raster export at a chosen DPI, cut files and
   the PPTX port.
6. **Outputs.** Build `output/` with `PrintTarget`, then work through
   section 6.2. Add page languages to `mb-printer-core/language/`.
7. **UI.** Add the Home chooser, the pages panel, swatches, the export dialog
   and the panels that depend on the profile. This fits stage 5 or later of
   the [UI port](mb-studio-ui-port-plan.md).
8. **PDF and Illustrator editing, forms and signatures,** following roadmap
   step 4, as adapters on the new model.
9. **On demand:** CMYK and PDF/X with soft proofing, ESC/Label colour labels
   and flow mode (section 2.1).

## 9. Decisions

Settled on 2026-12-20:

- Fixed layout first. Flow mode comes later, as a mode of the same document.
- Split the SDK into a render crate and a printer crate.
- The native file is a zip package. Flat JSON stays for fixtures and small
  templates.
- ZPL, TSPL and IPP are planned. ESC/POS, ESC/Label, DYMO, Niimbot and cutter
  languages are added when there is demand.
- Product decisions D1 to D8 (section 10.2): four new workflows, delivered
  as 1.0 (PDF, price tags) and 1.1 (shipping labels, print-and-cut). Makers
  using Studio standalone. The document stores intent only. A full copy of
  every page per record. No v5 import. English first. No pilot users for
  now.
- Two SDK repositories: a new `mb-studio-sdk` for the schema and the
  renderer, and `mb-printer-sdk`, which keeps its name, for printers. The v6
  schema and the converter start in `mb-printer-sdk` in phase 1 and move
  with the extraction in phase 2 (3.2).

Settled on 2026-12-21, when the product owner accepted the recommended
answers to the twelve E1 questions
([stories/e1-v6-schema.md](stories/e1-v6-schema.md#decisions-on-the-open-questions)):

- One v6 schema with generated Rust and TypeScript types: typify after a
  normalisation step and json-schema-to-typescript, with hand-written Rust
  types and a conformance test as the fallback. The translation layer is
  deleted.
- Crate and package names as in 3.2: `mb-studio-sdk`, `mb-studio-render` with
  the `model` feature, `mb-studio-wasm` and `@makersbrain/studio-sdk`.
- Every output profile gets a page raster default, `raster: { dither,
  threshold }`, which an image's `rasterHint` overrides. A `lineHeight` left
  out means the v4 layout. `crop` is in permille of the source. The path
  generator units, no marks on thermal output and groups passing their
  visibility, locking, opacity and zone to their children (schema changes S4,
  S5 and S8) are accepted.
- The v5 converter stays in Rust in mb-printer-sdk. A binding belongs to a
  document and a profile. E3 keeps a v6 to v5 print projection for the agent
  and the cloud until C2 deletes it.
- Packages ignore entries the contract does not define, store resources
  without compression, and repeat the times in `meta.json`, where
  `document.json` wins. The media type is
  `application/vnd.makersbrain.studio+zip` with the `.mbs` extension,
  registered with Drive only. Document limits follow X3, with 10,000 elements
  per document and flat files capped at 16 MiB.
- Thermal output stays byte-identical for the bitmap face and for elements
  that are not text. Outline-font text follows the new layout engine, so
  its thermal fixtures are re-baselined once in phase 4 (spike S2).

Proposed in section 3, to confirm:

- Every output is written once, in Rust, through the scene. Template
  evaluation moves to Rust only.
- One npm package, split into layers that lint enforces.
- Element kinds, formats and output targets are registries.

Still open:

- Whether the canvas eventually draws from the scene instead of the DOM.
- Which colour engine to use (moxcms, qcms or lcms2), and when a print shop
  needs CMYK.
- Which text layout engine to use for flow mode (parley or cosmic-text), and
  whether the canvas switches to it for every text element.
- Licensing: record the origin and revision of every new crate or copied
  parser, and check it against AGPL-3.0-or-later as roadmap step 4 requires.

## 10. Before writing the stories

The stories hang on the epics below. Each item in this section names the
epics it blocks and how to settle it: a **decision** (the product owner
answers), a **spike** (time-boxed code that ends with a short decision
record), **design** (a reviewed prototype, as in the
[redesign handoff](mb-studio-redesign-handoff.md)) or a **contract** (agreed
with another repository). Each item gives a recommended answer to start from.

### 10.1 Epics

| Epic | Phase | Release | Blocked by | Stories can be written |
| --- | --- | --- | --- | --- |
| E0 Layers and component split | 0 | 1.0 | nothing | written: [stories/e0-layers.md](stories/e0-layers.md) |
| E1 v6 schema and contracts | 1 | 1.0 | S1 | written: [stories/e1-v6-schema.md](stories/e1-v6-schema.md); its twelve questions decided |
| E2 SDK split and engine | 2 | 1.0 | S3, C1 | written: [stories/e2-sdk-split.md](stories/e2-sdk-split.md); its fifteen questions decided |
| E3 Editor on v6: pages, profiles, package | 3 | 1.0 | E1, S7, C3, C4, X2 | after E1 |
| E4 Scene and backends | 4 | 1.0 | S2, S4, X5 | after S2 and S4 |
| E5 Registries: formats and element kinds | 5 | 1.0 | E1, X6 | after E1 |
| E6a Outputs: system print, imposition | 6 | 1.0 | E3, E4, E5 (U4 and U5 decided) | written: [stories/e6a-outputs.md](stories/e6a-outputs.md); its ten questions open |
| E6b Outputs: ZPL and TSPL, print-and-cut | 6 | 1.1 | S8, S9, S10, C2, C5 | after those items |
| E7 UI: Home, pages, swatches, export, proof | 7 | 1.0 | U1 to U6 | after design review |
| E8 PDF and Illustrator editing, forms, signatures | 8 | later | S5 | after S5 |
| E9 CMYK, PDF/X, soft proofing | on demand | later | S6, a print shop partner | when a print shop needs it |
| E10 Flow mode | on demand | later | S2 | when letters or booklets become a workflow |

E0 needs no decision. The first part of the UI port, stages 1 to 6, is
finished, so the component split does not collide with it.

### 10.2 Product decisions

D1 to D8 were settled with the product owner on 2026-12-20.

| # | Question | Decision |
| --- | --- | --- |
| D1 | Which workflows define release 1? | Today's label workflows (thermal labels, label sheets, data batches) keep working unchanged. Four new workflows: **A.** a card, flyer or leaflet exported as a vector PDF and printed on an office or home printer. **B.** price tags and product labels from inventory data, n-up on A4 with crop marks. **C.** 4×6 shipping labels on a ZPL or TSPL printer. **D.** print-and-cut stickers and cut files. Receipts come later. |
| D2 | Who are the stories written for? | Makers and small workshops using Studio standalone, without a MakersBrain login: the Studio row of [PRODUCT-REQUIREMENTS](../../PRODUCT-REQUIREMENTS.md). |
| D3 | How is release 1 delivered? | **1.0:** workflows A and B (phases 0 to 5, system print, imposition), with no new hardware. **1.1:** workflows C and D, after the ZPL and TSPL printers are qualified and the agent's security model is decided. IPP, ESC/POS and PDF editing come later. |
| D4 | What does the document store? | The intent only: page size, colour space, marks, bleed and optionally a printer model and media preset. The device keeps the printer, route, pairing and tokens (`OutputBinding`, section 6). |
| D5 | How do batches work with several pages? | Each record produces a full copy of every page. n-up imposition takes single-page designs first. Duplex printing is out of release 1. |
| D6 | Which older files still open? | None. Known v5 files are converted once with a converter that is then deleted. A v5 file opened later shows that it uses an old format. The editor no longer opens v3 files (done on `main`); the SDK's v3 import is left out of the split (phase 2). |
| D7 | Languages | English first. French copy is added in one batch before each release. |
| D8 | Pilot users | None for now. The team buys or borrows the printers and cutters that S8 and S10 need, and `mb-printer-emulator` covers the automated tests. Pilot users can be added later. |

No success measures are defined for release 1.

### 10.3 Spikes

| # | Question | Done when | Blocks |
| --- | --- | --- | --- |
| S1 | v6 schema workshop: pages, stories, swatches, profiles, every element kind, units (the SDK stores integers in micrometres, the editor uses millimetre floats), ids unique across pages. Done: in mb-printer-sdk, [`schema/studio-v6.schema.json`](https://github.com/MakersBrain/mb-printer-sdk/blob/main/schema/studio-v6.schema.json), described in [`schema/studio-v6.md`](https://github.com/MakersBrain/mb-printer-sdk/blob/main/schema/studio-v6.md), with [`fixtures/v6/`](https://github.com/MakersBrain/mb-printer-sdk/tree/main/fixtures/v6) ([v6-schema/](v6-schema/README.md) points there). W1 to W14 are decided, and E1-01 applied the review changes S1 to S8 of the E1 stories' Appendix C with the decisions on questions 2 to 4 and 11, so the schema is no longer a draft. E1-03 moved it to mb-printer-sdk, its one owner, where CI validates every fixture. | A `studio-v6.schema.json` with fixtures for a label, a two-page leaflet and a batch | E1 and everything after it |
| S2 | Text layout: can the canvas use the engine's line breaks for every text element at editing speed? Parley, cosmic-text, or rustybuzz with our own line breaker? | Measured on a phone with 200 text elements, with the same line breaks on the canvas, in the PDF and in thermal output. Done on throttled desktop Chromium; a phone run is still a gate before E4: [record](spikes/s2-text-layout.md). | E4, E10 |
| S3 | Render WASM size and start-up. Can the inline host be the full module, or does it need a small build (templates and text metrics only)? | Size, cold and warm start time, offline cache behaviour. Done: [record](spikes/s3-wasm-size.md). | E2 |
| S4 | PDF backend: krilla or pdf-writer. Check font subsetting, spot colours, embedded files (the Studio package), PDF/X readiness and WASM size. | A two-page PDF with text, a gradient, an image, a spot colour and the embedded package, checked in two PDF readers. Done: [record](spikes/s4-pdf-backend.md). | E4 |
| S5 | PdfCraft and VectorCraft against our PDF, `.ai` and Inkscape fixtures (roadmap step 4) | A fixture report and a pinned revision, or a rejection | E8 |
| S6 | Colour engine in WASM: moxcms, qcms or lcms2 | One RGB to FOGRA39 conversion checked against a reference | E9 only |
| S7 | Zip package: fflate in TypeScript or the zip crate in WASM. Reading parts of a Drive file with HTTP range requests. | A 50 MB package opened lazily from disk and from Drive | E3 |
| S8 | ZPL and TSPL: raster commands, which printers to buy or borrow, emulator support in `mb-printer-emulator` | A plan for one model of each, and an emulator capture | E6b |
| S9 | Security model for the agent's raw TCP and IPP printing: which hosts and ports, approval by the user, allowed origins | A decision record reviewed against the existing `allowed_origins` model | E6b |
| S10 | Print-and-cut: which cutter families to support first. Silhouette uses its own registration marks. Cricut needs the artwork uploaded to Design Space, which adds its own marks. Roland and Mimaki read a `CutContour` spot in a PDF. Lasers take SVG or DXF. | A test print and cut on one machine of each chosen family, which the team buys or borrows (D8) | E6b |

### 10.4 Design

| # | Screen | Blocks |
| --- | --- | --- |
| U1 | Home **New**, by type of design and output | E7 |
| U2 | Pages panel on desktop, tablet and phone, including drag by touch | E3, E7 |
| U3 | Swatches and spot channels | E7 |
| U4 | Output profiles: choose, create, set the default for a document | E6a, E7 |
| U5 | Export dialog, and Review's print tab with several kinds of target | E6a, E7 |
| U6 | Proof preview, and the fidelity notice shown before an import | E5, E7 |

U1 to U6 were reviewed on 2026-12-21: the product owner accepted the
prototype and the recommended answers to its 14 open questions
([handoff](mb-studio-redesign-handoff.md#u1-to-u6-review-status)). Sections
4.3 and 7 follow them, and two schema descriptions changed (S9 and S10 in
the E1 stories' Appendix C.3, applied on 2026-12-23).

### 10.5 Contracts with other repositories

| # | Contract | With | Blocks |
| --- | --- | --- | --- |
| C1 | Create `mb-studio-sdk`, name the crates, set up two pins. The names are settled (E1-02). The owner created `MakersBrain/mb-studio-sdk` on 2026-12-23, public and empty. E2-13 fills it with history, E2-16 adds it to the root, E2-17 and E2-20 set up the two pins. | `mb-printer-sdk`, `mb-printer-cli`, root repository | E2 |
| C2 | Cloud print job v2: rendered pages and a profile instead of label documents | `mb-print-cloud`, `mb-printer-cli`, agent | E6b |
| C3 | The Sheets add-on only ever reads and writes flat `.mbs.json` templates, in v6 | Sheets add-on, Gestion and Atelier workbooks | E3 |
| C4 | Register the `.mbs` package MIME type for Drive **Open with** and thumbnails. Check whether the OAuth verification plan changes. Settled in 5.1 (E1-20): no new scope; the console change is a manual step with E3. | Google Cloud project, [OAuth plan](studio-google-oauth-verification.md) | E3 |
| C5 | Add cells for the new page languages to the hardware qualification matrix. Its policy needs a report for every catalogue ID. | `mb-printer-sdk/fixtures/hardware/matrix.json` | E6b |

### 10.6 Numbers and limits for acceptance criteria

| # | What | Recommended starting value |
| --- | --- | --- |
| X1 | Browsers | Chromium on desktop and Android: everything. Safari, iPadOS and Firefox: editing, export and system print, without Web Bluetooth, WebUSB or Web Serial. |
| X2 | Performance on a mid-range phone | Open a 20-page document with 50 MB of images in under 3 s. Autosave under 100 ms. Export a 100-page PDF in under 30 s, with progress shown. |
| X3 | Limits | 200 pages, 50 MB per resource, 500 MB per package, 1,000 records per job (as today). |
| X4 | Accessibility | Keyboard for every action, 44 px touch targets, screen reader names for pages and swatches. |
| X5 | Font embedding | Respect the font's embedding permissions (OS/2 `fsType`). Text in a font that may not be embedded becomes outlines, and the export says so. |
| X6 | Untrusted files | Limits on zip entries and compression ratio. SVG imports never run scripts or load external resources. No XML external entities in PPTX. PDF import runs only in the worker. |

### 10.7 Way of working

- Stories live as GitHub issues in the repository that changes, with one
  milestone per phase. A story that spans repositories links one issue in each.
- Each story has a user (D2), the workflow from D1 it serves (A to D, or
  "labels unchanged"), acceptance criteria using the numbers in 10.6, its
  test level (unit, browser, emulator, hardware) and its English copy.
  French copy is added in one batch before each release (D7).
- Done means: the browser suite passes, thermal fixtures stay byte-identical
  (apart from phase 4's one re-baseline of outline-font text, 3.2),
  the user guide is updated and the plan has a new handoff line.

## Handoff

- 2026-12-20 — Planning only. Based on the code at `8969064`. Next: agree
  the v6 schema and `OutputProfile` with `mb-printer-sdk` (phase 1).
- 2026-12-20 — Added flow mode as a later mode, the SDK split, colour,
  the zip package and page languages separated from transports.
- 2026-12-20 — Added the code architecture (section 3): one schema, the
  scene pipeline, the engine API, TypeScript layers, element kinds and PWA
  composition. The order of work now starts with phase 0, layers with no
  behaviour change.
- 2026-12-20 — Proposed two SDK repositories: a new `mb-studio-sdk` for the
  schema and the renderer, while `mb-printer-sdk` keeps the printers (3.2).
- 2026-12-20 — Added section 10: the epics, and what each one needs settled
  before its stories can be written. Next: the product owner answers D1 to
  D8. The E0 stories can be written now.
- 2026-12-20 — The product owner settled D1 to D8. Release 1.0 is
  workflows A and B, and 1.1 is C and D. The v5 import is replaced by a
  one-time converter. `OutputProfile` stores intent only, and
  `OutputBinding` stays on the device. Added D9, D10 and S10. Next: answer
  D9 and D10, hold the schema workshop (S1), and write the E0 stories.
- 2026-12-20 — Removed the success measures (the earlier D8 and D9). D8 is
  now pilot users: none for now, so the team supplies the hardware for S8
  and S10. Every product decision is settled. Next: hold the schema
  workshop (S1) and write the E0 stories.
- 2026-12-20 — Drafted the v6 schema for S1 in `docs/v6-schema/`: four
  example documents that validate and seven invalid ones that are rejected
  (check-jsonschema 0.37.2), a mapping from today's fields, the rules beyond
  JSON Schema, and workshop questions W1 to W14. W1 proposes keeping the
  round trim shape on the page, which changes section 2. Next: answer W1 to
  W14.
- 2026-12-20 — Wrote the E0 stories in `docs/stories/e0-layers.md`: 17
  stories in three tracks (2 S, 14 M, 1 L, about 17 to 33 developer days),
  every package file mapped to a layer, and 14 layer violations with their
  fixes. The stories propose two refinements to the 3.4 layer table, which
  are not yet adopted here. Next: decide the stories' six open questions.
- 2026-12-20 — Settled the six E0 questions. Section 3.4 adopts the refined
  layer rules and runes stay in `ui`. The `assets` layer is renamed
  `sources`. Data workers move into the package and the host app starts
  them. `/persistence` gets an entry point. `view.ts` goes in `core`. E0-17
  grows to M (17 stories, about 18 to 34 days). Settled W1 to W5 and W11:
  the trim shape stays on the page (section 2 updated), and colours may
  carry alpha (`#RRGGBBAA`), which replaces gradient-stop opacity. Schema
  re-checked: four valid, nine rejected. Next: decide W6 to W10 and W12 to
  W14.
- 2026-12-20 — Decided W6 to W10 and W12 to W14 from a review of the code
  (see the schema README). Changed from the proposals: the only built-in
  face is the SDK's 8x8 bitmap face and every story names its font;
  `minWidth` and `minHeight` are dropped with `inside-media`; saved records
  are not capped (the 1,000 limit in X3 is per job); the `makersbrain`
  extension namespace is reserved. Schema re-checked: four valid, fourteen
  rejected. Follow-ups for the product owner: the face for new text boxes
  (bitmap or embedded DejaVu Sans), fonts named without bytes, and the
  profile for converted blank designs.
- 2026-12-20 — Refreshed against `main` at `f72387c`, 13 commits after
  `8969064`. The editor already removed the v3 import, so phase 3 no longer
  deletes it and phase 2 leaves the SDK's copy out of the split. The WASM
  bindings export 31 functions, not about 40. The E0 stories' line
  references were re-checked and still match.
- 2026-12-20 — Product owner confirmed the schema follow-ups: new text
  embeds DejaVu Sans and only converted labels use the bitmap face; a font
  is never named without its file; every converted document gets a thermal
  profile; the `makersbrain` extension namespace stays reserved. No schema
  change was needed.
- 2026-12-20 — Product owner confirmed the two SDK repositories. Phase 1
  puts the v6 schema, its fixtures and the converter in `mb-printer-sdk`,
  because the converter needs the v5 types and the repositories may not
  depend on each other. Phase 2 moves them to `mb-studio-sdk` with their
  history. Crate names are still open (C1).
- 2026-12-20 — E0-01 done: `model.ts` is in `src/model/` and the 25 core
  files are in `src/core/`, and tests guard the 300 runtime and 248
  type-only exports of the root entry. The six model and core tests run in
  a `pure` Vitest project in plain Node, which refuses Svelte, components
  and runes modules. Git keeps no empty folders, so E0-02 and E0-03 create
  the remaining layer folders as they fill them.
- 2026-12-20 — E0-02 done: the eight engine files are in `src/engine/`,
  with `print/types.ts` renamed to `engine/sdk-types.ts` until E0-05 splits
  it, `database.ts` is in `src/persistence/` and the four file format
  modules are in `src/formats/`. Only import paths changed; the PowerPoint
  saver tool, which E0-01 had left pointing at `src/lib/model.ts`, now
  loads from the layer folders too.
- 2026-12-21 — E0-03 done: the 21 output files are in `src/output/`, the
  17 asset source files in `src/sources/`, the three data modules in
  `src/data/` and the 48 ui files in `src/ui/`, so `src/lib/` is gone. Only
  import paths changed. The two OpenAPI generators write to the new schema
  paths and now run Prettier, so regenerating leaves the schemas unchanged.
- 2026-12-21 — E0-04 done: `core` and `sources` take the editor as the
  `EditorPort` interface (`core/editor-port.ts`) and the browser library as
  `AssetLibrary` (`sources/library.ts`), so no file outside `ui/` imports
  `store.svelte.ts` or `asset-library.svelte.ts`. The tool defaults are the
  `ToolDefaults` interface and `defaultToolDefaults()` in `core/insert.ts`, new
  root exports, and a pure test inserts a shape through a plain `EditorPort`.
- 2026-12-21 — E0-05 done: shared types and helpers moved down to the layer
  that owns them (`core/continuous.ts`, `core/document-settings.ts`,
  `core/resources.ts`, the measurer types in `engine/sdk-types.ts`, the print
  job types in `output/print-types.ts`, `EditorPreferences` in
  `src/preferences.ts`), so the layer scan finds no violation. Every name is
  still exported from the root. Persistence types the stored preferences
  through a `StoredPreferences` interface that `src/preferences.ts` fills in
  by module augmentation, so `EditorDatabase` keeps its published types, and
  a test checks that preferences are stored exactly as before.
- 2026-12-21 — E0-06 done: `eslint.config.js` now fails lint, as errors, on
  any import that crosses a layer the wrong way (static, `import type`,
  `export ... from`, dynamic `import()`, `import('...')` types and
  `new URL(..., import.meta.url)`, in `.ts`, `.js`, `.mjs` and Svelte script
  blocks, including directory imports of `src/index.ts`, Vite `?query`
  suffixes and `packages/...` paths through the root `baseUrl`), on Svelte,
  components or runes modules outside `ui`, on browser globals in `model` and
  `core`, on code files outside the layer folders, and on `apps/pwa` imports
  that bypass the package's `exports`. `npm run test:layers` (part of
  `npm test`) proves every layer block at every folder depth with
  `ESLint#lintText`, and plain `npm run lint` passes again because ESLint
  ignores `.claude/`. The known gaps are listed in `eslint.config.js`.
- 2026-12-21 — E0-07 done: each layer folder has an `index.ts`, published as
  `@makersbrain/studio-editor/model`, `/core`, `/engine`, `/persistence`,
  `/formats`, `/output`, `/sources` and `/data`; a name, type-only names
  included, is exported only from the layer that declares it, and
  `tests/layer-entry-points.test.ts` guards that. `npm run test:package`
  checks the 8 subpaths in the tarball, bundles all of them, fails when an
  emitted layer file names a path outside its layer rules (three inferred
  return types named the root entry and now have explicit types), and loads
  `/model` and `/core` in plain Node, which needed `text-outline.ts` to parse
  fonts through the Node-safe `core/text/opentype.ts` wrapper. The package
  README and the changelog describe the entry points.
- 2026-12-21 — E0-08 done: `src/services.ts` describes the editor's 16
  service and host props as `StudioServices` (`printing`, `assets`, `host`;
  ui adds the asset library and the deprecated personal panel by module
  augmentation), and `resolveServices` lets an explicit prop win over the
  context. `setStudioServices` and `getStudioServices` live in
  `ui/services-context.ts`, the fallback library and sources moved into
  `ui/default-services.ts`, and `LabelEditor` resolves its services there and
  passes the same values to unchanged child components. `App.svelte` gives
  its services through context and no longer passes service props; the
  Sheets editor keeps the deprecated props until E0-15. After review,
  `resolveServices` reads the context by property access, so a group given
  as a class instance (Svelte class `$state` fields included) keeps its
  accessors, and a test-only host (`?test-host=services`, test mode only)
  lets a browser test prove that a `LabelEditor` prop wins over the context.
- 2026-12-21 — E0-09 done: `Canvas.svelte` (2,550 to 2,119 lines) composes
  `ui/canvas/Viewport.svelte` (rulers, pan and zoom, wheel, viewport size,
  fit-to-view, zoom control), `PageView.svelte` (media frame, bleed, trim,
  safe area, continuous margins, cut line and asset drops) and
  `ProofPreview.svelte` (preview scheduling and preparation around
  `ThermalPreview`), passing state down as props and binding the viewport
  and media elements and the prepared preview back. Markup, classes and
  styles are unchanged: the browser and visual suites pass, and the canvas
  DOM, computed styles and screenshots match the pre-split build. The pen
  draft keys stay in Canvas with the interactions, and asset drops moved to
  `PageView` with the media element they land on.
- 2026-12-21 — E0-10 done: `Canvas.svelte` (2,119 to 287 lines) composes
  `ui/canvas/ElementLayer.svelte` (the elements, text on paths and the element
  buttons' pointer handling, with `element-style.ts` and `text-fit.ts`) and
  the overlays in `ui/canvas/overlays/`: `SelectionOverlay`, `NodeEditor`
  (with the shared path geometry in `path-nodes.ts`), `DrawPreview`, `Guides`,
  `Measure` and `TextEditOverlay`. Canvas keeps the interaction controller,
  the viewport's pointer and pen key handling, the selection marquee and the
  screen chrome. Markup, classes and styles are unchanged: the browser and
  visual suites pass, and the canvas DOM and computed styles match the
  pre-split build across 51 probed states (selection, guides, node selection
  and drags, drawing previews, pen drafts, inline text editing, thermal and
  continuous). The review checked node insertion with a separate probe;
  embedded font registration is covered by the browser suite.
- 2026-12-21 — E0-11 done: `Inspector.svelte` (969 to 85 lines) picks a
  section in `ui/inspector/` with the existing element type branches:
  `TransformSection` (name, position, size, rotation, layer; 105 lines),
  `TextSection` (text, character settings, fonts, outlines, alignment; 470),
  `ImageSection` (images and SVGs; 122), `CodeSection` (barcodes and QR
  codes; 112) and `ShapeSection` (lines, shapes and paths with gradients,
  patterns and path data; 277), with shared helpers in `fields.ts`. The
  group line and the assigned zone stay inline. The font and path status
  state stays in Inspector and is bound to the sections, so it outlives a
  change of element kind as before. Markup, classes and styles are
  unchanged: the browser and visual suites pass, and the inspector DOM,
  computed styles and exported documents match the pre-split build across
  73 probed states and 11 exports (every element type, multi-selection,
  groups, merge fields, nothing selected, inline text editing and edits
  through every input).
- 2026-12-21 — E0-12 done: `LabelEditor.svelte` (1,160 to 809 lines; script
  596 to 245 lines) only lays out the workspace. The window shortcuts and
  the selection commands they call moved to `ui/shell/keyboard.ts` (261
  lines, plain TypeScript: `createEditorKeys` takes the editor through a
  getter, the root for the hidden-editor guard and a callback that toggles
  the shortcut viewer). The side panel's open state per layout, its tabs
  and rail pages, the way back, the rail buttons and the resizing moved to
  `ui/shell/sidebar.svelte.ts` (209 lines, `createSidebar`) with the same
  storage keys. The open state per layout moved although Appendix D kept
  it in the shell, because the rail buttons and the rail pages need it;
  the media queries and the layout stay in the shell. Dialogs and the
  docked record sheet stay in the shell too.
  `tests/pure/keyboard.test.ts` (21 tests, both guards included) and
  `tests/sidebar.test.ts` (11) cover them. Behaviour is unchanged: the
  browser and visual suites pass, and a probe of every shortcut and side
  panel path (111 states and an export) matches the pre-split build.
- 2026-12-21 — E0-13 done: the document and preference persistence modules
  moved to `apps/pwa/src/app/`, and `createApp` in
  `app/create-app.svelte.ts` (245 lines; a runes module, because the SDK,
  the printers, the asset sources and their revision are state and the
  sessions use effects) builds the external resource settings, the
  database, the document and Drive sessions, the asset sources,
  preference persistence and the SDK loader. It returns the editor's
  `StudioServices`, still read through getters, with the state the pages
  need, and `start` and `dispose` for `onMount`. `App.svelte` (1,500 to
  1,395 lines; script 809 to 704) calls it once while it initialises and
  creates no database, session or registry; the editor store, the status
  line, the online state and the printer choice stay in `App.svelte` and
  reach `createApp` as functions. It builds the database from
  `@makersbrain/studio-editor/persistence`, the entry point's first
  consumer (decision 4): the root tsconfig and the editor's Vitest project
  map the layer entry points to `src`, and the PWA bundle keeps one copy of
  the database module. `tests/create-app.test.ts` (8 tests) runs it in Node
  with fake-indexeddb and stand-ins for the SDK and Drive.
  Behaviour is unchanged: the browser and visual suites pass, and a probe
  of start-up, autosave and restore, preferences, the Drive and Sheets
  entry points and the asset chooser (27 states) matches the earlier build.
- 2026-12-21 — E0-14 done: the view switching moved from `App.svelte`
  (1,395 to 1,290 lines; script 706 to 592) to `createRoutes` in
  `apps/pwa/src/app/routes.svelte.ts` (263 lines, a runes module). It owns
  which page shows (Home and its Assets page, Design, Data, Review), the
  working copy that applying data opens, Home's recent designs, the start
  tab handed to the editor and the Drive launch dialog, with their
  transitions (`chooseData`, `returnToDesign`, `useData`, `endData`,
  `openReview`, `leaveReview`, `openHome`, `leaveHome`, `openHomeAssets`,
  `closeHomeAssets`, `openRecent`, `openDriveLaunch`, `cancelDriveLaunch`).
  It takes the original store, the database, the Drive session, the status
  line and the launch from `App.svelte`, which calls it while it
  initialises, and keeps saving the view under `mb-studio:view` as before;
  the URL only changes when `takeDriveLaunch` consumes a launch, as before.
  Inserting an asset from Home stays in `App.svelte`, which creates the
  design. `tests/routes.test.ts` (31 tests) covers every transition.
  Behaviour is unchanged: the browser and visual suites pass, and a probe
  of every transition from every view, reloads, back and forward, the
  Drive launch, blocked storage, the test host and the Sheets entry
  (81 states) matches the earlier build.
- 2026-12-21 — E0-15 done: `google-drive/` and `google-sheets/` moved to
  `apps/pwa/src/integrations/` (import paths only), and the local agent
  and cloud printing left `App.svelte` (1,291 to 975 lines; script 591 to
  482) for `integrations/local-agent/` (4 files, 166 lines) and
  `integrations/cloud-print/` (3 files, 241 lines). Each exports a
  `register(app)` over the host that `createIntegrationHost` in
  `app/integrations.svelte.ts` (216 lines) builds while `App.svelte`
  initialises: print routes with their readiness, queued notices and job
  recovery, parts rendered in five slots (`file-menu`, `file-settings`,
  `print-menu`, `dialogs`, `storage`), props for Studio Home, the Data page
  and the printer panel, the launch the routes open with and the save
  state. Google Drive registers its File-menu items, its launch, settings
  and conflict dialogs and the My Drive section of Storage and sync the
  same way (`google-drive/register.ts` and three components, 241 lines);
  `createApp` still builds the Drive session. Sheets needs no `register`:
  `main.ts` mounts it by hash. Direct browser printing stays in
  `App.svelte`, registered between the local service and the cloud so the
  route select keeps its order. `EditLabels` gives its editor the SDK and
  `persistData: false` through `setStudioServices`
  (`google-sheets/edit-services.ts`) instead of the deprecated props.
  Five test files (40 tests) cover the host, the three registrations and
  the Sheets services against the deprecated props. Behaviour is
  unchanged: the browser and visual suites pass, and a probe of the local
  service, cloud printing, Drive with and without a service, the Drive
  launch, direct printing and the Sheets review and editor (100 states)
  matches the earlier build.
- 2026-12-21 — E0-16 done: the adapter from the WebAssembly printer SDK
  moved from `apps/pwa/src/sdk.ts` (538 lines) to
  `engine/printer-sdk-adapter.ts` (565 lines), exported from `/engine`.
  `createPrinterSdk(wasm, { diagnostics, onCall })` adapts the module the
  host passes in, typed by the package's own `PrinterSdkWasm`, with the
  build information, the eight-stamp La Poste cache and the PNG helpers;
  `onCall` is the performance hook. The PWA keeps `loadPrinterSdk` in
  `app/printer-sdk.ts` (28 lines), which runs `init()`, passes the module
  in and counts `window.__mbPerf` in test mode. To keep engine inside its
  layer, `assertDocumentReadyForOutput` moved to `core/continuous.ts` and
  the SDK sheet contract (`isSheetPlan`, `SheetPlan`, `SheetExporter`,
  `SheetDiagnostic` and the layout types) to `engine/sdk-types.ts`; their
  old modules re-export them, so the root entry is unchanged. The package
  no longer lists `@makersbrain/printer-sdk`: ESLint rejects it in `src/`,
  `test:package` checks the packed manifest and files, 17 unit tests run
  the adapter on a stand-in module, and `tests/printer-sdk-wasm-types.ts`
  checks the real module against the interface. Four package tests still
  import the SDK, for types (`printer-sdk-wasm-types.ts`) or at runtime
  (`print.test.ts`, `batch-pdf.test.ts`, `text-runs.test.ts`); they get it
  through the PWA's workspace dependency, hoisted to the root. The
  adapter's history before the move is in `apps/pwa/src/sdk.ts`;
  `git blame -C -C` traces 488 of its 565 lines there.
- 2026-12-21 — E0-17 done: the data table limits (`data/table.ts`, 58
  lines) and the worker protocol (`data/file-worker.ts`, 18 to 52 lines:
  `FileRequest` with its `FileReaderUrls`, `FileReply`,
  `replyToFileRequest` and `installFileWorker`, which installs a handler
  only inside a worker) moved from `apps/pwa/src/data/` to the package's
  data layer, and the five readers to `src/data/workers/` (`text` 160,
  `excel` 204, `parquet` 51, `sqlite` 49 and `duckdb` 64 lines), each
  published as `/data/workers/<name>` and exporting its handler
  (`readTextFile`, `readExcelFile`, `readParquetFile`, `readSqliteFile`,
  `readDuckdbFile`). The readers no longer use `?url`: SQLite and DuckDB
  take their WebAssembly, and DuckDB its worker script, from URLs in the
  request. `openDataFile(file, signal, workers)` (`data/files.ts`, 99
  lines) takes a `{ create, urls }` per reader and refuses a file whose
  reader the host left out; the PWA's `data/files.ts` (84 to 37 lines)
  keeps the `new Worker(new URL(...), { type: 'module' })` factories and
  the `?url` imports. The six readers (`@duckdb/duckdb-wasm`, `sql.js`,
  `hyparquet`, `ssf`, and with them `hyparquet-compressors` and `fflate`)
  are optional peer dependencies. ESLint lets only the worker entries
  import them; a unit test and `test:package` prove that `/data` loads
  none of them, and `test:package` loads each worker entry in plain Node
  and bundles all five as workers. The Excel entry takes `ssf` through its
  default export so that it loads in Node. 25 unit tests run the text,
  Excel, SQLite and Parquet handlers on fake files and `openDataFile`
  with stand-in workers. The production build emits the same WebAssembly
  files and five worker chunks, now named `<name>-<hash>.js` instead of
  `<name>.worker-<hash>.js`; the service worker still caches them on first
  use (it precaches only the shell), and every reader still works after
  an offline reload. The browser specs are unchanged.
- 2026-12-21 — E0 follow-ups: a node marquee keeps its path selected
  with the marqueed nodes selected, and releasing a dragged 3D Box
  vanishing point keeps the box selected. A real double-click on a path
  segment inserts a node (the node editor overlay covered the outline).
  The node editor shows the editor's node selection, so Escape clears
  what it highlights and Delete removes it.
  `test:pwa-release` opens Data from Home again and reads a CSV, Parquet,
  Excel, DuckDB and SQLite file online and then offline, with the test
  server down so the service worker cannot fetch an uncached reader. The
  perf spec needs an SDK render in its warm-up (the thermal preview), so
  an unwired counter fails it. The stray ">" left the text and shape
  inspector sections (it predates E0-11). The Home asset chooser specs
  no longer flake: the PWA has its asset registry before the test
  stand-ins load.
- 2026-12-21 — Wrote the E1 stories in `docs/stories/e1-v6-schema.md`: 20
  stories in three tracks (7 S, 11 M, 2 L, about 22 to 35 developer days),
  six of them in both repositories. They pick the type generators after a
  trial on the draft (typify after a normalisation step for Rust, with
  hand-named re-exports and hand-written types as the fallback,
  json-schema-to-typescript for `src/model/generated.ts`, and the
  `jsonschema` crate for validation), create the render crate in
  mb-printer-sdk, so C1's crate name is needed in E1, and port the editor
  state decoder into the converter, because only TypeScript reads it today.
  The converter is deterministic (no clock, kept document ids, a defined
  serialisation) and takes the thermal baseline from the editor's print
  path, which differs from the saved file. The review found six schema
  changes (a page raster default on the profile, `lineHeight` left out
  meaning the v4 layout, crop and path generator units, no marks on thermal
  output, groups passing visibility, locking, opacity and zone to their
  children) and fifteen places where the plan differs from the code,
  including printing through the agent and the cloud, which still needs v5
  after E3 deletes `sdk-document.ts`. Nothing changes for users, so the user
  guide is unchanged. Next: answer the twelve open questions; questions 1
  to 4, 11 and 12 block E1-01, E1-02 and E1-04.
- 2026-12-21 — The product owner accepted the recommended answers to the
  twelve E1 questions. Section 9 records them: generated types are
  confirmed, the crate names are those of 3.2, every output profile gets a
  page raster default, and schema changes S1 to S8 stand. The stories now
  call them decisions. Next: E1-01 applies the schema changes, E1-02 creates
  the render crate, and E1-11 can start in parallel.
- 2026-12-21 — U1 to U6 are ready for review in the prototype
  (`single-inspector.html`). The views and open design questions, each
  with a recommended answer, are in the
  [redesign handoff](mb-studio-redesign-handoff.md#u1-to-u6-review-status).
  Next: review U1 to U3, then U4 to U6.
- 2026-12-21 — Spikes S2, S3 and S4 are recorded in `docs/spikes/`, each
  reviewed against reruns of its evidence. S2: parley for text layout, the
  canvas drawing engine lines once a phone run and a soft-hyphen fix in
  parley pass; drawing every frame costs about four times today's HTML, so
  frames in view go first. S3: one engine module for both hosts, compiled
  and warmed up in the worker and posted to the page; PDF import (hayro)
  becomes a module only the worker loads; real LTO with `wasm-opt -Oz`;
  no WASM code cache was ever written, and the nginx configs do not
  compress. S4: krilla for PDF export, carrying a small overprint patch so
  special channels do not knock out the artwork. Open for the product
  owner: thermal output cannot stay byte-identical for outline-font text
  (3.2). The spike code is on local branches of mb-printer-sdk.
- 2026-12-21 — The product owner dropped thermal byte identity for text in
  an outline font, as spike S2 recommended. The bitmap face and every
  element that is not text stay byte-identical; phase 4 re-baselines the
  outline-text fixtures once (3.2, 8, 9, 10.7). The spike branches are
  pushed to mb-printer-sdk.
- 2026-12-21 — E1-01 and E1-02 are done, each reviewed. E1-01: the v6
  schema is no longer a draft. Each output profile has a page `raster`
  default, `lineHeight` left out means the v4 layout, `crop` is permille of
  the source, generator values are stored in the editor's units without
  loss, and groups pass visibility, lock, opacity and zone to their
  children. There are 4 valid and 22 invalid fixtures, which
  check-jsonschema and jsonschema agree on, and the README maps every v5
  and editor metadata field. E1-02 (mb-printer-sdk): `docs/studio-sdk-names.md`
  records the C1 names, and the unpublished `mb-studio-render` crate has
  an empty `model` feature and a wasm32 clippy step in CI. Nothing changes
  for users, so the user guide is not touched. Next: E1-03 moves the schema
  and fixtures to mb-printer-sdk.
- 2026-12-21 — E1-03 is done, reviewed. The v6 schema, its README and the
  fixtures now live in mb-printer-sdk (`schema/studio-v6.schema.json`,
  `schema/studio-v6.md`, `fixtures/v6/`, MakersBrain/mb-printer-sdk#24),
  mirrored into `mb-studio-render`, whose tests check the metaschema, every
  fixture, and that each invalid fixture is one change to a valid one.
  `docs/v6-schema/` here is now a pointer, and `.github/sdk-ref` pins the
  SDK commit that has the schema. Nothing changes for users. Next: E1-04
  generates the Rust types.
- 2026-12-21 — The product owner reviewed U1 to U6 and accepted the
  prototype and all 14 recommended answers. Plan 7 now has one undo history
  per document with selection per page, pasting in place across pages, an
  added page at the current page's size, and dithering for every black and
  white output; 4.3 makes the proof a read-only view called Proof
  everywhere. Two schema descriptions change in the SDK (S9: with spots set
  to process, ink spots print their fallback colour and special roles are
  left out; S10: a new label sheet gets a `label-sheet` output). Next: apply
  S9 and S10 in the SDK schema; E7 builds the screens.
- 2026-12-21 — E1-06 is done, reviewed. `npm run generate:model-types`
  writes `packages/studio-editor/src/model/generated.ts` from the v6 schema
  at the pinned SDK commit with json-schema-to-typescript 15.0.4, and CI
  fails on a stale file. The types carry the schema's shape, not its rules:
  ranges, patterns, varying item counts, the profile's conditions and
  E1-05's rules are left to validation, and a test pins which invalid
  fixtures still compile. Arrays are plain, so E3 can map and filter them.
  Nothing exports the types until E3; the layer entry-point test lists the
  file as internal, which the story had not foreseen. Nothing changes for
  users.
- 2026-12-21 — E1-04 and E1-07 are done, reviewed. E1-04
  (MakersBrain/mb-printer-sdk#25) generates the Rust types of the v6 schema
  with typify into `mb-studio-render`'s `model` feature; serde alone still
  accepts some invalid documents, which E1-05 rejects. E1-07 writes the
  `.mbs` package contract in mb-printer-sdk (`schema/studio-package.md`,
  rules P1 to P19, 27 codes) with reproducible package fixtures and a
  reference reader; plan 5.1 links it. A writer stores any entry that would
  deflate more than 100 times, entry names are the header bytes only, and
  `document.json` follows I-JSON. Nothing changes for users. Next: E1-05
  validates documents, and its `validate` replaces the reader's schema
  check.
- 2026-12-21 — E1-08 is done, reviewed. mb-printer-sdk's
  `schema/studio-output-profile.md` says who checks each output profile
  field (the schema, the model rules or mb-printer-core at job time) and
  lists the 21 printer models and their media presets; a test in
  `mb-studio-render` checks every model and preset in the fixtures against
  mb-printer-core's catalogue, and the converter's tests will reuse it.
  `output/output-binding.ts` holds the `OutputBinding` types with today's
  route ids, and section 6 says where today's printer settings go:
  `defaultPrinterId` is a printer model, so it picks the thermal profile,
  and the device comes from what each route saves. No preference code
  changes. The review found gaps that later work takes: density capped at
  8 in the schema, printable bounds and sheet slots as E1-05 rules, a sheet
  preset catalogue (E7, E6a), Phomemo preset ids that repeat within a model
  (mb-printer-core, before E6a), and `colour.icc` (E9). Nothing changes for
  users.
- 2026-12-21 — E1-05 is done, reviewed. `mb-studio-render`'s
  `model::validate` (MakersBrain/mb-printer-sdk#28) checks a v6 document in
  order: size, I-JSON parse, limits, the schema, the types, then the rules
  of `studio-v6.md`, now with rule 11 (bounds inside the page, at most
  1,000 sheet slots, a media preset only with a printer model). Errors are
  fixed codes with no user data, at most 100, and the steps are bounded in
  time and memory. The product owner kept `jsonschema` out of WebAssembly:
  the schema step is a checker written for the v6 schema, checked against
  `jsonschema` natively, and validation adds about 47 KB brotli. The `.mbs`
  reference reader uses the same code. The stories record the review
  findings (C.4: density capped at 8). Nothing changes for users.
- 2026-12-21 — E1-20 is done, reviewed. Plan 5.1 settles the package's
  media type, `application/vnd.makersbrain.studio+zip`, and extension
  `.mbs`; the flat file keeps `.mbs.json` and `application/json`.
  `DEPLOYMENT.md` lists the Drive UI integration change as a manual step
  for the project owner with E3's release, and nothing is registered
  before then. Opening packages needs no scope beyond `drive.file` and
  `drive.install` (checked against Google's documentation; the
  installed-user test after E3 stays open), and a package save attaches
  the Drive thumbnail hint like a flat file. Plan 5.1 lists every place E3
  changes. Nothing changes for users.
- 2026-12-21 — E1-19's written part is done, reviewed. The Sheets README
  records the v6 template contract (C3): flat `.mbs.json` v6 templates keep
  their id and title, one page, the DPI of the default thermal output, and
  a reference's fields are the inputs of stories, barcode and QR data and
  their derived columns; the add-on's reference format does not change.
  Decided by the product owner: nothing stored in the browser is migrated,
  converted or exported at the v6 switch, and users pick Sheets library
  templates again; E1-18's runbook updates the team's Drive files in place.
  The acceptance tests follow once E1-18's goldens exist. Nothing changes
  for users.
- 2026-12-21 — E1-11 is done, reviewed. `tools/convert-v5-corpus` builds a
  v5 corpus with the editor's own code: fourteen files covering every
  field, enum value and boolean of the v5 schema and the editor state, plus
  the four known files, each with what the editor reads back and what it
  prints. The corpus lives in mb-printer-sdk (`tools/convert-v5/fixtures/v5`,
  MakersBrain/mb-printer-sdk#29), where a test records today's thermal
  output for the print path and the saved file; `check:v5-corpus` keeps the
  two repositories in step, and the tool goes with the converter (D6). It
  found that a partial crop of a small image fails to print today
  (MakersBrain/mb-printer-sdk#31). Nothing changes for users.
- 2026-12-21 — E1-09 is done, reviewed. `engine/engine.ts` holds the
  `Engine` and `PrinterClient` contract types, internal until E2, with
  worker messages that admit only structured-clone data, and plan 3.3
  matches it. mb-printer-sdk's `docs/engine-api.md`
  (MakersBrain/mb-printer-sdk#30) names the Rust function behind each
  method and maps all 31 of today's WebAssembly functions, checked by a
  test. Open for E2 and E4: per-image raster hints, measuring `measureText`
  and on-page printing, store eviction and cancellation. Nothing changes
  for users.
- 2026-12-21 — E1-10 is done, reviewed. `formats/format-adapter.ts` holds
  the `FormatAdapter` and `FormatRegistry` contract types, internal until
  E5: `open` returns the document structure and its resources as blobs by
  hash, `export` takes the same pair, and imported content can carry
  stories, fonts and swatches. Plan 5.2 maps each of today's open, import
  and export paths to its adapter id, and settles La Poste as a selection
  step in the panel followed by `laposte.open`. Open for E3 and E5: whole
  files in and whole bytes out (no range reads of Drive files yet), and a
  page-side stub for worker adapters. Nothing changes for users.
- 2026-12-22 — E1-12 is done, reviewed. mb-printer-sdk's `tools/convert-v5`
  (MakersBrain/mb-printer-sdk#32) reads a v5 file, refuses any other
  version, and writes the v6 header (rows H1 to H7) and a report of every
  interpreted value, the same bytes on every run, without reading the
  clock. Its output follows `JSON.stringify` with keys sorted by code
  point, which E3's writer reproduces. E1-13 must read path numbers from
  their text, because `serde_json` misreads some by one unit in the last
  place. Pages, paints, text and outputs follow in E1-14 to E1-17. Nothing
  changes for users.
- 2026-12-22 — E1-13 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#33) reads the editor state as Studio does and
  gives an `EditorView` equal to the editor's own reading of every corpus
  file, path values bit for bit, through its own exact JSON reader.
  Appendix C gains row H8 (`editor_state.field_invalid`). Before E3, run
  the converter over the team's real files and look for that notice on
  fallbacks, which files saved by older Studio versions may carry. Nothing
  changes for users.
- 2026-12-22 — E1-14 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#34) maps pages, positions, paint order,
  groups, zones, shapes, barcodes and QR codes, so a converted label has
  its elements where they printed. Polygons and stars keep the range the
  editor draws, an element whose missing zone is dropped stays where it
  printed, and element and zone ids are made valid here rather than in
  E1-15. A file v6 cannot hold without printing differently is refused.
  Appendix C rows M3, M13, M15 and M18 now say so, with the new notice
  `qr.quiet_zone_clamped`. Nothing changes for users.
- 2026-12-22 — E1-17 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#35) gives each converted document one
  thermal output profile with its DPI, printable bounds, continuous
  settings, registration marks and the dither the editor prints with, and
  its data fields, derived columns, records and preview record. Row D1
  gains `data.label_cut` and `data.label_dropped`, and S13 raises the data
  key limits to the editor's 1,024 characters. Nothing changes for users.
- 2026-12-22 — E1-16 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#36) gives each text frame its story, runs
  and fonts: text without a font resource gets the built-in 8x8 bitmap
  face, and no DejaVu Sans is added. Question 3 is amended: the converter
  writes the line height the editor shows and prints with, 1200 when the
  file has none, so converted text prints as direct printing did. Nothing
  changes for users.
- 2026-12-22 — E1-15 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#37) maps fills, strokes, colours, images,
  resources and extensions as v5 printed them, with the new notices
  `paint.unused_dropped` and `resource.name_cut`. Every area is now
  mapped: every converted corpus file passes the v6 validation. E1-18
  commits the golden outputs. Nothing changes for users.
- 2026-12-22 — E1-18 is done, reviewed. mb-printer-sdk's converter
  (MakersBrain/mb-printer-sdk#38) refuses any output that fails the v6
  validation, and its output for every corpus file is committed and
  checked byte for byte. The four known v5 labels, converted, with their
  reports and thermal records, are in the SDK's `fixtures/v6/converted/`
  for E4. `docs/v6-schema/README.md` holds the conversion runbook for E3,
  including the team's Drive files, updated in place so their ids stay.
  E1-18's acceptance criterion now names the reports' notices exactly.
  The converter track of E1 is complete. Nothing changes for users.
- 2026-12-23 — The schema follow-ups S9 to S13 are done, reviewed.
  mb-printer-sdk#39 rewrites the descriptions of `colour.spots`,
  `outputs` and `colour.icc`, bounds `printer.density` to 1 to 8, and
  raises `data.fields[].key`, `data.derived[].name` and
  `data.quantityField` to 1,024 characters, so the converter no longer
  refuses long table headers. `.github/sdk-ref` and the generated
  TypeScript types follow. Nothing changes for users.
- 2026-12-23 — E2-26 is done, reviewed. `EvaluationContext` moved from
  `core/template/evaluate.ts` to `core/template/context.ts`, still exported
  from the package root and `/core`, and its comments say that `now` is
  read on the page only, because the WebAssembly evaluator takes
  `currentDate`. `git blame -C -C` traces the moved lines at the move
  commit; at the head, the field comments split them, so use `-C5 -C5`.
- 2026-12-23 — E2-25 is done, reviewed. `engine/host.ts` holds a page
  client and a worker dispatcher over a message envelope that is now
  generic over a table of methods: the v6 `Engine` is one table, the v5
  document methods of today's adapter (`engine/document-methods.ts`)
  another. Calls run one at a time in order, and support cancellation,
  progress, transferred buffers and typed errors (`engine.cancelled`, and
  the new `engine.unknown` for any error that is not an `EngineError`).
  Both modules stay internal until E2-28 runs the adapter in a worker.
  Nothing changes for users.
- 2026-12-23 — The E2 stories are written in
  [stories/e2-sdk-split.md](stories/e2-sdk-split.md) and reviewed twice:
  44 stories (12 S, 24 M, 8 L), about 52 to 84 developer days, in five
  tracks that five agents can run at once. E2-01, the owner's, is landing:
  mb-printer-sdk#41 (`set_property`) merged as `97bbea4`, and the CLI's
  local work is open as mb-printer-cli#5, pinned to it. E2-02, E2-05 and
  E2-27 are in progress; E2-25 and E2-26 are reviewed (mb-studio#61, #60).
  E2-02 first records what the editor prints as plan bytes; then cuts
  inside mb-printer-sdk (limits, head fitting, planning from pages that
  carry their own media) make the extraction a pure `git filter-repo`
  move. Consumers switch in two passes; a printers-only build of the
  printer package keeps users from downloading two engines meanwhile, and
  a CI check freezes the Studio copy left in mb-printer-sdk. The engine
  stories (worker host, module posting, resource store, typed errors, PDF
  module, inline host, v6 `validate`) start on today's package. Dithering
  stays on the Studio side until phase 4. The product owner accepted all
  fifteen recommended answers the same day: among them mb-printer-sdk
  0.2.0 and mb-studio-sdk 0.1.0, no registry publishing in E2, the pin
  files `printer-sdk-ref` and `studio-sdk-ref`, the printers-only build and
  the freeze. Nothing changes for users.
- 2026-12-23 — E2-27 is done, reviewed. The service worker precaches the
  engine at install (the build lists the WebAssembly module, the entry
  chunk, its stylesheet and the interface fonts in `sw.js`, and fails when
  it cannot), and a release keeps every unchanged file instead of
  downloading it again. `npm run test:pwa-release` renders a thermal
  preview offline right after install, with no document opened, and checks
  that a rebuild fetches only the changed file. Both nginx sites serve the
  module, JavaScript and CSS gzip-compressed from precompressed copies
  (9,566,117 bytes to 3,220,722 for today's module). The public site
  already compresses at Cloudflare, which sent brotli at 3,017,017 bytes;
  check its `content-encoding` after the next deploy. Users of an
  installed Studio can render offline sooner; nothing else changes.
- 2026-12-23 — The first SDK and CLI stories are done, reviewed. E2-02
  records what the editor prints today as plan bytes (397 records and 12
  page plans in mb-printer-sdk, replayed in Rust and in Node), and every
  later cut must keep them byte for byte (mb-printer-sdk#43). E2-19 drops
  the CLI's v3 fallback (mb-printer-cli#6); E2-03 then removes the v3
  import from the SDK (mb-printer-sdk#45). E2-06 gives the printer side
  its own `PlanLimits` (#46), E2-07 moves the head fitting into
  `mb_printer_core::page` (#47), and E2-08 plans a job from pages that
  carry their own media (in review). E2-04 fixes the release workflow
  (publish order, agent crates not published, an allowed SBOM step,
  registry publishing off) (#44), and E2-05 builds a smaller WebAssembly
  module, 5,972,641 bytes instead of 9,509,562 (#42); mb-studio moves its
  pin once it lands. Nothing changes for users.
- 2026-12-23 — E2-28 is done, reviewed. The editor runs the printer SDK's
  document calls (render, measure, materialize, export, sheets) in an
  engine worker behind the same `BrowserSdk`; printer calls stay on the
  page. Errors keep their class, code and text across the worker, a
  continuous label's resolution stamp travels beside the arguments, and
  the precache lists the worker chunk. The module is still fetched twice,
  by the page and the worker, until E2-29. Nothing changes for users,
  except that a long render no longer blocks the page.
- 2026-12-23 — E2-31 is done, reviewed. The page sends each resource and
  embedded font to the engine worker once (`engine/resource-store.ts`):
  later calls send the document with that data emptied and a key beside
  it, and a materialized record comes back without the template's artwork.
  The La Poste PDF goes once for the inspection and every slot. A worker
  that lacks a key (a full store, a new worker) answers
  `resource.missing`, and the page sends the call again once with the data.
  Both sides cap their store at 128 MiB (E2-42 measures it). On the
  product label a render, export or materialization now posts about 2.5 KB
  instead of 181 KB. Nothing changes for users.
- 2026-12-23 — E2-30 is done, reviewed. `render`, `exportPdf`, `measure`,
  `materializeRecord` and `materializeZoneBatch` take an optional last
  `{ signal }`; a call aborted while queued is dropped from the engine
  worker's queue and never runs, and the page rejects with an `AbortError`.
  The thermal and proof previews abort the calls of a preview a newer edit
  replaces, sharing a measurement until its last waiter leaves. Batch
  exports and batch materialization run chunk by chunk, report rising
  progress in labels, stop within one chunk when aborted (rejecting with
  the signal's reason, so Stop batch shows the same text as before), and a
  preview asked for meanwhile runs before the next chunk. A cancelled
  call's resources are sent again with the next call (E2-31). Nothing
  changes for users, except that previews keep up with fast edits.
- 2026-12-24 — E2-29 is done, reviewed, and mb-studio pins mb-printer-sdk
  `c20e38d`, which finishes E2-05 here: the app ships a module of 5,942,726
  bytes (1,985,053 brotli) instead of 9,566,117, and the browser suite, the
  visual baselines and the perf budgets pass. The engine worker compiles
  the module while it downloads (from the bytes where the server does not
  send `application/wasm`), warms up the page's printer calls, and posts
  the compiled module in `ready`; the page only instantiates it, and
  compiles it itself where `ready` carries none. At 4x CPU throttling the
  longest main-thread stall from start to `ready` fell from a median of
  84.6 ms to 6.9 ms over 7 runs (target 16 ms). A Playwright project
  re-runs the engine-worker tests with the module withheld. Nothing
  changes for users, except a smaller download and a smoother start.
- 2026-12-24 — E2-32 is done, reviewed. When the engine worker stops (an
  `error` event after `ready`, or a trap: a `WebAssembly.RuntimeError` or a
  spent call stack, caught where each module function returns, so a trap
  the adapter wraps is caught too), its pending calls fail once with
  "The label engine stopped. Try again." (`engine.crashed`), the page
  terminates it, and the next call starts a new worker the way the first
  started; calls are not retried. A new worker gets a fresh resource
  sender, so its first call carries its resources instead of going
  through E2-31's retry. An error before `ready` stays `engine.unknown`
  but is replaced too; a module that fails to start, or traps during the
  warm-up, is not replaced. Three stopped workers in a row are replaced at
  once, then at most one every 5 s; any answer resets the count. A worker
  that dies without an `error` event still leaves its calls pending.
  Nothing changes for users unless the engine crashes.
- 2026-12-24 — E2-09 is done, reviewed (mb-printer-sdk#49). The printer
  WebAssembly package exports `renderMonoPage`, `plan` and `parseStatus`, the
  page render and the page plan that E2-10 prints through. JS values are read
  only through calls that catch, a batch of pages is capped at 1,000 pages and
  50 MB of packed pixels, and `parseStatus` refuses more than 100,000 frames.
  Still open: `engine.ts`'s `PrinterClient.plan` takes a separate media
  argument, while the SDK's pages carry their own; settle it in E2-34.
- 2026-12-24 — E2-11 is done, reviewed (mb-printer-sdk#50). The v5 document
  code, its tests and fixtures moved from `mb-printer-core` to
  `crates/mb-studio-render/src/v5/` with their history (a moves-only first
  commit), behind the features `v5` and `import-pdf`. `render_for_printer*`
  became `mb-printer-wasm`'s own composition, and core lost
  `ProcessingLimits` and the `*_with_limits` wrappers, so the CLI cannot pin
  past it before E2-21. `mb-printer-wasm` is left out of `cargo package`
  until E2-22, which now has a task to restore it. The test names and the
  E2-02 records are unchanged.
- 2026-12-24 — E2-33 is done, reviewed. The engine worker passes the same
  checks in Chromium, Firefox and WebKit (Playwright's engines): it answers
  `ready` with the module in all three, renders the equivalence fixture to
  the same bytes, rejects a cancelled queued call, and serves offline after
  one online start. A Content-Security-Policy of `script-src 'self'
  'wasm-unsafe-eval'; worker-src 'self'` is enough for the editor and the
  engine. Firefox and WebKit run in a CI job of their own, `engines`.
  `docs/engine-worker-browsers.md` records the results; the owner waived the
  Safari device check on 2026-12-24, so its steps stay as a reference.
- 2026-12-24 — E2-10 is done, reviewed. The editor prints by rendering each
  document to a page (`renderMonoPage`) and planning the pages (`plan`,
  with `batch: true` for a batch), and mb-studio pins mb-printer-sdk
  `e000903`. All 397 E2-02 records, the mixed batches included, give the
  same plan bytes as the old call. Limits: the 16 MiB check now applies to
  each document, the pages of one `plan` call may total at most 50 MB of
  packed pixels, and batch documents are validated as single prints are.
  The direct route prints a larger batch as several jobs
  (`engine/batch-jobs.ts`), except with one cut after the complete job,
  which it refuses before anything prints: that case needs a higher limit
  in the SDK. A batch the SDK refuses whatever its pages show (over 1,000
  documents or 255 labels, mixed rolls, a printer that cannot batch
  natively) is refused before any render, with the SDK's text. Still open:
  `engine.ts`'s `PrinterClient.plan` takes a separate media argument while
  the SDK's pages carry their own; E2-34 aligns it.
- 2026-12-24 — E2-43 is done, reviewed (mb-printer-sdk#51). The mixed test
  files are split, the printer tests are back in `mb-printer-core`
  (`tests/core.rs`, a new `tests/raster.rs`), and `mb-printer-core`'s normal
  dependencies are serde, serde_json, thiserror, sha2, uuid and
  lzokay-native only. One test was added on the Studio side,
  `dithers_and_packing_are_stable`; no test name was lost.
- 2026-12-24 — E2-12 is done, reviewed (mb-printer-sdk#52).
  `crates/mb-studio-wasm` exports the 17 Studio functions as the private
  package `@makersbrain/studio-sdk`, and holds no `mb-printer-*` crate.
  `mb-printer-wasm` gates its Studio code behind a default `studio`
  feature: the default package is unchanged (mb-studio pins it as before),
  and `npm run build:printers` makes the printers-only module, 125 KB
  brotli against 1.99 MB, that mb-studio ships from E2-18. The E2-02
  document records now run from `mb-studio-render`. Follow-up for the
  SDK (from the E2-10 review): `plan` refuses a batch over 50 MB of packed
  pixels even when the job is cut only at its end; raise that page limit in
  E2-37 or a small story.
- 2026-12-24 — E2-13 is done, reviewed. MakersBrain/mb-studio-sdk was
  filled with `git filter-repo` from mb-printer-sdk `main` at `fb3c2e7`
  (the Studio paths only, 276 commits kept, with the 7 commits that make it
  a workspace of its own on top; its `main` started at `560085a`). Commit
  messages name `MakersBrain/mb-printer-sdk#NN` and `MakersBrain/mb-studio#40`
  so no reference points at the wrong repository. mb-printer-sdk now fails
  CI when a branch changes the Studio tree (mb-printer-sdk#54); a throwaway
  branch proved it (#55, closed). Until E2-22 removes that tree, Studio
  changes land in mb-studio-sdk only.
- 2026-12-24 — E2-14 is done, reviewed (mb-studio-sdk#1). CI has the
  required checks `rust-and-packages` and `npm-wasm-runtime`, with a crate
  boundary check (no normal or build dependency on an `mb-printer-*` crate),
  a check that the `mb-printer-core` revision is on mb-printer-sdk `main`,
  and a history check that now reads every path of every blob. Branch
  protection (strict, linear history, conversation resolution) and
  Dependabot security updates, secret scanning and push protection are on.
- 2026-12-24 — E2-15 is done, reviewed (mb-studio-sdk#3). The Studio SDK
  carries one lockstep version, 0.1.0, in `VERSION`, the crates and the
  package; CI checks it on every pull request. `release.yml` makes a GitHub
  release on `v*` tags (the `mb-studio-render` crate archive, the npm
  tarball, the SBOM, `SHA256SUMS` and provenance) and publishes to no
  registry. Only `mb-studio-render` can be packaged: `mb-studio-wasm` ships
  as the tarball. Releases build without caches.
- 2026-12-24 — E2-16 is done, reviewed, as the local branch
  `e2-16-studio-sdk-submodule` of the root repository, which has no remote:
  the owner merges it. It adds the submodule at `560085a`, lets it into the
  Docker build context and passes `MB_STUDIO_SDK_GIT_COMMIT` to the studio
  build. No Dockerfile copies mb-studio-sdk before that merge.
- 2026-12-24 — E2-17 is done, reviewed. mb-studio pins each SDK:
  `.github/printer-sdk-ref` (renamed from `.github/sdk-ref`) and
  `.github/studio-sdk-ref`. Every workflow job that checks out one SDK
  checks out both at their pins, and each pin is compared with its SDK's
  `main`; the Studio readers (model types, the v5 corpus, the browser
  fixtures) read the mb-studio-sdk checkout. Building the Studio package
  stays for E2-44.
- 2026-12-24 — E2-20 is done, reviewed (mb-printer-cli#7). The CLI pins each
  SDK in `.github/printer-sdk-ref` and `.github/studio-sdk-ref`, and CI and
  the release check out both. Cargo does not use mb-studio-sdk yet (E2-21),
  and the Dockerfile copies it only from E2-21, after the root merge of
  E2-16. Local `cargo test` needs `../mb-studio-sdk`.
- 2026-12-24 — E2-21 is done, reviewed (mb-printer-cli#8). The CLI builds
  its document code from `mb-studio-render` (a path dependency on
  `../mb-studio-sdk`) and its printer code from `mb-printer-core`, pinned at
  mb-printer-sdk `65dc6bb` and mb-studio-sdk `fbdec94`; hayro, resvg and
  fontdue now sit only under `mb-studio-render`, and the image copies
  mb-studio-sdk. A record of 108 plans (the 18 corpus files on m03, pm241
  and ql-1100, through `expand_batch` as `print` runs them) is byte-identical
  before and after. `print` keeps its own fitting: `fit_to_head` would change
  Brother plans, so it covers only the API's media-dependent head branch.
- 2026-12-24 — E2-44 is done, reviewed (#76). Every build of the editor
  (CI's three jobs, deploy-pages, release and the image) builds the Studio
  package at its pin beside the printer package, each cached by its own pin;
  `check:workflows` also reads the Dockerfile and `build-public-editor.sh`.
  Nothing imported the Studio package yet.
- 2026-12-24 — E2-18 is done, reviewed (#77). The editor takes its document
  functions and `renderMonoPage` from `@makersbrain/studio-sdk` and its
  printer functions from the printers-only printer package (125 KB brotli,
  mb-printer-sdk `65dc6bb`); the built app holds one printer module. It
  keeps E2-10's batch jobs and the refusal before any render, and its plan
  test runs the E2-02 records through the two packages (the old-call half
  went with the full module). When the worker cannot start the page loads no
  Studio module and the footer shows `sdk-unknown`. The footer label is the
  Studio build; its tooltip names both.
- 2026-12-24 — E2-22 is done, reviewed (mb-printer-sdk#56, squash-merged as
  `bd9ccd0` so that main never holds its intermediate commits, which do not
  build). The printer SDK is printers-only at version 0.2.0: 11 wasm
  exports, a 125 KB brotli module, `docs/printer-client-api.md`, and a
  boundary check that refuses any dependency, dev and build ones included,
  on an `mb-studio-*` crate. `mb-printer-wasm` is published again;
  `build:printers` stays as an alias of `build` until the consumers switch.
- 2026-12-24 — E2-23 is done, reviewed (mb-printer-cli#9, #79). The CLI pins
  mb-printer-sdk `bd9ccd0`, its two printer crates require 0.2.0, and its
  release gate checks them against the pinned SDK's `VERSION`. The editor
  pins `bd9ccd0`; its plan test reads the records, goldens and corpus from
  the mb-studio-sdk checkout and `page-plans.json` from the printer SDK; the
  browser job builds the CLI at `85aab57` beside both SDKs, and
  `check:workflows` enforces both CLI pins. The manual Bluetooth emulator
  check is deferred by the owner; the root gitlinks move after this merge.
- 2026-12-24 — E2-34 is done, reviewed (#80). The worker loads only the
  Studio module and the page compiles only the printers-only printer module
  (stall 10.6 to 12.8 ms at 4x, at most 16 ms), then warms its calls up in
  tasks of their own; the SDK is ready about 21 ms later than before, which
  no story limits. A print renders its mono pages in the worker
  (`renderMonoPages`), moves their pixels to the page, and plans there; the
  batch refusal and jobs of E2-10 are unchanged. The page instantiates the
  posted Studio module as the inline host with an empty store, which nothing
  calls yet. `PrinterClient.plan` is now `(model, pages, options)`, each page
  carrying its media. mb-printer-sdk's and mb-studio-sdk's `engine-api.md`
  still list `media_json` at row 100.
- 2026-12-24 — E2-36 is done, reviewed (mb-studio-sdk#5, #83). Every
  Studio export that can fail rejects with the 8.2 object: 44 codes, each
  with one fixed sentence and a triggering request in
  `fixtures/engine-errors.json` (run natively, in Node and in Chromium), and
  a marker test proves no message holds request data. The fixture also lists
  the host codes (`engine.cancelled`, `engine.unknown`, `engine.crashed`,
  `resource.missing`), which the editor's messages must match. The editor
  wraps module errors as `StudioSdkError` and shows each code's sentence
  where it showed the Rust text (question 9); its own fixed messages are
  unchanged. `validateDocument` still returns texts, which reach the UI
  through `formats/files.ts` until E3 (Appendix D.1, P17). E2-35 adds the
  `putResource` codes; E2-38's PDF module must type its errors the same way.
- 2026-12-24 — E2-39 is done, reviewed (mb-studio-sdk#7, #85). The Studio
  module exports `evaluate(source, contextJson)` over the Rust template code,
  with E2-36's typed errors; the inline host calls it synchronously, mapping
  a valid `now` to its UTC date as `currentDate`, and matches the TypeScript
  evaluator on every case of `fixtures/template/corpus.json` (also pinned
  under America/New_York). The host's start runs two warm-up calls; if they
  disagree there is no inline host. With the module cached at 4x the inline
  host is ready in about 66 ms (limit 300) and its own longest block is 5.7
  to 9.2 ms (limit 16), as S3 measured it (Appendix D.1, P18); the whole
  start window still blocks 16 to 26 ms on main and here, from the app's
  first render, the printer compile and the printer warm-up, which no story
  owns yet. The UI keeps the TypeScript evaluator until E3.
- 2026-12-24 — E2-37 is done, reviewed (mb-printer-sdk#57, #81). Every
  export of the printer module rejects with the 8.2 object: 29 codes in
  `fixtures/printer-errors.json`, each with a fixed sentence and a
  triggering request, and a marker rule that no message holds request data;
  wrongly typed arguments, a missing transport and a throwing payload limit
  reject instead of trapping or hanging. `plan` and `statusPlan` return
  objects whose writes are `Uint8Array`s; `executePlan` takes plan JSON or
  either object. The editor rebuilds the plan JSON from the bytes, and the
  plan test still matches all 397 records byte for byte; printer errors reach
  the UI as `PrinterModuleError` with each code's sentence. The printer
  module is 127 KB brotli. Still open from E2-10: `plan` refuses more than
  50 MB of packed pixels per call, which batch jobs work around.
- 2026-12-24 — E2-35 is done, reviewed (mb-studio-sdk#6, #84). The Studio
  module keeps resources by SHA-256 in its own store: `putResource` checks
  the size (50 MiB, `resource.too_large`), hashes once
  (`resource.hash_mismatch`) and accepts a second put of the same bytes; a
  version 5 resource with empty `dataBase64` reads from the store or rejects
  with `resource.missing` and its field. Limits count a stored resource as
  its base64 length, so verdicts and outputs match the inline document
  (exceptions in `engine-api.md`). The worker puts each resource once and
  sends documents with empty data: a product-label render now passes 3,794
  characters into WebAssembly (182,098 before), and `MIN_SHARED_TEXT` is 1.
  The module's store never evicts and WebAssembly memory never shrinks, so
  E2-31's 128 MiB cap no longer bounds module-held bytes until E2-42.
  Version 4 documents are unchanged.
- 2026-12-24 — E2-38 is done, reviewed (mb-studio-sdk#4, #82). PDF import
  (hayro) and La Poste extraction moved out of the Studio module into a
  second module, `mb_studio_pdf`, that the worker loads only on the first
  PDF call: the Studio module is 774,965 bytes brotli (1,904,895 before) and
  the PDF module 1,266,550. The PDF glue is bundled into the worker and
  precached; only its `.wasm` is fetched lazily, and a failed fetch can be
  retried in Chromium, Firefox and WebKit. The PDF module has no resource
  store; La Poste bytes stay in the worker's size-capped cache. Fixture PDFs
  have recorded origins, and CI lists every browser spec after the build.
- 2026-12-24 — E2-40 is done, reviewed (mb-studio-sdk#8, #86). The Studio
  module exports `validate(json, optionsJson)`: a refused document is a
  result (`{valid:false, errors}` with `document.*` codes and fields of at
  most 256 bytes), and the call rejects only for bad options or as
  `engine.*`; the returned document has the schema defaults filled in, and
  E3 decides whether saving writes it or the original bytes. The editor
  reaches it as `validateV6`, provisional until E3's `Engine`, and cuts input
  over 16 MiB before it crosses to the worker or the module. `/engine` now
  exports `engine.ts`. Validation costs 124 KB brotli, not the 47 KB E1-05
  estimated: the Studio module is 899 KB brotli and 3.23 MB raw, within
  E2-05's 2.0 MB / 6.1 MB ceiling only because E2-38 split PDF import out
  first. A hand-written matcher for the schema's seven ASCII patterns
  replaces `regress` (67 KB of Unicode tables), checked against it on more
  than 50,000 texts. 108 validation cases run natively, in Node, in Chromium
  and in the editor.
- 2026-12-24 — E2-42 is done, reviewed (#87; harness on the kept branch
  `spike/e2-42-harness`). Planning a 255-label print on the page blocks it
  for 1.7 s at 4x (budget 50 ms), and starting `execute` for 0.8 s (274 ms
  even with the plan object, since the printer module writes it out as JSON
  and parses it). The worker store grows 1.03 to 2.03 times the 50 MB held,
  from wasm-bindgen's copy plus `Arc::from`'s. Decisions: plan prints in the
  engine worker with the printer module posted as soon as it is compiled
  (E2-45a, which also takes the page's printer start-up out of D.1 P18),
  read the plan object without JSON (E2-45b), one allocation per put
  (E2-46), and evict by a keep-list of the open documents' hashes with a
  256 MiB ceiling and `resource.store_full` (E2-47). The owner added these
  four stories to E2, which now has 48.
- 2026-12-24 — E2-41 is done, reviewed (#91, mb-studio-sdk#11; harness on
  the kept branch `spike/e2-41-harness`). Sending the whole document on each
  keystroke is far over budget: for a 200-page v6 document (392 KB) the call
  takes 168 ms at the median and 204 to 228 ms at the p95 at 4x, and even the
  fastest whole-document read in the module has a p95 of about 14 to 15 ms,
  which with the page's write leaves nothing of the 16 ms for layout.
  `measureText` therefore takes a `TextFrameRequest` (frame, story, fonts,
  optional path, the dpi for `builtin` faces, and the record, derived
  columns, locale and date it evaluates with); `engine.ts` and plan 3.3 now
  say so, and `docs/engine-api.md` gives its checks and errors. E4 builds it,
  including the derived columns that only the editor computes today.
- 2026-12-24 — E2-45b is done, reviewed (mb-printer-sdk#58, #90). The
  printer module's `executePlan` reads a plan object's actions directly,
  copying each `Uint8Array` write once, instead of writing the object out as
  JSON and parsing it; plan JSON and number-array writes stay accepted and
  execute the same bytes. A write must be a real `Uint8Array`: detached,
  out-of-bounds and proxied views, lone surrogates and oversized sparse
  arrays reject with `execute.invalid_plan`. The editor passes the plan
  object (`toSdkPlan`; `toSdkPlanJson` is deprecated, kept until v6, and
  `SdkExecutePlan` now takes the object, a breaking change in `/engine`).
  Execute's first task for a 255-label batch at 4x is 36 ms (792 ms before).
  The printer module is 131.8 KB brotli (127.4 before).
- 2026-12-24 — E2-46 is done, reviewed (mb-studio-sdk#9, #92). `putResource`
  takes `Vec<u8>` and the store keeps that block as `Arc<Vec<u8>>`, so a put
  makes one allocation: the worker's WebAssembly memory grows 1.000 to 1.026
  times the 50 MB held in the five E2-42 orders (1.03 to 2.03 before), shown
  by a pointer test, a counting allocator and growth checks in Node and
  Chromium. The worker keeps the hashes its module holds and skips a re-put
  only when `crypto.subtle` SHA-256 of the bytes matches (+0 instead of
  6.5 MB for a 50 MB document put again; first puts are not hashed), and on
  `resource.missing` it forgets every hash the call left to the store, so
  the one retry puts back everything a module lost.
- 2026-12-24 — E2-45a is done, reviewed (#93, mb-studio-sdk#10; start-window
  harness on the kept branch `spike/e2-42-harness` at 7c7c64b). The engine
  worker plans prints: the page renders the documents in parts of 16
  (`renderPrintPart`, `planPrintPart`, `dropPrint`) and the worker's printer
  module plans them, so a preview can run between parts and a failed or
  cancelled print drops its pages. The worker posts its warm printer module
  to the page, which falls back to its own compile when it gets none. At 4x
  the longest main-thread task of a 1,000-label print is 16 ms (1,702 ms on
  main, 6 tasks over 50 ms) and every printer task in the start window is
  under 16 ms; at equal load `ready` comes 7 to 9 ms after main's and the
  SDK is ready about 10 ms sooner. Open nits: a test for an unreadable
  message before `printer-module`, and a bound on a replacement worker's
  wait for a printer load that never settles.
- 2026-12-24 — E2-47 is done, reviewed (mb-studio-sdk#12, #94). The
  Studio store keeps a resource until `retainResources` leaves its hash out,
  and refuses a put past 256 MiB with `resource.store_full`, which the editor
  answers with inline data. The editor sends the hashes of its open
  documents and running jobs: at once when a document is replaced, before
  the next document's first call, and before a file is read for an open
  (its check puts the file's resources); edits at most once a second.
  Batch exports, materializations and print batches hold their documents
  until they end; the Google Sheets pages send no list. Memory over the
  first document: 5.2 % for a replace and 11.1 % over twenty (50 MB each,
  bounds 10 and 20 %); one image larger than any freed block still grows it
  by its size. Through a real file open, which takes at most 16 MiB of JSON,
  5.4 % and 12.0 % for documents of 12 MB.
- 2026-12-26 — E2-24 is done: the owner tagged mb-printer-sdk `v0.2.0` on
  d7d1a3b and mb-studio-sdk `v0.1.0` on 16d268b, the commits mb-studio pins
  (mb-printer-cli#10 moved the CLI's printer pin to d7d1a3b). Both release
  workflows passed and each GitHub release holds the crate archives, the npm
  tarball, `SHA256SUMS`, the SPDX SBOM and provenance for the tarball.
  Nothing went to crates.io or npm: the printer publish job was skipped
  (`PUBLISH_TO_REGISTRIES` unset), as questions 3 and 15 decided. E2 is
  done.
- 2026-12-26 — The E6a stories are written in
  [stories/e6a-outputs.md](stories/e6a-outputs.md): 15 stories (2 S, 7 M,
  6 L), about 21 to 34 developer days, in two tracks. E6a-01 (how each
  browser prints a PDF; its Safari and Android rows need the owner's
  devices), E6a-02 (unique media preset ids) and most of E6a-03 (one sheet
  catalogue) can start now. The SDK track (the catalogue, planning v6
  sheets, marks, drawing sheets to PDF) waits for E3's v6 `planSheet` and
  `materialize` and for E4's PDF backend. The editor track (output targets,
  bindings on the device, Review's Print tab, system print, download, label
  sheets, the Output panel) waits for E3, and system print also for E4's
  export and E5's `pdf` adapter. Checked against the code: no print dialog
  is ever opened (the sheet PDF opens in a new tab), sheets are 300 DPI
  bilevel rasters on A4 or Letter without marks, the PWA already has an
  interface named `PrintTarget`, `defaultRoute` is saved but chooses no
  route, TSPL already prints the PM-241-BT, `export` does not say whether
  it applies the quantity column (`data.quantityField`; E6a-04a has it
  apply the count E3's `materialize` reads), the shape sampler fixture's
  label sheet outputs break the one-page rule, and Phomemo repeats `30x15`
  and `30x12` within a model. Ten questions are open, the first being where
  E6a ends and E7 begins for U4 and U5 (recommended: E6a builds U4's Output
  panel and Review's Print tab, E7 the meta bar's output, the Output section
  of the inspector, the export dialog and U6's Proof view). Across epics:
  E6a-07 owns output bindings and E3 keeps today's selected printer; E6a-11
  moves the sheet PDF, which plan 5.2 gave to E5; E3 removes the v5
  `exportSheetPdf`. Nothing changes for users.
