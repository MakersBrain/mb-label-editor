<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E0 stories: layers and component split

Epic E0 is phase 0 of the [universal editor plan](../universal-editor-plan.md).
It moves the code into the layers of section 3.4, adds the lint rules that
keep them apart, and splits the largest components (sections 3.5 and 3.6).
Nothing changes for users.

E0 is a technical epic, so every story is written for the Studio developer.
The product persona (decision D2) applies to the later epics. Stories are in
English (decision D7).

Every number and line reference below was taken from the code at `8969064`
on 2026-12-20, and re-checked at `f72387c` (the 14 imports in Appendix
C.1 and the file counts are unchanged).

## Shared acceptance criteria

These apply to every E0 story, in addition to its own criteria:

1. No behaviour change. Users see the same screens, files and prints.
2. These pass unchanged: unit tests (`npm test`), type checks (`npm run
   check`), lint with the current warning cap (`--max-warnings 85` is not
   raised), `npm run test:package`, the browser suite (`npm run
   test:browser`) and the visual baselines.
3. The root entry `@makersbrain/studio-editor` keeps every current export,
   deprecated ones included. Removal waits for the v6 major release. E0-01
   adds a test that guards this.
4. Each file move is a commit of its own, made with `git mv`, separate from
   any fix or refactor. This is the rule the
   [refactoring plan](../code-refactoring-plan.md) followed.
5. After the change, the plan's handoff gets one dated line.

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | Vitest in `packages/studio-editor/tests`, or `node --test` for scripts |
| package | `npm run test:package` against the packed tarball |
| browser | Playwright suite and visual baselines |

## Layer rules used by these stories

The stories use the layers of plan section 3.4, with two refinements. The
refinements came out of the import graph. Without them, E0 would need 16
extra fixes, most of them in code that phase 3 deletes anyway.

| Layer (folder under `src/`) | May import |
| --- | --- |
| `model` | nothing |
| `core` | `model` |
| `engine`, `persistence` | `model`, `core` (refinement 1) |
| `formats` | `model`, `core`, `engine`, `persistence` (refinement 2) |
| `sources`, `output`, `data` | `model`, `core`, `engine`, `persistence`, `formats` (refinement 2) |
| `services.ts`, `preferences.ts` | every layer except `ui` |
| `ui` | everything |
| `index.ts` | everything |
| `apps/pwa` | the package's public entry points only |

Rules that apply in every layer:

- Only `ui` may import `svelte`, `svelte/*`, a `.svelte` component or a runes
  module (`.svelte.ts`).
- `model` and `core` must not use browser globals (`window`, `document`,
  `navigator`, `localStorage`, `sessionStorage`, `indexedDB`, `location`).
  Today only `model.ts:295` touches a global, `globalThis.crypto`, which Node
  also provides.

The two refinements:

1. **`engine` and `persistence` may import `core`.** `core` is pure and never
   imports them back, so this adds no cycle. The strict table in 3.4 would
   flag 9 imports. All of them are in the v5 translation code
   (`sdk-document.ts`, `editor-metadata.ts`, `thermal-svg.ts`,
   `thermal-qr.ts`, `text-runs-svg.ts`), which phase 3 deletes.
2. **`formats` sits below `sources`, `output` and `data`.** Asset sources and
   current-label printing decode files with `imports.ts` and hash them with
   `files.ts`. The strict table would flag 7 imports for that.

With these rules there are **14 violations** in 9 files. Fixing them takes
two stories (E0-04 and E0-05). The strict 3.4 table gives 30. Appendix C
lists both sets. Plan section 3.4 now uses these rules (decision 1), and
the layer the plan called `assets` is named `sources` (decision 5).

## Order

```text
Track A, package layers   E0-01 -> E0-02 -> E0-03 -> E0-04 + E0-05 -> E0-06 -> E0-07
Track B, editor UI        after E0-03: E0-08, E0-09 -> E0-10, E0-11, E0-12
Track C, PWA              after E0-08: E0-13 -> E0-14 -> E0-15
                          after E0-02: E0-16      after E0-07: E0-17
```

- E0-01 to E0-03 come first and in order, because they move most files and
  every later story touches the moved paths.
- After E0-03, tracks A, B and C do not depend on each other, except where a
  story lists a dependency. With one developer, "parallel" means that the
  stories can be done in any order or interleaved.
- E0-14 and E0-15 both edit `App.svelte`, so do them one after the other.

## Stories

### E0-01 Create the layer folders and move `model` and `core`

As the Studio developer, I want the pure document and editing code in
`src/model/` and `src/core/`, tested without a browser or Svelte, so that the
lowest layers stay pure as the editor grows.

- **Scope:** 26 files: `lib/model.ts` and the 25 `core` files in Appendix A
  (commands, history, geometry, text runs, templates, encoders, colour,
  clipboard, layers, insert, selection operations, view). Also
  `src/index.ts` and the 26 test files that import `../src/lib/...` directly.
- **Tasks:**
  1. Before moving anything, add `tests/root-exports.test.ts`. It imports
     `../src/index.js` and compares the sorted export names with a stored
     list generated from today's index.
  2. Create the folders `model/`, `core/`, `engine/`, `persistence/`,
     `formats/`, `output/`, `sources/`, `data/` and `ui/` under `src/`.
  3. Move the 26 files with `git mv`, following Appendix A. Update the
     relative imports in the moved files, in their importers and in the
     tests.
  4. Add a second Vitest project, `pure`, for `model` and `core` tests. It
     uses `environment: 'node'`, no Svelte plugin and no `browser` resolve
     condition. Move the six tests that already import only `model` and
     `core` into it: `boolean-operations`, `canvas-geometry`, `derived`,
     `group-placement`, `placeholders` and `text-outline`.
- **Acceptance criteria:**
  - `src/lib/model.ts` and the 25 `core` files no longer exist under
    `src/lib/`.
  - The root export test passes, and so does every other test.
  - The `pure` project runs in plain Node and passes. A test in it that
    imports a `.svelte.ts` file fails to load.
- **Test level:** unit, package, browser.
- **Size:** M.
- **Depends on:** nothing.

### E0-02 Move the `engine`, `persistence` and `formats` modules

As the Studio developer, I want the SDK boundary, IndexedDB and file
handling in their own folders, so that the printer SDK split (phase 2) and
the format registry (E5) each start from one folder.

- **Scope:** 13 files. In `engine/`: `sdk-document.ts`, `editor-metadata.ts`,
  `thermal-svg.ts`, `thermal-qr.ts`, `text-runs-svg.ts`,
  `materialization.ts`, `print/types.ts` (to `engine/sdk-types.ts`, split in
  E0-05) and `print/sdk-executor.ts`. `persistence/database.ts` stays in
  `persistence/`. In `formats/`: `files.ts`, `imports.ts`, `browser-files.ts`
  and `svg-export.ts`.
