<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E6a stories: outputs, system print and imposition

Epic E6a is phase 6 of the [universal editor plan](../universal-editor-plan.md),
in release 1.0. It gives the editor its output layer: one `PrintTarget`
interface for every way out of a design, output bindings kept on the device,
printing through the browser's print dialog with the vector PDF, and general
imposition, which places a page n-up on sheets of any paper with crop and
registration marks. Review's print tab lists the design's outputs, and an
Output panel lets the maker add, edit and choose them (designs U4 and U5).
These are the last pieces of workflows A and B (decision D1): a card, flyer or
leaflet printed on an office or home printer, and price tags from inventory
data, n-up on A4 with crop marks. Today's thermal labels, label sheets and data
batches keep working.

E6a is a user-facing epic. Stories that change what makers see are written for
the maker (decision D2): a maker or small workshop using Studio standalone,
without a MakersBrain login. Stories that only rearrange code are written for
the developer who does the work and serve "labels unchanged". Each story names
the workflow it serves (A, B or "labels unchanged"). Stories are in English
(decision D7); each user-facing story gives its English copy, and French copy
is added in one batch before the release, not in these stories. Most of the
copy comes from the accepted prototype
(`integrations/asset-catalog/single-inspector.html`, U4 and U5).

Every claim about the code was checked on 2026-12-26 against mb-studio at
`68cbc74` (`origin/main`), mb-studio-sdk at `16d268b` and mb-printer-sdk at
`d7d1a3b` (the commits mb-studio pins in `.github/studio-sdk-ref` and
`.github/printer-sdk-ref`, tagged `v0.1.0` and `v0.2.0`), and mb-ui at
`aec8d62`, which no story changes, and one line of mb-printer-cli at `c36e0f2`
(its `main`). The prototype was read at the same mb-studio commit. Where the
plan, the SDK documents or the prototype disagree with the code, the stories
follow the code and Appendix D records the difference.

E6a comes after E3, E4 and E5 (plan 8). Their stories are being written at
the same time as these, so each dependency below names what that epic
delivers, not a story number; Appendix C lists them.

## Settled before these stories

