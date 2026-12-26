<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E5 stories: registries for formats and element kinds

Epic E5 is phase 5 of the [universal editor plan](../universal-editor-plan.md).
It registers each element kind once, so that the canvas, the inspector, the
layer list, the commands and the tools stop switching on an element's type.
It builds the format registry of plan 5.2 and moves every way a file comes in
or goes out today into a format adapter, one adapter at a time. Then it adds
what plan 8 lists after the move: a full SVG tree import, images that keep
their original bytes, raster export at a chosen resolution, cut files and the
port of the PowerPoint converter. It also builds the import notice that
design review U6 drew, because the notice is how an adapter tells the user
what it keeps, and it loads the label printer module only when a design
needs it, which E2 left to E5.

E5 is mostly a technical epic. Each story is written for the developer who
does the work and names the maker workflow it serves (decision D1).
Workflow A (a card, flyer or leaflet exported as vector PDF) gains the most:
Inkscape artwork, photos with transparency, PowerPoint slides and a PNG at a
chosen resolution. Every story that moves an existing path serves "labels
unchanged": today's labels open, save, place artwork, export and print as
before. The maker persona (D2) is the user those workflows are for. Stories
are in English (D7). Each story that writes text users can see gives its
English copy; most of it is the U6 notice and the fixed messages of the new
error and notice codes.