- **Tasks:**
  1. Move the files with `git mv` and update the imports in the code and
     the tests.
  2. Keep JSON imports such as `../assets/...` pointing at the package-root
     `assets/` folder.
- **Acceptance criteria:**
  - Every file sits in the folder Appendix A gives it.
  - The shared criteria hold.
- **Test level:** unit, package, browser.
- **Size:** M.
- **Depends on:** E0-01.

### E0-03 Move the `output`, `sources`, `data` and `ui` modules

As the Studio developer, I want every remaining file in its layer and
`src/lib/` gone, so that each file's layer is visible from its path.

- **Scope:** 21 `output` files, 17 `sources` files, 3 `data` files and 48 `ui`
  files: the components, `store.svelte.ts`, `canvas-interaction.svelte.ts`,
  `asset-drag.svelte.ts`, `asset-library.svelte.ts`, `asset-query.svelte.ts`,
  `gestures.ts`, `shortcuts.ts` and `data/*.svelte`. Also the two generator
  scripts, `packages/studio-editor/scripts/generate-cloud-print-client.mjs`
  and `generate-asset-catalog-client.mjs`, whose output paths name
  `src/lib/`.
- **Tasks:**
  1. Move the files with `git mv`, following Appendix A. Update the imports.
  2. Update the two generator scripts to write `src/output/cloud-print/schema.ts`
     and `src/sources/asset-catalog/schema.ts`. Check that regenerating gives
     identical files.
  3. Delete the empty `src/lib/`.
- **Acceptance criteria:**
  - `src/lib/` does not exist.
  - Running `npm run generate:cloud-print -w @makersbrain/studio-editor`
    and `npm run generate:asset-catalog -w @makersbrain/studio-editor`
    changes nothing.
  - The shared criteria hold.
- **Test level:** unit, package, browser.
- **Size:** M.
- **Depends on:** E0-02.

### E0-04 Pass the editor and the asset library in instead of importing them

As the Studio developer, I want `core` and `sources` code to depend on small
interfaces instead of `EditorStore` and the runes-based asset library, so
that those layers never import the UI.

- **Scope:** 8 of the 14 violations (Appendix C): `core/insert.ts`,
  `core/selection-operations.ts`, `sources/asset-insert.ts`,
  `sources/asset-placement.ts` (two imports), `sources/fonts/bundled-fonts.ts`,
  `sources/fonts/fonts.ts` and `sources/browser.ts`.
- **Tasks:**
  1. Add `core/editor-port.ts`:

     ```ts
     export interface EditorPort {
       readonly document: LabelDocument;
       readonly selectedElements: readonly LabelElement[];
       readonly view: { readonly gridSize: number };
       readonly toolDefaults: ToolDefaults;
       execute(command: Command): void;
       select(...args: Parameters<EditorStore['select']>): void; // copy the real signature
       clearSelection(): void;
     }
     ```

     These are the only members the six modules use today. `insert.ts` reads
     about 20 `toolDefaults` fields.
  2. Move the shape of `toolDefaults` from the `$state({...})` initializer
     (`ui/store.svelte.ts:81`) into an exported `ToolDefaults` interface and
     a `defaultToolDefaults()` factory in `core/insert.ts`. The store uses
     both.
  3. Declare `class EditorStore implements EditorPort` so the compiler
     checks that it still fits.
  4. Change the six modules to take `EditorPort` instead of `EditorStore`.
     Callers keep passing the store, so call sites do not change.
  5. Add an `AssetLibrary` interface in `sources/library.ts`, listing the
     members that `sources/browser.ts` and
     `sources/asset-placement.ts` use. Annotate `createAssetLibrary()` in
     `ui/assets/asset-library.svelte.ts` to return it. Replace the
     `import type { createAssetLibrary }` in both files.
- **Acceptance criteria:**
  - No file outside `ui/` imports `store.svelte.ts` or
    `asset-library.svelte.ts`, even as a type.
  - The root export of `createAssetLibrary` and its behaviour are
    unchanged.
  - A unit test inserts a shape through a plain object that implements
    `EditorPort`, with no Svelte store.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E0-03.

### E0-05 Move shared types and helpers to the layer that owns them

As the Studio developer, I want the remaining cross-layer imports removed by
moving each type or helper to the lowest layer that needs it, so that the
lint rules in E0-06 can be errors from the start.

- **Scope:** the other 6 of the 14 violations (Appendix C).
- **Tasks:**
  1. **Continuous media helpers to `core/continuous.ts`.** Move
     `RESOLVED_LABEL_DOCUMENT`, `ResolutionStamp`, `ResolvedLabelDocument`,
     `isResolvedLabelDocument`, `resolutionStamp`,
     `defaultContinuousSettings`, `continuousSettings`,
     `ContinuousErrorCode` and `ContinuousMediaError`. These are pure
     document functions. `output/continuous-media.ts` re-exports them. This
     fixes `formats/files.ts` (`files.ts:5`).
  2. **Split `engine/sdk-types.ts`, the former `print/types.ts`.** Keep the
     SDK contract in `engine/sdk-types.ts`: the protocol plan types and
     adapters, `PrinterDefinition`, `ContinuousMediaCapabilities`,
     `ContinuousPrintOptions`, `ContinuousCutMode`, `MediaPreset`,
     `PrinterStatus`, `RasterPreview`, the La Poste types and `PrinterSdk`.
     Move `DocumentMeasurer`, `DocumentMeasurement` and
     `MeasuredElementBounds` there from `continuous-media.ts`, which
     re-exports them. Move the print-job types to `output/print-types.ts`:
     `ContinuousPrintError`, `ContinuousPrintErrorCode`,
     `validateContinuousPrintOptions`, `PrintOutcome`, `PrintProgress`,
     `BatchPrintProgress`, `PrintResult`, `PrintRequest` and `PrintRoute`.
     This fixes `print/types.ts:3`.
  3. **Preferences out of persistence.** Move `EditorPreferences` to
     `src/preferences.ts`. It refers to `SheetPreferencesV1` (output) and
     `ContinuousPrintOptions` (engine). Make `savePreferences` and
     `loadPreferences` in `persistence/database.ts` generic over the stored
     value. This fixes `database.ts:3` and `database.ts:4`.
  4. **Portable resources to `core/resources.ts`.** Move `portableResource`
     and `portableOrigins` from `editor-metadata.ts`, which re-exports them.
     This fixes `database.ts:5`.
  5. **Setting validators to `core/document-settings.ts`.** Move
     `ditherSetting`, `gradientSetting`, `patternSetting` and `textFontIds`,
     with the helpers they call (`textFontId`, `runFontId`), from
     `editor-metadata.ts`, which re-exports them. This fixes
     `template/layout.ts:2`.