- **U4 and U5 are decided.** The product owner accepted the prototype and the
  recommended answers to its 14 questions on 2026-12-21
  ([handoff](../mb-studio-redesign-handoff.md#u1-to-u6-review-status)). For
  E6a: every black and white output shows dithering and a threshold (group 2,
  decision 1); changing an option in the export dialog does not change the
  output (group 2, decision 2); Review's **Export** opens the same export
  dialog (group 2, decision 3); cutter outputs are hidden everywhere in 1.0
  and kept when a file has one (group 2, decision 4); the proof is its own
  read-only view (group 2, decision 5). A new Card and Poster start with
  3 mm bleed and crop marks as "Print shop PDF" (group 1, decision 1); a new
  label sheet gets a `label-sheet` output, and E7's Label sizes leave the
  printer to Review (group 1, decision 2); an output set to spots
  **process** prints ink spots in their fallback colour and leaves out the
  special roles (group 1, decision 8, now the schema's `colour.spots`
  description, `studio-v6.schema.json:800`).
- **The profile contract exists.** `outputProfile` in mb-studio-sdk's
  `schema/studio-v6.schema.json:783-863`, with `defaultOutput` at `:36`
  ("Profile used when the user prints or exports without choosing. Absent:
  the first profile."). Its kinds are `thermal`, `label-sheet`, `page-print`,
  `pdf`, `image` and `cut`; `marks` holds `crop`, `bleed` and `registration`
  (`none`, `generic`, `silhouette`); `imposition` holds a `sheet` (a `preset`
  id, a `grid` or an `explicit` list of slots, `:740-768`), `firstSlot` and
  `fillOrder`. Only three conditions bind kinds (`:858-862`): `thermal`
  needs `dpi` and `mono`, `label-sheet` needs `imposition`, `image` needs
  `dpi`. Rule 11 (`schema/studio-v6.md:257-261`) caps a grid at 1,000 slots.
  The generated TypeScript is `packages/studio-editor/src/model/generated.ts:547-629`.
- **The SDK hands E6a four checks.** mb-studio-sdk's
  `schema/studio-output-profile.md` says that the v6 job glue comes "with the
  scene and backends (plan phase 4) and the outputs (E6a)" (`:39-41`), that
  "the job's route must suit the kind (E6a)" (`:63`), that "a label sheet
  prints exactly one page (U4) is the editor's to keep (E6a, E7)" (`:64`),
  and that the sheet preset catalogue and its checker "are for E6a and E7 to
  decide" (`:76`).
- **The binding contract exists as types.**
  `packages/studio-editor/src/output/output-binding.ts:49-65` defines
  `OutputRoute`, which already lists `browser-print` and `download`, and
  `OutputBinding { documentId, profileId, route, printerId? }`. Its header
  says "Nothing stores or reads a binding before E6a, and no entry point
  exports these types until then" (`:3-5`); only
  `tests/output-binding.test.ts` imports it.
- **The engine contract has the calls E6a needs.** `engine/engine.ts:283-297`:
  `ExportRequest` has `format`, `profile`, `pages`, `records`, `copies`,
  `dpi` and `firstSlot` ("overriding the profile's `firstSlot`");
  `SheetPlanRequest` (`:316-322`) takes the profile's `imposition`;
  `EngineCall` (`:375-378`) carries a signal and a progress callback.
  `PrinterPage` has a `pdf` kind (`:491-498`), but the printer module plans
  only mono pages ("only a mono page can be planned",
  mb-printer-sdk `crates/mb-printer-wasm/src/wasm/bindings.rs:596-597`) and
  no printer path accepts a PDF. System print therefore never goes through
  `PrinterClient`; it is a browser target.
- **The PDF backend is chosen.** Spike S4: krilla 0.8.2 with an overprint
  patch, PDF/A-3b with the Studio package attached. Its PDFs were checked in
  poppler, MuPDF, Ghostscript and PDFium, "not opened in Acrobat, pdf.js
  (Firefox) or Preview (Safari), which X1 lists" (S4, limits). E6a-01 opens
  them there.
- **Today's sheets are raster, and printing is a new tab.** The sheet PDF is
  a 300 DPI bilevel image per page (`sheet::pdf`, mb-studio-sdk
  `crates/mb-studio-render/src/v5/sheet.rs:405-436`; `export.rs:59`, "Minimal
  deterministic PDF 1.4 containing one bilevel image page"), on A4 or Letter
  only (`output/sheets/normalize.ts:5-8`), from three generic presets
  (`packages/studio-editor/assets/sheet-layouts.json`), with no marks. Only
  the legacy raster path draws cut ticks (`sheet.rs:78`, `:522-599`,
  `:648-686`), and only mb-printer-cli's sheet command calls it
  (`src/raster.rs:267` at `c36e0f2`). **Open print PDF**
  opens the PDF in a new tab, and the maker prints from the viewer
  (`formats/browser-files.ts:56-83`, `ui/components/SheetPanel.svelte:194-214`).
  No code calls `window.print()`.
- **Where E6b starts.** E6b (release 1.1) takes ZPL and TSPL (S8), the
  agent's raw TCP and IPP printing and its security model (S9),
  print-and-cut, cut files, `CutContour` and the cutters' registration marks
  (S10), the cloud job v2 with rendered pages (C2), the hardware matrix cells
  (C5), and the `PageLanguage` trait with `language/` in mb-printer-core.
  E6a adds no page language, no route through the agent or the cloud for a
  non-thermal output, no cutter output, and no `silhouette` marks.
- **What E6a takes from the epics before it** (Appendix C has the list).
  E3 gives the editor on the v6 types with `outputs`, `defaultOutput` and
  a document id, the v6 `planSheet` (E2 decision 12) and the v6 to v5 print
  projection (E1 decision 7). E4 gives the scene, `renderPage` and the
  vector PDF backend behind `Engine.export`. E5 gives the format registry
  and its `pdf` adapter, which takes over today's PDF exports, the sheet
  PDF among them (plan 5.2, `:826`). E7 builds the export dialog, the
  proof, Home's **New** with its default outputs, the meta bar's output and
  the page panel sections that follow the output (question 1 draws the
  line).
- **Way of working** (plan 10.7): one agent implements each story and another
  reviews it. SDK changes merge first; mb-studio then pins with
  `npm run sdk:pin -- studio` or `-- printer`, which refuses a commit that is
  not on the SDK's `main`.

## Shared acceptance criteria

These apply to every E6a story, in addition to its own criteria:

1. Labels unchanged. Thermal printing through Web Bluetooth, WebUSB, Web
   Serial, the local agent and the cloud gives the same plan bytes as the
   E2-02 records (after E4's one re-baseline of outline-font text, plan 3.2),
   and `print.test.ts`, `print-through-pages.test.ts` and the print browser
   specs pass. La Poste printing and the Google Sheets pages are unchanged.
2. CI of every repository the story touches passes as it runs today.
   mb-studio: `npm test`, `npm run check`, lint with the warning cap not
   raised (`--max-warnings 85`), `npm run format:check`,
   `npm run test:package`, `npm run check:workflows`, the browser suite, the
   `engines` job and the visual baselines. mb-studio-sdk: its required checks
   `rust-and-packages` and `npm-wasm-runtime`. mb-printer-sdk: `ci.yml`.
3. X1: each story's browser spec runs in Chromium. The system print and
   label sheet specs also run in the `engines` job in Firefox and WebKit,
   which runs only `engine-worker.spec.ts` today (the Firefox and WebKit
   projects' `testMatch`, `playwright.config.ts:45`, and locally
   `scripts/engines-test.sh:18`).
4. X4: every action works from the keyboard with visible focus, touch targets
   are at least 44 px with a coarse pointer, and screen readers name every
   output, target, slot and page. A dialog takes focus when it opens and
   returns it to the control that opened it (U5).
5. D4: no story puts a route, device, printer id, account or token in the
   document. A test saves the design, as `.mbs` and `.mbs.json`, after
   printing through each route it adds and finds none of them.
6. Release 1.1 outputs stay hidden: a `cut` output is never listed or
   offered, and a file that has one keeps it on save (group 2, decision 4).
7. Browser printing never reports that something printed. Its status is
   "Print dialog opened" or "PDF opened", because the browser gives no spool
   status (`docs/classic-printer-label-sheets-plan.md:730-752`).
8. The English copy is as written in the story, or as the review changes it.
9. The user guide is updated for what the story changes, and the plan gets
   one dated handoff line (plan 10.7).
10. Every new dependency has its licence recorded (`npm run check:licenses`,
    `scripts/generate_dependency_inventory.py` in an SDK). Tools run in the
    dev shells, and compiling cargo commands run as `cargo reapi -- <args>`.
11. A story that changes two repositories has one issue in each, linked
    (plan 10.7); the SDK change merges first.

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | `cargo test` in an SDK, Vitest in `packages/studio-editor/tests` |
| contract | fixtures both sides run: the engine error fixture, and imposed PDFs checked with `qpdf --check`, `pdfinfo -box` and renders |
| browser | the Playwright suite and visual baselines, in Chromium |
| engines | the same spec in Firefox and WebKit, in CI's `engines` job |
| perf | a timing at 4x CPU throttling, the median of at least 5 runs, recorded in the PR, never a required browser test (as in E2) |
| release | `npm run test:pwa-release`: a production build under a sub-path with the service worker |
| package | `npm run test:package` against the packed editor tarball |
| manual | a check on a device or browser that CI does not have, or an owner step |
| paper | a print on an office printer, measured as `docs/label-sheet-qualification.md` asks |

## Where each contract lives

| Contract | Home | Stories |
| --- | --- | --- |
| `OutputProfile` | the v6 schema in mb-studio-sdk; unchanged except one description (question 9) | E6a-04 |
| Who checks each profile field | mb-studio-sdk `schema/studio-output-profile.md` | E6a-03, E6a-04, E6a-05 |
| Sheet preset catalogue | today `packages/studio-editor/assets/sheet-layouts.json`; after E6a one file in mb-studio-sdk, shipped in `@makersbrain/studio-sdk` | E6a-03 |
| Imposition and marks | new `impose` module of `mb-studio-render` (plan 3.2), behind `Engine.export` and `Engine.planSheet`; `docs/engine-api.md` rows | E6a-04, E6a-05 |
| Media preset ids | mb-printer-sdk `crates/mb-printer-core/data/phomemo-media.json`, written by `scripts/import_phomemo_paper.py` | E6a-02 |
| `PrintTarget`, `OutputService` | new `packages/studio-editor/src/output/targets/` and `output/service.ts`, exported from `/output` | E6a-06 |
| `OutputBinding` | `output/output-binding.ts`, stored in the preferences, exported from `/output` | E6a-07 |

## Routes by output kind

What each kind may print through in 1.0, which `prepare` checks
(`studio-output-profile.md:63`), and where it starts when a design has no
binding on the device. The route ids are those of plan section 6 and
`output-binding.ts:49-50`.

| Kind | Routes in 1.0 | Without a binding |
| --- | --- | --- |
| `thermal` | `web-bluetooth`, `web-usb`, `web-serial`, `local-api`, `cloud-api` | the route last used for a thermal output of the same printer model, then asked once (section 6) |
| `label-sheet` | `browser-print`, `download` | `browser-print` |
| `page-print` | `browser-print`, `download` | `browser-print` |
| `pdf` | `download`, `browser-print` | `download` |
| `image` | `download` | `download` |
| `cut` | none: hidden in 1.0 | |

The defaults follow the prototype's sample bindings
(`single-inspector.html:16550-16556`: the leaflet's home print and sheet and
the price tags' A4 sheet go to "System print dialog", the PDFs to
"Download"). A non-thermal output cannot use `local-api` or `cloud-api`
before C2 (E6b): both carry v5 label documents today (E1 Appendix D, P11).

## Order

```text
Track A, SDKs                  E6a-02 (any time, before anything writes media.preset)
(mb-studio-sdk,                E6a-03 -> E6a-04 -> E6a-05
mb-printer-sdk)                E6a-03 needs E3's v6 planSheet; E6a-04 needs E4's scene and PDF backend
Track B, editor (mb-studio)    E6a-01 (any time, now)
                               E6a-06 -> E6a-07 -> E6a-08 -> E6a-09 -> E6a-10
                               E6a-06 needs E3; E6a-09 needs E6a-01, E6a-05, E4's export and E5's pdf adapter
Both                           E6a-04 + E6a-05 + E6a-09 -> E6a-11
                               E6a-02 + E6a-03 + E6a-07 -> E6a-12
                               E6a-11 + E6a-12 -> E6a-13
```

- **Can start now:** E6a-01, the browser measurement, needs only a vector
  PDF, which S4's spike branch writes. E6a-02 needs nothing either.
- **Waits for E3:** everything in the editor track from E6a-06 on, because
  it works on the v6 document with `outputs`, and E6a-03, which extends
  E3's v6 `planSheet`.
- **Waits for E4 and E5:** E6a-04 and E6a-05 draw through E4's scene and PDF
  backend; E6a-09 and E6a-10 export through E5's `pdf` adapter.
- **Two agents.** One takes track A (E6a-02, then E6a-03 to E6a-05), the
  other E6a-01 and then track B; they meet at E6a-11.
- **Questions:** E6a-03 and E6a-12 read question 4, E6a-04 question 9,
  E6a-05 questions 6 and 7, E6a-07 question 5, E6a-09 questions 2 and 3,
  E6a-11 question 8, E6a-12 question 1, and the manual and paper checks
  question 10.

## Stories

### E6a-01 Measure how each browser prints a PDF

As the Studio developer, I want to know how each X1 browser opens the print
dialog for a vector PDF, and at what scale it prints, so that system print and
label sheets use a way that prints at 100% everywhere, with a fallback where
it cannot.

- **Repository:** mb-studio (a decision record in
  `docs/spikes/e6a-01-system-print.md`; the harness on a kept branch, as for
  E2-41 and E2-42).
- **Serves:** workflows A and B.
- **Tasks:**
  1. Inputs: the two-page A5 PDF with 3 mm bleed and a trim box that S4's
     krilla backend writes (`tools/run-native.sh` on mb-printer-sdk's branch
     `spike/s4-pdf-backend`), an A4 page of 40 slots with crop marks, added
     to the spike's scene program for this, and today's 300 DPI sheet PDF
     from `buildSheetPdf` for comparison.
  2. A harness page served as a release build (sub-path, service worker)
     with three ways to print, each started by one click: (a) a blob URL in
     a window opened in the click, as `openPdfInNewWindow` does
     (`formats/browser-files.ts:56-83`); (b) a hidden frame that loads the
     blob URL and calls `print()` on its window; (c) the pages rendered as
     300 DPI images in an HTML page with CSS `@page` sizes and
     `window.print()`, the raster fallback.
  3. Browsers: Chromium on Linux (and on Windows or macOS where one is at
     hand), Chrome on Android, Firefox, Safari on macOS, Safari on iPadOS,
     and the installed app in Chromium (the manifest asks for
     `"display": "standalone"`). For each way record: whether the dialog, or
     a viewer with a print button, opens from the click without a popup
     prompt; the page count and page size in the print preview; the default
     scale (actual size, fit or shrink) and whether
     `/ViewerPreferences << /PrintScaling /None >>` in the PDF changes it;
     whether the trim box or the media box prints; whether it works offline
     after one online start; and how soon the blob URL may be revoked.
  4. Open both S4 PDFs in pdf.js (Firefox) and Preview (Safari) and compare
     them with poppler's render, which closes S4's open point.
  5. Write the decision: the way each browser uses, the hint that tells the
     maker to keep 100%, the fallback when the window is blocked, whether
     E4's backend should write `PrintScaling` (and whether it can), and what
     CI can check against what stays a manual check (question 10).
- **Acceptance criteria:**
  - The record covers every browser above and all three ways, with the
    default scale of each.
  - It names one way per browser for E6a-09 and E6a-11 and the copy they
    show, and a fallback that never loses the PDF.
  - It lists the checks CI makes with a stubbed dialog and the device
    checks question 10 assigns.
- **Test level:** manual.
- **Size:** M.
- **Depends on:** nothing. E6a-09 needs its decision.
- **English copy:** none; the record proposes the hint E6a-09 shows.

### E6a-02 Make media preset ids unique within a printer model

As the Studio developer, I want every media preset id to name one stock within
its printer model, so that an output profile's `media.preset` says which stock
it means.

- **Repository:** mb-printer-sdk, then mb-studio-sdk (one document) and
  mb-studio (pin).
- **Serves:** labels unchanged.
- **Tasks:**
  1. `crates/mb-printer-core/data/phomemo-media.json` repeats `30x15` as a
     continuous and a die-cut stock for the D series (`:719`, `:807`), the
     P12 (`:873`, `:929`) and the A30 (`:971`, `:1107`), and `30x12` for the
     A30 (`:979`, `:1123`). The file says "Generated by
     scripts/import_phomemo_paper.py ... Do not edit by hand". Change the
     importer's id rule so that a continuous stock's id ends in `-roll`
     (`30x15-roll`, `30x12-roll`, and the P12's `30x6-roll`), and rewrite the
     committed file with that rule from the data already in it, without
     fetching the vendor API, so that no other entry changes.
  2. A test in mb-printer-core that every preset id is unique within its
     model, for the Phomemo and the Brother catalogues.
  3. mb-studio-sdk: `schema/studio-output-profile.md:117-121` no longer
     records the duplicates.
  4. mb-studio: after the pin, the comment on `presetKey`
     (`output/print/stock.ts:9-14`), which joins the id and the shape
     because the ids repeat, says the ids are unique; the key may stay as it
     is. Today the continuous duplicates never reach a stock list, since
     `printablePresets` (`:16-17`) drops continuous stock for printers
     without continuous media, which every Phomemo model is.
- **Acceptance criteria:**
  - The test fails on a repeated id within a model.
  - Die-cut ids and every other entry are unchanged; the E2-02 page-plan
    records are unchanged, since planning reads the page's media, not a
    preset id.
  - Home's and the Media panel's stock lists show the same stocks in the
    same order.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** nothing. It must merge before the first story that writes
  or reads `media.preset`, in E3 or E6a-12 (E1 Appendix C.4 placed it
  "before E6a reads `media.preset`").
- **English copy:** none.

### E6a-03 One sheet catalogue, in the engine

As the Studio developer, I want the label sheet presets defined once, next to
the code that imposes them, so that a design that names a preset prints the
same wherever the engine runs, and every list of sheets is the same.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow B, labels unchanged (label sheets).
- **Tasks:**
  1. mb-studio-sdk: add the catalogue as one JSON file in
     `mb-studio-render`, beside the `impose` module of plan 3.2 and the v6
     sheet planning E3 builds for `planSheet`. Each entry has an id, a name
     and a `sheetGrid` in the schema's names and micrometres. It holds
     today's three editor presets under their ids (`a4-70x36-3x8`,
     `a4-105x42-2x7`, `letter-66.675x25.4-3x10`), converted exactly
     (66.675 mm is 66,675 µm), and `a4-4up-a6`, two by two A6 on portrait
     A4, the id the shape sampler fixture names
     (`fixtures/v6/valid/shape-sampler-sheets.json:106-110`). Generic grids
     only: a branded preset needs a primary manufacturer specification
     (`docs/user-guide.md:384-390`). A preset holds no fill order, which is
     the profile's.
  2. `impose` resolves a `{ preset }` sheet from the catalogue. A preset
     that is not in it fails the job with `sheet.unknown_preset`, which
     joins `fixtures/engine-errors.json` with its fixed sentence. Catalogue
     ids never change geometry: a corrected sheet gets a new id.
  3. Ship the file in the `@makersbrain/studio-sdk` package, so the editor
     reads the same bytes without a WebAssembly call.
  4. mb-studio: `output/sheets/catalogue.ts` reads the package's file,
     `packages/studio-editor/assets/sheet-layouts.json` is deleted, and
     `normalize.ts`'s `presetToDefinition` (`:18-69`) maps the new shape.
     The `layoutId` of saved sheet preferences (`SheetPreferencesV1`,
     `output/sheets/types.ts:50-55`) keeps naming the same three sheets.
  5. `studio-output-profile.md`: the `imposition.sheet.preset` row (`:76`)
     says where the catalogue is and that ids are stable; fix its stale
     lines (`sheet.rs:354` is now `:329`, `limits.rs:54` is now `:52`).
  6. What Studio writes into a profile follows question 4.
- **Acceptance criteria:**
  - The three ids give exactly today's slot rectangles (a unit test against
    `normalize.ts`'s expansion at `68cbc74`).
  - `a4-4up-a6` resolves, and the shape sampler fixture's preset profile
    plans.
  - An unknown preset rejects with `sheet.unknown_preset` and its sentence,
    natively, in Node and in Chromium, like every other fixture code.
  - The editor has one catalogue: nothing reads `sheet-layouts.json`, and
    `test:package` passes.
- **Test level:** unit, contract, package.
- **Size:** M.
- **Depends on:** E3's v6 `planSheet`; question 4.
- **English copy:** the error sentence "The sheet preset is not one the label
  engine knows." The preset names stay as today ("A4 · 70 × 36 mm · 3 × 8")
  and the new one is "A4 · 105 × 148 mm · 2 × 2".

### E6a-04 Impose a page on sheets in the engine

As a maker printing price tags, I want my tag placed in the slots of a sheet
of any paper size, once for each record and copy, starting at a slot I choose,
so that I can print a full or a part-used sheet on my office printer.

- **Repository:** mb-studio-sdk, then mb-studio (pin).
- **Serves:** workflow B, labels unchanged (label sheets).
- **Tasks:**
  1. `impose::plan` for v6, extending E3's `planSheet`: any paper size the
     schema allows; a grid, an explicit sheet or a preset (E6a-03); the
     items are the records times the copies of one page; a grid fills
     across (`row-major`) or down (`column-major`); an explicit sheet fills
     in the order of its slots, which a new description on the schema's
     `fillOrder` says (`studio-v6.schema.json:836`, question 9; the
     generated types follow); `firstSlot` applies to the first sheet only,
     as in v5 (`sheet.rs:379-385`); every slot must be the page's size
     (`sheet.label_size_mismatch`, as `sheet.rs:386-395`); a `label-sheet`
     profile must output exactly one page (new code
     `sheet.one_page` in `fixtures/engine-errors.json`, U4 and D5); at most
     1,000 slots (rule 11) and 1,000 labels per job (X3, `maxBatchLabels`,
     `output/print/quantities.ts:3`), else `sheet.limit_exceeded`. v5's
     100-page cap (`limits.rs:50`) and 400 million pixels apply to the
     raster path only.
  2. The sheet scene: one scene per sheet. Each item is E4's page scene for
     its record, moved to its slot and clipped to the page's trim shape
     (rectangle or round, W1). With `marks.bleed` on, the clip grows by the
     page's bleed as far as it fits: never past the middle of the gap to the
     next slot, nor past the paper's edge, so a sheet without gaps has no
     bleed between slots.
  3. `Engine.export` with format `pdf` and a `label-sheet` profile draws the
     sheets through E4's PDF backend: one PDF page per sheet at the paper's
     size, in the profile's colour space (1.0 offers sRGB, grey and mono,
     plan 4.3). A `mono` sheet is dithered at the profile's `dpi`, or 300
     when it has none, today's sheet resolution. Update the `Engine.export`
     and `Engine.planSheet` rows of `docs/engine-api.md` (`:70`, `:74`).
  4. `planSheet` returns where each item lands, from the same code, so a
     preview and the PDF cannot disagree.
  5. Copies per record. `ExportRequest` has one `copies` for every record
     (`engine/engine.ts:291-292`), and `RecordSelection` (`:173`) does not
     say whether an index may repeat, so the quantity column has no way into
     `export`. Let `indices` repeat, each a full copy in the order given,
     and say so in the type's comment and in `docs/engine-api.md`; the
     editor sends a record with a quantity of three as its index three times
     (Appendix D.2, S6). The same holds for E6a-09's page PDFs.
  6. `export` reports progress in sheets and stops within one sheet when its
     signal fires.
  7. PDF fixtures: the price tags fixture's `o-a4` grid (40 tags of
     40 × 25 mm on A4, `price-tags-batch.json:81-103`) with 50 records, and
     the shape sampler's preset and explicit sheets, the explicit one with
     its colour set to `srgb` because CMYK is E9. Each is checked with
     `qpdf --check`, `pdfinfo -box`, `pdftotext` and a poppler render hash.
  8. `studio-output-profile.md`: the `pages`, `imposition.sheet`,
     `firstSlot` and `fillOrder` rows name these checks.
- **Acceptance criteria:**
  - For the three presets and the fixture grid, every slot lies where v5's
    `normalize_layout` puts it (`sheet.rs:169-252`), to the micrometre.
  - 50 records on `o-a4` make two sheets of 40 and 10 tags; with the first
    slot at slot 37 they make three sheets of 4, 40 and 6. Indices
    `[0, 0, 0, 1]` give three tags of record 1, then one of record 2.
  - Each record's text can be extracted from the PDF, and an image that
    every record shows is embedded once (`pdfimages -list`).
  - A two-page design on a `label-sheet` profile without `pages` rejects
    with `sheet.one_page`; a slot of another size with
    `sheet.label_size_mismatch`.
  - X2: 1,000 records on a 10-slot sheet, 100 sheets, build in under 30 s
    in the engine worker at 4x, with rising progress.
  - Two runs give the same bytes.
- **Test level:** unit, contract, perf.
- **Size:** L.
- **Depends on:** E6a-03; E3's v6 `planSheet`; E4's page scene, its PDF
  backend and `Engine.export` for `pdf`; question 9.
- **English copy:** the error sentence "A label sheet prints one page of the
  design."

### E6a-05 Draw crop marks, registration marks and bleed

As a maker sending a flyer to an office printer or a print shop, I want crop
marks and the bleed placed outside the trim of each page or slot, so that I
can trim the print cleanly and the print shop knows where to cut.

- **Repository:** mb-studio-sdk.
- **Serves:** workflows A and B.
- **Tasks:**
  1. Pages of `page-print` and `pdf` outputs: with `marks.bleed` the PDF page
     grows by the page's bleed; with crop or registration marks it also
     grows by the marks' area (question 6). The page keeps a trim box at the
     trim and a bleed box at the bleed, as S4's PDF does.
  2. Crop marks, with question 6's geometry: on a page, at the four trim
     corners; on a grid sheet, each column's and row's trim line extended
     into the paper margins only, never into the gaps between slots; on an
     explicit sheet, at each slot's corners, left out where a mark would
     cross another slot's artwork or bleed. A mark that does not fit is
     shortened, and left out when it would be shorter than 2 mm.
  3. Registration marks: `generic` draws a registration target at the middle
     of each side, in the marks' area of a page or the paper margin of a
     sheet, left out where it does not fit; `silhouette` rejects with
     `marks.registration_unsupported` (cutters are E6b, S10); `none` draws
     nothing. Whether the Output panel offers them is question 7. A thermal
     output draws no marks, though a converted label keeps v5's `generic`
     setting (`model/generated.ts:575`, `studio-output-profile.md:73`).
  4. Marks are black lines of 0.25 pt, whatever the colour space; they print
     on no spot plate in 1.0 (question 6).
  5. `planSheet` says how many marks were left out, so Review can say so.
  6. `marks.registration_unsupported` joins `fixtures/engine-errors.json`
     with its sentence, and the `marks.*` rows of
     `studio-output-profile.md` (`:72-73`) name these checks.
- **Acceptance criteria:**
  - The leaflet fixture's "Print shop PDF" (`leaflet-a5.json:466-475`, A5
    with 3 mm bleed, crop and bleed on) gives a 164 × 226 mm media box with
    the trim box 8 mm and the bleed box 5 mm inside it, with question 6's
    geometry.
  - The price tags sheet with crop marks has no mark inside the block of
    slots (a render at 300 DPI, checked by pixel).
  - Outputs without marks keep their page size; a converted label's
    thermal output, with `registration: generic`, prints the same plan
    bytes as before.
  - `silhouette` rejects with its code and sentence.
  - Two runs give the same bytes.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E6a-04; questions 6 and 7.
- **English copy:** the error sentence "These registration marks need a
  cutter output, which this version cannot print."

### E6a-06 Build output targets in the output layer

As the Studio developer, I want every way out of a design behind one
`PrintTarget` interface in `output/`, chosen for an output profile, so that
the PWA only lays out pages, Review can list any kind of output, and system
print and label sheets plug in without new branches in `App.svelte`.

- **Repository:** mb-studio.
- **Serves:** labels unchanged; prepares workflows A and B.
- **Tasks:**
  1. `output/targets/target.ts`, in outline:

     ```ts
     interface PrintTarget {
       readonly route: OutputRoute; // 'web-bluetooth', ..., 'browser-print', 'download'
       readonly label: string;
       readonly kinds: readonly OutputProfile['kind'][];
       capabilities(profile: OutputProfile, printer?: PrinterDefinition): TargetCapabilities;
       prepare(job: OutputJob, call?: EngineCall): Promise<PreparedOutput>; // checks, renders or builds
       preview(job: OutputJob, call?: EngineCall): Promise<OutputPreview>; // one record, as it will print
       submit(prepared: PreparedOutput, call?: EngineCall): Promise<OutputOutcome>; // sends or opens
       readonly queued?: QueueNotices;
       recover?(job: PersistedJob): Promise<void>;
     }
     interface OutputJob {
       document: StudioDocument;
       blobs: ReadonlyMap<Sha256, Blob>;
       profile: Id;
       pages?: Id[];
       records?: RecordSelection; // indices may repeat for the quantity column (E6a-04)
       copies: number;
       firstSlot?: number;
       continuous?: ContinuousPrintOptions;
       printer?: PrinterDefinition;
     }
     ```

     `prepare → preview → submit` and the capabilities are plan 6.2's.
     `TargetCapabilities` lists the colour spaces, media sizes, DPI, cutter
     (none in 1.0) and the continuous cut modes (as `App.svelte:433-436`
     drops `after-job` from a route without native batch), native batch
     and the most labels per job. `preview` gives the thermal dots, the page
     or the first sheet. `prepare` refuses a
     job before anything renders when the route does not serve the
     profile's kind ("Routes by output kind"), when there are too many
     labels, or when a thermal job has no printer. `OutputOutcome` adds
     `dialog-opened` and `downloaded` to today's `PrintOutcome`
     (`output/print-types.ts:73`).
  2. `OutputService` (plan 3.7) in `output/service.ts`: the targets'
     registry (plan 3.8, `output/targets/`), `targetsFor(profile)` and
     `run(job, target, call)`, with the job journal (`output/jobs.ts`) for
     targets that send bytes and the shared output lock
     (`output/print/print-lock.ts`).
  3. Wrap today's routes as thermal targets: `DirectPrintRoute`
     (`web-${kind}`, `output/print/direct.ts:57`), `LocalApiPrintRoute`
     (`local-api.ts:157`) and `CloudPrintRoute` (`cloud.ts:90`) behind
     `PrintRoute` (`print-types.ts:107-137`), keeping `executeHeldBatch`
     (`output/print/batch.ts`), the native jobs of `engine/batch-jobs.ts`,
     and what the agent and the cloud receive (E3's v5 projection until C2).
     A thermal target prints the profile's pages for each record and copy:
     page 1 to the last page, then the next copy, then the next record (D5).
  4. Move the print code out of `apps/pwa/src/App.svelte`: `print()`
     (`:422-458`), the continuous options per printer (`:184-192` and
     `syncContinuousPrintPrinter`), and the wiring of the batch snippet
     (`:502-519`). The integration host's own `PrintTarget`
     (`apps/pwa/src/app/integrations.svelte.ts:62-78`: `id`, `label`,
     `route`, `ready`, `queued`, `recover`) gives way to the output layer's:
     the local agent and the cloud register output targets
     (`integrations/local-agent/local-agent.svelte.ts:90-96`,
     `integrations/cloud-print/cloud-print.svelte.ts:151-162`), and direct
     printing too (`App.svelte:151-160`). Open, save and the file exports
     move with E5's registry (plan 5.2), which, with this task, completes
     the row of E0's Appendix B that left `App.svelte`'s output code for E6a.
  5. Export the new types from `/output` (`output/index.ts`) and list them
     in `tests/layer-entry-points.test.ts`.
- **Acceptance criteria:**
  - Labels unchanged: every E2-02 record gives the same plan bytes through
    the wrapped routes, and the print specs pass as they are
    (`editor.spec.ts:1876`, `cloud-print.spec.ts`, `local-api-process.spec.ts`,
    `m110s.spec.ts`, `engine-worker.spec.ts:268`).
  - A job whose route does not serve its kind is refused before any render,
    with the copy below.
  - `App.svelte` calls no `PrintRoute` method, `printCurrentLabel` or
    `executeHeldBatch`; the host's test shows the targets in today's order:
    local service, direct browser, cloud.
  - With a stand-in route, a two-page thermal design with two records and
    two copies prints eight labels in the order of task 3.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3: the editor on v6 with `outputs` and `defaultOutput`,
  and its v6 to v5 print projection.
- **English copy:** "“{output name}” cannot be sent to {route label}. Choose
  where it prints under On this device."

### E6a-07 Keep output bindings on this device

As a maker who prints the same design at home and in the workshop, I want each
output to remember where it prints on this device, without the design file
naming my printer, so that I can share the design and still print with one
click.

- **Repository:** mb-studio.
- **Serves:** workflows A and B, labels unchanged.
- **Tasks:**
  1. Store bindings in the preferences: `EditorPreferences`
     (`src/preferences.ts:10-20`) gains the bindings, keyed by document id
     and profile id (E1 question 6), and the route last used for each kind
     and printer model. Export `output-binding.ts` from `/output`, and fix
     its stale lines (`direct.ts:48` is now `:57`, `App.svelte:191` is now
     `:193`).
  2. Add `model?: string` to `OutputBinding`: the printer model this device
     uses for a thermal profile that names none, as a converted label's does
     (U4, "No model"). Planning needs a model (`print()` throws "Select a
     printer model." without one, `App.svelte:429-430`), and the E1 binding
     has no place for it (Appendix D.2, S1).
  3. A binding's route must be one its kind allows ("Routes by output
     kind"). The first time a profile prints on a device, a thermal output
     is proposed the route last used for the same kind and model and asks
     once (plan 6); a print kind starts on its default without asking.
  4. Move `defaultPrinterId` and `defaultRoute` (`preferences.ts:15-16`)
     into the first binding of a design's thermal output, as
     `output-binding.ts:17-24` describes, then stop writing them
     (question 5). Today `defaultRoute` is set (`App.svelte:143`, `:163`),
     restored (`:250`) and saved (`:264`), but nothing reads it to choose a
     route.
  5. The app bar's "Print route" and "Printer model" selects
     (`App.svelte:711-729`) show and set the binding of the design's default
     thermal output; the primary button prints that output through its
     binding, the current record once, as today.
  6. When a design is saved, bindings for profiles it no longer has are
     dropped. The device keeps at most 1,000 bindings and drops the least
     recently used first.
- **Acceptance criteria:**
  - After printing through each route, the saved design holds no route,
    printer id or token (shared criterion 5).
  - A design opened in a fresh browser profile asks once, then prints
    without asking; two designs with the same profile id keep separate
    bindings.
  - A converted label (thermal, no model) prints over Web Bluetooth once a
    model is chosen, and the choice survives a reload.
  - E2-02 records unchanged.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E6a-06; question 5.
- **English copy:**
  - Section "On this device", select "Send to", hint "Kept in this browser
    for this design. A shared design never names a printer or an account."
    (prototype).
  - "Not set on this device".
  - Route choices: "System print dialog" and "Download" (prototype), and
    today's "Local service", "Direct browser" and "Cloud"
    (`local-agent.svelte.ts:92`, `App.svelte:155`, `cloud-print.svelte.ts:153`).
    The route line under a target keeps today's route names ("Web
    Bluetooth", "Web USB", "Bluetooth SPP (Web Serial)", `direct.ts:58`;
    "MakersBrain local printer service", `local-api.ts:158`; "MakersBrain
    cloud printer service", `cloud.ts:91`).
  - First use: heading "Where does “{output name}” print?", text "This
    design has not printed “{output name}” on this device yet. Studio
    suggests where you last printed a {kind name} output for the {model}.",
    the "Send to" select, buttons "Print" and "Cancel". Without a model,
    the text ends "… a {kind name} output."
  - For a thermal output without a model, the "Printer model" select
    (today's, `App.svelte:725`) with the hint "This output names no model,
    as a converted label. The model is kept on this device."

### E6a-08 List the outputs in Review's print tab

As a maker, I want Review's print tab to list my design's outputs, so that I
choose where the design goes, and choose records and copies the same way
whatever the output.

- **Repository:** mb-studio.
- **Serves:** workflows A and B, labels unchanged.
- **Tasks:**
  1. Review's "Print labels" tab (`apps/pwa/src/review/ReviewView.svelte:25-30`)
     becomes "Print". "Label sheet" stays until E6a-11 replaces it, and "La
     Poste sheets" and "Export" stay (Export until E7's dialog). The Print
     menu's "Batch printing…" (`App.svelte:702`) becomes "Print…" and opens
     it.
  2. The targets, a radio group "Print to": the design's outputs except
     `image` and `cut` (U5; group 2, decision 4), in document order, each with its
     kind and its route or "Not set on this device"; the choice starts at
     the default output. When the design has no `page-print` or `pdf`
     output, the list ends with "System print", which prints every page in
     colour without marks and is not saved in the design (the prototype's
     `printTargets`, `single-inspector.html:17958-17985`). Arrow keys move
     the choice.
  3. What prints is chosen the same way for every target (U5, D5): the
     records chosen in Data ("Choose" opens Data), "Copies per record" or
     the quantity column with today's `QuantityReview`
     (`ui/components/BatchPanel.svelte:267-276`), and for `page-print` and
     `pdf` targets a page range.
  4. Thermal targets bring today's settings: printer, media, the zone layout
     and the continuous options (`BatchPanel.svelte:282-340`), "Print N
     labels", progress and "Stop batch" (`:247-255`, `:354`). The panel
     hides what the target's capabilities leave out.
  5. "Manage outputs" opens the Output panel (E6a-12), and is hidden until
     E6a-12 lands.
  6. The preview: thermal as today; other outputs through E4's `renderPage`
     for the chosen record and output.
  7. The user guide's batch steps (`docs/user-guide.md:264-269`) describe
     the Print tab.
- **Acceptance criteria:**
  - The price tags fixture lists "A4 sheet, 4 × 10" and "M110 40 × 25"; the
    leaflet lists "Office printer" and "Print shop PDF"; a converted label
    lists its thermal output and "System print".
  - The sticker fixture's cutter output is not listed and is still there
    after a save.
  - A batch printed to a thermal target gives the plan bytes of today's
    "Print batch", with the same progress and stop.
  - Screen readers name each target "{output name}, {kind}, {route}"; Tab
    reaches the list and the arrow keys move the choice; the rows are 44 px
    with a coarse pointer at 390 × 844.
  - `editor.spec.ts:2896` ("Review is a page with every output …") passes,
    updated for the tab names.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E6a-06, E6a-07; E4's `renderPage`.
- **English copy** (from the prototype unless noted):
  - Tab "Print"; menu item "Print…" (new).
  - Radio group "Print to"; each row "{output name}" over
    "{kind name} · {route label}", with the kind names "Thermal label",
    "Label sheet", "Page print" and "PDF", and the entry "System print".
  - The chosen target's line: page print and PDF "Any printer this computer
    can use. A vector PDF at exact size."; thermal "Black dots on label
    stock."; label sheet "Labels n-up on a sheet, through the print
    dialog."
  - "Manage outputs".
  - "Records", "{n} selected", "Choose" (named "Choose records in Data"),
    "Copies per record", "Fewer copies", "More copies", "{n} × {copies}",
    "{total} labels" or "1 label".
  - "Pages", "All pages", "Pages {first} to {last}" (new).
  - Thermal: "Printer", "Density", "Media", "Print {n} labels" or "Print 1
    label", "Queue print" (today's, `App.svelte:202`), "Stop batch"
    (today's).

### E6a-09 Print to the system print dialog

As a maker with a flyer, I want to print my design on my office or home
printer through the browser's print dialog, at its exact size, with no setup,
in any browser, so that I do not have to export a file and open it myself.

- **Repository:** mb-studio.
- **Serves:** workflow A, and workflow B through E6a-11.
- **Tasks:**
  1. The `browser-print` target (plan section 6): `prepare` builds the PDF
     in the engine worker through E5's `pdf` adapter, with the profile,
     pages, records and copies (`ExportOptions`, plan 5.2); `submit` opens
     it the way E6a-01 chose for the browser. Whatever the way, the window
     or frame is opened in the click before the PDF is built, as
     `openPdfInNewWindow` does (`browser-files.ts:61-62`), so popup
     blockers allow it, and a download is always offered when it fails.
  2. What prints: the output's pages at their size, its colour space and
     its marks and bleed (E6a-05). Special channels follow question 3. The
     "System print" entry prints in colour without marks.
  3. Progress in pages while the PDF is built, and "Stop", which cancels
     within one chunk and leaves no window open. After opening, the status
     never says that anything printed (shared criterion 7).
  4. At most 1,000 pages per print (today's `maxBatchPdfPages`,
     `output/print/batch-pdf.ts:14`), refused before any render.
  5. The app bar's primary button prints a `page-print` or `pdf` default
     output through its binding: every page of the current record.
  6. Specs: in Chromium with the dialog stubbed, checking that the stub was
     reached from the click and that the PDF has the expected page count
     and page boxes; the same spec in the `engines` job (add it to the
     Firefox and WebKit `testMatch`, `playwright.config.ts:45`, and to
     `scripts/engines-test.sh:18`).
  7. Offline: `test:pwa-release` prints the leaflet offline right after
     install, with no export before it. E2's decided question 11 says
     "Editing, export and printing work offline from the first visit"
     (`e2-sdk-split.md:2537-2538`), so E4's PDF backend must be precached
     as E2-27 precaches the engine.
  8. The user guide gets a section "Printing on an office or home printer";
     the device guide says that system print needs no pairing and works in
     every supported browser.
- **Acceptance criteria:**
  - A two-page A5 design with 50 records prints as a 100-page PDF in record
    order, each page 148 × 210 mm, built in under 30 s at 4x with rising
    progress (X2), with selectable text.
  - When the browser blocks the window, the copy and a "Download PDF"
    button appear, and the PDF is not lost.
  - After "Stop", no window holds a partial PDF and the status says it
    stopped.
  - A print of 1,001 pages is refused before any render.
  - The spec passes in Chromium, Firefox and WebKit; the device checks of
    question 10 pass on Safari on macOS and iPadOS and Chrome on Android.
- **Test level:** browser, engines, perf, release, manual.
- **Size:** L.
- **Depends on:** E6a-01, E6a-05, E6a-08; E5's `pdf` adapter; E4's
  `Engine.export` for `pdf` with progress and cancellation, precached;
  questions 2 and 3.
- **English copy:**
  - Settings: "Pages" (E6a-08), "Scale 100%", and the hint "Opens the
    browser's print dialog with a vector PDF. Keep the scale at 100%."
    (prototype), or where E6a-01 chose the new tab, "Opens the PDF in a new
    tab. Choose Print there and keep the scale at 100%."
  - Button "Open print dialog" (prototype), or "Open PDF to print" for the
    new tab.
  - The window while it loads: title "Preparing PDF", text "Preparing
    PDF…" (today's defaults, `browser-files.ts:67-68`).
  - Progress "Preparing PDF: page {done} of {total}…", button "Stop".
  - Done: "Print dialog opened with a PDF of {n} pages. Check that the scale
    is 100% before printing.", or "PDF opened in a new tab with {n} pages.
    Choose Print there and keep the scale at 100%."
  - Blocked: "The browser blocked the print window. Download the PDF
    instead, or allow pop-ups for Studio.", button "Download PDF".
  - Stopped: "Stopped. Nothing was sent to the print dialog."
  - Too large: "This print has {n} pages. Print at most 1,000 pages at a
    time: choose fewer records, copies or pages."
  - With question 3's answer: "Cut lines and other special channels are not
    printed."

### E6a-10 Save an output as a file

As a maker sending a PDF to a print shop, I want an output bound to Download
to save its file in one step, named after the design and the output, so that I
get the print shop PDF with its marks and bleed without setting anything
again.

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:**
  1. The `download` target: it builds the file through E5's `pdf` adapter
     with the output as it is (its spot channels, marks and bleed) and saves
     it with `downloadBytes`, with E6a-09's progress and "Stop".
  2. The file is named "{design title} - {output name}.pdf", with
     "Untitled" for an empty title, as the print PNG export names its file
     (`App.svelte:415-416`).
  3. In Review, a target bound to Download shows "Download PDF" instead of
     its print button, for every kind that allows `download`.
- **Acceptance criteria:**
  - The leaflet's "Print shop PDF" downloads with crop marks and bleed (the
    boxes of E6a-05) as "{title} - Print shop PDF.pdf"; no window opens.
  - Progress shows for a 100-page file, and "Stop" leaves no download.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E6a-05, E6a-08; E5's `pdf` adapter.
- **English copy:** "Download PDF", "Preparing PDF: page {done} of
  {total}…", "Stop", "Downloaded {file name}."

### E6a-11 Print label sheets from an output

As a maker printing price tags from my stock list, I want to print the chosen
records n-up on A4 or any sheet, with crop marks, starting at any slot, so
that I can use plain paper or a part-used sheet of labels on my office
printer.

- **Repository:** mb-studio.
- **Serves:** workflow B, labels unchanged (label sheets).
- **Tasks:**
  1. Label sheet targets in Review's Print tab: "Sheet" (the catalogue name
     or "Custom sheet"), "First slot" with a stepper and a click on the
     sheet preview, "Crop marks", and "Print N sheets" through the output's
     binding (`browser-print` from E6a-09, `download` from E6a-10). The
     "Label sheet" tab goes.
  2. The first slot applies to this print only: it starts at the output's
     `firstSlot` and travels as `ExportRequest.firstSlot`
     (`engine.ts:295-296`). "Crop marks" changes the output, an edit that
     undo reverses, as in the prototype.
  3. The preview draws the first sheet from `planSheet` (E6a-04): every
     slot, the first slot, the placed records and the crop marks, with the
     number of sheets and labels, and says when E6a-05 left marks out.
  4. What prints: the records chosen in Data, with the quantity column or
     "Copies per record", or copies of the current page when the design has
     no records; at most 1,000 labels. Today the sheet uses every record and
     ignores quantities (`SheetPanel.svelte:81`, `docs/user-guide.md:356-357`).
  5. A one-page design with no label sheet output offers "New label sheet
     output". It opens E6a-12's form for a new label sheet, filled from the
     `sheet` preferences (layout and fill order, `preferences.ts:18`) and
     the design's page; until E6a-12 lands it adds an output named "Label
     sheet" with those values. Its colour follows question 8.
  6. The Print menu's "Label sheet…" (`App.svelte:703`) opens the Print tab
     on the first label sheet output, or on the offer of task 5.
  7. The user guide's "Printing on label sheets" (`docs/user-guide.md:347-398`)
     describes outputs, any paper, crop marks, colour and part-used sheets.
- **Acceptance criteria:**
  - Price tags: 50 chosen records on "A4 sheet, 4 × 10" from slot 37 show
    "Print 3 sheets"; the PDF has three A4 pages with 4, 40 and 6 tags and
    crop marks in the margins, and the preview places every tag where the
    PDF does.
  - A design whose page is not the slot size shows the copy below and
    cannot print.
  - Each slot of the preview is a button named "Slot {n}", reached with the
    arrow keys; Enter makes it the first slot.
  - Each of the three presets prints its slots within one 300 DPI dot of
    today's raster sheet.
  - X2: 1,000 records on a 10-slot sheet print as 100 sheets in under 30 s
    at 4x, with rising progress.
  - The spec runs in the `engines` job.
  - Paper: question 10's plain-paper check of the price tags sheet passes
    on one office printer (`docs/label-sheet-qualification.md:49-73`).
- **Test level:** unit, browser, engines, perf, paper.
- **Size:** L.
- **Depends on:** E6a-04, E6a-05, E6a-09; question 8.
- **English copy** (from the prototype unless noted):
  - "Sheet", "First slot", "Earlier first slot", "Later first slot", "Crop
    marks", hint "Tap a slot on the sheet to start there, to use up a
    part-used sheet."
  - "Print {n} sheets" or "Print 1 sheet"; "{labels} labels on {sheets}
    sheets" (new); preview named "Sheet preview"; slots "Slot {n}" (new).
  - "Custom sheet" (new).
  - "This design has no label sheet output." and "New label sheet output"
    (new).
  - "No page is {width} × {height} mm. Choose another sheet, or make a page
    that size."
  - Done: "Print dialog opened with an {paper} PDF of {labels} labels on
    {sheets} sheets. Check that the scale is 100% before printing." (new;
    the paper is "A4", "Letter" or "{width} × {height} mm").
  - "Some crop marks do not fit in the paper margins and are left out."
    (new).

### E6a-12 Manage a design's outputs

As a maker, I want to see my design's outputs, add one, change its settings and
choose the default, so that one design can go to a thermal printer, a sheet of
labels and a PDF without being edited.

- **Repository:** mb-studio.
- **Serves:** workflows A and B, labels unchanged.
- **Tasks:**
  1. The Output panel (U4, `#output`): the list "Outputs in this design",
     each with its kind, a summary and a "Default" badge; "New output",
     "Edit", "Set default" (`defaultOutput`) and "Delete", which is disabled
     for the last output (the schema needs one, W10) and makes the first
     output the default when it deletes the default; "On this device"
     (E6a-07). "Proof" belongs to E7 and stays hidden until then.
  2. "New output" offers Thermal label, Label sheet, Page print, PDF and
     Image; Cutter is hidden (D3).
  3. The form shows only the fields of its kind (U4): name; colour (Colour,
     Grey or Black and white; none for thermal); thermal (printer model or
     "No model", resolution, label size from the model's media presets by
     id, continuous roll with its length mode and fixed length, density 1 to
     8); label sheet (a catalogue sheet from E6a-03 or a custom grid on any
     paper size, fill order, first slot, crop marks, and the page to print,
     offered only among pages the slot size); page print and PDF (include
     bleed, crop marks, spot channels); image (resolution); dithering and
     threshold for every black and white output (group 2, decision 1); and the
     pages, for every kind but label sheet. The thermal fields reuse the
     controls that edit the thermal profile after E3.
  4. Every change is a document command on `outputs` and `defaultOutput`,
     with undo, redo and autosave, and the result validates like any edit
     (rule 11: at most 1,000 slots).
  5. Choosing a catalogue sheet writes what question 4 decides.
  6. The panel opens from Review's "Manage outputs" and from the document
     menu ("Outputs…"). The meta bar's output and the page panel sections
     are E7's (question 1).
  7. The user guide gets an "Outputs" section.
- **Acceptance criteria:**
  - Each kind's form shows only its fields; a label sheet with no page of
    the slot size cannot be saved and says why.
  - A new output appears in Review's Print tab; "Set default" changes what
    the app bar prints.
  - Undo removes a new output, and the save drops its binding.
  - The converted label's thermal output shows "No model" and its
    resolution.
  - Density offers 1 to 8, the schema's range, not the prototype's 15
    (Appendix D.3, R1).
  - Screen readers name each output "{name}, default, {summary}"; every
    control is 44 px with a coarse pointer.
  - The saved design passes the engine's v6 validation.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E6a-02, E6a-03, E6a-07; questions 1 and 4.
- **English copy** (from the prototype unless noted):
  - Panel "Output"; list "Outputs in this design"; badge "Default"; "New
    output", "Edit", "Set default", "Default" (disabled), "Delete" (new);
    menu item "Outputs…" (new).
  - Kinds: "Thermal label: A thermal label printer. Black dots only.",
    "Label sheet: Several copies on a sheet of labels or paper.", "Page
    print: An office or home printer, one design per sheet.", "PDF: A PDF
    file for a print shop or to share.", "Image: PNG, JPEG or WebP at a
    chosen resolution."
  - Form: "New {kind} output", "Edit output", "Name", "Kind", "Colour"
    with "Colour", "Grey", "Black and white"; hint "CMYK and PDF/X arrive
    when a print shop needs them."
  - Thermal: "Thermal printer", "Printer model", "No model", "Resolution
    (dpi)", "From the {model}.", "No model is named, as in a converted
    label. The printer is chosen on each device.", "Label size", "The page
    size", "Continuous roll", "Length", "Fixed", "Fit content", "Fixed
    length (mm)", "Density {n} of 8", "Density stays with the printer until
    a model is named.", "Colours print as black dots. Spot channels such as
    CutContour are left out."
  - Label sheet: "Sheet", "Custom sheet" (new), "First slot", "Fill order"
    with "Across" and "Down", "Crop marks", hints "Plain paper: crop marks
    show where to cut." and "Pre-cut labels usually need no marks. One page
    per slot, no duplex."; "Page on the sheet", "Every slot prints this
    page. Slots are {w} × {h} mm.", "No page is {w} × {h} mm. Choose another
    sheet, or make a page that size.", "{w} × {h} mm, not the slot size".
  - Page print and PDF: "Print marks and bleed", "Include bleed", "Crop
    marks"; "Spot channels" with "Keep separate", "Print as colour", "Leave
    out"; "{names} in this design." or "No spot channels in this design."
  - Image: "Resolution" with 150, 300 and 600.
  - Black and white: "Dithering", "Threshold {n} of 255", "The default for
    every page of this output. An image can set its own."
  - "Pages: all" or "Pages: {n} of {total}"; "Add output", "Save output",
    "Make it the default".
  - Delete disabled: "A design keeps at least one output." (new).

### E6a-13 Retire the old sheet and print paths

As the Studio developer, I want the old sheet panel, its print window and the
duplicate catalogue gone once outputs print, so that each output has one path
and the guides describe that path.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Delete `ui/components/SheetPanel.svelte`, the `sheetOutput` snippet
     (`App.svelte:520-530`), and `openPdfInNewWindow` with its test if
     E6a-09 no longer uses it. `SheetPreferencesV1` stays, as the defaults
     for a new label sheet output (E7, plan 6).
  2. Remove the editor's v5 `exportSheetPdf` (`engine/printer-sdk-adapter.ts:573-598`,
     `engine/sdk-types.ts:404`, `engine/document-methods.ts:54`) and the
     sheet path's line in `formats/format-adapter.ts:64-65`. The Studio
     module's `buildSheetPdf` stays for other consumers; mb-printer-cli
     uses the native `pdf_rasters`, not this export.
  3. Rewrite the browser specs that drove the sheet panel
     (`editor.spec.ts:1332`, "classic sheet preview and PDF export use the
     compiled Rust planner") for the label sheet target.
  4. Guides: the user guide's "Printing on label sheets" and "Artwork for a
     print shop" (`docs/user-guide.md:322-345`) point at outputs; the device
     guide; the status line of `docs/classic-printer-label-sheets-plan.md`
     says the raster sheet path is replaced and links these stories;
     `docs/label-sheet-qualification.md` names the new path.
- **Acceptance criteria:**
  - Nothing references `SheetPanel` or the raster sheet PDF, and the user
    guide no longer says that sheets are "300 DPI monochrome".
  - The browser suite and `test:package` pass.
- **Test level:** browser, package.
- **Size:** M.
- **Depends on:** E6a-11, E6a-12.
- **English copy:** none new.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E6a-01 | Measure how each browser prints a PDF | mb-studio | M | none |
| E6a-02 | Make media preset ids unique within a model | mb-printer-sdk, mb-studio-sdk, mb-studio | S | none |
| E6a-03 | One sheet catalogue, in the engine | mb-studio-sdk, mb-studio | M | E3 |
| E6a-04 | Impose a page on sheets in the engine | mb-studio-sdk | L | E6a-03, E3, E4 |
| E6a-05 | Draw crop marks, registration marks and bleed | mb-studio-sdk | M | E6a-04 |
| E6a-06 | Build output targets in the output layer | mb-studio | L | E3 |
| E6a-07 | Keep output bindings on this device | mb-studio | M | E6a-06 |
| E6a-08 | List the outputs in Review's print tab | mb-studio | L | E6a-06, E6a-07, E4 |
| E6a-09 | Print to the system print dialog | mb-studio | L | E6a-01, E6a-05, E6a-08, E4, E5 |
| E6a-10 | Save an output as a file | mb-studio | S | E6a-05, E6a-08, E5 |
| E6a-11 | Print label sheets from an output | mb-studio | L | E6a-04, E6a-05, E6a-09 |
| E6a-12 | Manage a design's outputs | mb-studio | L | E6a-02, E6a-03, E6a-07 |
| E6a-13 | Retire the old sheet and print paths | mb-studio | M | E6a-11, E6a-12 |

| Size | Stories | Count |
| --- | --- | --- |
| S | E6a-02, E6a-10 | 2 |
| M | E6a-01, E6a-03, E6a-05, E6a-07, E6a-13 | 5 |
| L | E6a-04, E6a-06, E6a-08, E6a-09, E6a-11, E6a-12 | 6 |

That is 13 stories, about 19 to 30 developer days, counted as in E0 to E2 (S as
one day, M as one to two, L as two to three). Two change more than one
repository and need linked issues and PRs (E6a-02, E6a-03); E6a-04 and E6a-05
end with a pin in mb-studio. Once E3 has landed, the longest chain is E6a-06,
E6a-07, E6a-08, E6a-09, E6a-11 and E6a-13 (2 M and 4 L), about 10 to 16 days,
and E6a-09 also waits for E4's export and E5's `pdf` adapter. Track A
(E6a-03, E6a-04, E6a-05: 2 M and 1 L, about 4 to 7 days) fits beside it, and
E6a-01 and E6a-02 can be done before E3.

## Appendix A: deferrals to E6, E6a and outputs, and where each went

Every line of the plan, its handoff, the E0, E1 and E2 stories and the SDK
documents that leaves work to E6, E6a, phase 6 or "outputs":

| Source | What it leaves | Where it went |
| --- | --- | --- |
| Plan 6, routes (`browser-print` and `download` "come with E6a") | the two routes | E6a-07, E6a-09, E6a-10 |
| Plan 6.2, release 1.0 item 1 | browser print dialog with the vector PDF | E6a-01, E6a-09 |
| Plan 6.2, release 1.0 item 2 | n-up and label sheets on any paper, with crop and registration marks | E6a-03, E6a-04, E6a-05, E6a-11; registration marks in the Output panel: question 7 |
| Plan 6.2, items 3 and 4 | ZPL and TSPL; print-and-cut and cut exports | E6b (release 1.1) |
| Plan 6.2, items 5 to 7 | IPP Everywhere, ESC/POS, cutter languages | later, as the plan says |
| Plan 6.2, "Turn `PrinterSdk` into a `PrintTarget`" | targets with capabilities and prepare, preview, submit; hide what a target cannot use | E6a-06 (capabilities), E6a-08 (hiding); Appendix D.1, P1 |
| Plan 6.2, cloud job contract | rendered pages and a profile in the cloud job | E6b (C2); non-thermal outputs cannot use the cloud in 1.0 |
| Plan 8, phase 6, "Add page languages to `mb-printer-core/language/`" | the `PageLanguage` trait and new languages | E6b: 1.0 adds no language, so the trait arrives with the first new one; Appendix D.1, P5 |
| Plan 3.4 and 3.7, `OutputService`, `ExportService`, `PrintService` in `output/` | the output services | E6a-06 (`OutputService` with print targets); file export runs through E5's registry, and E6a-10's `download` target calls it |
| Plan 3.5, output sections in the Inspector | sections for the output profile | E7 ("panels that depend on the profile", plan 7); question 1 |
| Plan 7, batches (D5) | each record a full copy of every page; one batch to a PDF, n-up sheets or a thermal job | E6a-04, E6a-06, E6a-08, E6a-09, E6a-11 |
| Plan 10.4, U4 and U5 block E6a | output profiles, Review's print tab | E6a-08, E6a-12; the export dialog is E7's (question 1) |
| Handoff 2026-12-21 (E1-08) and E1 Appendix C.4, "a sheet preset catalogue (E7, E6a)" | one catalogue and its check | E6a-03; E7 offers it in Home; question 4 |
| Handoff 2026-12-21 (E1-08) and E1 Appendix C.4, Phomemo ids that repeat, "mb-printer-core, before E6a reads `media.preset`" | unique preset ids | E6a-02 |
| E1-08, "E6a can bind profiles to printers"; `output-binding.ts:3-5` | storing and reading bindings; exporting the types | E6a-07 |
| E1 "Where each contract lives", C2 and C5 belong to E6b | cloud job v2, matrix cells | E6b |
| E1 question 7 and Appendix D, P11 | a v6 to v5 print projection until C2 | stays in E3 and E6b; E6a's thermal targets send what E3 sends |
| E2 Appendix C, "contract C2 (E6b) changes its job format later" | mb-print-cloud's job format | E6b |
| E2 Appendix D, P8, "`language/` and `plan/` are phase 6" | printer modules | E6b, as plan 8 above |
| E0 Appendix B, `App.svelte`'s "open, save, export, preview, print" move "into `output/` services in E6a" | the PWA's output code | E6a-06 takes print, batch print and their options; open, save and file export move with E5's registry (plan 5.2's table) |
| `studio-output-profile.md:39-41`, the v6 job glue comes with phase 4 and E6a | v6 jobs | E6a-06 (targets), E6a-04 (imposed export) |
| `studio-output-profile.md:63`, "the job's route must suit the kind (E6a)" | the kind check | E6a-06, E6a-07 ("Routes by output kind") |
| `studio-output-profile.md:64`, one page per label sheet "is the editor's to keep (E6a, E7)" | the one-page rule | E6a-12 (editor), E6a-04 (`sheet.one_page`) |
| `studio-output-profile.md:76`, the catalogue and its checker "are for E6a and E7 to decide" | the catalogue | E6a-03 |

Found while reading and left where they are, because they name no epic or
another one: `plan` refusing more than 50 MB of packed pixels per call, which
batch jobs work around (handoff 2026-12-24, E2-35 and E2-37; E6a's thermal targets keep
`engine/batch-jobs.ts`); loading the printer module on the first print (E2
Appendix D, P15, left to E5); and the E2-45a open nits (a printer load that
never settles).

## Appendix B: today's print and export paths, and what becomes of each

| Today | Where | After E6a | Story |
| --- | --- | --- | --- |
| Print the current label through the selected route | `App.svelte:422-458`, the app bar `:711-735`, the Print menu `:698-701` | the default output through its binding | E6a-06, E6a-07, E6a-09 |
| Batch printing | Review "Print labels", `BatchPanel.svelte` | Review "Print", thermal targets | E6a-08 |
| Export batch PDF | `BatchPanel.svelte:217-231`, `batch-pdf.ts` with pdf-lib, no progress or stop in the UI (no `call` is passed) | E5's `pdf` adapter; a PDF output bound to Download | E5, E6a-10 |
| Label sheet: 300 DPI raster PDF, A4 or Letter, no marks, every record, new tab to print | Review "Label sheet", `SheetPanel.svelte`, `sheet::pdf` | label sheet outputs, imposed vector PDF on any paper with marks, chosen records and quantities, system print | E6a-03 to E6a-05, E6a-11, E6a-13 |
| Route select and route preference | `App.svelte:711-719`, `defaultRoute` | bindings on the device | E6a-07 |
| Direct, local agent and cloud routes | `output/print/`, `integrations/local-agent/`, `integrations/cloud-print/` | thermal targets, same wire | E6a-06 |
| Export PNG, PDF, print PNG, SVG, JSON | Review "Export", File menu, `App.svelte:388-421` | format adapters and the export dialog | E5, E7 |
| La Poste sheets | Review "La Poste sheets" | unchanged in E6a; the `laposte` adapter (plan 5.2) | E5 |
| Google Sheets review and printing | `integrations/google-sheets/` | unchanged in E6a | none |

## Appendix C: what E6a needs from E3, E4, E5 and E7

Their stories are being written beside these, so each need is named by what it
delivers. If one of those epics leaves a need out, the E6a story that needs it
grows by that work or waits for a story that adds it.

| Epic | Delivers | Needed by |
| --- | --- | --- |
| E3 | The editor on the v6 types: pages, `outputs` and `defaultOutput` in the document, a stable document id, and commands with undo on `outputs` | E6a-06, E6a-07, E6a-12 |
| E3 | Converted labels with their thermal output (E1-17), and the thermal printer settings edited on the profile | E6a-06, E6a-12 |
| E3 | The v6 `planSheet` (E2 decision 12) | E6a-03, E6a-04 |
| E3 | The v6 to v5 print projection for the local agent and the cloud until C2 (E1 decision 7) | E6a-06 |
| E3 | The `.mbs` package writer, for shared criterion 5's test | all |
| E4 | The page scene and `renderPage` for any output | E6a-04, E6a-08 |
| E4 | The krilla vector PDF backend for sRGB, grey and spot channels, and mono pages dithered at a dpi | E6a-04, E6a-05, E6a-09 |
| E4 | `Engine.export` for `pdf` with pages, records and copies, progress and cancellation, and its module precached | E6a-04, E6a-09, E6a-10 |
| E5 | The format registry and the `pdf` export adapter, which takes over today's PDF exports, the sheet PDF and the batch PDF among them (plan 5.2, `:826`) | E6a-09, E6a-10, E6a-13 |
| E5 | Open, save and the file exports out of `App.svelte` (E0 Appendix B) | E6a-06 takes the print half |
| E7 | The export dialog, which Review's **Export** opens (group 2, decision 3) | E6a-08 keeps today's Export tab until it lands |
| E7 | Home's **New** with its default outputs, and the `sheet` preferences as the label sheet defaults | E6a-11's "New label sheet output" until then |
| E7 | **Proof**, the meta bar's output and the page panel sections for the active output | E6a-12 leaves "Proof" hidden until then |

## Appendix D: where the plan and other documents disagree with the code

### D.1 The plan

| # | The plan says | The code |
| --- | --- | --- |
| P1 | "Turn `PrinterSdk` into a `PrintTarget` interface" (6.2, `:962-964`). | E1 and E2 already split `PrinterSdk` into `Engine` and `PrinterClient` (`engine/engine.ts`), which E3 adopts. What E6a generalises is `PrintRoute` (`output/print-types.ts:107-137`). The PWA already has an interface named `PrintTarget` (`apps/pwa/src/app/integrations.svelte.ts:62-78`): an option of the route select, not a target with capabilities. E6a-06 replaces it with the output layer's. |
| P2 | System print: `engine.export(pdf)` goes to the browser print dialog (3.7, `:515`), and the dialog "Uses the vector PDF at its exact size" (6.1, `:936`). | No code opens a print dialog: the sheet PDF opens in a new tab and the maker prints from the viewer (`browser-files.ts:56-83`). Browsers choose the scale; the sheet guidance asks for Actual size and Fit to page off (`SheetPanel.svelte:310-313`, `docs/label-sheet-qualification.md:20`), and the sheet plan left new tab or print frame open (`classic-printer-label-sheets-plan.md:1067-1068`). E6a-01 measures it. |
| P3 | Section 1: "Classic A4/Letter label sheets go through PDF" (`:36`). | Through a 300 DPI bilevel raster PDF without marks (`sheet.rs:405-436`, `export.rs:59`); only the legacy raster path, which mb-printer-cli calls, draws cut ticks (`sheet.rs:78`, `:648-686`). The editor's sheets are A4 or Letter only (`normalize.ts:5-8`), while v6 grids take any paper. |
| P4 | ZPL and TSPL arrive in 1.1 (6.2, item 3). | TSPL exists for one model: `Protocol::Tspl` (mb-printer-sdk `capabilities.rs:160`, `protocol.rs:493-530`) prints the PM-241-BT (`printers.json:337-357`), "its supported print subset, not the full TSPL command language" (`docs/protocols/README.md:21`). E6b's TSPL work is for other printers and S8's choice. |
| P5 | `mb-printer-core` has `language/` with a `PageLanguage` trait and `plan/` (3.2). | Neither exists: the protocols are one enum (`capabilities.rs:153-162`) handled in `protocol.rs`, and `page.rs` plans pages (`plan_pages`, `:357-368`). E2 found the same (E2 Appendix D, P8). E6b. |
| P6 | "Where today's settings go when E3 moves the editor to v6": `defaultPrinterId` and `defaultRoute` become the first binding (6, `:896-903`; `output-binding.ts:15-24` says the same). | `output-binding.ts:3-5` says nothing stores or reads a binding before E6a, and `defaultRoute` chooses no route today (set at `App.svelte:143` and `:163`, restored at `:250`, never read). Question 5 gives the move to E6a-07. |
| P7 | 5.2 maps "the sheet PDF and its print window" to the `pdf` adapter (E5, `:826`). | The window is a print path, as `formats/format-adapter.ts:64-65` says ("a `pdf` export that the system output then shows"): E5 moves the bytes, and E6a-09 replaces the window with the `browser-print` target. |
| P8 | X1: Safari, iPadOS and Firefox get system print (10.6). | No test can see a print dialog, and the `engines` job runs only `engine-worker.spec.ts` (`playwright.config.ts:45`, `scripts/engines-test.sh:18`). E6a-09 and E6a-11 add their specs with a stubbed dialog, and question 10 adds device checks. |
| P9 | X3: 1,000 records per job "as today" (10.6). | The sheet path uses every record and ignores the quantity column (`SheetPanel.svelte:81`, `docs/user-guide.md:356-357`), and v5's sheet plan stops at 100 pages (`limits.rs:50`). E6a-04 and E6a-11 use the chosen records, the quantities and 1,000 labels per job. |

### D.2 The SDK documents and the code comments

| # | The document says | The code |
| --- | --- | --- |
| S1 | `OutputBinding` holds the document, the profile, the route and a printer id (E1-08, `output-binding.ts:53-65`). | A thermal profile without a model, which every converted label has, cannot be planned without a model chosen on the device (`App.svelte:429-430`), and the binding has no place for it. E6a-07 adds `model`. |
| S2 | `studio-output-profile.md:52` cites `sheet::plan` at `sheet.rs:354`; `:75` cites `limits.rs:54`. | `pub fn plan` is at `sheet.rs:329`, and `max_sheet_slots: 1_000` at `limits.rs:52`. E6a-03 fixes both. |
| S3 | `output-binding.ts:44` cites `direct.ts:48`; `:19` cites `App.svelte:191`. | The route id is set at `direct.ts:57`, and the printer lookup is at `App.svelte:193`. E6a-07 fixes both. |
| S4 | The schema's `fillOrder` applies to every sheet; the shape sampler fixture sets `column-major` on an explicit sheet (`shape-sampler-sheets.json:113-128`). | v5 keeps an explicit sheet's slots in their order and applies fill order to grids only (`sheet.rs:169-252`). Question 9. |
| S5 | `imposition` and `marks` describe sheets and print marks. | The schema allows both on any kind (only three conditions, `studio-v6.schema.json:858-862`), and "no marks on thermal" is description text. E6a-04 reads `imposition` only for `label-sheet`, and E6a-05 draws no marks on `thermal`. |
| S6 | `ExportRequest` exports "pdf, svg, png or a cut file, with its pages, records and copies" (`engine/engine.ts:282-297`). | `copies` is one number for every record (`:291-292`), and `RecordSelection` (`:173`) does not say whether an index may repeat, so the quantity column, which today's batches and E6a's sheets honour, cannot be expressed. E6a-04 lets indices repeat. |
| S7 | Plan 5.2 (`:826`) and `formats/format-adapter.ts:41-43` cite Export PNG and PDF at `App.svelte:391-392`. | `exportFile` is at `App.svelte:388-399`. Left to E5, whose file it is. |

### D.3 The prototype

| # | The prototype | The code or a decision |
| --- | --- | --- |
| R1 | Density "of 15", from 1 to 15 (`single-inspector.html:17397`, `:18017`). | The schema caps `printer.density` at 8 (S11 of the E1 stories' Appendix C.4), as `protocol::plan` does. E6a-12 offers 1 to 8. |
| R2 | Avery-branded presets (`l7160`, `l7163`, `a5160`, `:16055-16148`). | The catalogue is generic, and a branded preset needs a primary manufacturer specification (`docs/user-guide.md:384-390`). E6a-03 ships generic grids. |
| R3 | Registration marks only on cutter outputs (`:17423-17433`). | Plan 6.2 lists registration marks for 1.0 sheets (item 2) and cutter registration marks for 1.1 (item 4). Question 7. |
| R4 | Review's first slot stepper changes the output (`:18700-18708`). | `ExportRequest.firstSlot` overrides the profile's for one export (`engine.ts:295-296`), and group 2, decision 2 keeps the export dialog's one-off options out of the output. E6a-11 applies the first slot to one print. |
| R5 | The synthetic "System print" target leaves spot channels out (`spots: 'omit'`, `:17962-17973`). | Question 3 recommends the schema's `process` rule instead, so ink spots still print. |

## Questions for the product owner

Each question has a recommended answer.

1. **Where is the line between E6a and E7 for U4 and U5?** Both epics are
   blocked by U4 and U5 (plan 10.4), and plan 8 gives phase 7 "the export
   dialog and the panels that depend on the profile". Recommended: E6a
   builds the Output panel (all of U4: list, new, edit, default, On this
   device, E6a-12) and Review's Print tab (the second half of U5, E6a-08);
   E7 builds the export dialog (the first half of U5), the proof (U6),
   Home's **New** with the default outputs it creates (U1), the meta bar's
   output and the page panel sections that follow it (plan 7). Plan 7's
   "Panels that depend on the profile" (`:980-984`) then means those page
   panel sections, while the same rules (density only for thermal, bleed
   and crop marks for print and PDF) shape E6a-12's form. Until E7's
   dialog lands, Review keeps its Export tab.
2. **May "Open print dialog" open the PDF in a new tab where a browser
   cannot open the dialog directly (E6a-09)?** Recommended: yes, decided per
   browser by E6a-01's measurements. Where a hidden frame prints every page
   at 100%, the button opens the dialog; elsewhere it opens the PDF in a new
   tab with the copy "Choose Print there and keep the scale at 100%", as
   the sheet path does today; the raster fallback is used only if a browser
   can do neither.
3. **Do special channels print through the system print dialog (E6a-09)?**
   An office printer has no cut, white, varnish or foil ink, so a `pdf`
   output with spots kept separate would print its `CutContour` lines in
   their fallback colour. Recommended: through `browser-print` the special
   roles never print and ink spots print in their fallback colour, whatever
   `colour.spots` says: the schema's `process` rule (group 1, decision 8;
   `studio-v6.schema.json:800`), where the prototype's "System print" leaves
   every spot out (Appendix D.3, R5). Review says "Cut lines and other
   special channels are not printed." A download keeps the output's
   setting.
4. **Does Studio write a sheet preset id or its grid into an output
   (E6a-03, E6a-12)?** The schema allows either. Recommended: Studio writes
   the catalogue's grid (`kind: grid`), so a shared design prints the same
   with any catalogue, and the Output panel shows the preset's name when the
   grid matches an entry. A `preset` written by another program still
   prints through the engine's catalogue, whose ids never change geometry.
5. **Who moves `defaultPrinterId` and `defaultRoute` into bindings
   (E6a-07)?** Plan 6 gives it to E3; `output-binding.ts` says nothing stores
   a binding before E6a, and `defaultRoute` chooses no route today.
   Recommended: E6a-07 does it, and E3 leaves both preferences as they are.
6. **What do crop and registration marks look like (E6a-05)?** Recommended:
   crop marks are black lines of 0.25 pt, 5 mm long, starting 3 mm from the
   trim, or at the bleed edge when the bleed is output and wider; a generic
   registration target is a 5 mm circle with a cross at the middle of each
   side; a grid sheet gets its marks in the paper margins only. Marks print
   in black only in 1.0; marks on every plate (the PDF `All` colourant) wait
   for E9 and print shops. With these values a page grows by 8 mm on each
   side.
7. **Are registration marks offered in 1.0 (E6a-05, E6a-12)?** Plan 6.2 lists
   them for 1.0 sheets; the accepted prototype offers them only on cutter
   outputs, which are 1.1. Recommended: follow the prototype in the Output
   panel, and let the engine draw `generic` marks on any print output whose
   file asks for them, so files from 1.1 or other programs print as asked.
8. **What colour does a label sheet output made from a thermal label start
   with (E6a-11)?** Today every sheet is 300 DPI black and white.
   Recommended: Colour (sRGB), so grey images print in grey on an office
   printer; Black and white stays one choice away and gives today's look,
   dithered at 300 DPI.
9. **What does `fillOrder` mean on an explicit sheet (E6a-04)?** v5 fills
   explicit slots in their order, and the shape sampler fixture sets
   `column-major` on one. `fillOrder` has no description
   (`studio-v6.schema.json:836`). Recommended: slots in their order, as v5;
   a description says that `fillOrder` applies to grids and presets, and
   the Output panel disables Fill order for an explicit sheet.
10. **Who checks system print on devices and on paper, and to what
    tolerance (E6a-09, E6a-11)?** No CI job can see a print dialog, and the
    owner waived E2-33's Safari device check. Recommended: CI checks the
    PDF and the click with a stubbed dialog in Chromium, Firefox and WebKit;
    the owner runs E6a-01's checklist once before 1.0 on Safari on macOS,
    Safari on iPadOS and Chrome on Android, and prints the price tags sheet
    on plain paper on one office printer, accepting crop marks and slot
    edges within 1 mm of where they belong. The sheet plan left that
    tolerance as "a measured product decision"
    (`classic-printer-label-sheets-plan.md:1069-1070`), and the
    qualification checklist asks for one (`label-sheet-qualification.md:21`).