Every claim about the code was checked on 2026-12-26 against mb-studio at
`68cbc74` (`origin/main`), mb-studio-sdk at `16d268b` (tag `v0.1.0`, the
commit mb-studio pins in `.github/studio-sdk-ref`), mb-printer-sdk at
`d7d1a3b` (tag `v0.2.0`, pinned in `.github/printer-sdk-ref`) and mb-ui at
`aec8d62` (pinned in `.github/ui-ref`). Line numbers are those of these
commits. The E3, E4 and E6a stories are being written at the same time as
these, so this file names what E5 needs from them by deliverable ("E3's
package reader and writer", "E4's vector PDF backend"), not by story number.
Where the plan disagrees with the code, the stories follow the code and
Appendix C records the difference.

## Settled before these stories

- **E0, E1 and E2 are done.** E2 finished on 2026-12-26 (plan handoff, E2-24):
  both SDKs are tagged at the commits mb-studio pins. The editor still holds
  v5 documents; E3 moves it to v6.
- **The contract exists.**
  `packages/studio-editor/src/formats/format-adapter.ts` (E1-10) holds the
  `FormatAdapter` and `FormatRegistry` types, written against the generated
  v6 types: `open` returns the structure and its blobs by hash
  (`:134-149`), `import` returns content to place (`:152-156`), `export`
  takes the document and its blobs (`:216-221`), and each content adapter
  declares a fidelity (`:228-237`). Nothing implements them, and
  `tests/layer-entry-points.test.ts:32` and `:44` keep the file internal
  "until E5 moves the formats". Its comment (`:27-84`) maps each of today's
  paths to an adapter id; Appendix A completes that map and gives each path
  its story.
- **The `formats/` folder exists** (E0-02), with `files.ts`, `imports.ts`,
  `svg-export.ts`, `browser-files.ts` and `format-adapter.ts`. The layer rules
  let `formats` import only `model`, `core`, `engine` and `persistence`
  (`eslint.config.js:13-22`), so an adapter never imports `sources` or `ui`.
- **U6 is decided** (`docs/mb-studio-redesign-handoff.md:325-335`, decisions
  of group 2 at `:343-368`). The import notice lists what stays editable,
  what changes and what is left out, per format. From Home a file opens as a
  new design; in the editor, SVG, AI and images can also be placed. Decision
  6: PDF and PowerPoint files are not placed in 1.0; they open as new
  designs. Decision 4: release 1.1 outputs (cutters) are hidden everywhere in
  1.0. The prototype holds the notice's copy
  (`integrations/asset-catalog/single-inspector.html:18083-18198`) and the
  export registry's (`:17616-17784`).
- **The engine runs in a worker, one call at a time** (E2-25, E2-30), with
  PDF import in its own module that only the worker loads, on the first PDF
  (E2-38). Engine failures are `EngineError`s with a fixed English message
  and no document data (E2-36; `engine/engine.ts:71-97`), listed with their
  messages in mb-studio-sdk's `fixtures/engine-errors.json`.
- **Release 1.0 is workflows A and B** (D3). Cut files belong to workflow D,
  release 1.1. Plan 8 still lists them in phase 5; E5-28 is written but is a
  1.1 story (question 6).
- **X6 applies to every reader:** limits on zip entries and compression
  ratio, SVG imports never run scripts or load external resources, no XML
  external entities in PPTX, and PDF import only in the worker (plan 10.6).
- **Way of working** (plan 10.7): one agent implements each story and another
  reviews it. An SDK change merges first, then mb-studio re-pins with
  `npm run sdk:pin`; a story in both repositories has one issue and one PR in
  each.

## Shared acceptance criteria

These apply to every E5 story, in addition to its own criteria:

1. Labels unchanged (D1). Thermal labels print the same dots. Opening,
   saving, placing artwork, exporting and printing give today's results,
   except where a story names the change and its reason. mb-studio-sdk's
   thermal fixtures and WASM goldens change only where a story says why.
2. CI of every repository the story touches passes as it runs today.
   mb-studio: `npm test`, `npm run check`, lint without raising the warning
   cap (`--max-warnings 85`, `package.json` script `lint`),
   `npm run format:check`, `npm run test:package`, `npm run check:workflows`,
   the browser suite, with its Firefox and WebKit projects from E2-33, and the
   visual baselines. mb-studio-sdk: its CI (format, clippy with
   `-D warnings`, the tests, the WebAssembly builds, the dependency
   inventory).
3. Every reader treats its file as hostile (X6). It never fetches anything,
   never runs a script, checks each limit before it allocates for it, and
   refuses with an `EngineError` whose fixed message quotes nothing from the
   file: no name, path, text or byte (the lesson of E2's Appendix D, P17).
4. Adapters run in the browser and offline, and nothing is uploaded (plan
   5.2). An adapter that needs a lazily loaded module (the PDF module, a
   format worker) says so in the user guide's offline paragraph
   (`docs/user-guide.md:36-38`).
5. X1: every adapter works in Chromium, and opening, placing and exporting
   also work in Safari on macOS and iPadOS and in Firefox. Where a browser
   cannot do something (E5-14's WebP), the adapter is not offered there and
   the guide says so.
6. New UI meets X4: keyboard use, 44 px touch targets, a name for screen
   readers on every control.
7. Every new dependency has its licence recorded: `npm run check:licenses`
   in mb-studio, `scripts/generate_dependency_inventory.py` in mb-studio-sdk.
   A Rust dependency that grows the Studio module records the module sizes
   that `scripts/build_wasm_packages.sh:115-126` prints, before and after;
   the module stays within E2-05's ceiling of 6.1 MB raw and 2.0 MB brotli.
8. Tools run in a dev shell (the shared profiles of
   `~/projects-caddy/nix-dev-shells`), and compiling cargo commands run as
   `cargo reapi -- <args>`.
9. The plan gets one dated handoff line. A story that changes what users see
   updates `docs/user-guide.md` in the same PR.

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | Vitest in `packages/studio-editor/tests`, `cargo test` in mb-studio-sdk |
| corpus | files in `packages/studio-editor/tests/fixtures/formats/<adapter>/`, each with the result it must give: fidelity, the element kinds, the notice codes with their counts, or the refusal code. One test per adapter reads them all. A file the corpus cannot hold for licence reasons is described and built by a script instead. |
| package | `npm run test:package` against the packed editor tarball |
| browser | Playwright suite and visual baselines, with the Firefox and WebKit projects of E2-33 where the story says so |
| perf | a timing at 4x CPU throttling, the median of at least 5 runs, recorded in the PR, never a required browser test |
| manual | a check on a device or with a file that CI does not have |

## Order

```text
Track A, kinds              E5-01 -> E5-02, E5-03, E5-04;  E5-01 + E5-02 -> E5-05
Track B, registry and       E5-06 -> E5-07
native formats              E5-06 -> E5-08 -> E5-09;  E5-06 -> E5-10
Track C, images and         E5-11 (mb-studio-sdk) + E5-06 -> E5-12
raster export               E5-06 -> E5-13 -> E5-14
Track D, SVG                E5-06 -> E5-15 -> E5-16 -> E5-17, E5-18
Track E, PDF and La Poste   E5-06 -> E5-19 -> E5-22;  E5-06 -> E5-20
                            E5-20 + E5-08 -> E5-21
Track F, entry points       E5-06 -> E5-23;  E5-23 + E5-08 + E5-12 -> E5-24
Track G, PowerPoint         E5-07 + E5-23 -> E5-25 -> E5-26
Track H, printer module     E5-29 (after E3's output profiles)
Closing                     E5-08 to E5-26 -> E5-27
Release 1.1                 S10 + E6b's cut layers + E4's scene -> E5-28
```

What each story needs from E3 and E4, by deliverable:

| E3 or E4 deliverable | Stories that wait for it |
| --- | --- |
| E3's v6 document in the editor (the generated types, pages) | E5-01 to E5-05, E5-08, E5-10, E5-12, E5-15, E5-20, E5-25 |
| E3's flat file and package readers and writers, with the blob store | E5-08, E5-21; E3's zip writer also E5-13 and E5-15 (several files as one zip) |
| E3's v6 `Engine.importPdf` and `Engine.importLaPoste` (E2 question 12) | E5-20, E5-22 |
| E4's `Engine.export` with the vector PDF backend | E5-19; E5-21 needs the backend to attach the package (plan 3.2) |
| E4's SVG backend | E5-15 |
| E4's RGBA raster backend (`renderPage`, `export` to `png`) | E5-11, E5-13, E5-14 |
| E4's text layout (`layout::layout_frame` behind `measureText`) | E5-18 |
| E3's output profiles in the editor | E5-29 |
| E4's scene | E5-28 |
| nothing | E5-06 and E5-07 start at once |

- **Can start immediately:** E5-06 and E5-07. The registry is tested with
  adapters written for the tests; the worker stub with a test worker. Neither
  touches the document model, so neither collides with E3's work.
- **The kinds wait for E3.** Every element dispatch the kind stories move is
  one E3 rewrites for v6: the type of the QR element changes from `qr` to
  `qr-code` (`schema/studio-v6.schema.json`, `$defs.qr`), groups own
  `children` instead of `childIds` (W2), and paints and strokes take their
  v6 shape. Writing the registry on v5 first would write it twice and
  collide with E3 in `core/commands.ts` and `ElementLayer.svelte`.
- **The adapters wait for the deliverables above,** and each moves one path:
  until its story lands, the old path keeps working. E5-27 removes the old
  paths once every 1.0 adapter has landed.
- **Four agents.** One way to keep four busy: agent 1 takes track A (E5-01,
  then E5-02 to E5-05) and track H; agent 2 takes E5-06, E5-07, then track
  B and E5-23, E5-24; agent 3 takes tracks C and E as E4 delivers; agent 4
  takes track D and then track G. E5-27 is last.
- **E6a and E7.** The adapters declare `optionsSchema`
  (`format-adapter.ts:206-207`), which E7's export dialog draws; until E7
  the File menu keeps today's export buttons, each routed through its
  adapter. The sheet PDF moves to the `pdf` adapter once a `label-sheet`
  profile exports (E4's backend or E6a's imposition, whichever lands first;
  E5-19). E5-29 loads the printer module on first use, which E2 left to E5
  and E6a's stories leave to E5 too; E6a's print targets need nothing more
  than any print does.

## Stories

### E5-01 Register each element kind's model

As the Studio developer, I want one model entry per v6 element kind in
`core/kinds/`, so that creating an element, naming it in the layer list and
binding it to data no longer switch on its type.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `core/kinds/kind-model.ts`: `ElementKindModel<E>` as plan 3.5 writes it
     (`type`, `create(defaults, at)`, `bounds?`, `commands?`), plus what the
     code shows each kind needs today: `label`, the kind's English name;
     `meta(element, document)`, today's `layerLabel` cases
     (`core/layers.ts:34-51`); `icon`, today's `layerIcon` (`:53-55`), which
     returns the type; and `bindable?`, the field a data mapping fills (the
     story's text for a text frame, `value` for barcodes and QR codes; today
     `ui/components/DataPanel.svelte:113`, `:168`, `:195-198`).
  2. `core/kinds/index.ts`: `elementKinds`, typed
     `{ [K in Element['type']]: ElementKindModel<Extract<Element, { type: K }>> }`
     over `Element` of `model/generated.ts:69`, so that a kind without an
     entry fails `npm run check`.
  3. `core/layers.ts` and `DataPanel.svelte` read the registry, and
     `insertElement` (`core/insert.ts:190`) creates each element through its
     kind's `create`; which tool makes which kind stays in `insertElement`
     until E5-05.
  4. Add an ESLint `no-restricted-syntax` rule beside the layer rules in
     `eslint.config.js` that refuses comparing `.type` with a kind name, and
     `case '<kind>':`, outside `core/kinds/` and `ui/kinds/`, with an
     allow-list of the files that still do. At `68cbc74`, 210 lines in 40
     files of `packages/studio-editor/src` do (Appendix C, P9); E3 and E4
     delete four of those files. This story takes `core/layers.ts` and
     `DataPanel.svelte` off the list; E5-02 to E5-05 take others. The
     allow-list is a ceiling, as the lint warning cap is.
- **Acceptance criteria:**
  - A registry without one v6 kind fails the type check (a type test with
    `// @ts-expect-error` in `tests/kinds.test.ts`).
  - For a fixture with one element of each kind, the layer rows show the
    same name and meta text as before (the rows recorded before the change).
  - Each of today's tools inserts the same element as before (the elements
    recorded before the change, with fixed ids).
  - The rule's allow-list holds neither of the two files above, and lint
    passes.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E3's v6 document in the editor.
- **English copy:** the kind labels, which E5-23 also shows: "Text", "Image",
  "SVG graphic", "Line", "Rectangle", "Ellipse", "Triangle", "Polygon",
  "Star", "Path", "Barcode", "QR code", "Group".

### E5-02 Register each kind's commands

As the Studio developer, I want the commands that belong to one kind
registered with that kind, so that `core/commands.ts` keeps only the
commands every element shares.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Move each kind-specific command out of `core/commands.ts` (1,025 lines;
     25 lines compare an element's type) into its kind's `commands`: the
     joins and operations on lines and paths (`joinLineElements`,
     `joinPathElements`, `pathOperation`, `:179-406`), the node edits
     (`insertPathNode`, `deletePathNode`, `movePathNodes`, `:407-484`), the
     generated paths (`regenerateGeneratedPath`, `updateGeneratedPath`,
     `convertGeneratedPath`, `:494-574`, for the generators of
     `schema/studio-v6.md:156`), and the text runs inside `patchElement`
     (`:165-178`). Commands every element shares (move, resize, rotate,
     align, group, order, delete) stay.
  2. Move `bounds` for the kinds whose box is not their transform (paths,
     text on a path) from `core/geometry/canvas-geometry.ts` into the kind.
  3. `core/geometry/boolean-operations.ts` and `shape-geometry.ts` work on
     shapes only and may keep their checks; each such file stays on E5-01's
     allow-list with a comment saying why.
- **Acceptance criteria:**
  - `core/commands.ts` no longer compares an element's type with a kind
    name, and is off the allow-list.
  - The existing command tests (`tests/editor.test.ts`, `insert.test.ts`,
    `layers.test.ts`) and `tests/browser/path-nodes.spec.ts` pass unchanged.
  - Undo and redo of each moved command give the same document as before (a
    test per kind that runs, undoes and redoes the command).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-01.
- **English copy:** none.

### E5-03 Draw each element through its kind's view

As the Studio developer, I want `ElementLayer.svelte` to draw each element
through its kind's view, so that a new kind needs one entry and no edit to
the element layer (E0-10).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `ui/kinds/kind-view.ts`: `ElementKindView<E>` as plan 3.5 writes it
     (`type`, `view`, `inspector`, and `tool?`, which E5-05 replaces with the
     tools registry), and `ui/kinds/index.ts`, exhaustive as in E5-01.
  2. One view component per kind, from the `{#if}` chain of
     `ui/canvas/ElementLayer.svelte:200-281` (15 lines compare a type). The
     text-on-path layer (from `:286`) becomes part of the text frame's view.
  3. `ui/canvas/element-style.ts` (11 lines compare a type) moves each
     kind's styling into its view, or stays on the allow-list where the style
     is shared.
- **Acceptance criteria:**
  - `ElementLayer.svelte` iterates the elements and renders
    `elementKindViews[element.type].view`; it is off the allow-list.
  - The visual baselines pass unchanged, and the canvas of a fixture with
    every kind, every path generator and text on a path renders the same DOM
    as before (a probe that serialises the element layer before and after,
    as E0-10 did).
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E5-01.
- **English copy:** none.

### E5-04 Register each kind's inspector sections

As the Studio developer, I want each kind to name the inspector sections it
shows, so that the inspector stops choosing sections by type (E0-11).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Each `ElementKindView` gets `inspector`: the sections of
     `ui/inspector/` it shows, in order. Today's choice is
     `ui/components/Inspector.svelte:34-50`: `TextSection` for text,
     `ImageSection` for images and SVG, `CodeSection` for barcodes and QR
     codes, `ShapeSection` for the seven shape kinds, a count of children for
     groups.
  2. `Inspector.svelte` shows `TransformSection`, then the kind's sections,
     then the sections every element has (the zone). The output profile's
     sections that plan 3.5 adds after them are E7's.
- **Acceptance criteria:**
  - `Inspector.svelte` does not compare a type and is off the allow-list.
  - `tests/browser/inspector-sections.spec.ts` and
    `group-properties.spec.ts` pass unchanged.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E5-01.
- **English copy:** the group line keeps today's "{n} child elements".

### E5-05 Register the tools apart from the kinds

As the Studio developer, I want a tools registry beside the kinds registry,
so that the tool rail, the keys and the drawing behaviour come from one
entry per tool, even where several tools make the same kind.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `ui/kinds/tools.ts`: `ToolDefinition` with the id, the rail label and
     icon, the key, the settings it shows, the kind it creates and the
     generator it sets, and how it draws: a drag box (shapes), clicks and
     handles (pen), a stroke (pencil, dip pen) or editing (nodes). Today's 16
     tools (`core/insert.ts:15-32`) create 10 of the 13 kinds: six make paths
     (`spiral`, `box3d`, `dipPen`, `pen`, `pencil`, `path`) and `nodes` edits
     them, so plan 3.5's single `tool?` on a kind cannot hold them (Appendix
     C, P8). `INKSCAPE_TOOL_PLAN.md:56-60` asks for the same split.
  2. `insertLabels`, `toolKeys`, `drawOnlyTypes` and `ToolDefaults` move from
     `core/insert.ts` (`:35-106`) into the tools registry and the tool's own
     defaults. `ToolRail.svelte` and `ToolSettings.svelte` read it.
  3. The drag-box branch of `ui/canvas/interaction.svelte.ts` (`finishDraw`,
     `:309-422`) asks the tool for its kind and creates through
     `elementKinds[kind].create`. The pen, pencil and node interactions keep
     their own modules, registered by their tools.
- **Acceptance criteria:**
  - Adding a test tool that creates rectangles with another default needs one
    registry entry (a unit test registers it and inserts through it).
  - Each tool keeps its label, key and settings:
    `tests/canvas-interaction.test.ts`, `tests/browser/editor.spec.ts`,
    `path-nodes.spec.ts` and the visual baselines of the tool rail and
    settings pass unchanged.
  - `core/insert.ts` keeps no tool list.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E5-01, E5-02.
- **English copy:** none; the rail labels stay as `core/insert.ts:38-55`
  writes them.

### E5-06 Build the format registry

As the Studio developer, I want `createFormatRegistry`, exported from
`@makersbrain/studio-editor/formats`, so that every open, import and export
goes through one place and a host can add an adapter.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `formats/registry.ts`: `createFormatRegistry(adapters)` implementing
     `FormatRegistry` (`format-adapter.ts:268-293`). `match` picks by
     extension (longest first, so `mbs.json` before `json`), then media type,
     then `sniff` over at most the first 4,096 bytes read with `file.slice`,
     and never picks an `explicit` adapter. `get` returns any adapter,
     explicit ones included. A duplicate id is refused when the registry is
     made.
  2. The registry checks each result: a fidelity above the adapter's is a
     bug and rejects; an `open` result whose `blobs` lack a resource the
     document lists rejects.
  3. `accept(operation)`, an addition to the contract: the `accept`
     attribute of a file input for the adapters of an operation, so that
     today's inputs (`AssetImport.svelte`, Home's Open a file, the File menu's
     Upload) stop hard-coding their lists.
  4. `formats/format-errors.ts`: the `format.*` codes below, each with its
     fixed English message, as `EngineError`s. A unit test checks that no
     code collides with a code or host code of mb-studio-sdk's
     `fixtures/engine-errors.json`.
  5. Question 8: `ExportResult` returns a `Blob` instead of a `Uint8Array`,
     so that a package or a zip of pages is assembled from the resources'
     blobs without copying them into one buffer. `open` and `import` keep
     taking a `File`, which a reader can slice without reading it whole.
  6. `StudioServices` (`services.ts:55-59`) gets `formats?: FormatRegistry`,
     as asset sources are a service (`:37`); `ui/default-services.ts` builds
     the default registry from the adapters the later stories add.
  7. `formats/index.ts` exports the contract types and the registry;
     `tests/layer-entry-points.test.ts:44` drops `format-adapter.ts` from its
     internal list; `tests/fixtures/root-exports.json` is unchanged, because
     the root does not export the registry.
- **Acceptance criteria:**
  - Unit tests: the match order above; an explicit adapter is never matched;
    `sniff` reads at most 4,096 bytes (a spied `slice`); a duplicate id is
    refused; a result above the adapter's fidelity rejects; each `format.*`
    code has its message.
  - The packed tarball exports `createFormatRegistry` and the types from
    `/formats` (`npm run test:package`).
- **Test level:** unit, package.
- **Size:** M.
- **Depends on:** nothing.
- **English copy:**
  - `format.unknown_file`: "Studio cannot open this kind of file."
  - `format.unknown_adapter`: "This file format is not available in Studio."
  - `format.cannot_place`: "This kind of file opens as a new design. It
    cannot be placed on a page."
  - `format.too_large`: "The file is larger than Studio accepts."
  - `format.unsupported_in_browser`: "This browser cannot write this format."

### E5-07 Run worker adapters through a page-side stub

As the Studio developer, I want a `runsIn: 'worker'` adapter to run in a
format worker of its own behind a page-side stub, so that a long parse
neither blocks the page nor holds the engine's queue.

- **Repository:** mb-studio.
- **Serves:** workflow A (the PowerPoint adapter is the first user).
- **Tasks:**
  1. `formats/worker-adapter.ts`: `workerAdapter(info, startWorker)` returns
     a page-side adapter that posts the `File` and the options, forwards the
     `AbortSignal` as a cancel message, delivers progress messages to
     `onProgress`, and maps the worker's failure to an `EngineError`
     (`engine.unknown` when the worker gives none, `engine.cancelled` when
     cancelled). The result's resource bytes are transferred, not copied.
  2. A worker adapter gets no engine. Its context is `EngineCall` without
     `engine` (`WorkerFormatContext`). The engine already runs in its own
     worker, one call at a time (E2-25), so a format worker calling back
     into it would queue behind previews; an adapter that needs the engine
     runs on the page and calls it. This settles plan 5.2's open point and
     reads `FormatRuntime`'s `'worker'` (`format-adapter.ts:186-187`, "in
     the engine's worker") as a format worker of its own (Appendix C, P10).
  3. Format workers live in `formats/workers/` and are started by the host
     app, as the data workers are (E0-17; `package.json` exports
     `./data/workers/*`): the package exports `./formats/workers/<id>` and
     the PWA starts each with `new Worker(new URL(...), { type: 'module' })`.
     A worker starts on the first file of its format and stops after a
     minute without work.
- **Acceptance criteria:**
  - A test worker adapter round-trips a file; progress arrives in order and
    only rises; aborting stops the worker within 100 ms and the call rejects
    with `engine.cancelled`; a failure inside the worker reaches the page as
    an `EngineError`.
  - The stub runs in Chromium, Firefox and WebKit (a browser spec in E2-33's
    projects).
  - ESLint allows only `formats/workers/` to import a format worker's
    dependencies, as it does for data readers (`eslint.config.js:124-133`).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-06.
- **English copy:** none.

### E5-08 Open and save Studio files through the `mbs-json` and `mbs` adapters

As a maker, I want Studio files to open and save as before, through their
adapters, so that the File menu, Home and every later entry point share
one path for Studio's own formats.

- **Repository:** mb-studio.
- **Serves:** labels unchanged; workflows A and B.
- **Tasks:**
  1. `formats/adapters/mbs-json.ts` (`editable`, open and export) and
     `mbs.ts` (`editable`, open and export) wrap E3's flat file and package
     readers and writers. `mbs` sniffs the package's first entry (P12 of
     mb-studio-sdk's `schema/studio-package.md`); `mbs-json` sniffs JSON text.
  2. Route through them: the open and save service
     (`apps/pwa/src/app/document-files.ts:17-22`, over `openDocument` and
     `saveDocument`, `formats/files.ts:59-89`), behind Upload
     (`App.svelte:652`) and Home's Open a file
     (`home/StudioHome.svelte:131-136`, `:328-330`); Export JSON and Export
     JSON with records (`App.svelte:307-318`, `:645`, `:657-658`,
     `:784-785`), which stores the records as `data.records`
     (`format-adapter.ts:166-170`); templates from asset sources
     (`templateDocument`, `sources/asset-insert.ts:141`).
  3. The opened blobs go to E3's blob store and each to `putResource` once
     (plan 3.7).
- **Acceptance criteria:**
  - A design opened from `.mbs` and from `.mbs.json` gives the same document
    value and the same blobs (plan 5.2).
  - Corpus: mb-studio-sdk's package fixtures (`fixtures/package/valid` and
    `invalid`) give through the adapter the codes and notices
    `schema/studio-package.md` gives them.
  - Perf: a 20-page design with 50 MB of images opens in under 3 seconds
    (X2, plan 10.6), at 4x CPU throttling in Chromium, with the PR's
    numbers.
  - `tests/browser/downloads.spec.ts`, `home.spec.ts`,
    `tests/studio-files.test.ts` and `document-session.test.ts` pass, and the
    editor's export file names stay those of `studioFileName`
    (`formats/files.ts:40-46`).