- **Acceptance criteria:**
  - The import graph check from Appendix C reports 0 violations under the
    refined rules.
  - The root export test passes. Every moved name is still exported from
    the root.
- **Test level:** unit, package, browser.
- **Size:** M.
- **Depends on:** E0-03. It can run alongside E0-04.

### E0-06 Enforce the layer rules with ESLint

As the Studio developer, I want lint to fail when an import crosses a layer
the wrong way, so that the structure holds without anyone having to review
for it.

- **Scope:** `eslint.config.js`, a new `scripts/check-layers.test.mjs` and the
  root `package.json`.
- **Tasks:**
  1. Add one flat-config block per layer folder, with `no-restricted-imports`
     `patterns` using `regex` (ESLint 10). Each block lists the layers that
     folder must not import, for example `(^|/)(engine|persistence|formats|output|sources|data|ui)/`
     for `core/**`. The core ESLint rule also reports `import type`.
  2. Outside `ui/`, forbid `^svelte(/|$)` and `\.svelte(\.js)?$`.
  3. In `model/**` and `core/**`, add `no-restricted-globals` for the browser
     globals listed in the layer rules.
  4. In `apps/pwa/**`, forbid imports into `packages/studio-editor/src/` and
     any `@makersbrain/studio-editor/...` path that `exports` does not list.
  5. Add `scripts/check-layers.test.mjs`. It uses `ESLint#lintText` with a
     fake `filePath` in each layer, and checks that one forbidden import
     fails and one allowed import passes. Run it from the root `npm test`
     as `test:layers`.
- **Acceptance criteria:**
  - `npm run lint` passes with no new warnings, because the rules are
    errors and E0-04 and E0-05 removed every violation.
  - `test:layers` fails if any layer block is deleted or weakened.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** E0-04, E0-05.

### E0-07 Add an entry point for each layer

As the Studio developer, I want `@makersbrain/studio-editor/model`, `/core`,
`/engine`, `/persistence`, `/formats`, `/output`, `/sources` and `/data`, so
that a consumer or a test can import one layer without loading the UI, and
the PWA's `app/create-app.ts` can build persistence from its own entry
point (decision 4).

- **Scope:** an `index.ts` in each of the 8 layer folders,
  `packages/studio-editor/package.json` and `scripts/test-package.mjs`.
  `/data/workers/*` is added by E0-17.
- **Tasks:**
  1. Write an `index.ts` for each layer that exports its public names.
     Keep `src/index.ts` explicit, as it is today. Its selective exports
     (for example `applyFontContent`, `withThermalFallback` and `printLock`)
     stay exactly as they are.
  2. Add the 8 subpaths to `exports`, each with `types`, `svelte` and
     `default` pointing at `dist/<layer>/index.*`.
  3. Extend `test-package.mjs`. Check that every subpath is in the packed
     manifest and its file exists. Import `/model` and `/core` from the
     packed tarball with plain Node, with no Vite and no Svelte, to show
     that they are pure.
- **Acceptance criteria:**
  - `npm run test:package` covers all 8 subpaths.
  - The root export list is unchanged (root export test).
- **Test level:** package.
- **Size:** M.
- **Depends on:** E0-06.

### E0-08 Give the editor its services through Svelte context

As the Studio developer, I want one `StudioServices` object, given to the
editor through Svelte context, so that new services stop adding props to
`LabelEditor`, which already has 26.

- **Scope:** new `src/services.ts`, `ui/components/LabelEditor.svelte`
  (props at lines 49 to 123, default sources at 159 to 186) and
  `apps/pwa/src/App.svelte` (the mount at line 906).
- **Tasks:**
  1. Define `StudioServices` in `services.ts` with the 13 service and host
     props that `LabelEditor` takes today: `sdk`, `materializer`,
     `resourceProvider`, `assetSources`, `assetLibrary`, `assetRevision`
     (as a reactive `revision`), `printers`, `printerId`, `onPrinter`,
     `onStorageSettings`, `onOpenTemplate`, `onChooseData` and
     `persistData`, plus the three deprecated ones (`assetCatalog`,
     `personalAssets`, `personalPanel`), 16 in all. Group them as
     `printing`, `assets` and `host`.
  2. Add `setStudioServices`, `getStudioServices` and a pure
     `resolveServices(props, context)` that lets an explicit prop win over
     the context.
  3. Move the fallback construction in `LabelEditor.svelte:159-186` (a new
     `EditorDatabase`, the browser source and the registry) into
     `createDefaultServices()`.
  4. `LabelEditor` reads `resolveServices(...)` and passes values down as it
     does now. Child components do not change.
  5. Mark the service props `@deprecated` and point them to
     `setStudioServices`. They keep working.
  6. `App.svelte` calls `setStudioServices` and stops passing service props.
     `google-sheets/EditLabels.svelte` keeps its props until E0-15, so the
     Sheets browser tests keep covering the deprecated path.
- **Acceptance criteria:**
  - Unit tests for `resolveServices`: context only, props only, and a prop
    overriding the context.
  - The PWA passes no deprecated service prop.
  - The browser suite passes unchanged, Sheets included.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E0-03.

### E0-09 Split the canvas viewport, page and proof preview out of `Canvas.svelte`

As the Studio developer, I want the viewport, the page and the proof preview
in their own components, so that multi-page work in phase 3 changes
`PageView` and not a 2,546-line file.

- **Scope:** `ui/components/Canvas.svelte` and new `ui/canvas/Viewport.svelte`,
  `PageView.svelte` and `ProofPreview.svelte`. Line ranges are in Appendix D.
- **Tasks:**
  1. `Viewport.svelte`: rulers (markup 1297 to 1332), zoom and pan, wheel
     and keyboard (script 301 to 399), asset drop (286 to 301) and the zoom
     control (1824).
  2. `PageView.svelte`: the media frame, safe area, continuous margins, cut
     line and zones (markup 1346 to 1383), with the page geometry (script
     1147 to 1158).
  3. `ProofPreview.svelte`: preview scheduling and preparation (script 1118
     to 1146 and 1226 to 1275), wrapping today's `ThermalPreview`.
  4. Move each piece's CSS out of the 720-line `<style>` block with it.
  5. Move `canvas-interaction.svelte.ts` and `gestures.ts` into
     `ui/canvas/`, if E0-03 has not already.
