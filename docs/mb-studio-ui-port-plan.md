<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Studio UI port plan

**20 December 2026 · Draft for review.** Port the reviewed Single Inspector
prototype into the production editor. The [redesign handoff](mb-studio-redesign-handoff.md)
holds the design rules, the visual baseline and the decisions. The
[prototype](../integrations/asset-catalog/single-inspector.html) shows the
intended behavior. Port the screens, not the prototype code: it is one
string-built file with simulated printing, storage and sources.

Nobody uses the editor yet, so each stage replaces the old screen
directly. Keep no feature flag and no second UI.

## Ground rules

- Keep `packages/studio-editor` reusable. Studio Home, Drive and Sheets
  stay in `apps/pwa`. The package exports the workspace pieces and takes
  sources and commands as props, as it does today.
- Reuse existing state and logic: the [store](../packages/studio-editor/src/ui/store.svelte.ts),
  [commands](../packages/studio-editor/src/core/commands.ts),
  [history](../packages/studio-editor/src/core/history.ts),
  [asset library](../packages/studio-editor/src/ui/assets/asset-library.svelte.ts)
  and the [provider contract](../packages/studio-editor/src/sources/external-resources/types.ts).
  A stage changes layout and flow. It changes the document model only when
  the stage says so.
- Move the `.mbx` variables into the structural and theme styles once, in
  stage 1. Later stages use those tokens only.
- Every stage keeps the Sheets path working: **Sheets → Review → Edit labels**
  preserves the template and the chosen rows.
- Roadmap step 1, local and Drive logos in one Assets panel, belongs to
  another contributor. Stage 4 builds on it. Agree the provider changes
  with them before stage 4 starts.

## Stages

Each stage is one or more commits that leave `main` releasable.

| Stage | Production pieces | Result |
| --- | --- | --- |
| 1. Workspace shell | `LabelEditor`, `ToolRail`, `Inspector`, `Layers`, `SelectionBar`, `StatusBar`, `EditorMenus`, `DocumentTitle`, `ZoomControl` | Short document bar, narrow rail, one inspector shared by Properties and Layers, the 700 px narrow layout. No new features. |
| 2. Studio Home | `App.svelte` new-file dialog, drafts, Drive recent files | Home replaces New label. Blank design, Label, Template and Start from data. Label stock, printer and thermal fields move into the Label flow. |
| 3. Design, Data, Review | `DataPanel`, `DataSheet`, `BatchPanel`, `QuantityReview`, Sheets `Review`, `EditLabels` | Workspace switch in the document bar. Data becomes a full view and Records the Design panel. Checked rows survive every switch. |
| 4. Assets chooser | `AssetPanel`, `LibraryPanel`, `DriveAssets`, `DriveBrowser`, `TemplatePicker` | One chooser for graphics, fonts and templates across This browser, My Drive, MakersBrain library and External sources. Keys are `source:account:itemId`. |
| 5. Output | `ThermalPreview`, `DirectPrintPanel`, `CloudPrintPanel`, `SheetPanel`, `MediaPanel`, `JobRecoveryPanel`, export code | Review owns preview, print and export. Size settings own bleed. Blank designs export instead of printing. |
| 6. Precision tools | `GuidesPanel`, `ToolSettings`, `Canvas`, `ShortcutsPanel` | Rulers, guides, measurement and distribution as in the prototype, where production lacks them. |

Stage 1 comes first because every later screen sits inside it. Stages 2
and 3 can then go in either order. Stage 4 waits for roadmap step 1.

## Progress

- 20 December 2026, stage 1, first part. One inspector replaces the side
  tabs and the wide-screen pinned column. Properties and Layers are its
  tabs. The rail opens Assets, Records and Printer in their place, with
  **Back**. Next in stage 1: the `.mbx` tokens and the shorter document bar.
  The visual baselines need regenerating with `npm run test:visual:update`.
- Stage 1 is done. Colours stay on the MakersBrain UI tokens, which already
  match the prototype's copper and warm neutrals within a shade. The shorter
  document bar moves to stage 3, where the bar gains the workspace switch.
- Stage 2 is done. Studio Home in `apps/pwa/src/home/` is the landing page
  and replaces the New dialog. Browser tests start in the editor through a
  saved view preference in `playwright.config.ts`; `home.spec.ts` covers Home.
- Stage 3 is done. The document bar has the Design, Data and Review switch.
  Data opens the existing data view, which keeps its rows while hidden and
  returns with **Back to Design**. Review opens the batch review until
  stage 5 turns it into a page. The rendering toggle moved into the status
  bar. From 64rem to 90rem the bar keeps one row by hiding the
  product name and narrowing the printer selects.
- Stage 4 is done. `AssetChooser` is built on the asset source contract
  (`asset-sources/types.ts`) with Graphics, Fonts and Templates, source
  filters, skipped and failing sources (with Retry), paging, keyboard,
  favourites, drag onto the label and 44 px targets. `App.svelte` builds the
  registry from the step 1 adapters: This browser, My Drive, the MakersBrain
  library and external sources. Stand-in sources still load in test mode with
  `mb-studio:test-asset-sources`. The Design rail's Assets page shows only the
  chooser, with **Import files** under it; without a host registry the editor
  offers This browser and `resourceProvider`. The Fonts tab searches the full
  font catalog in place. **Storage and sync** (from the chooser, Home and the
  File menu) holds the catalog server URL and token, the external
  connections and the My Drive library setup. `AssetPanel` and its
  `personalAssets` and `personalPanel` props are deprecated and no longer
  used; they stay exported until the next major release. `DriveAssets` and
  `DriveBrowser` moved into Storage and sync, because the chooser does not
  cover Drive library setup, uploads, links and **Open label**.
  `LibraryPanel` stays as the template manager.
- Stage 5 is done. `apps/pwa/src/review/ReviewView.svelte` replaces the
  Batch printing, Label sheet and La Poste dialogs with one Review page and
  adds an Export tab. The Print menu opens the matching tab. Review opens on
  Print labels for every design until the Review proposal in the handoff is
  decided. Printer choice and calibration stay in the document bar and the
  Printer page.
- Stage 6 is done for the tools production lacked. Production already had
  rulers, typed guides (the Guides dialog), snapping, align to selection or
  label and distribute. Added: dragging a guide out of a ruler, Shift+R, and a
  Measure overlay (M) with the gaps from the selection's outer bounds to the
  trim edges. Measuring between two layers and a reference object for align
  and distribute stay in the prototype for a later pass.

## Before each stage

1. List the prototype routes the stage covers, from the
   [handoff table](mb-studio-redesign-handoff.md#what-exists-today).
2. Check each behavior against production. Mark it as already present,
   layout only, or new logic. Port new logic only when the stage needs it.
3. Note the production tests that cover the screen. Update them in the
   same commit as the UI.

## Checks

- Unit tests with Vitest and the browser tests in `tests/browser/`.
  Update selectors with the UI. Add a browser test for each new flow.
- The layout checks from the handoff: 390, 736, 1024 and 1440 px, both
  themes, keyboard only, and coarse pointers with 44 px targets.
- Each stage on staging at `studio.staging.makersbrain.net` before the
  next starts. Physical printing and a live Drive account are checked by
  hand.

## Open before starting

- Confirm the three proposals in the handoff's **Still open** list. They
  change stages 3, 4 and 5.
- Decide whether the port happens before or after the repository rename
  to `mb-studio`. The rename only moves paths, so either order works.