- **Test level:** unit, corpus, browser, perf.
- **Size:** M.
- **Depends on:** E5-06; E3's v6 document in the editor; E3's flat file and
  package readers and writers, with the blob store.
- **English copy:** status lines unchanged ("Exported JSON.").

### E5-09 Route Drive and Sheets through the registry

As a maker who keeps labels in Drive, I want Drive and the Sheets add-on to
open and save through the Studio adapters, so that they read and write the
same files as the editor.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Drive's open, Open with, template and library reads
     (`integrations/google-drive/session.svelte.ts:147`, `:163-170`, `:187`,
     `:235`) open through the registry, limited to the ids `mbs` and
     `mbs-json`; Drive's label flows open Studio files only.
  2. Drive save (`:292`) and the library size check (`fits`,
     `google-drive/assets.ts:200-202`) write through the adapter of the
     document's format and measure the result's size.
  3. The Picker's `label` types (`google-drive/google.ts:159`) come from
     those two adapters.
  4. The Sheets template file (`integrations/google-sheets/templates.ts:12`)
     and Review's template input (`google-sheets/Review.svelte:472`) open
     through the registry.
  5. Drive's Open with registration stays as `DEPLOYMENT.md:94-131`
     describes it (E3 registers `.mbs`); question 11.
- **Acceptance criteria:**
  - `tests/browser/google-drive.spec.ts`, `google-drive-library.spec.ts`
    and `google-sheets.spec.ts` pass with the mock Drive, opening a `.mbs`
    and a `.mbs.json`.
  - Nothing in `apps/pwa/src/integrations/` imports `openDocument`,
    `serializeDocument` or `parseDocumentStrict` (a check in
    `tests/drive-integration.test.ts`).
  - Drive's messages keep their English and French text.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-08.
- **English copy:** none new.

### E5-10 Import fonts through the `font` adapter

As a maker, I want fonts to arrive as today, through the `font` adapter, so
that a font from the Assets panel, Drive or a catalogue takes one path.

- **Repository:** mb-studio.
- **Serves:** labels unchanged; workflow A.
- **Tasks:**
  1. `formats/adapters/font.ts`: a `FontAdapter` for TTF, OTF, WOFF, WOFF2
     and collections, with `fontMimeType`'s signatures
     (`formats/imports.ts:318-329`) as its `sniff`, and `importFont`'s
     behaviour (`:330-347`): the family, weight and style come from the
     caller's settings, else the family is the file name, as today.
  2. The callers move to the registry: the Assets panel
     (`sources/asset-placement.ts:207`), the catalogue and bundled fonts
     (`:92`, `:132`, `:163`), asset sources (`sources/external.ts:75`,
     `:100`) and Drive assets (`google-drive/assets.ts:256`).
- **Acceptance criteria:**
  - `tests/fonts.test.ts` and the font specs of
    `tests/browser/editor.spec.ts` (`:2072`, `:2116`, `:2650`) pass
    unchanged.
  - Corpus: one file per font type, a collection, and a file with a font
    extension that is not a font (`format.unknown_file`).
- **Test level:** unit, corpus, browser.
- **Size:** S.
- **Depends on:** E5-06; E3's v6 document in the editor.
- **English copy:** none new.

### E5-11 Accept WebP and GIF images in v6 and in the renderer

As a maker, I want a WebP or GIF picture to print as it shows, so that
Studio can keep the file I placed instead of converting it.

- **Repository:** mb-studio-sdk, then mb-studio (re-pin).
- **Serves:** workflow A.
- **Tasks:**
  1. Rule 2 of `schema/studio-v6.md` (`:228-230`) and its check
     (`crates/mb-studio-render/src/model/rules.rs:283`) accept `image/webp`
     and `image/gif` for an image, besides PNG and JPEG (question 3). The
     validation cases gain one of each. No v6 file exists outside the test
     fixtures before E3 ships, so widening the rule breaks no file.
  2. E4's RGBA raster backend decodes WebP and GIF (the first frame):
     the `image` crate's pure-Rust `webp` and `gif` features. Today's v5
     decoder enables `png` and `jpeg` only (`Cargo.toml:89`). E4's PDF
     backend, if it is krilla as spike S4 recommends, draws them through
     krilla's `raster-images` feature, which decodes GIF and WebP already.
  3. Every backend draws a JPEG upright by its EXIF orientation, as browsers
     draw an `<img>` by default. Today's decoder ignores it
     (`v5/resources.rs:51-77`), so a phone photo that the canvas shows upright
     prints on its side (Appendix C, P5).
  4. The module sizes before and after, against E2-05's ceiling.
- **Acceptance criteria:**
  - A lossless WebP, a still GIF and a JPEG with EXIF orientation 6
    validate, render and export as their PNG equivalents do (a raster
    comparison with a tolerance of one grey level; for the JPEG, of its
    compression).
  - The Studio module stays within 6.1 MB raw and 2.0 MB brotli, and the PR
    records both sizes.
  - mb-studio re-pins, and its engine contract test passes.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4's RGBA raster backend and vector PDF backend.
- **English copy:** none.

### E5-12 Place images with their original bytes

As a maker, I want a picture to keep the file I placed, byte for byte,
with its transparency, so that a photo on a flyer prints at the quality I
chose.