- **Acceptance criteria:**
  - `Canvas.svelte` composes the new components. The DOM structure and
    class names that the browser tests and visual baselines use are
    unchanged.
  - The performance counters in `tests/browser/perf.spec.ts` show the same
    render, measure and materialize counts.
- **Test level:** browser, visual.
- **Size:** M.
- **Depends on:** E0-03.

### E0-10 Split the element layer and overlays out of `Canvas.svelte`

As the Studio developer, I want element drawing and each overlay in its own
component, so that the element kind registry (E5) replaces one `{#if}` chain
in one place.

- **Scope:** `ui/components/Canvas.svelte` and new `ui/canvas/ElementLayer.svelte`,
  `ui/canvas/element-style.ts`, `ui/canvas/text-fit.ts` and
  `ui/canvas/overlays/` (`SelectionOverlay`, `NodeEditor`, `DrawPreview`,
  `Guides`, `Measure`, `TextEditOverlay`).
- **Tasks:**
  1. `ElementLayer.svelte`: the elements and the text-on-path layer (markup
     1384 to 1517). Keep the per-type `{#if}` branches as they are; the
     registry is E5. Element style, paint and path helpers (script 399 to
     486) go to `element-style.ts`. The display document, resource URLs,
     record merge, text fitting and font registration (908 to 1054) go to
     `text-fit.ts` and the component.
  2. `SelectionOverlay`: selection box and handles (markup 1518 to 1557),
     with drag, resize, rotate and gesture handlers (script 101 to 255).
  3. `NodeEditor`: path nodes, handles, box handles and node marquee (script
     487 to 827, markup 1578 to 1695).
  4. `DrawPreview`: shape, spiral, box, dip pen, pencil and pen previews
     (script 828 to 907, markup 1696 to 1780).
  5. `Guides` (script 255 to 286, markup 1558 to 1566), `Measure` (script
     1055 to 1117, markup 1567 to 1577) and `TextEditOverlay` (script 1159
     to 1219, markup around 1813).
- **Acceptance criteria:**
  - `Canvas.svelte` has fewer than 400 lines.
  - No new component has more than 600 lines including its CSS.
  - The browser suite, visual baselines and performance counters are
    unchanged.
- **Test level:** browser, visual.
- **Size:** L.
- **Depends on:** E0-09.

### E0-11 Split `Inspector.svelte` into sections

As the Studio developer, I want one inspector section per family of
elements, so that each kind's properties can later be registered with its
kind (E5).

- **Scope:** `ui/components/Inspector.svelte` (969 lines) and new
  `ui/inspector/` sections.
- **Tasks:**
  1. `TransformSection`: name, size, rotation and layer (markup 309 to 365).
  2. `TextSection`: markup 366 to 526, with the character and font logic
     (script 50 to 96 and 157 to 298).
  3. `ImageSection`: images and SVGs (527 to 606).
  4. `CodeSection`: barcodes and QR codes (607 to 686).
  5. `ShapeSection`: shapes and paths, gradients, patterns and outlines (687
     to 891, script 97 to 156).
  6. `Inspector.svelte` chooses a section with the existing `element.type`
     branches. The group case stays inline.
- **Acceptance criteria:**
  - `Inspector.svelte` has fewer than 200 lines.
  - The browser suite and visual baselines are unchanged, including focus
    keeping while typing (`keepFocus`).
- **Test level:** browser, visual.
- **Size:** M.
- **Depends on:** E0-03.

### E0-12 Split the keyboard and sidebar logic out of `LabelEditor.svelte`

As the Studio developer, I want the shortcuts and the sidebar state outside
the editor shell, so that the shell only lays out the workspace.

- **Scope:** `ui/components/LabelEditor.svelte` (script 2 to 586) and new
  `ui/shell/keyboard.ts` and `ui/shell/sidebar.svelte.ts`.
- **Tasks:**
  1. `keyboard.ts`: the `keys` handler (lines 378 to 567, about 190 lines)
     and the selection commands it calls (347 to 377). It takes the editor
     and callbacks as parameters.
  2. `sidebar.svelte.ts`: tabs, pages, back navigation and sidebar resizing
     (187 to 345).
- **Acceptance criteria:**
  - The `<script>` of `LabelEditor.svelte` has fewer than 250 lines.
  - Unit tests for `keyboard.ts` cover the hidden-editor guard and the
    form-field guard (lines 380 to 383).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E0-08.

### E0-13 Build the PWA's services in `app/create-app.ts`

As the Studio developer, I want the PWA's services built in one module, so
that `App.svelte` no longer constructs databases, sessions and registries.

- **Scope:** `apps/pwa/src/App.svelte` (script 2 to 774) and new
  `apps/pwa/src/app/create-app.ts`. Move `document-files.ts`,
  `document-session.svelte.ts`, `persistence-timer.ts` and
  `preference-persistence.svelte.ts` into `app/`.
- **Tasks:**
  1. Move into `createApp(config)`: external resource settings (line 85),
     the database (159), document session and Drive session (224 to 233),
     the asset source registry (258 to 300), preference persistence (369 to
     455) and the SDK loader. It returns `StudioServices` plus the app state
     that the routes need.
  2. `App.svelte` calls `createApp` once and `setStudioServices`.
  3. Update the unit test that imports `document-session.svelte.js` from the
     PWA.
- **Acceptance criteria:**
  - `App.svelte` creates no `EditorDatabase`, session or registry itself.
  - The browser suite passes unchanged.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E0-08.

### E0-14 Move the PWA's view switching into `app/routes.svelte.ts`

As the Studio developer, I want Home, Design, Data, Review and Assets
switching in one module, so that new pages do not grow `App.svelte`.

- **Scope:** `App.svelte`: the data and review flow (lines 94 to 158) and the
  Home and Drive launch navigation (301 to 368). New
  `apps/pwa/src/app/routes.svelte.ts`.
- **Tasks:**
  1. Move the view state and its transitions (`chooseData`, `leaveReview`,
     `returnToDesign`, `useData`, `endData`, `openHomeAssets`, `leaveHome`,
     `openRecent`) into a routes controller.
  2. Keep the URL and the saved view preference (`mb-studio:view`) behaving
     exactly as now. `playwright.config.ts` depends on it.
- **Acceptance criteria:**
  - `home.spec.ts`, the Data and Review tests and the Drive launch test pass
    unchanged.
  - Unit tests cover every route transition.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E0-13.

### E0-15 Move the integrations into `apps/pwa/src/integrations/`

As the Studio developer, I want each integration in its own folder that
registers itself with the app, so that `App.svelte` does not know about
Drive, Sheets, the local agent or cloud printing.

- **Scope:** `google-drive/` and `google-sheets/` (move), and from
  `App.svelte`: local agent connection, token and routes (lines 190 to 197
  and 646 to 692) and the cloud session (693 to 756). Also the 14 unit-test
  imports of `google-drive` and `google-sheets` modules in
  `packages/studio-editor/tests`.
- **Tasks:**
  1. Move `google-drive/` and `google-sheets/` to `integrations/` with
     `git mv`.
  2. Create `integrations/local-agent/` and `integrations/cloud-print/` from
     the `App.svelte` code above. Each exports a `register(app)` that adds
     its print route, settings dialog and recovery hooks.
  3. Switch `google-sheets/EditLabels.svelte` to `StudioServices` (E0-08).
     Keep a unit test for the deprecated props through `resolveServices`.
- **Acceptance criteria:**
  - `App.svelte` has no Drive, Sheets, agent or cloud logic beyond calling
    `register`.
  - The browser suite passes unchanged, including local service, cloud
    print and Sheets.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E0-14.

### E0-16 Move the printer SDK adapter into `engine/`

As the Studio developer, I want the adapter from the WASM SDK to
`PrinterSdk` in the package, with the WASM module passed in, so that phase 2
changes one place and the npm package does not depend on a local file path.

- **Scope:** `apps/pwa/src/sdk.ts` (538 lines), new
  `packages/studio-editor/src/engine/printer-sdk-adapter.ts`, and the six PWA
  importers of `sdk.ts` (`App.svelte` and five files in `google-sheets/`).
- **Tasks:**
  1. Move `adaptSdk`, `parseBuildInfo`, `sdkBuildLabel`, the stamp cache and
     the PNG helpers (`decodePng`, `pngResource`, `imageDocument`) into the
     package. `createPrinterSdk(wasm, options)` takes the module and an
     optional performance hook.
  2. Keep `loadPrinterSdk` in the PWA (`app/printer-sdk.ts`). It runs
     `init()` from `@makersbrain/printer-sdk/web`, passes the module in, and
     wires `window.__mbPerf` in test mode.
  3. The package gets no dependency on `@makersbrain/printer-sdk`. It types
     the module with a local interface.
- **Acceptance criteria:**
  - `packages/studio-editor/package.json` does not list
    `@makersbrain/printer-sdk`.
  - The SDK browser tests and `perf.spec.ts` pass unchanged.
- **Test level:** unit, package, browser.
- **Size:** M.
- **Depends on:** E0-02.

### E0-17 Move the data file protocol and workers into the package's `data/` layer

As the Studio developer, I want the data table limits, the normalisation,
the worker protocol and the worker code in the package, while the host app
starts the workers, so that data sources (E5) share one definition and
other hosts install only the readers they use (decision 3).

- **Scope:** `apps/pwa/src/data/table.ts` (58 lines), `file-worker.ts` (18),
  the reader in `files.ts` (84), and the five worker entries (`duckdb`,
  `excel`, `parquet`, `sqlite`, `text`).
- **Tasks:**
  1. Move `table.ts` and the `FileRequest` protocol to `src/data/`.
  2. Move the five worker modules to `src/data/workers/`. Each one exports
     its message handler and installs it when it runs as a worker. Replace
     Vite-only imports inside them (`?url`) with a WASM URL passed in the
     first message.
  3. Move `openDataFile` with injected worker factories. The PWA keeps the
     factories, written with `new Worker(new URL(...), { type: 'module' })`
     pointing at the package's worker entries, and supplies the WASM URLs
     with its `?url` imports.
  4. Add `/data/workers/duckdb`, `/excel`, `/parquet`, `/sqlite` and `/text`
     to `exports`. Declare `@duckdb/duckdb-wasm`, `sql.js`, `hyparquet` and
     `ssf` as optional `peerDependencies`, and list them in the PWA's own
     dependencies.
  5. Update `google-drive/sheets.ts` and `session.svelte.ts`, which import
     `../data/table.js` and `../data/files.js`.
- **Acceptance criteria:**
  - Importing `/data` loads none of the heavy readers. Only a worker entry
    imports one.
  - The heavy readers are optional peer dependencies of the package, not
    dependencies.
  - `npm run test:package` checks the five worker subpaths.
  - The data view browser tests pass unchanged, offline included.
- **Test level:** unit, package, browser.
- **Size:** M.
- **Depends on:** E0-03 and E0-07.

## Summary

| Size | Stories | Count |
| --- | --- | --- |
| S | E0-06 | 1 |
| M | E0-01 to E0-05, E0-07 to E0-09, E0-11 to E0-17 | 15 |
| L | E0-10 | 1 |

That is 17 stories, about 18 to 34 developer days.

## Appendix A: package file mapping

Current paths are under `packages/studio-editor/src/lib/`, except `index.ts`,
which is `src/index.ts`. Target paths are under `packages/studio-editor/src/`.
The CSS files (`core.css`, `style.css`, `themes/`) and `qrcode.d.ts` stay
where they are, because `exports` and the build refer to them. E0-09 to
E0-11 later split `Canvas.svelte` and `Inspector.svelte` further.