- **Repository:** mb-studio.
- **Serves:** workflow A; labels unchanged otherwise.
- **Tasks:**
  1. `formats/adapters/image.ts` (`placed`, import) keeps PNG, JPEG, WebP and
     still GIF files as they are. Today every type but PNG and JPEG is
     re-encoded as PNG on a white background (`formats/imports.ts:21`,
     `:113-117`, `toPng` at `:27-47`, white fill at `:38-39`), which loses
     transparency (Appendix C, P4).
  2. AVIF becomes PNG, because the `image` crate decodes it only through
     the C library dav1d (its `avif-native` feature), which the WebAssembly
     module does not take; BMP becomes PNG, which is lossless and smaller.
     Animated PNG, WebP and GIF files (an `acTL` chunk, an `ANIM` chunk,
     more than one image descriptor) become a PNG of their first frame,
     because the canvas would animate what every output prints still. The
     browser converts them, as `toPng` does today but without its white
     fill, so transparency is kept; each conversion gives a notice.
  3. The import profile of the Assets panel and the chooser ("Image
     rendering for imports", `ui/components/AssetImport.svelte:97-99`)
     becomes the image's `rasterHint`, with today's values
     (`sources/asset-placement.ts:43-48`).
  4. Remove the `halftone` option, which no caller passes
     (`formats/imports.ts:82`, `:113`).
  5. The callers move to the registry: the Assets panel
     (`sources/asset-placement.ts:198`), the chooser (`:136`), asset sources
     (`sources/external.ts:107`), and Drive's logo, assets and browser
     (`google-drive/session.svelte.ts:398`, `asset-source.ts:134`,
     `assets.ts:280`, `DriveBrowser.svelte:77`). Drive's own rules for what
     its library accepts (`docs/user-guide.md:81-82`) do not change.
- **Acceptance criteria:**
  - Corpus: PNG with alpha, JPEG, WebP, still GIF keep their SHA-256;
    AVIF, BMP and an animated GIF become PNG with the notice; a file named
    `.png` that holds a PDF is refused (`format.unknown_file`).
  - The browser test 'webp imports transcode to a printable halftone png'
    (`tests/browser/editor.spec.ts:1472-1514`) becomes 'a WebP import keeps
    its bytes': the layer shows `data:image/webp`, and the thermal preview
    still draws it.
  - A transparent PNG shows the page under it on the canvas and in a PDF.
- **Test level:** unit, corpus, browser.
- **Size:** M.
- **Depends on:** E5-06, E5-11; E3's v6 document in the editor.
- **English copy:**
  - `image.converted` (notice): "The image was converted to PNG, because
    Studio cannot print its format."
  - `image.first_frame` (notice): "Only the first frame of the animated
    image is kept."
  - Status line unchanged: "Imported and placed {name}".

### E5-13 Export PNG at a chosen resolution

As a maker, I want to export a page as PNG at 150, 300 or 600 dpi, in
colour, grey or black and white, so that a print shop or a website gets the
image it asks for.

- **Repository:** mb-studio.
- **Serves:** workflow A; labels unchanged (Export PNG of a thermal label).
- **Tasks:**
  1. `formats/adapters/png.ts` (export only) calls E4's `Engine.export` with
     `format: 'png'` and `dpi` (`engine/engine.ts:283-297`). Its
     `optionsSchema` holds the prototype's options
     (`single-inspector.html:17650-17676`): Resolution 150, 300 or 600 dpi;
     Colour, Grey or Black and white; Transparent background.
  2. For a thermal profile the PNG holds the printer's dots, as Export PNG
     does today (`App.svelte:388-399`, `printer-sdk-adapter.ts:538`), through
     whichever call E4 gives a thermal profile's raster.
  3. Export print PNG (`App.svelte:411-420`, `ui/canvas/print-image.ts:35`)
     becomes the `png` adapter with the document's print profile at 300 dpi,
     bleed included. `print-image.ts` draws through `exportSvg`, which E4
     deletes; if E4 has not removed `print-image.ts`, this story does
     (Appendix C, P3). The pHYs chunk that `withResolution` writes (`:124`)
     stays.
  4. Several pages download as one zip of one PNG per page, written with
     E3's zip writer.
  5. Until E7's export dialog, the File menu's Export PNG and Export print
     PNG buttons call the adapter with today's choices.
- **Acceptance criteria:**
  - `tests/browser/print-shop.spec.ts:99` ('the print PNG is 300 DPI
    colour, fills the bleed ...') passes through the adapter, and
    `tests/print-image.test.ts` moves to the adapter.
  - A thermal label's Export PNG gives the same pixels as before (a recorded
    PNG from `68cbc74`'s path, compared pixel for pixel).
  - A 600 dpi export of an A4 page without bleed gives 4961 x 7016 pixels
    with a pHYs chunk of 600 dpi; a page over the canvas limits of
    `print-image.ts:18-20` is refused with `format.too_large`.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-06; E4's RGBA raster backend; E3's zip writer.
- **English copy:** options as above; status line unchanged: "Exported print
  PNG: {width} × {height} pixels at {dpi} DPI."; the export registry text:
  "One image per page. Several pages download as a zip."

### E5-14 Export JPEG and WebP

As a maker, I want JPEG and WebP exports, so that I get small images for
email and the web.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. `formats/adapters/jpeg.ts` and `webp.ts` (export only) take E4's RGBA
     page (`Engine.renderPage`, `engine/engine.ts:424`) and encode it with
     the browser (`OffscreenCanvas.convertToBlob`), so that the engine
     gains no encoder (question 5). `ExportRequest.format` has no `jpeg` or
     `webp` (`engine/engine.ts:284`; Appendix C, P2).
  2. JPEG has no transparency: the page is drawn over its paper colour.
     Quality High is 0.92, Medium 0.8.
  3. A browser that cannot encode WebP returns PNG instead, as the canvas
     specification allows; the adapter checks the type it got, is not offered
     in that browser, and refuses with `format.unsupported_in_browser` if
     called.
- **Acceptance criteria:**
  - A JPEG and a WebP export of a fixture decode to the page's size, and the
    JPEG has no alpha.
  - In each of E2-33's browser projects, `exporters()` lists WebP only where
    the encoder returned `image/webp`.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E5-13.
- **English copy:** the prototype's texts: JPEG "Smaller photos. No
  transparency.", options Resolution 150 or 300 dpi and Quality High or
  Medium; WebP "Small images for the web.", option Resolution 150 or 300
  dpi.

### E5-15 Place and export SVG through the `svg` adapter

As a maker, I want SVG files to place and export as today, through the `svg`
adapter, so that the full SVG reader can be added behind the same adapter.

- **Repository:** mb-studio (and mb-studio-sdk if E4's SVG backend writes no
  `data-mb` markers).
- **Serves:** labels unchanged; workflow A.
- **Tasks:**
  1. `formats/adapters/svg.ts` (`editable`). Its `import` at `placed` keeps
     the SVG whole as one SVG element, today's `preserveSvg`; at `editable`
     it runs today's recogniser first (`importedSvgElementFromSvg`,
     `formats/imports.ts:262-314`), so a single path, an editor QR code or an
     editor barcode stays editable, and otherwise places the file whole. The
     safety check of `:107-108` stays until E5-16 replaces it.
  2. The callers move: the Assets panel imports at `editable`; the chooser,
     asset sources and Drive import at `placed`, as today (`preserveSvg: true`
     in `sources/asset-placement.ts:136`, `sources/external.ts:107` and the
     Drive calls of E5-12; "SVG logos imported from Drive or the catalogue
     stay intact", `docs/user-guide.md:117-120`).
  3. `export` calls E4's SVG backend, one page per file; several pages
     download as one zip. The option Text, Keep as text or Convert to
     outlines (`single-inspector.html:17725-17741`), is offered if E4's
     backend has it.
  4. Export SVG (`App.svelte:400-409`) calls the adapter.
  5. The round trip of an exported code stays: if E4's backend does not
     write the `data-mb` markers that `formats/svg-export.ts:94` and `:113`
     write today, this story adds them to the backend in mb-studio-sdk.
- **Acceptance criteria:**
  - `tests/browser/editor.spec.ts:1406` ('File menu exports generated QR and
    barcode vectors as SVG') passes, and placing the exported file back from
    the Assets panel gives an editable QR code and barcode.
  - The cases of `tests/svg-export.test.ts` that E4 keeps run through the
    adapter; the local SVG import of `editor.spec.ts:1125` passes.
  - Corpus: a single path, an editor QR, an editor barcode, a multi-shape
    drawing (placed whole), a file with a script (refused).
- **Test level:** unit, corpus, browser.
- **Size:** M.
- **Depends on:** E5-06; E4's SVG backend; E3's v6 document in the editor.
- **English copy:** the error stays: "SVG must not contain scripts or
  external resources." until E5-16; the export registry text: "Editable
  vector files, one per page."

### E5-16 Read the SVG tree safely in the engine

As a maker, I want to open an SVG drawing as a design whose shapes and
groups I can edit, so that artwork from Inkscape or Illustrator becomes
mine to change.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. mb-studio-sdk: `import::svg` in `mb-studio-render` (plan 3.2's module
     list, `import/ ... svg (usvg)`), exported as `import_svg` and reached as
     `Engine.importSvg(bytes, options, call)` in the worker (question 1). It
     returns `ImportedContent`: one page sized from the root's `width` and
     `height` (units to micrometres, 96 px to the inch), else its `viewBox`.
     usvg 0.45.1 is already in the module through resvg (`Cargo.toml:93`,
     `default-features = false`).
  2. The reader's safety (X6): an `ImageHrefResolver` that resolves only
     `data:` URLs and refuses every other href, replacing usvg's default
     string resolver, which reads local files (usvg
     `src/parser/image.rs:90`); no external CSS or fonts; scripts are never
     run, and their presence is no longer an error (the TypeScript check of
     `formats/imports.ts:107-108` goes). The reader parses the text with
     roxmltree itself, with a `nodes_limit`, and hands the document to
     `usvg::Tree::from_xmltree` (`src/parser/mod.rs:122`), never
     `Tree::from_data`, which inflates a gzipped SVG without a limit
     (`:129-138`); a `.svgz` is inflated by the reader at no more than 100
     times its size, as the package rules allow. A DOCTYPE with internal
     entities is read, because Illustrator writes them. roxmltree 0.20.0,
     the version in mb-studio-sdk's `Cargo.lock`, stops at 10 levels of
     nesting and 255 references under one reference (`src/parse.rs:424-497`),
     which stops a billion-laughs file, but allows any number of references
     outside an entity, so a large entity referenced many times still grows
     with the square of the file's size; the reader refuses a file whose
     entities would expand past the 50 MB input limit, counted from the
     DOCTYPE before parsing. At most 50 MB of input (X3's resource limit),
     at most 10,000 elements on the page and 100,000 commands in a path (the
     v6 schema's limits); a file past one of the last two arrives `placed`,
     with a notice.
  3. The tree to v6: groups to groups (W2), with opacity, visibility and
     names; every shape to a `path` (usvg turns rectangles, circles,
     ellipses, lines and polygons into paths) whose commands are fractions of
     its box, with transforms baked in; a path without height or width (a
     horizontal line) gets the smallest box the schema allows
     (`umPositive`, 1 µm); solid fills and strokes with their opacity as
     colour alpha (`hexAlpha`), width, cap, join and fill rule; dashes to the
     nearest of `solid`, `dashed` and `dotted`.
  4. Everything else is left out with a notice: filters, clip paths and
     masks, blend modes, pattern and image fills, markers. E5-17 adds
     gradients, images, layers and codes; E5-18 adds text.
  5. `docs/engine-api.md` gains `Engine.importSvg`, `engine/engine.ts` the
     method, the error fixture the `svg.*` codes. mb-studio re-pins; the
     `svg` adapter's `open` and its `editable` import call the engine, and
     keep the recogniser of E5-15 for a file it recognises.
- **Acceptance criteria:**
  - Corpus (in both repositories): an Inkscape drawing with nested groups, an
    Illustrator export with internal entities, a file with a script, a file
    whose image links to `https://` and to `file:` (left out, no request is
    made: the test's resolver records calls), a billion-laughs file and a
    file referencing one large entity many times (each refused within one
    second with bounded memory), a 10,001-element file (placed), each with
    its expected notices.
  - The page of a converted fixture renders within a set tolerance of
    resvg's render of the source (E4's raster backend against the v5
    renderer's `decode_svg`, `v5/resources.rs:106-150`).
  - Perf: a 5 MB Inkscape file imports in under 2 seconds in Chromium.
- **Test level:** unit, corpus, perf.
- **Size:** L.
- **Depends on:** E5-15.
- **English copy:**
  - `svg.invalid`: "The SVG file cannot be read."
  - `svg.too_complex` (notice): "The drawing has more objects than a page
    holds, so it is placed as one graphic."
  - `svg.filter_left_out` (notice): "A blur, shadow or other filter was
    left out."
  - `svg.clip_left_out` (notice): "A clipping path or mask was left out."
  - `svg.blend_left_out` (notice): "A blend mode was left out."
  - `svg.paint_left_out` (notice): "A pattern or image fill was left out."
  - `svg.marker_left_out` (notice): "An arrowhead or other marker was left
    out."
  - `svg.dash_changed` (notice): "A dash pattern was replaced by the nearest
    of solid, dashed or dotted."
  - `svg.link_left_out` (notice): "A link to another file was not loaded."

### E5-17 Keep SVG layers, gradients, images and codes

As a maker who draws in Inkscape, I want my layers, gradients and embedded
pictures to arrive as editable groups and elements, so that the design I
open looks like the one I drew.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. Inkscape layers: a pre-pass over the XML with roxmltree (already a
     dependency of usvg) reads each `g` with `inkscape:groupmode="layer"`:
     its `inkscape:label` becomes the group's name (cut to 256 characters),
     `sodipodi:insensitive` makes it locked, and `display:none` makes it
     hidden. usvg drops `display:none` elements and the Inkscape attributes
     (Appendix C, P7), so the pre-pass shows hidden layers to usvg and marks
     their groups `visible: false`.
  2. Gradients: a linear gradient becomes a v6 `linear` paint with its angle
     and up to 32 stops; a radial one a `radial` paint. A gradient that v6
     cannot place exactly (a focus off centre, a spread method, end points
     inside the box) is approximated, with a notice.
  3. Embedded raster images (`data:` URLs) become image elements whose bytes
     are resources, keeping PNG, JPEG, WebP and GIF as they are (E5-11);
     a nested SVG becomes an SVG element. A skewed or mirrored image loses
     its skew or mirror, with a notice, because a v6 transform has neither.
  4. Codes: a `g` with `data-mb="qr"` or `data-mb="barcode"` anywhere in the
     tree becomes a QR code or a barcode, as today's recogniser does for a
     whole file.
  5. Named colours: Inkscape's swatches (a gradient marked as a swatch with
     `inkscape:swatch` or `osb:paint`) come back as swatches
     (`ImportedContent.swatches`, plan 5.2). Recognising cut lines by name,
     such as `CutContour`, waits for S10 and workflow D.
- **Acceptance criteria:**
  - Corpus: a three-layer Inkscape file (one hidden, one locked) opens as
    three named groups with those states; a gradient file; a file with an
    embedded JPEG keeps its bytes; an editor export with two codes in groups
    gives two editable codes.
  - The notice dialog of E5-23 lists "Inkscape layers, as groups" as kept
    for these files.
- **Test level:** unit, corpus.
- **Size:** M.
- **Depends on:** E5-16.
- **English copy:**
  - `svg.gradient_changed` (notice): "A gradient was simplified."
  - `svg.image_transform_left_out` (notice): "An image's skew or mirroring
    was left out."

### E5-18 Read SVG text as text frames

As a maker, I want text in an SVG to open as text I can edit, so that I can
change a word without redrawing the artwork.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. Each `text` element becomes a text frame with `overflow: "no-wrap"` and
     a story; each `tspan` with its own style becomes a run. Text along a
     `textPath` becomes a frame on that path (`textFrame.path`). The reader
     takes the content, position, transform and style from the tree (usvg's
     `text` feature or the pre-pass with usvg's transforms; the PR weighs the
     `text` feature's size).
  2. The frame's width comes from laying the text out with E4's text layout;
     `text-anchor` becomes the paragraph's alignment.
  3. Faces: `ImportedContent` gains the faces its stories name but cannot
     carry (family, weight, style). The entry point resolves each through the
     same catalogue the font menu uses (`tests/browser/editor.spec.ts:2650`);
     a family it cannot find falls back to the design's default face, with a
     notice. How a face reaches the document follows E3's and E4's font
     decisions (W7: every outline face is an embedded resource).
  4. Text with a rotation per glyph, `textLength` or a vertical writing mode
     keeps its words and loses that layout, with a notice.
- **Acceptance criteria:**
  - Corpus: plain text, two styled `tspan`s, text on a circle path, text in a
    missing family, each with its expected frames, runs and notices.
  - The opened text renders within the corpus tolerance of the source.
- **Test level:** unit, corpus.
- **Size:** M.
- **Depends on:** E5-16; E4's text layout.
- **English copy:**
  - `svg.font_replaced` (notice): "A font of the file is not available, so
    its text uses the design's default font."
  - `svg.text_layout_changed` (notice): "Text spacing or direction was
    simplified."

### E5-19 Export PDF through the `pdf` adapter

As a maker, I want PDF exports of a page, a batch and a La Poste selection to
go through one adapter, so that every PDF Studio writes has the same options.

- **Repository:** mb-studio.
- **Serves:** workflows A and B; labels unchanged.
- **Tasks:**
  1. `formats/adapters/pdf.ts`: `export` calls E4's `Engine.export` with
     `format: 'pdf'`, the profile, pages, records and copies. Its
     `optionsSchema` holds the prototype's options
     (`single-inspector.html:17619-17647`): Crop marks, Include bleed, Spot
     channels (Keep separate, Print as colour, Leave out), Colour (sRGB,
     Grey), and "Include the Studio design so it reopens editable" when E4's
     backend attaches the package. The options apply to a copy of the
     profile for this export only (group 2, decision 2).
  2. Route through it: Export PDF (`App.svelte:388-399`); the batch PDF
     (`ui/components/BatchPanel.svelte:217-231`,
     `output/print/batch-pdf.ts:27`) and Review's
     (`google-sheets/Review.svelte:201`), keeping `exportBatchPdf`'s progress
     and cancellation (`batch-pdf.ts:16-26`).
  3. The sheet PDF and its print window
     (`ui/components/SheetPanel.svelte:161-214`) move to the adapter with a
     `label-sheet` profile once that profile exports (E4's backend or E6a's
     imposition); until then they keep their call, and the story's handoff
     line says so.
- **Acceptance criteria:**
  - A thermal label's PDF has today's physical page size; the batch PDF of
    `tests/batch-pdf.test.ts` has the same page count and sizes.
  - Perf: a 100-page PDF exports in under 30 seconds with progress shown
    (X2), at 4x CPU throttling; a 1,000-record batch (X3's job limit)
    exports with rising progress, and cancelling stops it within one chunk.
  - `tests/browser/editor.spec.ts:140` (continuous PNG and PDF exports) and
    `:1332` (classic sheet preview and PDF export) pass.
- **Test level:** unit, browser, perf.
- **Size:** M.
- **Depends on:** E5-06; E4's vector PDF backend.
- **English copy:** the export registry text: "Every page in one file.
  Prints at exact size."; status lines unchanged ("Exported PDF.", "Exported
  {n} labels.", "Sheet PDF ready: {n} pages.").

### E5-20 Read PDF pages as pictures

As a maker, I want a PDF page placed on a label as today, and a PDF opened
from Home as a design with one page per PDF page, so that a PDF is usable
before full PDF editing (E8).

- **Repository:** mb-studio.
- **Serves:** labels unchanged (placing a PDF page); workflow A.
- **Tasks:**
  1. The `pdf` adapter's `import` (`raster`) calls E3's v6
     `Engine.importPdf` (`engine/engine.ts:438`) for the first page at the
     page's dpi, as `importAsset` does today (`formats/imports.ts:97-104`,
     `printer-sdk-adapter.ts:603`), from the Assets panel only (question 4).
  2. Its `open` (`raster`) reads every page, up to X3's 200, at 300 dpi;
     each becomes a page of the source's size holding one image. A longer
     file opens its first 200 pages, with a notice. Progress reports pages
     done.
  3. Encrypted, broken and empty PDFs are refused with the engine's existing
     codes (`pdf.encrypted`, `pdf.invalid`, `pdf.empty`, `pdf.too_large`).
  4. The fidelity is `raster` until E8 makes PDF pages editable.
- **Acceptance criteria:**
  - `tests/browser/editor.spec.ts:1295` ('offline WASM exports PNG/PDF and
    imports the first PDF page') passes through the adapter.
  - Perf: a 100-page PDF opens with progress shown; the PR records the time
    and memory in Chromium and Safari. X2 sets no target for opening a PDF,
    only for exporting one (E5-19).
  - The PDF module still loads only in the worker, on the first PDF (E2-38).
- **Test level:** unit, browser, perf.
- **Size:** M.
- **Depends on:** E5-06; E3's v6 `Engine.importPdf`.
- **English copy:** `pdf.pages_limited` (notice): "Only the first 200 pages
  were opened."

### E5-21 Reopen a Studio PDF from its embedded package

As a maker, I want a PDF that Studio wrote to reopen as the editable design,
so that I can send one file and still change it later.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. mb-studio-sdk: the PDF module reads the file attached with
     `AFRelationship /Source` and the package's media type, which E4's
     backend writes (plan 3.2; spike S4 attached `spring-workshop.mbs` and
     read it back byte for byte, `docs/spikes/s4-pdf-backend.md:82`).
     hayro-syntax 0.7.2 has the keys (`object/dict.rs:374`, `:562`) and the
     cross-reference table (`pdf.rs:100`) but no reader for attachments, so
     the story writes one, bounded by X3's 500 MB package limit. It is
     reached as a new worker method, `Engine.readPdfPackage`, which returns
     the package's bytes or nothing.
  2. The `pdf` adapter's `open` asks first; with a package it opens it
     through E3's package reader (`editable`), else it reads the pages as
     pictures (E5-20).
  3. A package whose design does not validate gives the package's own codes
     and falls back to the pictures, with a notice.
- **Acceptance criteria:**
  - A PDF exported with "Include the Studio design" reopens to the same
    document value and blobs as the `.mbs` it carries.
  - A PDF with an unrelated attachment opens as pictures; a PDF whose
    attachment is a zip bomb is refused by the package reader's limits.
  - `docs/engine-api.md` and `engine/engine.ts` gain the method.
- **Test level:** unit, corpus.
- **Size:** M.
- **Depends on:** E5-20, E5-08; E4's vector PDF backend attaching the package;
  E3's package reader.
- **English copy:** `pdf.package_unreadable` (notice): "The Studio design
  inside the PDF cannot be opened, so its pages open as pictures."

### E5-22 Move La Poste to the `laposte` adapter

As a maker who prints postage, I want the La Poste panel to work as today
through its adapter, so that it uses the registry like every other file.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `formats/adapters/laposte.ts` (`raster`, open, `explicit`), as
     `format-adapter.ts:46-56` recommends: the panel keeps the first step and
     the selection (`ui/components/LaPostePanel.svelte:28-43`), calling E3's
     v6 `Engine.importLaPoste` for the stamps and their previews; it then
     calls the adapter's `open` with
     `settings: { format, stamps: [{ sourcePage, slot }] }` and hands the
     result to the `pdf` export or to the printer, never to the editor.
  2. `inspectLaPosteSheet` and `selectedDocuments`
     (`output/laposte/workflow.ts:13-39`) move into the adapter; the PDF
     download (`LaPostePanel.svelte:51-55`) goes through the `pdf` adapter.
- **Acceptance criteria:**
  - `tests/browser/downloads.spec.ts:64` ('La Poste download preserves the
    SDK PDF bytes and filename') passes, with the same bytes.
  - The registry never matches `laposte` for a dropped or opened PDF.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E5-19; E3's v6 `Engine.importLaPoste`.
- **English copy:** unchanged ("Found {n} occupied stamps.", "Choose A4
  PDF").

### E5-23 Show the import notice

As a maker, I want to see what a file keeps, changes and leaves out before
it becomes part of my design, so that I choose how to bring it in.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. Content adapters declare their notice copy, an addition to
     `ContentAdapterInfo`: a summary, what stays editable, what changes, what
     is left out, whether it can be placed, and, for each notice code it
     returns, whether it belongs to Changes or Is left out.
  2. `ui/components/ImportNotice.svelte`: the U6 dialog
     (`single-inspector.html:18160-18198`). The registry reads the file
     first, so the dialog shows the real notices, each code once with its
     count when above one; nothing enters the document until the user
     chooses. Cancel discards the result.
  3. When it shows: a file opened as a new design; a file in the editor whose
     adapter can open and place it (SVG), with the choice "How to bring it
     in"; any import that returns notices or arrives below its adapter's
     fidelity. An image or font that arrives whole goes in without the dialog,
     as today (question 9).
  4. X4: focus moves to the dialog and back to the control that opened it;
     Escape cancels; the badge and the lists have names for screen readers.
  5. Each content adapter's story adds its copy and a browser check of its
     notice; this story tests the dialog with an adapter written for the
     test.
- **Acceptance criteria:**
  - Browser, with the test adapter, which opens, places and returns notices:
    opening its file from Home shows the dialog with the notices counted;
    placing it in the editor offers both choices; Cancel leaves the document
    unchanged.
  - Unit: the rule of task 3, including that an image or font arriving whole
    shows no dialog.
  - The dialog fits and works by keyboard at the phone and tablet sizes of
    `tests/browser/viewports.spec.ts`.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E5-06.
- **English copy** (U6):
  - Title: "Open {file}" or "Place {file}". Badges: "Editable", "Placed",
    and "Picture" for a `raster` read.
  - Sections: "Stays editable", "Changes", "Is left out". Choice: "How to
    bring it in", "Open as a new design", "Place on this page".
  - Placed: "Placed on this page as one graphic. Its contents are not edited
    one by one."
  - Footer: "Nothing is uploaded. The file is read in this browser."
    Buttons: "Cancel", "Open", "Place".
  - SVG: "Shapes and Inkscape layers become groups you can edit." Keeps:
    "Paths, shapes, strokes and gradients", "Inkscape layers, as groups",
    "Embedded images". Changes: "Text on a path keeps its path; other text
    keeps its font if available", "CSS styles are copied onto each object".
    Left out: "Scripts and links to other files are never loaded", "Blur and
    shadow filters", "Masks and patterns that use filters".
  - PDF (until E8): "Each PDF page becomes a page, as a picture." Keeps: "Page
    sizes, one Studio page per PDF page". Changes: "Text and shapes become
    pictures at 300 dpi". With the embedded design: "This PDF holds its
    Studio design, which opens editable."
  - PowerPoint: U6's copy, amended by question 10.
  - Image, when converted: "Placed on this page as an image." with the
    notice.

### E5-24 Open and place dropped files

As a maker, I want to drop a file on Home to open it and on the page to
place it, so that I do not have to find the right button.

- **Repository:** mb-studio.
- **Serves:** workflow A; labels unchanged.
- **Tasks:**
  1. The page view accepts files from the system. Today it takes only drags
     from inside Studio, from the Assets panel and the chooser
     (`ui/canvas/PageView.svelte:28-43`, `:58-59`), and nothing in the package
     or the PWA reads `dataTransfer.files` (Appendix C, P6).
  2. A file dropped on the page is placed at the drop point through the
     registry's `import`; a file that only opens (PDF, PowerPoint) shows the
     notice with Open only. Several files are placed one after another.
  3. Home accepts a dropped file and opens it as a new design; Home's Open a
     file (`home/StudioHome.svelte:328-330`) and the File menu's Upload
     (`App.svelte:652`) take the registry's open types (`accept('open')`),
     and the Assets panel its import types.
  4. Labels of today's buttons do not change (E7 renames the menus).
- **Acceptance criteria:**
  - Browser: dropping a PNG places it at the pointer; dropping an SVG shows
    the notice with both choices; dropping a `.mbs.json` on Home opens it;
    dropping a file no adapter takes shows `format.unknown_file`.
  - Dragging from the Assets panel and the chooser works as before.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E5-23, E5-08, E5-12.
- **English copy:** a hint on the page while a file is dragged over it:
  "Drop to place on this page"; on Home: "Drop a file to open it".

### E5-25 Open PowerPoint slides as pages

As a maker who designs in Canva, I want a PowerPoint file to open as a
design with one page per slide, so that I can finish and print it in
Studio.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. `formats/adapters/pptx.ts` (`editable`, open; not placed, U6 decision
     6) runs in `formats/workers/pptx.ts` (E5-07). It ports
     `tools/pptx-to-label/pptx_to_label.py` (514 lines, Python with Pillow;
     Appendix B), reading the zip with fflate and the XML with saxes, as
     the XLSX reader does (`data/workers/excel.ts:2-3`).
  2. X6: at most 4,096 zip entries (as `excel.ts:16`), each inflating to at
     most 100 times its compressed size and all to at most 500 MB (the
     package rules of `schema/studio-package.md:192-200`), no DOCTYPE in any
     part (as `excel.ts:46`), at most 200 slides (X3) and 50 MB per media
     file.
  3. Slides: the slide size becomes the page size; text boxes become text
     frames with their styled runs (face, size, colour, italic, underline,
     letter spacing, as the tool carries them); pictures become images whose
     `srcRect` crop becomes the v6 `crop`, so they keep their own bytes where
     the tool re-encodes them; lines, rectangles and ellipses become shapes;
     theme colours become swatches; the slide background becomes a full-page
     rectangle.
  4. What it cannot carry yet is a notice, with the tool's report as the
     list (Appendix B): E5-26 carries the rest.
- **Acceptance criteria:**
  - Corpus: three Canva exports made for the corpus from material Studio may
    publish (a card, a flyer, a multi-slide file), each opening with the
    pages, frames, images and swatches recorded for it; the PR compares each
    with the tool's output on the same file.
  - A zip bomb, a part with a DOCTYPE and a 201-slide file are refused or
    limited with their codes.
  - The worker runs in Chromium, Firefox and WebKit.
- **Test level:** unit, corpus, browser.
- **Size:** L.
- **Depends on:** E5-07, E5-23; E3's v6 document in the editor.
- **English copy:**
  - `pptx.invalid`: "The PowerPoint file cannot be read."
  - `pptx.slides_limited` (notice): "Only the first 200 slides were
    opened."
  - `pptx.element_left_out` (notice): "A table, chart, video or other object
    that Studio does not read was left out."

### E5-26 Carry PowerPoint fonts, shapes and pictures in full

As a maker, I want my slides' embedded fonts, custom shapes and effects to
arrive too, so that the design looks as it did in Canva.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. Embedded fonts: the EOT wrapper is removed as the tool does
     (`eot_to_sfnt`, `pptx_to_label.py:63-70`), and MicroType Express
     compression is refused for that face, with a notice. X5 still applies at
     export (E4).
  2. Custom geometry becomes paths; preset shapes that v6 has become those
     kinds, others paths where the preset is simple, else rectangles with a
     notice (`:451`).
  3. Gradient fills become v6 gradients, which the tool skipped (`:437`).
  4. Flipped pictures: v6 has no flip, so the picture is mirrored into new
     PNG or JPEG bytes in the worker (`OffscreenCanvas`), as the tool does
     with Pillow (`crop_png`, `:166-183`); an `svgBlip` becomes an SVG
     element, flipped and cropped by wrapping as the tool does (`wrap_svg`,
     `:186-207`).
  5. Group transforms are applied to their children; group rotation and flip,
     which the tool ignores (`:392`), are baked into the children's
     geometry.
  6. Delete `tools/pptx-to-label/` (E1, Appendix A: "until the E5 port") and
     its mention in any guide.
- **Acceptance criteria:**
  - Corpus: the E5-25 files open with fewer notices, as recorded; a file
    with a MicroType Express font opens without that face, with the notice.
  - `tools/pptx-to-label/` is gone, and nothing refers to it.
- **Test level:** unit, corpus.
- **Size:** L.
- **Depends on:** E5-25.
- **English copy:**
  - `pptx.font_left_out` (notice): "An embedded font uses a compression
    Studio cannot read, so its text uses the design's default font."
  - `pptx.shape_changed` (notice): "A shape Studio does not draw was
    replaced by a rectangle."
  - `pptx.numbering_left_out` (notice): "Automatic numbering was left out."
  - `pptx.clip_left_out` (notice): "A picture's clipping shape was left out,
    so the picture shows as its box."

### E5-27 Remove the old paths

As the Studio developer, I want the functions the adapters replaced removed,
so that there is one way in and one way out for each format.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Delete what no caller uses any more: `importAsset`, `toPng`,
     `ditherImage`, `mimeFromName` (`formats/imports.ts`), `openDocument`,
     `saveDocument`, `parseDocument`, `parseDocumentStrict`,
     `labelFileTypes` (`formats/files.ts`), the root exports of each
     (`tests/fixtures/root-exports.json`), and the `importFirstPdfPage`,
     `exportPng` and `exportPdf` paths of `engine/printer-sdk-adapter.ts`
     that E3 and E4 have not removed.
  2. `output/print/current-label.ts:53` turns its rotated PNG back into a
     resource with `importAsset`; it uses the `image` adapter, unless E6a
     has replaced it with `Engine.renderPage` (plan 5.2 counts it as output).
  3. A `CHANGELOG.md` entry lists the removed exports, as `VERSIONING.md`
     requires for public API removals.
- **Acceptance criteria:**
  - The removed names appear nowhere in `packages/` or `apps/`; the root
    exports fixture lists them as removed; `npm run test:package` passes.
- **Test level:** unit, package.
- **Size:** S.
- **Depends on:** E5-08 to E5-26.
- **English copy:** none.

### E5-28 Export cut files (release 1.1)

As a maker who cuts stickers, I want the paths on cut, score and engrave
layers exported as SVG or DXF, so that my cutter's software can read them.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow D (release 1.1).
- **Tasks:**
  1. mb-studio-sdk: `backend/cut` (plan 3.2), reached as `Engine.export`
     with `format: 'cut'` (`engine/engine.ts:284`): from the scene, the
     outlines of everything painted with a swatch whose spot role is `cut`,
     `score`, `perforation` or `engrave`, one layer per role, as SVG with
     named groups or as DXF R12 polylines with curves flattened to a set
     tolerance.
  2. `formats/adapters/cut.ts` (export only), hidden in 1.0 like every
     cutter output (U6 decision 4) and offered once E6b's cutter outputs
     ship.
  3. The file conventions (layer names, units, registration marks) follow
     what S10 finds for the chosen cutters.
- **Acceptance criteria:**
  - A sticker fixture exports a cut file the S10 cutter software opens at
    exact size (manual, recorded in the PR), and the DXF passes a DXF reader
    in CI.
  - The adapter is absent from `exporters()` in a 1.0 build.
- **Test level:** unit, manual.
- **Size:** L.
- **Depends on:** S10; E6b's cutter outputs; E4's scene. Not before release
  1.1 (question 6).
- **English copy:** the export registry text: "Paths on cut, score and
  engrave layers."

### E5-29 Load the printer module when a design first needs it

As a maker who designs a flyer, I want Studio to start without the label
printer module, so that a design no label printer prints opens without
loading it.

- **Repository:** mb-studio.
- **Serves:** workflows A and B; labels unchanged.
- **Tasks:**
  1. Today both modules load when the app starts (E2-34; the comment of
     `apps/pwa/src/app/printer-sdk.ts:86-87`): `start` calls `ensureSdk`
     (`apps/pwa/src/app/create-app.svelte.ts:284`), which loads the SDK and
     reads `printerDefinitions()` at once (`:78-89`), and the engine worker
     starts the printer module before the Studio module
     (`engine/worker-sdk.ts:601-611`, `startPrinters` at `:542-566`).
  2. The worker starts the printer module on the page's first request for
     it, and the page asks on the first of: a document whose output profile
     is a thermal label (E3's profiles), the printer view, a print, or the
     printer model menu (`App.svelte:726`). A print or printer call made
     sooner waits for the module, as a print that comes before the module is
     warm waits today (`worker-sdk.ts:614-618`). A worker that stops and is
     replaced (E2-32) starts the printer module again only once it has been
     asked for.
  3. Until the module loads, the footer's build title
     (`App.svelte:798`) says the printer build is not loaded, and the status
     line keeps "Loading printer SDK…" for the load when it happens.
  4. The comment in `printer-sdk.ts` and E2's Appendix D, P15, say what
     loads when.
- **Acceptance criteria:**
  - Browser: a design with a print profile opened from Home posts no
    `printer-module` message from the worker (recorded as
    `tests/browser/engine-worker.spec.ts:511-536` records them); opening a
    thermal label then posts it once, and the printer model menu lists the
    printers as before.
  - `engine-worker.spec.ts`, the specs that print, and the
    `chromium-module-withheld` project (`playwright.config.ts:36-40`) pass;
    that spec's check that the worker posts the printer module at start
    changes to a check on the first thermal label.
  - Perf: at 4x CPU throttling, a label opened from Home is ready to print
    within the numbers E2-34 and E2-45a recorded, and the PR records the
    time to the printer list before and after.
- **Test level:** browser, perf.
- **Size:** M.
- **Depends on:** E3's output profiles in the editor (question 7).
- **English copy:** the footer's title: "Printer SDK: not loaded yet".

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E5-01 | Register each element kind's model | mb-studio | M | E3 |
| E5-02 | Register each kind's commands | mb-studio | M | E5-01 |
| E5-03 | Draw each element through its kind's view | mb-studio | M | E5-01 |
| E5-04 | Register each kind's inspector sections | mb-studio | M | E5-01 |
| E5-05 | Register the tools apart from the kinds | mb-studio | L | E5-01, E5-02 |
| E5-06 | Build the format registry | mb-studio | M | none |
| E5-07 | Run worker adapters through a page-side stub | mb-studio | M | E5-06 |
| E5-08 | Studio files through `mbs-json` and `mbs` | mb-studio | M | E5-06, E3 |
| E5-09 | Route Drive and Sheets through the registry | mb-studio | M | E5-08 |
| E5-10 | Import fonts through the `font` adapter | mb-studio | S | E5-06, E3 |
| E5-11 | Accept WebP and GIF images in v6 and the renderer | mb-studio-sdk, mb-studio | M | E4 |
| E5-12 | Place images with their original bytes | mb-studio | M | E5-06, E5-11, E3 |
| E5-13 | Export PNG at a chosen resolution | mb-studio | M | E5-06, E4, E3 |
| E5-14 | Export JPEG and WebP | mb-studio | S | E5-13 |
| E5-15 | Place and export SVG through the `svg` adapter | mb-studio (mb-studio-sdk) | M | E5-06, E4, E3 |
| E5-16 | Read the SVG tree safely in the engine | mb-studio-sdk, mb-studio | L | E5-15 |
| E5-17 | Keep SVG layers, gradients, images and codes | mb-studio-sdk, mb-studio | M | E5-16 |
| E5-18 | Read SVG text as text frames | mb-studio-sdk, mb-studio | M | E5-16, E4 |
| E5-19 | Export PDF through the `pdf` adapter | mb-studio | M | E5-06, E4 |
| E5-20 | Read PDF pages as pictures | mb-studio | M | E5-06, E3 |
| E5-21 | Reopen a Studio PDF from its embedded package | mb-studio-sdk, mb-studio | M | E5-20, E5-08, E4, E3 |
| E5-22 | Move La Poste to the `laposte` adapter | mb-studio | S | E5-19, E3 |
| E5-23 | Show the import notice | mb-studio | M | E5-06 |
| E5-24 | Open and place dropped files | mb-studio | M | E5-23, E5-08, E5-12 |
| E5-25 | Open PowerPoint slides as pages | mb-studio | L | E5-07, E5-23, E3 |
| E5-26 | Carry PowerPoint fonts, shapes and pictures in full | mb-studio | L | E5-25 |
| E5-27 | Remove the old paths | mb-studio | S | E5-08 to E5-26 |
| E5-28 | Export cut files (release 1.1) | mb-studio-sdk, mb-studio | L | S10, E6b, E4 |
| E5-29 | Load the printer module when a design first needs it | mb-studio | M | E3 |

"E3" and "E4" stand for the deliverables in the table under "Order".

| Size | Stories | Count |
| --- | --- | --- |
| S | E5-10, E5-14, E5-22, E5-27 | 4 |
| M | E5-01, E5-02, E5-03, E5-04, E5-06, E5-07, E5-08, E5-09, E5-11, E5-12, E5-13, E5-15, E5-17, E5-18, E5-19, E5-20, E5-21, E5-23, E5-24, E5-29 | 20 |
| L | E5-05, E5-16, E5-25, E5-26, E5-28 | 5 |

That is 29 stories, about 34 to 59 developer days, counted as in E0, E1 and
E2 (S as one day, M as one to two, L as two to three). Release 1.0 needs 28
of them, about 32 to 56 days; E5-28 is release 1.1. Six stories change
mb-studio-sdk and need two linked issues and two PRs (E5-11, E5-16, E5-17,
E5-18, E5-21, E5-28), and E5-15 may need them too. The longest chain is
E5-06, E5-23 (or E5-07), E5-25, E5-26 and E5-27 (1 S, 2 M, 2 L), about 7
to 11 days, of which E5-25 waits for E3's v6 document; the SVG chain,
E5-06, E5-15, E5-16, E5-17 or E5-18, and E5-27 (1 S, 3 M, 1 L), about 6
to 10 days, waits for E4's SVG backend. With four agents the other tracks
fit beside them, so E5 takes about two to three weeks once E3 and E4 have
delivered what each track needs.

## Appendix A: today's paths and their adapters

Every way a file comes in or goes out of the editor at `68cbc74`, with the
adapter and story that take it over. `App.svelte` is `apps/pwa/src/App.svelte`;
`google-drive/` and `google-sheets/` are in `apps/pwa/src/integrations/`;
other paths not starting with `apps/` are in `packages/studio-editor/src/`.

| Today | Adapter | Story |
| --- | --- | --- |
| Export JSON, Export JSON with records (`App.svelte:307-318`, `:645`, `:657-658`, `:784-785`) | `mbs-json` export | E5-08 |
| Upload (`App.svelte:652`), Home's Open a file (`home/StudioHome.svelte:131-136`, `:328-330`), the open and save service (`apps/pwa/src/app/document-files.ts:17-22`) | `mbs-json`, `mbs` | E5-08 |
| `serializeDocument`, `parseDocument`, `parseDocumentStrict`, `openDocument`, `saveDocument` (`formats/files.ts:15-38`, `:59-89`) | `mbs-json` | E5-08; deleted in E5-27 |
| Templates from asset sources (`templateDocument`, `sources/asset-insert.ts:141`) | `mbs-json` open | E5-08 |
| The zip package: nothing reads or writes it before E3 | `mbs` | E5-08 |
| Drive open, Open with, template and library reads (`google-drive/session.svelte.ts:147`, `:163-170`, `:187`, `:235`); Drive save (`:292`) and size check (`google-drive/assets.ts:200-202`); the Picker's label types (`google-drive/google.ts:159`) | `mbs-json`, `mbs` | E5-09 |
| The Sheets template file (`google-sheets/templates.ts:12`), Review's template input (`google-sheets/Review.svelte:472`) | `mbs-json`, `mbs` | E5-09 |
| `importFont` (`formats/imports.ts:330`) from the Assets panel, the catalogue and bundled fonts (`sources/asset-placement.ts:92`, `:132`, `:163`, `:207`), asset sources (`sources/external.ts:75`, `:100`) and Drive assets (`google-drive/assets.ts:256`) | `font` | E5-10 |
| `importAsset` for PNG, JPEG, WebP, GIF, BMP and AVIF from the Assets panel (`sources/asset-placement.ts:198`), the chooser (`:136`), asset sources (`sources/external.ts:107`), Drive's logo, assets and browser (`google-drive/session.svelte.ts:398`, `asset-source.ts:134`, `assets.ts:280`, `DriveBrowser.svelte:77`) | `image` | E5-12 |
| The same calls for SVG, with the recogniser (`formats/imports.ts:105-111`, `:262-314`) | `svg` import | E5-15; full tree E5-16 to E5-18 |
| Export SVG (`App.svelte:400-409`, `formats/svg-export.ts:17`) | `svg` export | E5-15 |
| Export PNG (`App.svelte:388-399`, `engine/printer-sdk-adapter.ts:538`) | `png` | E5-13 |
| Export print PNG (`App.svelte:411-420`, `ui/canvas/print-image.ts:35`) | `png`, print profile | E5-13 |
| none | `jpeg`, `webp` | E5-14 |
| Export PDF (`App.svelte:388-399`, `engine/printer-sdk-adapter.ts:542`) | `pdf` export | E5-19 |
| Batch PDF (`ui/components/BatchPanel.svelte:217-231`, `output/print/batch-pdf.ts:27`), Review's batch PDF (`google-sheets/Review.svelte:201`) | `pdf` export with records and copies | E5-19 |
| Sheet PDF and its print window (`ui/components/SheetPanel.svelte:161-214`) | `pdf` export, `label-sheet` profile | E5-19, once that profile exports |
| La Poste PDF download (`ui/components/LaPostePanel.svelte:51-55`, `output/laposte/workflow.ts:40-42`) | `pdf` export | E5-22 |
| A PDF from the Assets panel (`formats/imports.ts:97-104`, `engine/printer-sdk-adapter.ts:603`) | `pdf` import, `raster` | E5-20 |
| none: a PDF opened from Home | `pdf` open: pictures, or the embedded design | E5-20, E5-21 |
| La Poste inspection and selection (`output/laposte/workflow.ts:13-39`, `ui/components/LaPostePanel.svelte:28-43`) | `laposte` open | E5-22 |
| `tools/pptx-to-label/` (a development tool, not shipped) | `pptx` open | E5-25, E5-26 |
| none | `cut` export (1.1) | E5-28 |
| Printing's PNG and its re-import (`output/print/current-label.ts:42-53`, `google-sheets/thermal.ts:59`, `:78`), the data mapping preview (`ui/data/DataMapping.svelte:86`), the print serialisations | none: output | E5-27 moves `current-label.ts:53` to the `image` adapter if output still needs it |
| Data files (CSV, XLSX, SQLite, Parquet, JSON, Sheets) | none: the `data` layer | none |
| `.mb-assets` collections and `.mb-link.json` files | none: the `sources` layer | none |

## Appendix B: the PowerPoint port

The task asked what "the PPTX port" of plan 8, phase 5, refers to. It is
`tools/pptx-to-label/`, added on 2026-12-20 in `bec339c` ("chore(tools):
PowerPoint to label converter with styled runs"): `pptx_to_label.py` (514
lines, Python and Pillow), `save.mts` (49), `sdk-check.cjs` (18) and a
README (25). Its README calls it "a development tool; it is not shipped".
It converts each slide of a PowerPoint file "as Canva exports them" into an
editor v4 model in millimetres, saves it with the editor's serialiser and
checks it with the SDK. Plan 5.2 asks to "port `tools/pptx-to-label` to a
TypeScript worker" for "editable slides as pages", with export "later";
E1's Appendix A left it to E3 to point it at v6 or retire it "until the E5
port".

What it carries: text boxes with styled runs (face, size, colour, italic,
underline, letter spacing), embedded fonts (EOT unwrapped to sfnt, MicroType
Express refused, `:63-70`), images with crops and flips baked by Pillow
(`:166-183`), `svgBlip` pictures wrapped to crop and flip (`:186-207`),
lines, rectangles, ellipses and custom shapes. What it reports instead
(`report.append`): path segments it skips (`:144`), tiled image fills drawn
once (`:252`), automatic numbering (`:300`), flipped text boxes (`:366`),
group rotation or flip (`:392`), unsupported elements (`:397`), image clip
shapes, which it marks "(phase 5)" (`:414`, `:416`), gradient fills
(`:437`), presets drawn as rectangles (`:451`) and theme backgrounds
(`:475`).

E5-25 and E5-26 port all of it, with two changes. Crops become the v6
image `crop` instead of new bytes, so pictures keep their files. Image clip
shapes stay a notice even after E5: v6 has no clip path or mask, so they
need a schema change that no epic has yet. U6 drew the PowerPoint notice
(`single-inspector.html:18125-18138`); question 10 aligns its copy with
what the port carries.

## Appendix C: where the plan was wrong about the code

| # | The plan says | The code |
| --- | --- | --- |
| P1 | "Extend `importedSvgElementFromSvg` to a full tree" (5.2, format table). | Plan 3.2 lists `import/ ... svg (usvg)` in `mb-studio-render`, and usvg 0.45.1 is already in the module through resvg. The TypeScript function reads one graphic of at most six tags and refuses a DOCTYPE (`formats/imports.ts:213-250`); a full tree needs CSS, `use`, units and transforms, which usvg resolves. E5-16 follows 3.2 (question 1). |
| P2 | Export "PNG, JPEG, WebP at a chosen DPI" (5.2, format table). | `ExportRequest.format` is `'pdf' \| 'svg' \| 'png' \| 'cut'` and `dpi` is `png` only (`engine/engine.ts:283-297`). E5-14 encodes JPEG and WebP in the browser from `renderPage` (question 5). |
| P3 | The mapping table lists Export PNG and Export PDF (5.2). | It leaves out Export print PNG (`App.svelte:411-420`), the colour PNG with bleed of `ui/canvas/print-image.ts:35`, added in `9107cf4` on 2026-12-24. It draws through `exportSvg`, which E4 deletes. E5-13 maps it to `png`. |
| P4 | "Keep the original bytes when the browser can show them" for PNG, JPEG, WebP, AVIF and GIF (5.2). | Rule 2 of v6 lets an image be only PNG or JPEG (`schema/studio-v6.md:228-230`, `rules.rs:283`); the v5 decoder reads only those (`Cargo.toml:89`); the `image` crate decodes AVIF only through the C library dav1d; and today's import re-encodes the rest as PNG on white (`formats/imports.ts:27-47`). E5-11 widens the rule to WebP and GIF; AVIF and BMP still become PNG, now with transparency (question 3). |
| P5 | Nothing on image orientation. | The renderer decodes a JPEG without its EXIF orientation (`v5/resources.rs:51-77`), while browsers draw an `<img>` upright by it, so a rotated phone photo shows upright on the canvas and prints on its side today. E5-11 fixes it in every backend. |
| P6 | "The File menu, drag and drop, Drive Open with, the Assets chooser and the Sheets handoff all use the registry" (5.2). | Nothing reads a file dropped from the system: the page view takes only drags from inside Studio, from the Assets panel and the chooser (`ui/canvas/PageView.svelte:28-43`), and nothing reads `dataTransfer.files`. E5-24 adds file drops. |
| P7 | SVG "with Inkscape layers" as editable groups (5.2). | usvg keeps groups with an id but drops `display:none` elements and every Inkscape attribute (`inkscape:label`, `inkscape:groupmode`, `sodipodi:insensitive`), so hidden and locked layers and layer names need a pre-pass over the XML (E5-17). |
| P8 | `ElementKindView` has one `tool?` (3.5). | Today's 16 tools make 10 of the 13 kinds; six make paths and one edits them (`core/insert.ts:15-32`, `:264-271`), and the path's `generator` (spiral, box3d, dipPen) records which tool drew it (`schema/studio-v6.md:156`). E5-05 keeps a tools registry beside the kinds. |
| P9 | Element kinds switch in "Canvas, Inspector and `sdk-document.ts`" (3.8). | At `68cbc74`, 210 lines in 40 files compare an element's type with a kind name (`grep -cE "\.type (===\|!==) '<kind>'\|case '<kind>':"` over `packages/studio-editor/src`), the most in `core/commands.ts` (25), `formats/svg-export.ts` (19), `engine/sdk-document.ts` (18) and `ui/canvas/ElementLayer.svelte` (15). 49 are in the four files E3 and E4 delete (`sdk-document.ts`, `editor-metadata.ts`, `thermal-svg.ts`, `svg-export.ts`). E5-01 to E5-05 move the rest that belong to a kind and keep a lint allow-list for the others. |
| P10 | `FormatRuntime` `'worker'` runs "in the engine's worker" (`format-adapter.ts:186`); the PPTX port is "a TypeScript worker" (5.2). | The engine's worker runs one call at a time (E2-25), so a parse there would hold every preview. E5-07 runs worker adapters in format workers of their own, which the host app starts, as it starts the data workers (E0-17). |
| P11 | PDF import places a page (`importAsset`, 5.2 mapping); U6 decision 6: PDF files are not placed in 1.0. | Placing a PDF's first page as a picture is a label workflow today (`tests/browser/editor.spec.ts:1295`). E5-20 keeps it as a `raster` import from the Assets panel (D1), and reads decision 6 as no editable placement (question 4). |
| P12 | Cut files in phase 5 (plan 8). | D3 puts workflow D in release 1.1, 6.2 puts "SVG and DXF cut files" in 1.1 after S10, U6 hides cutter outputs in 1.0, and the prototype's registry marks the cut file `later` (`single-inspector.html:17761-17768`). No epic builds `backend/cut` of 3.2. E5-28 does, in 1.1 (question 6). |
| P13 | The format-adapter comment's line numbers (`format-adapter.ts:27-84`). | Many have moved since E1-10: `openDocument` is `files.ts:59-71` (not `:55-65`) and `saveDocument` `:72-89` (not `:66-83`); Export JSON is `App.svelte:307-318` (not `:305-317`), Export PNG and PDF `:388-399` (not `:391-392`) and Export SVG `:400-409` (not `:398-406`); `exportPng`, `exportPdf` and `importFirstPdfPage` are `printer-sdk-adapter.ts:538`, `:542` and `:603` (not `:187`, `:191`, `:356`); `exportBatchPdf` is `batch-pdf.ts:27` (not `:15`); Drive's reads are `session.svelte.ts:147`, `:187` and `:235` (not `:144`, `:181`, `:222`), its save `:292` (not `:270`) and its logo `:398` (not `:376`); `exportSvg` inlines image data at `svg-export.ts:154` (not `:133`). Appendix A has today's lines. |
| P14 | "Open for E3 and E5": whole `File` in, whole `Uint8Array` out (5.2). | A `File` is a `Blob`, so a reader can already slice it without reading it whole; only the export result forces one buffer. E5-06 changes `ExportResult` to a `Blob` (question 8). |

## Appendix D: what was deferred to E5, and where it went

Every deferral to E5 found in the plan, its handoff lines, the E0, E1 and E2
stories and the code at `68cbc74`.

| Deferral | Where it was written | Where it went |
| --- | --- | --- |
| The format adapter contract stays internal until E5 | plan 5.2 (`:701`); handoff 2026-12-21 (E1-10); `tests/layer-entry-points.test.ts:32`; `format-adapter.ts:5-7` | E5-06 exports it from `/formats`. |
| Whole files in, whole bytes out; revisit with E3's reader and writer and E5's registry | plan 5.2 (`:807-810`); handoff 2026-12-21; `format-adapter.ts:86-89` | E5-06 keeps `File` in and returns a `Blob` (question 8). Range reads of Drive files stay out of 1.0: no 1.0 workflow needs them. |
| A page-side stub for `runsIn: 'worker'` adapters | plan 5.2 (`:810-813`); `format-adapter.ts:90-92` | E5-07. |
| The format registry starts from one folder | E0-02 (`e0-layers.md:148`) | Done by E0-02; E5-06 builds on it. |
| The element kind registry replaces the element layer's `{#if}` chain | E0-10 (`e0-layers.md:428`, `:438`) | E5-03. |
| Each kind's properties registered with its kind | E0-11 (`e0-layers.md:464`) | E5-04. |
| "Data sources (E5) share one definition" | E0-17 (`e0-layers.md:613`) | No E5 story. E0-17 itself gave the data readers one definition in `data/workers/`, plan 3.8 marks the data source extension as existing, and plan 5.2 maps data files to "none: the data layer". |
| Today's paths moved to adapters one at a time | E1-10 (`e1-v6-schema.md:574`) | E5-08 to E5-22, mapped in Appendix A. |
| `tools/pptx-to-label` "until the E5 port" | E1 Appendix A (`e1-v6-schema.md:1146-1148`) | E5-25, E5-26; E5-26 deletes the tool. |
| Image clip shapes "(phase 5)" | `tools/pptx-to-label/pptx_to_label.py:414`, `:416` | E5-26 reports them as a notice. Carrying them needs a clip path or mask in v6, which no epic plans yet; recorded here for a later schema change. |
| Loading the printer module on the first print or printer view | E2-34 (`e2-sdk-split.md:1674`); E2 Appendix D, P15; `apps/pwa/src/app/printer-sdk.ts:86-87` | E5-29 (question 7). E6a's stories, written beside these, leave it to E5 too (`docs/stories/e6a-outputs.md` on the open branch `docs/e6a-stories`, Appendix A). |
| The fidelity notice shown before an import (U6 blocks E5 and E7) | plan 10.4 (`:1189`) | E5-23. The proof preview, U6's other half, is E7's. |
| Phase 5's list: SVG tree, original image bytes, raster export at a chosen DPI, cut files, the PPTX port | plan 8, phase 5 | E5-16 to E5-18; E5-11 and E5-12; E5-13 and E5-14; E5-28 (1.1); E5-25 and E5-26. |
| The element kind registry of 3.5 and 3.8 | plan 3.5, 3.8 | E5-01 to E5-05. |

## Questions for the product owner

Each question has a recommended answer.

1. **Where is the full SVG tree read (E5-16)?** Plan 3.2 puts SVG import in
   the engine with usvg; plan 5.2 says to extend the TypeScript recogniser.
   Recommended: in the engine, as `Engine.importSvg` in `mb-studio-render`,
   run in the worker. usvg is already in the module, resolves CSS, `use`,
   units and transforms, and keeps the parse of a hostile file off the page
   (X6). The TypeScript recogniser stays in front of it for the single path,
   QR code and barcode it already recognises.
2. **When an SVG is placed on a page, is it one graphic or editable groups
   (E5-15, E5-23)?** U6 says "Placed on this page as one graphic"; plan 5.2
   says SVG arrives as editable groups. Recommended: follow U6. Placing keeps
   the file whole, as today, except the single path, QR code and barcode that
   today's import already makes editable (D1). Opening reads the full tree,
   from Home or with "Open as a new design" in the editor. Placing as
   editable groups can come later if makers ask.
3. **Which image types keep their bytes (E5-11, E5-12)?** Recommended: PNG,
   JPEG, WebP and still GIF, which the renderer can decode in pure Rust and
   krilla already draws. AVIF and BMP become PNG with transparency kept, as
   do animated images, as their first frame. This widens v6 rule 2, which no
   released file uses yet. Every backend also honours a JPEG's EXIF
   orientation.
4. **Does Studio 1.0 still place a PDF page as a picture (E5-20)?** U6
   decision 6 says PDF files are not placed in 1.0, but placing a PDF's first
   page as a picture is a label workflow today. Recommended: keep it, from the
   Assets panel only, as a `raster` import (D1), and read decision 6 as "no
   editable placement in 1.0". Opening a PDF from Home gives a design of
   picture pages, or the editable design when the PDF carries one (E5-21);
   editable PDF pages are E8.
5. **Who encodes JPEG and WebP (E5-14)?** Recommended: the browser, from the
   engine's RGBA page, so that the render module gains no encoder. WebP is
   offered only in a browser that encodes it, and the guide says so.
   Alternative: a Rust encoder in the module, measured against E2-05's
   ceiling.
6. **Do cut files leave E5's 1.0 scope (E5-28)?** Plan 8 lists them in
   phase 5, but D3, plan 6.2 and U6 decision 4 put cutters in 1.1.
   Recommended: yes. E5-28 is written and scheduled with E6b after S10.
7. **When does the printer module load (E5-29)?** E2 left loading it on
   first use to E5 (P15), and E6a's stories leave it to E5 as well.
   Recommended: on the first thermal label, printer view or print, so that a
   flyer or poster session never loads it; a label session loads it at
   start as today, because its printer menu needs the printers' definitions.
   Alternative: keep loading it at start, since it is about 0.16 MB brotli
   and compiles in about 15 ms (S3), close P15 without a story, and E5 has
   28 stories.
8. **Do adapters keep whole files (E5-06)?** Recommended: keep a `File` in,
   which a reader can slice without reading it whole, and return a `Blob`
   from `export` instead of a `Uint8Array`, so that a package or a zip of
   pages is assembled from the resources' blobs without one large copy. HTTP
   range reads of Drive files stay out of 1.0. This changes E1-10's contract
   and touches E3's package writer.
9. **Does placing an image or a font show the import notice (E5-23)?** U6's
   prototype shows it for a PNG. Recommended: no. An image or font that
   arrives whole goes in at once, as today, so a label's logo needs no extra
   click (D1). The notice shows when a file opens as a new design, when the
   editor offers Open or Place, and when an import changed or left something
   out.
10. **What must the PowerPoint import carry in 1.0 (E5-25, E5-26)?** U6's
    notice promises SmartArt as grouped shapes and charts as pictures; the
    tool carries neither. Recommended: 1.0 carries what the tool carries,
    plus theme colours as swatches and gradients, and leaves tables, charts,
    SmartArt, video and sound out with a notice. The notice's copy changes
    to: Keeps "Text boxes, shapes and pictures", "Slide sizes and
    backgrounds", "Theme colours, as swatches"; Changes "Missing fonts use
    the design's default font"; Is left out "Tables, charts and SmartArt",
    "Animations and transitions", "Speaker notes", "Video and sound". Canva's
    exports are the files it is tested on.
11. **Should Drive's Open with offer Studio for SVG, PDF and PowerPoint files
    (E5-09)?** Recommended: not in 1.0. Open with stays for Studio files (E3
    registers `.mbs`), and other files open from Home or the Assets panel.
    Registering more types is an owner action in the Google Cloud console and
    would offer Studio for every PDF in a user's Drive.