| Current | Layer | Target |
| --- | --- | --- |
| `index.ts` | index | `index.ts` |
| `model.ts` | model | `model/model.ts` |
| `commands.ts` | core | `core/commands.ts` |
| `history.ts` | core | `core/history.ts` |
| `clipboard.ts` | core | `core/clipboard.ts` |
| `layers.ts` | core | `core/layers.ts` |
| `insert.ts` | core | `core/insert.ts` |
| `selection-operations.ts` | core | `core/selection-operations.ts` |
| `view.ts` | core | `core/view.ts` |
| `canvas-geometry.ts` | core | `core/geometry/canvas-geometry.ts` |
| `shape-geometry.ts` | core | `core/geometry/shape-geometry.ts` |
| `path-operations.ts` | core | `core/geometry/path-operations.ts` |
| `boolean-operations.ts` | core | `core/geometry/boolean-operations.ts` |
| `snapping.ts` | core | `core/geometry/snapping.ts` |
| `zones.ts` | core | `core/geometry/zones.ts` |
| `text-runs.ts` | core | `core/text/text-runs.ts` |
| `text-outline.ts` | core | `core/text/text-outline.ts` |
| `opentype.ts` | core | `core/text/opentype.ts` |
| `encoders.ts` | core | `core/codes/encoders.ts` |
| `machine-readable.ts` | core | `core/codes/machine-readable.ts` |
| `sdk-colour.ts` | core | `core/colour.ts` |
| `template/csv.ts` | core | `core/template/csv.ts` |
| `template/derived.ts` | core | `core/template/derived.ts` |
| `template/evaluate.ts` | core | `core/template/evaluate.ts` |
| `template/layout.ts` | core | `core/template/layout.ts` |
| `template/materialize.ts` | core | `core/template/materialize.ts` |
| `template/placeholders.ts` | core | `core/template/placeholders.ts` |
| `sdk-document.ts` | engine | `engine/sdk-document.ts` |
| `editor-metadata.ts` | engine | `engine/editor-metadata.ts` |
| `thermal-svg.ts` | engine | `engine/thermal-svg.ts` |
| `thermal-qr.ts` | engine | `engine/thermal-qr.ts` |
| `text-runs-svg.ts` | engine | `engine/text-runs-svg.ts` |
| `materialization.ts` | engine | `engine/materialization.ts` |
| `print/types.ts` | engine | `engine/sdk-types.ts (+ output/print-types.ts)` |
| `print/sdk-executor.ts` | engine | `engine/sdk-executor.ts` |
| `persistence/database.ts` | persistence | `persistence/database.ts` |
| `files.ts` | formats | `formats/files.ts` |
| `imports.ts` | formats | `formats/imports.ts` |
| `browser-files.ts` | formats | `formats/browser-files.ts` |
| `svg-export.ts` | formats | `formats/svg-export.ts` |
| `continuous-media.ts` | output | `output/continuous-media.ts` |
| `output-preparation.ts` | output | `output/output-preparation.ts` |
| `jobs.ts` | output | `output/jobs.ts` |
| `print/batch-documents.ts` | output | `output/print/batch-documents.ts` |
| `print/batch-pdf.ts` | output | `output/print/batch-pdf.ts` |
| `print/batch.ts` | output | `output/print/batch.ts` |
| `print/browser-transports.ts` | output | `output/transports/browser-transports.ts` |
| `print/cloud.ts` | output | `output/print/cloud.ts` |
| `print/current-label.ts` | output | `output/print/current-label.ts` |
| `print/direct.ts` | output | `output/print/direct.ts` |
| `print/local-api.ts` | output | `output/print/local-api.ts` |
| `print/print-lock.ts` | output | `output/print/print-lock.ts` |
| `print/quantities.ts` | output | `output/print/quantities.ts` |
| `print/stock.ts` | output | `output/print/stock.ts` |
| `cloud-print/client.ts` | output | `output/cloud-print/client.ts` |
| `cloud-print/schema.ts` | output | `output/cloud-print/schema.ts` |
| `sheets/catalogue.ts` | output | `output/sheets/catalogue.ts` |
| `sheets/job.ts` | output | `output/sheets/job.ts` |
| `sheets/normalize.ts` | output | `output/sheets/normalize.ts` |
| `sheets/types.ts` | output | `output/sheets/types.ts` |
| `laposte/workflow.ts` | output | `output/laposte/workflow.ts` |
| `asset-catalog/client.ts` | sources | `sources/asset-catalog/client.ts` |
| `asset-catalog/schema.ts` | sources | `sources/asset-catalog/schema.ts` |
| `asset-sources/browser.ts` | sources | `sources/browser.ts` |
| `asset-sources/external.ts` | sources | `sources/external.ts` |
| `asset-sources/memory-source.ts` | sources | `sources/memory-source.ts` |
| `asset-sources/registry.ts` | sources | `sources/registry.ts` |
| `asset-sources/types.ts` | sources | `sources/types.ts` |
| `external-resources/asset-catalog-provider.ts` | sources | `sources/external-resources/asset-catalog-provider.ts` |
| `external-resources/manager.ts` | sources | `sources/external-resources/manager.ts` |
| `external-resources/settings.ts` | sources | `sources/external-resources/settings.ts` |
| `external-resources/types.ts` | sources | `sources/external-resources/types.ts` |
| `asset-chooser.ts` | sources | `sources/asset-chooser.ts` |
| `catalogue.ts` | sources | `sources/catalogue.ts` |
| `asset-insert.ts` | sources | `sources/asset-insert.ts` |
| `asset-placement.ts` | sources | `sources/asset-placement.ts` |
| `bundled-fonts.ts` | sources | `sources/fonts/bundled-fonts.ts` |
| `fonts.ts` | sources | `sources/fonts/fonts.ts` |
| `data/mapping.ts` | data | `data/mapping.ts` |
| `data/query.ts` | data | `data/query.ts` |
| `data/source.ts` | data | `data/source.ts` |
| `store.svelte.ts` | ui | `ui/store.svelte.ts` |
| `canvas-interaction.svelte.ts` | ui | `ui/canvas/interaction.svelte.ts` |
| `asset-drag.svelte.ts` | ui | `ui/assets/asset-drag.svelte.ts` |
| `asset-library.svelte.ts` | ui | `ui/assets/asset-library.svelte.ts` |
| `asset-query.svelte.ts` | ui | `ui/assets/asset-query.svelte.ts` |
| `gestures.ts` | ui | `ui/canvas/gestures.ts` |
| `shortcuts.ts` | ui | `ui/shortcuts.ts` |
| `data/DataGrid.svelte` | ui | `ui/data/DataGrid.svelte` |
| `data/DataMapping.svelte` | ui | `ui/data/DataMapping.svelte` |
| `data/DataView.svelte` | ui | `ui/data/DataView.svelte` |
| `components/AssetChooser.svelte` | ui | `ui/components/AssetChooser.svelte` |
| `components/AssetImport.svelte` | ui | `ui/components/AssetImport.svelte` |
| `components/AssetPanel.svelte` | ui | `ui/components/AssetPanel.svelte` |
| `components/BatchPanel.svelte` | ui | `ui/components/BatchPanel.svelte` |
| `components/Canvas.svelte` | ui | `ui/components/Canvas.svelte` |
| `components/CloudPrintPanel.svelte` | ui | `ui/components/CloudPrintPanel.svelte` |
| `components/DataPanel.svelte` | ui | `ui/components/DataPanel.svelte` |
| `components/DataSheet.svelte` | ui | `ui/components/DataSheet.svelte` |
| `components/DirectPrintPanel.svelte` | ui | `ui/components/DirectPrintPanel.svelte` |
| `components/DocumentTitle.svelte` | ui | `ui/components/DocumentTitle.svelte` |
| `components/EditorMenus.svelte` | ui | `ui/components/EditorMenus.svelte` |
| `components/ExternalResourceConnectionsPanel.svelte` | ui | `ui/components/ExternalResourceConnectionsPanel.svelte` |
| `components/GuidesPanel.svelte` | ui | `ui/components/GuidesPanel.svelte` |
| `components/HistoryButtons.svelte` | ui | `ui/components/HistoryButtons.svelte` |
| `components/Icon.svelte` | ui | `ui/components/Icon.svelte` |
| `components/Inspector.svelte` | ui | `ui/components/Inspector.svelte` |
| `components/JobRecoveryPanel.svelte` | ui | `ui/components/JobRecoveryPanel.svelte` |
| `components/LabelEditor.svelte` | ui | `ui/components/LabelEditor.svelte` |
| `components/LaPostePanel.svelte` | ui | `ui/components/LaPostePanel.svelte` |
| `components/Layers.svelte` | ui | `ui/components/Layers.svelte` |
| `components/LibraryPanel.svelte` | ui | `ui/components/LibraryPanel.svelte` |
| `components/LocalServicePanel.svelte` | ui | `ui/components/LocalServicePanel.svelte` |
| `components/MediaPanel.svelte` | ui | `ui/components/MediaPanel.svelte` |
| `components/Menu.svelte` | ui | `ui/components/Menu.svelte` |
| `components/Modal.svelte` | ui | `ui/components/Modal.svelte` |
| `components/Panel.svelte` | ui | `ui/components/Panel.svelte` |
| `components/QuantityReview.svelte` | ui | `ui/components/QuantityReview.svelte` |
| `components/RemoteAssetPreview.svelte` | ui | `ui/components/RemoteAssetPreview.svelte` |
| `components/RichTextEditor.svelte` | ui | `ui/components/RichTextEditor.svelte` |
| `components/SelectionBar.svelte` | ui | `ui/components/SelectionBar.svelte` |
| `components/SheetPanel.svelte` | ui | `ui/components/SheetPanel.svelte` |
| `components/ShortcutsPanel.svelte` | ui | `ui/components/ShortcutsPanel.svelte` |
| `components/StatusBar.svelte` | ui | `ui/components/StatusBar.svelte` |
| `components/TemplateSyntaxPanel.svelte` | ui | `ui/components/TemplateSyntaxPanel.svelte` |
| `components/ThermalPreview.svelte` | ui | `ui/components/ThermalPreview.svelte` |
| `components/ToolRail.svelte` | ui | `ui/components/ToolRail.svelte` |
| `components/ToolSettings.svelte` | ui | `ui/components/ToolSettings.svelte` |
| `components/ZoomControl.svelte` | ui | `ui/components/ZoomControl.svelte` |

## Appendix B: PWA moves

Paths are under `apps/pwa/src/`.

| Current | Target | Story |
| --- | --- | --- |
| `App.svelte` script, lines 85, 159 to 239, 240 to 300, 369 to 455 (services: resource settings, database, sessions, asset registry, preferences) | `app/create-app.ts` | E0-13 |
| `App.svelte` script, lines 94 to 158 and 301 to 368 (data, review, Home and Drive launch navigation) | `app/routes.svelte.ts` | E0-14 |
| `App.svelte` script, lines 190 to 197 and 646 to 692 (local agent connection, token, routes) | `integrations/local-agent/` | E0-15 |
| `App.svelte` script, lines 693 to 756 (cloud session, cloud printer, job retry) | `integrations/cloud-print/` | E0-15 |
| `App.svelte` script, lines 456 to 645 (open, save, export, preview, print) | stays in `App.svelte` for E0. It moves into `output/` services in E6a. | none |
| `document-files.ts`, `document-session.svelte.ts`, `persistence-timer.ts`, `preference-persistence.svelte.ts` | `app/` | E0-13 |
| `google-drive/` | `integrations/google-drive/` | E0-15 |
| `google-sheets/` | `integrations/google-sheets/` | E0-15 |
| `sdk.ts` (adapter, PNG helpers) | package `src/engine/printer-sdk-adapter.ts` | E0-16 |
| `sdk.ts` (`loadPrinterSdk`, `init()`, test performance hook) | `app/printer-sdk.ts` | E0-16 |
| `data/table.ts`, `data/file-worker.ts`, `data/files.ts` | package `src/data/` | E0-17 |
| `data/*.worker.ts` (duckdb, excel, parquet, sqlite, text) | package `src/data/workers/`; the PWA starts them (decision 3) | E0-17 |
| `home/`, `review/`, `storage/`, `locale.ts`, `main.ts`, `theme.css`, `testing/` | stay | none |

## Appendix C: layer violations

The check resolves every import in the 129 package files (646 imports in
all) and compares the layers at both ends, using Appendix A. Paths are under
`packages/studio-editor/src/lib/` at `8969064`, re-checked at `f72387c`.

### C.1 Under the rules used here: 14 imports in 9 files

| Import | Direction | Imported file | Fixed by |
| --- | --- | --- | --- |
| `asset-insert.ts:8` | sources to ui | `store.svelte.ts` | E0-04 |
| `asset-placement.ts:7` | sources to ui | `store.svelte.ts` | E0-04 |
| `asset-placement.ts:10` | sources to ui | `asset-library.svelte.ts` | E0-04 |
| `asset-sources/browser.ts:9` | sources to ui | `asset-library.svelte.ts` | E0-04 |
| `bundled-fonts.ts:6` | sources to ui | `store.svelte.ts` | E0-04 |
| `files.ts:5` | formats to output | `continuous-media.ts` | E0-05 |
| `fonts.ts:6` | sources to ui | `store.svelte.ts` | E0-04 |
| `insert.ts:4` | core to ui | `store.svelte.ts` | E0-04 |
| `persistence/database.ts:3` | persistence to output | `sheets/types.ts` | E0-05 |
| `persistence/database.ts:4` | persistence to engine | `print/types.ts` | E0-05 |
| `persistence/database.ts:5` | persistence to engine | `editor-metadata.ts` | E0-05 |
| `print/types.ts:3` | engine to output | `continuous-media.ts` | E0-05 |
| `selection-operations.ts:13` | core to ui | `store.svelte.ts` | E0-04 |
| `template/layout.ts:2` | core to engine | `editor-metadata.ts` | E0-05 |

By kind:

- 6 imports of `EditorStore` from `core` and `sources` (E0-04, `EditorPort`).
- 2 type imports of the runes-based asset library (E0-04, `AssetLibrary`).
- 2 imports of the continuous media module from `formats` and `engine`
  (E0-05, tasks 1 and 2).
- 3 imports in `persistence/database.ts` (E0-05, tasks 3 and 4).
- 1 import of `editor-metadata.ts` from `template/layout.ts` (E0-05, task 5).

### C.2 Only under the strict table in plan 3.4: 16 more imports

Refinements 1 and 2 allow these.

| Import | Direction | Imported file |
| --- | --- | --- |
| `asset-placement.ts:3` | sources to formats | `imports.ts` |
| `asset-sources/browser.ts:5` | sources to formats | `files.ts` |
| `asset-sources/browser.ts:6` | sources to formats | `imports.ts` |
| `asset-sources/external.ts:2` | sources to formats | `imports.ts` |
| `bundled-fonts.ts:4` | sources to formats | `imports.ts` |
| `fonts.ts:4` | sources to formats | `imports.ts` |
| `print/current-label.ts:2` | output to formats | `imports.ts` |
| `editor-metadata.ts:19` | engine to core | `template/derived.ts` |
| `sdk-document.ts:15` | engine to core | `template/derived.ts` |
| `sdk-document.ts:29` | engine to core | `sdk-colour.ts` |
| `sdk-document.ts:30` | engine to core | `text-runs.ts` |
| `text-runs-svg.ts:9` | engine to core | `opentype.ts` |
| `thermal-qr.ts:2` | engine to core | `encoders.ts` |
| `thermal-qr.ts:5` | engine to core | `sdk-colour.ts` |
| `thermal-svg.ts:3` | engine to core | `shape-geometry.ts` |
| `thermal-svg.ts:4` | engine to core | `canvas-geometry.ts` |

- 9 are `engine` importing `core`, all in the v5 translation code that
  phase 3 deletes.
- 7 are `sources` or `output` importing `formats`, to decode or hash files.

## Appendix D: component responsibilities

### `Canvas.svelte`: 2,546 lines

Script 2 to 1275, markup 1276 to 1826, style 1827 to 2546.

| Lines | Responsibility | Target (story) |
| --- | --- | --- |
| script 54 to 100 | props, preview state, interaction controller, armed tool | `Canvas.svelte`, thin (E0-10) |
| script 101 to 255 | select, drag, marquee, resize, line ends, rotate, gestures | `overlays/SelectionOverlay` (E0-10) |
| script 255 to 286 | dragging guides out of the rulers | `overlays/Guides` (E0-10) |
| script 286 to 301 | asset drag and drop | `Viewport` (E0-09) |
| script 301 to 399 | keyboard, wheel zoom, viewport size and fit | `Viewport` (E0-09) |
| script 399 to 486 | element style, paint, clip and path data | `element-style.ts` (E0-10) |
| script 487 to 827 | path point editing, handles, box handles, point marquee | `overlays/NodeEditor` (E0-10) |
| script 828 to 907 | drawing previews | `overlays/DrawPreview` (E0-10) |
| script 908 to 1054 | display document, resource URLs, record merge, text fitting, font registration | `ElementLayer`, `text-fit.ts` (E0-10) |
| script 1055 to 1117 | selection bounds, Measure overlay | `overlays/Measure` (E0-10) |
| script 1118 to 1146, 1226 to 1275 | thermal preview scheduling and preparation | `ProofPreview` (E0-09) |
| script 1147 to 1158, 1220 to 1225 | page geometry, ruler origin and ticks | `PageView`, `Viewport` (E0-09) |
| script 1159 to 1219 | inline text editing | `overlays/TextEditOverlay` (E0-10) |
| markup 1278 to 1332 | viewport and rulers | `Viewport` (E0-09) |
| markup 1333 to 1383 | page, safe area, continuous margins, cut line | `PageView` (E0-09) |
| markup 1384 to 1517 | elements, text on a path | `ElementLayer` (E0-10) |
| markup 1518 to 1577 | selection, guides, measurements | overlays (E0-10) |
| markup 1578 to 1823 | path point editor, marquee, drawing previews, text editor | overlays (E0-10) |
| style 1827 to 2546 | 720 lines of CSS | moves with each piece |

### `LabelEditor.svelte`: 1,147 lines

Script 2 to 586, markup 587 to 790, style 791 to 1147.

| Lines | Responsibility | Target (story) |
| --- | --- | --- |
| 49 to 123 | 26 props: 10 for layout and 16 for services and the host (3 deprecated) | `StudioServices` (E0-08) |
| 125 to 138 | responsive layout | stays |
| 139 to 186 | asset insertion and fallback sources (creates `EditorDatabase`) | `createDefaultServices` (E0-08) |
| 187 to 345 | dialogs, tabs, sidebar pages and resizing | `ui/shell/sidebar.svelte.ts` (E0-12) |
| 347 to 567 | selection commands and keyboard shortcuts | `ui/shell/keyboard.ts` (E0-12) |
| 568 to 586 | deprecated personal asset context | stays until the v6 major |

### `Inspector.svelte`: 969 lines

Script 2 to 306, markup 307 to 914, style 915 to 969.

| Lines | Responsibility | Target (E0-11) |
| --- | --- | --- |
| markup 309 to 365 | name, size, rotation, layer | `TransformSection` |
| markup 366 to 526, script 50 to 96 and 157 to 298 | text, character settings, fonts | `TextSection` |
| markup 527 to 606 | images and SVGs | `ImageSection` |
| markup 607 to 686 | barcodes and QR codes | `CodeSection` |
| markup 687 to 891, script 97 to 156 | shapes, paths, gradients, patterns, outlines | `ShapeSection` |
| markup 892 | groups | stays inline |

### `apps/pwa/src/App.svelte`: 1,474 lines

Script 2 to 774, markup 775 to 1289 (Home, the editor, Review and 9
dialogs), style 1290 to 1474. Appendix B gives the script groups and their
targets.

## Decisions

Settled with the product owner on 2026-12-20.

1. **Layer rules.** Plan section 3.4 adopts the refined rules used here:
   `engine` and `persistence` may import `core`, and `formats` sits below
   `sources`, `output` and `data`.
2. **Runes stay in `ui`.** Only `ui` may import Svelte or a `.svelte.ts`
   module. `asset-library.svelte.ts` and `asset-query.svelte.ts` move to
   `ui/`, and the lower layers use the `AssetLibrary` interface (E0-04).
3. **Data workers.** The worker code moves into the package under
   `src/data/workers/`. The host app starts the workers, and the heavy
   readers are optional peer dependencies (E0-17).
4. **Persistence entry point.** The package publishes
   `@makersbrain/studio-editor/persistence`, and `app/create-app.ts` builds
   the database and autosaver from it (E0-07, E0-13).
5. **Layer name.** The layer that plan section 3.4 called `assets` is named
   `sources`, with the entry point `/sources`. The package-root `assets/`
   folder of shipped files keeps its name.
6. **`view.ts` in `core`.** It holds pure viewport arithmetic.
