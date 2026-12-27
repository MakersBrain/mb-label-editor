<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E6a stories: outputs, system print and imposition

Epic E6a is phase 6 of the [universal editor plan](../universal-editor-plan.md),
in release 1.0. It gives the editor its output layer: one `PrintTarget`
interface for every way out of a design, output bindings kept on the device,
printing through the browser's print dialog with the vector PDF, and general
imposition, which places a page n-up on sheets of any paper with crop and
registration marks. Review's print tab lists the design's outputs (U5's
print half), and an Output panel lets the maker add, edit and choose them
(U4's Output panel; the meta bar's output and the Output section of the
inspector are E7's, question 1).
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
  a document id, the v6 `planSheet` (E2 decision 12), the v6 to v5 print
  projection (E1 decision 7) and the status bar's Proof mode; it keeps
  today's single selected printer and writes `printer.model` into a
  thermal profile as intent only, leaving bindings to E6a-07, and it
  creates no label sheet output. E4 gives the scene, `renderPage` and the
  vector PDF backend behind `Engine.export`. E5 gives the format registry
  and its `pdf` adapter, which takes over today's PDF exports but not the
  sheet PDF and its print window: plan 5.2 gives those to E5 (`:826`), and
  E6a-11 moves them (Appendix D.1, P7). E7 builds the export dialog, U6's
  Proof view, Home's **New** with its default outputs, the meta bar's
  output and the Output section of the inspector that follows the output
  (question 1 draws the line).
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
    (plan 10.7); the SDK change merges first. A new engine error code joins
    mb-studio-sdk's `fixtures/engine-errors.json` and mb-studio's
    `STUDIO_ERROR_CODES` (`engine/studio-errors.ts:20`).
12. mb-studio-sdk keeps `schema/` and `fixtures/v4` to `fixtures/wasm`
    mirrored in `crates/mb-studio-render/`, and CI fails when they differ
    (`.github/workflows/ci.yml:165-170`; E2 Appendix D, P3). A story that
    changes the schema, `studio-output-profile.md` or a fixture there
    changes both copies.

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
| `OutputProfile` | the v6 schema in mb-studio-sdk; unchanged except one description (question 9) | E6a-04a |
| Who checks each profile field | mb-studio-sdk `schema/studio-output-profile.md`, in both copies (shared criterion 12) | E6a-02, E6a-03, E6a-04a, E6a-05, E6a-07 |
| Sheet preset catalogue | today `packages/studio-editor/assets/sheet-layouts.json`; after E6a one file in mb-studio-sdk, shipped in `@makersbrain/studio-sdk` | E6a-03 |
| Imposition and marks | new `impose` module of `mb-studio-render` (plan 3.2), behind `Engine.export`, `Engine.planSheet` and `Engine.measure`; `docs/engine-api.md` rows | E6a-04a, E6a-04b, E6a-05 |
| Engine error codes | mb-studio-sdk `fixtures/engine-errors.json`, mirrored by mb-studio's `STUDIO_ERROR_CODES` (`engine/studio-errors.ts:20`) | E6a-03, E6a-04a, E6a-05 |
| Mono sheets | the Studio module renders grey, the printer module dithers (mb-printer-core `raster/`), and mb-studio's engine worker composes the two, as for `Engine.planPrint` (`docs/engine-api.md:75-80`) | E6a-04b |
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
"Download"). A non-thermal output starts on its default without asking,
since it has no printer to choose, and "On this device" changes it (Appendix
D.1, P10). A non-thermal output cannot use `local-api` or `cloud-api`
before C2 (E6b): both carry v5 label documents today (E1 Appendix D, P11).
Saving an export to Drive is not a route in 1.0 (Appendix A).

## Order

```text
Track A, SDKs                  E6a-02 (any time, before anything writes media.preset)
(mb-studio-sdk,                E6a-03 -> E6a-04a -> E6a-05 -> E6a-04b
mb-printer-sdk)                E6a-03 task 2 needs E3's v6 planSheet; E6a-04a needs it and E3's materialize
                               E6a-05 and E6a-04b need E4's scene and PDF backend;
                               E6a-05's page marks can start beside E6a-04a
Track B, editor (mb-studio)    E6a-01 (Linux browsers now; device rows with the owner)
                               E6a-06 -> E6a-07 -> E6a-08 -> E6a-09 -> E6a-10 -> E6a-11 -> E6a-13
                               E6a-07 + E6a-08 -> E6a-12a -> E6a-12b -> E6a-13
                               E6a-06 needs E3; E6a-09 needs E6a-01, E4's export and E5's pdf adapter
Where they meet                E6a-05 -> E6a-09 and E6a-10
                               E6a-02 + E6a-03 + E6a-05 -> E6a-12b
                               E6a-04a + E6a-04b -> E6a-11
```

- **Can start now:** E6a-01's Linux rows need only a vector PDF, which S4's
  spike branch writes; its Safari and Android rows wait for the owner's
  devices. E6a-02 needs nothing, and E6a-03 all but its task 2.
- **Waits for E3:** everything in the editor track from E6a-06 on, because
  it works on the v6 document with `outputs`; E6a-03's task 2 and E6a-04a,
  which extend E3's v6 `planSheet` and use its `materialize` counts.
- **Waits for E4 and E5:** E6a-05 and E6a-04b draw through E4's scene and
  PDF backend; E6a-09 and E6a-10 export through E4's `Engine.export` and
  E5's `pdf` adapter.
- **Two agents.** One takes track A (E6a-02, then E6a-03, E6a-04a, E6a-05
  and E6a-04b), the other E6a-01 and then track B. The tracks meet first at
  E6a-09, which needs E6a-05's page marks, then at E6a-12b, which needs
  E6a-03's catalogue, and at E6a-11, which needs both sheet stories.
- **Questions:** E6a-03 and E6a-12b read question 4, E6a-04a question 9,
  E6a-05 questions 6 and 7, E6a-07 question 5, E6a-09 questions 2 and 3,
  E6a-11 question 8, E6a-12a question 1, E6a-12b questions 1, 4, 6, 7 and
  9, and the manual and paper checks question 10.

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
  3. Browsers, and who runs them. The developer runs Chromium and Firefox
     on Linux and the installed app in Chromium (the manifest asks for
     `"display": "standalone"`). Safari on macOS, Safari on iPadOS and Chrome
     on Android need the owner's devices, as E2-33's Safari check did (the
     owner waived that one, `universal-editor-plan.md:1925-1926`); the owner
     also runs Chrome on Windows or macOS where one is at hand. A browser
     nobody can run is recorded as not measured: E6a-09 then uses today's
     way there, the PDF in a new tab, and question 10 lists the gap. For
     each way record: whether the dialog, or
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
- **Depends on:** nothing for the Linux browsers; the owner's time for the
  device rows. E6a-09 needs its decision.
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
     importer's id rule (`preset`, `import_phomemo_paper.py:105-115`) so
     that a continuous stock's id ends in `-roll` (`30x15-roll`,
     `30x12-roll`, and the P12's `30x6-roll`). The importer needs the
     vendor's files (`--devices`, `--local-paper`, `:10-12`), so rewrite the
     committed file once with a transform that applies the same rule to the
     data already in it, so that no other entry changes.
  2. A test in mb-printer-core that every preset id is unique within its
     model, for the Phomemo and the Brother catalogues.
  3. mb-studio-sdk, both copies of `schema/studio-output-profile.md`
     (shared criterion 12): `:117-121` no longer records the duplicates,
     and the count "69 different ids in all" (`:114`) is counted again.
  4. mb-studio: after the pin, the comment on `presetKey`
     (`output/print/stock.ts:9-14`), which joins the id and the shape
     because the ids repeat, says the ids are unique; the key may stay as it
     is. Today the continuous duplicates never reach a stock list, since
     `printablePresets` (`:16-17`) drops continuous stock for printers
     without continuous media, which every Phomemo model is. The Home
     spec's comment and selector for the A30 roll
     (`tests/browser/home.spec.ts:150-152`) name `30x15-roll`.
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
  or reads `media.preset`, in E3 or E6a-12b (E1 Appendix C.4 placed it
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
     (66.675 mm is 66,675 µm), and `a4-4up-a6`, the id the shape sampler
     fixture names (`fixtures/v6/valid/shape-sampler-sheets.json:106-110`):
     portrait A4 (210,000 × 297,000 µm), 2 rows by 2 columns of A6 slots
     (105,000 × 148,000 µm), left margin 0, top margin 500, no gaps.
     Generic grids only: a branded preset needs a primary manufacturer
     specification
     (`docs/user-guide.md:384-390`). A preset holds no fill order, which is
     the profile's.
  2. `impose` resolves a `{ preset }` sheet from the catalogue. A preset
     that is not in it fails the job with `sheet.unknown_preset`, which
     joins `fixtures/engine-errors.json` with its fixed sentence, and
     mb-studio's `STUDIO_ERROR_CODES` (`engine/studio-errors.ts:20`).
     Catalogue ids never change geometry: a corrected sheet gets a new id.
  3. Ship the file in the `@makersbrain/studio-sdk` package, so the editor
     reads the same bytes without a WebAssembly call.
  4. mb-studio: the existing `output/sheets/catalogue.ts` reads the
     package's file instead of
     `packages/studio-editor/assets/sheet-layouts.json`, which is deleted,
     and `normalize.ts`'s `presetToDefinition` (`:18-69`) maps the new
     shape. So does its other caller, the Drive settings check
     (`apps/pwa/src/integrations/google-drive/settings.ts:3-4`, `:39`,
     `:49`), which calls `sheetLayoutPreset` and `presetToDefinition`. The
     `layoutId` of saved sheet preferences (`SheetPreferencesV1`,
     `output/sheets/types.ts:50-55`) keeps naming the same three sheets.
  5. `studio-output-profile.md`, both copies (shared criterion 12): the
     `imposition.sheet.preset` row (`:76`) says where the catalogue is and
     that ids are stable; fix its stale lines (`sheet.rs:354` is now `:329`,
     `limits.rs:54` is now `:52`).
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
- **Depends on:** question 4. Only task 2 needs E3's v6 `planSheet`; the
  others can start now.
- **English copy:** the error sentence "The sheet preset is not one the label
  engine knows." The preset names stay as today ("A4 · 70 × 36 mm · 3 × 8")
  and the new one is "A4 · 105 × 148 mm · 2 × 2".

### E6a-04a Plan v6 sheets in the engine

As a maker printing price tags, I want my tag placed in the slots of a sheet
of any paper size, once for each record and copy, starting at a slot I choose,
so that I can print a full or a part-used sheet on my office printer.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow B, labels unchanged (label sheets).
- **Tasks:**
  1. `impose::plan` for v6, extending E3's `planSheet`: any paper size the
     schema allows; a grid, an explicit sheet or a preset (E6a-03); the
     items are each record's copies of one page; a grid fills across
     (`row-major`) or down (`column-major`); an explicit sheet fills in the
     order of its slots, which a new description on the schema's
     `fillOrder` says (`studio-v6.schema.json:836`, both copies, shared
     criterion 12; question 9; mb-studio regenerates `model/generated.ts`
     with `npm run generate:model-types`);
     `firstSlot` applies to the first sheet only, as in v5
     (`sheet.rs:379-385`); every slot must be the page's size
     (`sheet.label_size_mismatch`, as `sheet.rs:386-395`); a `label-sheet`
     profile must output exactly one page (new code `sheet.one_page`, U4 and
     D5); at most 1,000 slots (rule 11) and 1,000 labels per job (X3,
     `maxBatchLabels`, `output/print/quantities.ts:3`), else
     `sheet.limit_exceeded`.
  2. `planSheet` returns where each item lands, from the code `export` uses
     (E6a-04b), so a preview and the PDF cannot disagree. Update the
     `Engine.planSheet` row of `docs/engine-api.md` (`:74`).
  3. Copies per record. v6 holds the quantity column as `data.quantityField`
     (`studio-v6.schema.json:890`; the price tags fixture sets it,
     `price-tags-batch.json:73-78`), and E3's `materialize` reads it in Rust
     and returns each record's count, the rule `reviewQuantities` keeps in
     TypeScript today (`output/print/quantities.ts:6-27`). `export` applies
     it: with `quantityField` set, each selected record is imposed as many
     times as its count, and `copies` multiplies the count (Review sends 1);
     without it, each record is imposed `copies` times. The rule then has
     one implementation, in Rust (plan section 3, rule 2). `planSheet` keeps
     taking an item count, the total of those counts. Say so in
     `ExportRequest`'s comments (`engine/engine.ts:289-292`) and the
     `Engine.export` row of `docs/engine-api.md` (`:70`). E6a-09's page
     PDFs follow the same rule (Appendix D.2, S6).
  4. `sheet.one_page` joins `fixtures/engine-errors.json` and mb-studio's
     `STUDIO_ERROR_CODES` (`engine/studio-errors.ts:20`), which
     `tests/engine-errors.test.ts` checks against the pinned fixture.
  5. The shape sampler fixture has two pages (`front`, `back`), and its two
     label sheet outputs, `o-a4-preset` and `o-a4-explicit`
     (`shape-sampler-sheets.json:106-128`), name no `pages`, so the one-page
     rule would reject them. Set `"pages": ["front"]` on both, in both
     copies of the fixture (shared criterion 12; Appendix D.2, S8).
  6. `studio-output-profile.md`, both copies: the `pages`,
     `imposition.sheet`, `firstSlot` and `fillOrder` rows name these checks.
- **Acceptance criteria:**
  - For the three presets and the fixture grid, every slot lies where v5's
    `normalize_layout` puts it (`sheet.rs:169-252`), to the micrometre.
  - 50 records on `o-a4`, one copy each, make two sheets of 40 and 10 tags;
    with the first slot at slot 37 they make three sheets of 4, 40 and 6.
  - The price tags fixture's three records, whose `copies` field holds 2, 1
    and 3, give six items in record order: two of the first record, one of
    the second, three of the third.
  - A two-page design on a `label-sheet` profile without `pages` rejects
    with `sheet.one_page`, a slot of another size with
    `sheet.label_size_mismatch`, and 1,001 labels with
    `sheet.limit_exceeded`, natively, in Node and in Chromium.
  - Both of the shape sampler's label sheet outputs plan.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E6a-03; E3's v6 `planSheet` and its `materialize`, which
  reads `quantityField`; question 9.
- **English copy:** the error sentence "A label sheet prints one page of the
  design."

### E6a-04b Draw imposed sheets to PDF

As a maker printing price tags, I want the sheet PDF drawn as vectors, each
tag with its own record, its bleed kept to its slot and the crop marks in the
margins, so that it prints sharp and at exact size on my office printer.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflow B, labels unchanged (label sheets).
- **Tasks:**
  1. The sheet scene: one scene per sheet. Each item is E4's page scene for
     its record, moved to its slot and clipped to the page's trim shape
     (rectangle or round, W1). With `marks.bleed` on, the clip grows by the
     page's bleed as far as it fits: never past the middle of the gap to the
     next slot, nor past the paper's edge, so a sheet without gaps has no
     bleed between slots. The sheet's marks are the segments E6a-05 puts in
     the plan.
  2. `Engine.export` with format `pdf` and a `label-sheet` profile draws the
     sheets through E4's PDF backend: one PDF page per sheet at the paper's
     size, in the profile's colour space (1.0 offers sRGB, grey and mono,
     plan 4.3). Update the `Engine.export` row of `docs/engine-api.md`
     (`:70`).
  3. Mono sheets. Dithering happens only in mb-printer-core's `raster/`
     (plan 3.2, `:231`); the copy the v5 render keeps in the Studio module
     is not reused (Appendix D.1, P12), and the two SDKs do not depend on
     each other. So for a `mono` profile the engine worker
     composes the two modules, as `Engine.planPrint` does
     (`docs/engine-api.md:75-80`): the Studio module renders each sheet as
     a grey raster at the profile's `dpi` (300 when it has none, today's
     sheet resolution), the printer module dithers it with the profile's
     `raster` settings (`raster::prepare` in plan 3.2; `dither` on the grey
     raster today, mb-printer-core `raster.rs:94`), and the Studio module
     writes the dots as the sheet's one image. The worker change is
     mb-studio's. One sheet is rendered, dithered and written before the
     next, so the pixel limit is per sheet: 400 million pixels, v5's limit
     for a whole job (`limits.rs:49`). 100 A4 sheets at 300 DPI, about 870
     million pixels in all, then pass, and v5's 100-page cap
     (`limits.rs:50`) does not apply.
  4. `export` reports progress in sheets and stops within one sheet when its
     signal fires.
  5. PDF fixtures: the price tags fixture's `o-a4` grid (40 tags of
     40 × 25 mm on A4, `price-tags-batch.json:81-103`) with 50 records, and
     the shape sampler's preset and explicit sheets, the explicit one with
     its colour set to `srgb` because CMYK is E9. Each is checked with
     `qpdf --check`, `pdfinfo -box`, `pdftotext` and a poppler render hash.
  6. mb-studio-sdk's CI has no PDF tools today. Install `qpdf` and
     `poppler-utils` at pinned versions in the `rust-tests` job and record
     the versions beside the hashes, or make the same checks in a Rust test
     with hayro, which the PDF import already uses
     (`crates/mb-studio-render/Cargo.toml:88`).
- **Acceptance criteria:**
  - Each record's text can be extracted from the PDF, and an image that
    every record shows is embedded once (`pdfimages -list`).
  - The 50-record `o-a4` PDF has two A4 pages whose crop marks lie where
    the plan puts them (a render at 300 DPI, checked by pixel).
  - X2: 1,000 records on a 10-slot sheet, 100 sRGB sheets, build in under
    30 s in the engine worker at 4x, with rising progress; the same job in
    mono at 300 DPI also passes.
  - Two runs give the same bytes.
- **Test level:** unit, contract, perf.
- **Size:** L.
- **Depends on:** E6a-04a, E6a-05; E4's page scene, its PDF backend and
  `Engine.export` for `pdf`, and the mono composition (Appendix C).
- **English copy:** none.

### E6a-05 Place crop marks, registration marks and bleed

As a maker sending a flyer to an office printer or a print shop, I want crop
marks and the bleed placed outside the trim of each page or slot, so that I
can trim the print cleanly and the print shop knows where to cut.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** workflows A and B.
- **Tasks:**
  1. Pages of `page-print` and `pdf` outputs, drawn through E4's PDF
     backend: with `marks.bleed` the PDF page grows by the page's bleed;
     with crop or registration marks it also grows by the marks' area
     (question 6). The page keeps a trim box at the trim and a bleed box at
     the bleed, as S4's PDF does. A `page-print` output whose page with its
     marks would be larger than both A4 and Letter, in either orientation,
     leaves its marks and bleed out, because an office printer would shrink
     or cut it (question 6); a `pdf` output always keeps them.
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
  5. The plan carries the marks, which `planSheet` cannot today: its request
     (`SheetPlanRequest`, `engine/engine.ts:316-322`) holds only the item
     count, the label size and the imposition, and its result (`SheetPlan`,
     `engine/sdk-types.ts:396-400`, which `engine.ts:64` imports) only the
     placements. The request gains the profile's `marks`, the page's bleed
     and its trim shape; the result gains the mark segments, which are the
     same on every sheet, and how many marks were left out. `measure`'s
     result (`MeasureResult`, `engine.ts:203-207`) gains each output page's
     PDF page size and whether its marks were left out, so Review and the
     Output panel can say so before printing. Update the `Engine.planSheet`
     and `Engine.measure` rows of `docs/engine-api.md` (`:74`, `:68`).
  6. `marks.registration_unsupported` joins `fixtures/engine-errors.json`
     and `STUDIO_ERROR_CODES`, and the `marks.*` rows of
     `studio-output-profile.md` (`:72-73`, both copies) name these checks.
- **Acceptance criteria:**
  - The leaflet fixture's "Print shop PDF" (`leaflet-a5.json:466-475`, A5
    with 3 mm bleed, crop and bleed on) gives a 164 × 226 mm media box with
    the trim box 8 mm and the bleed box 5 mm inside it.
  - An A4 page as a `page-print` output with crop marks prints at A4
    without marks, and `measure` says the marks were left out; as a `pdf`
    output it gives a 226 × 313 mm page.
  - The price tags sheet's plan puts every mark segment in the paper
    margins and none inside the block of slots. The two A4 presets, with
    margins of 0 to 4.5 mm, plan no crop marks and report them left out;
    the Letter preset's side marks are shortened to about 4.9 mm.
  - Outputs without marks keep their page size; a converted label's thermal
    output, with `registration: generic`, prints the same plan bytes as
    before.
  - `silhouette` rejects with its code and sentence.
  - Two runs give the same bytes.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E4's PDF backend for the page marks, which can start
  beside E6a-04a; E6a-04a for the sheet marks, which extend its plan;
  questions 6 and 7.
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
       records?: RecordSelection; // each record's copies follow quantityField (E6a-04a)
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
     printing too (`App.svelte:151-160`); `QueueNotices`
     (`integrations.svelte.ts:52-59`) moves with the interface. The printer
     panel's Print button (`ui/components/DirectPrintPanel.svelte:268`,
     mounted at `App.svelte:737-749`), which calls `printCurrentLabel`
     itself, prints through `OutputService` too: the design's default output
     when it is thermal, else its first thermal output. La Poste
     (`App.svelte:531-542`) prints a thermal job that is not the design's,
     through the route and printer model E6a-07 keeps as the last used for
     a thermal output on this device. Open, save and the file exports move
     with E5's registry (plan 5.2), which, with this task, completes the row
     of E0's Appendix B that left `App.svelte`'s output code for E6a.
  5. Export the new types from `/output` (`output/index.ts`) and list them
     in `tests/layer-entry-points.test.ts`.
- **Acceptance criteria:**
  - Labels unchanged: every E2-02 record gives the same plan bytes through
    the wrapped routes, and the print specs pass as they are
    (`editor.spec.ts:1876`, `cloud-print.spec.ts`, `local-api-process.spec.ts`,
    `m110s.spec.ts`, `engine-worker.spec.ts:268`).
  - A job whose route does not serve its kind is refused before any render,
    with the copy below.
  - Neither `App.svelte` nor `DirectPrintPanel.svelte` calls a `PrintRoute`
    method, `printCurrentLabel` or `executeHeldBatch`; the host's test shows
    the targets in today's order: local service, direct browser, cloud.
  - La Poste prints the same plan bytes as before through the last thermal
    route and model.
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

- **Repository:** mb-studio, and one document in mb-studio-sdk.
- **Serves:** workflows A and B, labels unchanged.
- **Tasks:**
  1. Store bindings in the preferences: `EditorPreferences`
     (`src/preferences.ts:10-20`) gains the bindings, keyed by document id
     and profile id (E1 question 6), and the route last used for each kind
     and printer model. They are saved with `App.svelte`'s `preferences()`
     (`:257-269`) and stay out of the settings snapshot that Drive backs up
     (`portable`, `apps/pwa/src/integrations/google-drive/settings.ts:66-84`),
     since they name this device's printers. Export `output-binding.ts` from
     `/output`, and fix its stale lines (`direct.ts:48` is now `:57`,
     `direct.ts:44` is now `:43`, `App.svelte:191` is now `:193`). Rewrite
     its header (`:1-33`), which says both that "Nothing stores or reads a
     binding before E6a" (`:3-5`) and that today's settings move "when E3
     moves the editor to v6" (`:15-16`; Appendix D.2, S10): E6a-07 stores
     bindings and moves the settings, and E3 keeps today's single selected
     printer.
  2. Add `model?: string` to `OutputBinding`: the printer model this device
     uses for a thermal profile that names none, as a converted label's does
     (U4, "No model"). Planning needs a model (`print()` throws "Select a
     printer model." without one, `App.svelte:429-430`), and the E1 binding
     has no place for it (Appendix D.2, S1). mb-studio-sdk's
     `studio-output-profile.md`, "A thermal profile with no model"
     (`:133-152`, both copies), says that the binding's `model` supplies
     what the profile leaves out.
  3. A binding's route must be one its kind allows ("Routes by output
     kind"). The first time a profile prints on a device, a thermal output
     is proposed the route last used for the same kind and model and asks
     once (plan 6); a print kind starts on its default without asking
     (Appendix D.1, P10).
  4. Move `defaultPrinterId` and `defaultRoute` (`preferences.ts:15-16`)
     into the first binding of a design's thermal output, as
     `output-binding.ts:17-24` describes, then stop writing them
     (question 5). Today `defaultRoute` is set (`App.svelte:143`, `:163`),
     restored (`:250`) and saved (`:264`), but nothing reads it to choose a
     route.
  5. The default output, used by the app bar, Review (E6a-08) and the
     Output panel (E6a-12a): `defaultOutput` when it names an output Studio
     shows, else the first output it shows. The schema's own fallback, "the
     first profile" (`studio-v6.schema.json:36`), can be a hidden cutter
     output: the sticker fixture lists `o-silhouette` first and has no
     `defaultOutput` (`sticker-print-and-cut.json:84`).
  6. The app bar (`App.svelte:711-735`) follows the default output. For a
     thermal output, "Print route" lists the thermal routes, "Printer model"
     shows, and both set that output's binding. For a label sheet, page
     print or PDF output, "Print route" lists "System print dialog" and
     "Download" and the model select is hidden; for an image output, only
     "Download". The primary button prints the default output through its
     binding: the current record once, as today. The Print menu's first
     item (`App.svelte:696-700`, today "{Print|Queue print} current label
     via {route}") names the output.
  7. When a design is saved, bindings for profiles it no longer has are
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
  - The price tags fixture (default `o-a4`, a label sheet) shows "System
    print dialog" in the app bar and no model select; the sticker fixture's
    default is "Sticker shop PDF".
  - Bindings are not in the Drive settings backup.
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
  - Print menu (new): "Print “{output name}” via {route label}" or "Queue
    print “{output name}” via {route label}".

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
     `image` and `cut` (U5; group 2, decision 4), in document order, each
     with its target and its route or "Not set on this device"; the choice
     starts at the default output (E6a-07). When the design has no
     `page-print` or `pdf` output, the list ends with "System print", which
     prints every page in colour without marks and is not saved in the
     design (the prototype's `printTargets`,
     `single-inspector.html:17958-17985`). When the default output is not
     listed (an image output, or one whose target is not registered yet),
     the choice starts at the first target listed. Arrow keys move the
     choice.
  3. Only outputs that a registered target serves are listed:
     `targetsFor(profile)` (E6a-06) finds none for `page-print` and `pdf`
     until E6a-09 and E6a-10 register `browser-print` and `download`, and
     none for `label-sheet` until E6a-11 adds it to those targets' kinds.
     So until then those outputs and "System print" are not listed, and the
     "Label sheet" tab keeps today's sheet path.
  4. What prints is chosen the same way for every target (U5, D5): the
     records chosen in Data ("Choose" opens Data), "Copies per record" or
     the quantity column with today's `QuantityReview`
     (`ui/components/BatchPanel.svelte:267-276`), and for `page-print` and
     `pdf` targets a page range.
  5. Thermal targets bring today's settings: printer, media, the zone layout
     and the continuous options (`BatchPanel.svelte:282-340`), "Print N
     labels", progress and "Stop batch" (`:247-255`, `:354`). The panel
     hides what the target's capabilities leave out.
  6. "Manage outputs" opens the Output panel (E6a-12a), and is hidden until
     E6a-12a lands.
  7. The preview: thermal as today; other outputs through E4's `renderPage`
     for the chosen record and output.
  8. The user guide's batch steps (`docs/user-guide.md:264-269`) describe
     the Print tab.
- **Acceptance criteria:**
  - The price tags fixture lists "M110 40 × 25"; a converted label lists
    its thermal output. E6a-09 and E6a-11 add the other targets.
  - The sticker fixture's cutter output is not listed and is still there
    after a save.
  - A batch printed to a thermal target gives the plan bytes of today's
    "Print batch", with the same progress and stop.
  - Screen readers name each target "{output name}, {target name}, {route}";
    Tab reaches the list and the arrow keys move the choice; the rows are
    44 px with a coarse pointer at 390 × 844.
  - `editor.spec.ts:2896` ("Review is a page with every output …") passes,
    updated for the tab names.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E6a-06, E6a-07; E4's `renderPage`; E3's `materialize`
  counts for the quantity column.
- **English copy** (from the prototype unless noted):
  - Tab "Print"; menu item "Print…" (new).
  - Radio group "Print to"; each row "{output name}" over
    "{target name} · {route}" (`single-inspector.html:18007-18008`). The
    target names are "System print dialog" for page print and PDF outputs
    and for "System print", "Thermal printer" and "Label sheet"
    (`:17988-17991`). The route is "Vector PDF" for the system print dialog,
    as the prototype shows, "Download" for an output bound to Download
    (new; Appendix D.3, R6), the thermal route's name, or "Not set on this
    device".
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
  1. The `browser-print` target (plan section 6), registered for
     `page-print` and `pdf` outputs and for the "System print" entry:
     `prepare` builds the PDF in the engine worker through E5's `pdf`
     adapter, with the profile, pages, records and copies (`ExportOptions`,
     plan 5.2), each record repeated by its quantity as E6a-04a defines;
     `submit` opens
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
     `output/print/batch-pdf.ts:14`), refused before any render. A two-page
     leaflet thus prints at most 500 records at a time (Appendix D.1, P12).
  5. The app bar's primary button prints a `page-print` or `pdf` default
     output through its binding: every page of the current record.
  6. Specs: in Chromium with the dialog stubbed, checking that the stub was
     reached from the click and that the PDF has the expected page count
     and page boxes; the same spec in the `engines` job (add it to the
     Firefox and WebKit `testMatch`, `playwright.config.ts:45`, and to
     `scripts/engines-test.sh:18`).
  7. Offline: `test:pwa-release` prints the leaflet offline right after
     install, with no export before it. E2's question 11 recommends that
     "Editing, export and printing work offline from the first visit"
     (`e2-sdk-split.md:2533-2538`), and the owner accepted it (`:2614-2615`),
     so E4's PDF backend must be precached as E2-27 precaches the engine.
  8. The user guide gets a section "Printing on an office or home printer";
     the device guide says that system print needs no pairing and works in
     every supported browser.
- **Acceptance criteria:**
  - The leaflet lists "Office printer" and "Print shop PDF"; the price tags
    fixture lists "M110 40 × 25" and "System print"; a converted label lists
    its thermal output and "System print".
  - The leaflet's "Office printer" output (page print, no marks) with 50
    records prints as a 100-page PDF in record order, each page
    148 × 210 mm, built in under 30 s at 4x with rising progress (X2), with
    selectable text. Its "Print shop PDF" output, printed the same way,
    gives 164 × 226 mm pages with crop marks (E6a-05).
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
  `Engine.export` for `pdf` with progress and cancellation, precached; E3's
  `materialize` counts; questions 2 and 3.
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
  1. The `download` target, registered for `page-print`, `pdf` and `image`
     outputs: it builds the file through E5's adapter for the output, the
     `pdf` adapter with the output as it is (its spot channels, marks and
     bleed) or the image adapter at the output's resolution, and saves it
     with `downloadBytes`, with E6a-09's progress and "Stop".
  2. The file is named "{design title} - {output name}" with the format's
     extension, and "Untitled" for an empty title, as the print PNG export
     names its file (`App.svelte:415-416`).
  3. In Review, a target bound to Download shows "Download PDF" instead of
     its print button, for every kind that allows `download`.
- **Acceptance criteria:**
  - The leaflet's "Print shop PDF" downloads with crop marks and bleed (the
    boxes of E6a-05) as "{title} - Print shop PDF.pdf"; no window opens.
  - Progress shows for a 100-page file, and "Stop" leaves no download.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E6a-05, E6a-08, E6a-09 (its progress and "Stop"); E5's
  `pdf` and image adapters.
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
     binding: `label-sheet` joins the kinds of the `browser-print` target
     (E6a-09) and the `download` target (E6a-10), whose PDF is E6a-04b's.
     The "Label sheet" tab goes.
  2. This moves the sheet PDF and its print window out of
     `SheetPanel.svelte` (`exportSheetPdf` at `:161-176`,
     `openPdfInNewWindow` at `:198`), which plan 5.2 gave to E5's `pdf`
     adapter (`:826`; Appendix D.1, P7): the label sheet target builds the
     sheet through `Engine.export` with the label sheet profile (E6a-04b)
     and prints it through `browser-print` or `download`. E6a-13 deletes
     the panel.
  3. The first slot applies to this print only: it starts at the output's
     `firstSlot` and travels as `ExportRequest.firstSlot`
     (`engine.ts:295-296`). "Crop marks" changes the output, an edit that
     undo reverses, as in the prototype.
  4. The preview draws the first sheet from `planSheet`: every slot, the
     first slot and the placed records (E6a-04a), and the crop marks and
     how many were left out (E6a-05), with the number of sheets and labels.
  5. What prints: the records chosen in Data, with the quantity column or
     "Copies per record", or copies of the current page when the design has
     no records; at most 1,000 labels. Today the sheet uses every record and
     ignores quantities (`SheetPanel.svelte:81`, `docs/user-guide.md:356-357`).
  6. A one-page design with no label sheet output offers "New label sheet
     output". It opens E6a-12b's form for a new label sheet, filled from the
     `sheet` preferences (layout and fill order, `preferences.ts:18`) and
     the design's page; until E6a-12b lands it adds an output named "Label
     sheet" with those values. Its colour follows question 8.
  7. The Print menu's "Label sheet…" (`App.svelte:703`) opens the Print tab
     on the first label sheet output, or on the offer of task 6.
  8. The user guide's "Printing on label sheets" (`docs/user-guide.md:347-398`)
     describes outputs, any paper, crop marks, colour and part-used sheets.
- **Acceptance criteria:**
  - The price tags fixture lists "A4 sheet, 4 × 10", "M110 40 × 25" and
    "System print".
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
  - X2: 1,000 records on a 10-slot sRGB sheet print as 100 sheets in under
    30 s at 4x, with rising progress.
  - The spec runs in the `engines` job.
  - Paper: question 10's plain-paper check of the price tags sheet passes
    on one office printer (`docs/label-sheet-qualification.md:49-73`).
- **Test level:** unit, browser, engines, perf, paper.
- **Size:** L.
- **Depends on:** E6a-04a (the preview), E6a-04b (the PDF), E6a-05,
  E6a-09, E6a-10; question 8.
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
    {sheets} sheets. Check that the scale is 100% before printing.", or,
    where E6a-01 chose the new tab, "PDF opened in a new tab: {labels}
    labels on {sheets} {paper} sheets. Choose Print there and keep the
    scale at 100%." (new; the paper is "A4", "Letter" or
    "{width} × {height} mm").
  - "Some crop marks do not fit in the paper margins and are left out."
    (new).

### E6a-12a List a design's outputs and choose the default

As a maker, I want to see my design's outputs, choose which one prints by
default and remove one I no longer need, so that the app bar and Review start
where I expect.

- **Repository:** mb-studio.
- **Serves:** workflows A and B, labels unchanged.
- **Tasks:**
  1. The Output panel (U4, `#output`): the list "Outputs in this design",
     each with its kind, a summary and a "Default" badge; "Set default"
     (`defaultOutput`); "Delete", which is disabled for the last output (the
     schema needs one, W10); and "On this device" (E6a-07). Cutter outputs
     are not listed (shared criterion 6). The panel's "Proof" entry opens
     E7's Proof view and stays hidden until then (the status bar's Proof
     mode is E3's); "New output" and "Edit" come with E6a-12b.
  2. The badge, "Set default" and a deleted default follow E6a-07's default
     output: `defaultOutput` when it names an output Studio shows, else the
     first output it shows.
  3. Every change is a document command on `outputs` and `defaultOutput`,
     with undo, redo and autosave, and the result validates like any edit.
  4. The panel opens from Review's "Manage outputs" (E6a-08) and from the
     document menu ("Outputs…"). The meta bar's output and the Output
     section of the inspector are E7's (question 1).
  5. The user guide gets an "Outputs" section.
- **Acceptance criteria:**
  - The sticker fixture lists only "Sticker shop PDF", marked "Default",
    and still holds its cutter output after a save.
  - "Set default" changes what the app bar prints.
  - Deleting an output and saving drops its binding (E6a-07); undo before
    the save brings both back.
  - Screen readers name each output "{name}, default, {summary}"; every
    control is 44 px with a coarse pointer.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E6a-07, E6a-08; question 1.
- **English copy** (from the prototype unless noted):
  - Panel "Output"; list "Outputs in this design"; badge "Default"; "Set
    default", "Default" (disabled), "Delete" (new); menu item "Outputs…"
    (new).
  - Kind names in the summaries: "Thermal label", "Label sheet", "Page
    print", "PDF", "Image".
  - Delete disabled: "A design keeps at least one output." (new).

### E6a-12b Add and edit an output

As a maker, I want to add an output and change its settings, so that one
design can go to a thermal printer, a sheet of labels and a PDF without being
edited.

- **Repository:** mb-studio.
- **Serves:** workflows A and B, labels unchanged.
- **Tasks:**
  1. "New output" offers Thermal label, Label sheet, Page print, PDF and
     Image; Cutter is hidden (D3). "Edit" opens the same form.
  2. The form shows only the fields of its kind (U4): name; colour (Colour,
     Grey or Black and white; none for thermal); thermal (printer model or
     "No model", resolution, label size from the model's media presets by
     id, continuous roll with its length mode and fixed length, density 1 to
     8); label sheet (a catalogue sheet from E6a-03 or a custom grid on any
     paper size, fill order, first slot, crop marks, and the page to print,
     offered only among pages the slot size); page print and PDF (include
     bleed, crop marks, spot channels); image (resolution); dithering and
     threshold for every black and white output (group 2, decision 1); and
     the pages, for every kind but label sheet. The thermal fields reuse the
     controls that edit the thermal profile after E3.
  3. Registration marks show only for cutter outputs, so never in 1.0
     (question 7). Fill order is disabled for an explicit sheet (question
     9). For a page print output whose marks E6a-05 leaves out, the form
     says so, from `measure` (question 6).
  4. Every change is a document command, with undo, redo and autosave, and
     the result validates like any edit (rule 11: at most 1,000 slots).
  5. Choosing a catalogue sheet writes what question 4 decides.
- **Acceptance criteria:**
  - Each kind's form shows only its fields; a label sheet with no page of
    the slot size cannot be saved and says why.
  - A new output appears in Review's Print tab once its target exists.
  - Undo removes a new output, and the save drops its binding.
  - The converted label's thermal output shows "No model" and its
    resolution.
  - Density offers 1 to 8, the schema's range, not the prototype's 15
    (Appendix D.3, R1).
  - Every control is 44 px with a coarse pointer and has a name.
  - The saved design passes the engine's v6 validation.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E6a-12a, E6a-02, E6a-03, E6a-05; questions 1, 4, 6, 7
  and 9.
- **English copy** (from the prototype unless noted):
  - "New output", "Edit".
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
  - Page print with marks left out (new): "With its crop marks this page is
    {w} × {h} mm, larger than A4 and Letter. An office printer would shrink
    or cut it, so the marks and bleed are left out here. A PDF output keeps
    them."
  - Image: "Resolution" with 150, 300 and 600.
  - Black and white: "Dithering", "Threshold {n} of 255", "The default for
    every page of this output. An image can set its own."
  - "Pages: all" or "Pages: {n} of {total}"; "Add output", "Save output",
    "Make it the default".

### E6a-13 Retire the old sheet and print paths

As the Studio developer, I want the old sheet panel, its print window and the
duplicate catalogue gone once outputs print, so that each output has one path
and the guides describe that path.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Delete `ui/components/SheetPanel.svelte`, the `sheetOutput` snippet
     (`App.svelte:520-530`), the sheet panel's line in
     `formats/format-adapter.ts:64-65`, and `openPdfInNewWindow` with its
     test if E6a-09 no longer uses it. `SheetPreferencesV1` stays, as the
     defaults for a new label sheet output (E7, plan 6). The editor's v5
     `exportSheetPdf` (`engine/printer-sdk-adapter.ts:573-598`) is not this
     story's: E3 removes it with the rest of the v5 code (Appendix C).
  2. `SheetPanel` is a public export of the editor package
     (`src/index.ts:103`). Removing it is a breaking change to the package:
     the release notes say so, and `test:package` drops it.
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
- **Depends on:** E6a-11, E6a-12b.
- **English copy:** none new.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E6a-01 | Measure how each browser prints a PDF | mb-studio | M | none (device rows: the owner) |
| E6a-02 | Make media preset ids unique within a printer model | mb-printer-sdk, mb-studio-sdk, mb-studio | S | none |
| E6a-03 | One sheet catalogue, in the engine | mb-studio-sdk, mb-studio | M | E3 (task 2 only) |
| E6a-04a | Plan v6 sheets in the engine | mb-studio-sdk, mb-studio | M | E6a-03, E3 |
| E6a-04b | Draw imposed sheets to PDF | mb-studio-sdk, mb-studio | L | E6a-04a, E6a-05, E4 |
| E6a-05 | Place crop marks, registration marks and bleed | mb-studio-sdk, mb-studio | M | E6a-04a, E4 |
| E6a-06 | Build output targets in the output layer | mb-studio | L | E3 |
| E6a-07 | Keep output bindings on this device | mb-studio, mb-studio-sdk (one document) | M | E6a-06 |
| E6a-08 | List the outputs in Review's print tab | mb-studio | L | E6a-06, E6a-07, E3, E4 |
| E6a-09 | Print to the system print dialog | mb-studio | L | E6a-01, E6a-05, E6a-08, E3, E4, E5 |
| E6a-10 | Save an output as a file | mb-studio | S | E6a-05, E6a-08, E6a-09, E5 |
| E6a-11 | Print label sheets from an output | mb-studio | L | E6a-04a, E6a-04b, E6a-05, E6a-09, E6a-10 |
| E6a-12a | List a design's outputs and choose the default | mb-studio | M | E6a-07, E6a-08 |
| E6a-12b | Add and edit an output | mb-studio | L | E6a-12a, E6a-02, E6a-03, E6a-05 |
| E6a-13 | Retire the old sheet and print paths | mb-studio | M | E6a-11, E6a-12b |

| Size | Stories | Count |
| --- | --- | --- |
| S | E6a-02, E6a-10 | 2 |
| M | E6a-01, E6a-03, E6a-04a, E6a-05, E6a-07, E6a-12a, E6a-13 | 7 |
| L | E6a-04b, E6a-06, E6a-08, E6a-09, E6a-11, E6a-12b | 6 |

That is 15 stories, about 21 to 34 developer days, counted as in E0 to E2 (S as
one day, M as one to two, L as two to three). Six change more than one
repository and need linked issues and PRs (shared criterion 11): E6a-02,
E6a-03, E6a-04a, E6a-04b and E6a-05, whose SDK change merges before
mb-studio's, and E6a-07, which changes one document in mb-studio-sdk. Once E3
has landed, the longest chain is E6a-06, E6a-07, E6a-08, E6a-09, E6a-10,
E6a-11 and E6a-13 (1 S, 2 M and 4 L), about 11 to 17 days, and E6a-09 also
waits for E4's export and E5's `pdf` adapter. Track A (E6a-03, E6a-04a,
E6a-05 and E6a-04b: 3 M and 1 L, about 5 to 9 days) fits beside it, and
E6a-01's Linux rows, E6a-02 and most of E6a-03 can be done before E3.

## Appendix A: deferrals to E6, E6a and outputs, and where each went

Every line of the plan, its handoff, the E0, E1 and E2 stories and the SDK
documents that leaves work to E6, E6a, phase 6 or "outputs":

| Source | What it leaves | Where it went |
| --- | --- | --- |
| Plan 6, routes (`browser-print` and `download` "come with E6a") | the two routes | E6a-07, E6a-09, E6a-10 |
| Plan 6.2, release 1.0 item 1 | browser print dialog with the vector PDF | E6a-01, E6a-09 |
| Plan 6.2, release 1.0 item 2 | n-up and label sheets on any paper, with crop and registration marks | E6a-03, E6a-04a, E6a-04b, E6a-05, E6a-11; registration marks in the Output panel: question 7 |
| Plan 6.2, items 3 and 4 | ZPL and TSPL; print-and-cut and cut exports | E6b (release 1.1) |
| Plan 6.2, items 5 to 7 | IPP Everywhere, ESC/POS, cutter languages | later, as the plan says |
| Plan 6.2, "Turn `PrinterSdk` into a `PrintTarget`" | targets with capabilities and prepare, preview, submit; hide what a target cannot use | E6a-06 (capabilities), E6a-08 (hiding); Appendix D.1, P1 |
| Plan 6.2, cloud job contract | rendered pages and a profile in the cloud job | E6b (C2); non-thermal outputs cannot use the cloud in 1.0 |
| Plan 8, phase 6, "Add page languages to `mb-printer-core/language/`" | the `PageLanguage` trait and new languages | E6b: 1.0 adds no language, so the trait arrives with the first new one; Appendix D.1, P5 |
| Plan 3.4 and 3.7, `OutputService`, `ExportService`, `PrintService` in `output/` | the output services | E6a-06 (`OutputService` with print targets); file export runs through E5's registry, and E6a-10's `download` target calls it |
| Plan 3.7, "file engine.export -> download or Drive save" (`:513`) | the file branch of `OutputService` | the download: E6a-10. Saving an export to Drive is not a route in E6a ("Routes by output kind"): it belongs with E7's export dialog, beside today's Drive save of the design, and has no story yet |
| Plan 3.5, output sections in the Inspector | sections for the output profile | E7 ("panels that depend on the profile", plan 7); question 1 |
| Plan 7, batches (D5) | each record a full copy of every page; one batch to a PDF, n-up sheets or a thermal job | E6a-04a, E6a-04b, E6a-06, E6a-08, E6a-09, E6a-11 |
| Plan 10.4, U4 and U5 block E6a | output profiles, Review's print tab | E6a-08, E6a-12a, E6a-12b; the export dialog, the meta bar's output and the Output section of the inspector are E7's (question 1) |
| Plan 5.2 (`:826`), "the sheet PDF and its print window" to the `pdf` adapter (E5) | moving the sheet PDF out of `SheetPanel.svelte` | E6a-11, with E6a-04b's export; E5 leaves it out (Appendix D.1, P7) |
| Handoff 2026-12-21 (E1-08) and E1 Appendix C.4, "a sheet preset catalogue (E7, E6a)" | one catalogue and its check | E6a-03; E7 offers it in Home; question 4 |
| Handoff 2026-12-21 (E1-08) and E1 Appendix C.4, Phomemo ids that repeat, "mb-printer-core, before E6a reads `media.preset`" | unique preset ids | E6a-02 |
| E1-08, "E6a can bind profiles to printers"; `output-binding.ts:3-5` | storing and reading bindings; exporting the types | E6a-07 |
| E1 "Where each contract lives", C2 and C5 belong to E6b | cloud job v2, matrix cells | E6b |
| E1 question 7 and Appendix D, P11 | a v6 to v5 print projection until C2 | stays in E3 and E6b; E6a's thermal targets send what E3 sends |
| E2 Appendix C, "contract C2 (E6b) changes its job format later" | mb-print-cloud's job format | E6b |
| E2 Appendix D, P8, "`language/` and `plan/` are phase 6" | printer modules | E6b, as plan 8 above |
| E0 Appendix B, `App.svelte`'s "open, save, export, preview, print" move "into `output/` services in E6a" | the PWA's output code | E6a-06 takes print, batch print and their options; open, save and file export move with E5's registry (plan 5.2's table) |
| `studio-output-profile.md:39-41`, the v6 job glue comes with phase 4 and E6a | v6 jobs | E6a-06 (targets), E6a-04b (imposed export) |
| `studio-output-profile.md:63`, "the job's route must suit the kind (E6a)" | the kind check | E6a-06, E6a-07 ("Routes by output kind") |
| `studio-output-profile.md:64`, one page per label sheet "is the editor's to keep (E6a, E7)" | the one-page rule | E6a-12b (editor), E6a-04a (`sheet.one_page`) |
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
| Print the current label through the selected route | `App.svelte:422-458`, the app bar `:711-735`, the Print menu `:696-701`, the printer panel's Print (`DirectPrintPanel.svelte:268`) | the default output through its binding; the printer panel prints the design's thermal output | E6a-06, E6a-07, E6a-09 |
| Batch printing | Review "Print labels", `BatchPanel.svelte` | Review "Print", thermal targets | E6a-08 |
| Export batch PDF | `BatchPanel.svelte:217-231`, `batch-pdf.ts` with pdf-lib, no progress or stop in the UI (no `call` is passed) | E5's `pdf` adapter; a PDF output bound to Download | E5, E6a-10 |
| Label sheet: 300 DPI raster PDF, A4 or Letter, no marks, every record, new tab to print | Review "Label sheet", `SheetPanel.svelte`, `sheet::pdf` | label sheet outputs, imposed vector PDF on any paper with marks, chosen records and quantities, system print | E6a-03, E6a-04a, E6a-04b, E6a-05, E6a-11, E6a-13 |
| Route select and route preference | `App.svelte:711-719`, `defaultRoute` | bindings on the device | E6a-07 |
| Direct, local agent and cloud routes | `output/print/`, `integrations/local-agent/`, `integrations/cloud-print/` | thermal targets, same wire | E6a-06 |
| Export PNG, PDF, print PNG, SVG, JSON | Review "Export", File menu, `App.svelte:388-421`, Export JSON `:305-317` | format adapters and the export dialog | E5, E7 |
| La Poste sheets | Review "La Poste sheets", which prints through the selected route and printer (`App.svelte:531-542`) | the `laposte` adapter (plan 5.2); it prints through the route and model last used for a thermal output on this device | E5, E6a-06 |
| Google Sheets review and printing | `integrations/google-sheets/` | unchanged in E6a | none |

## Appendix C: what E6a needs from E3, E4, E5 and E7

Their stories are being written beside these, so each need is named by what it
delivers. If one of those epics leaves a need out, the E6a story that needs it
grows by that work or waits for a story that adds it.

| Epic | Delivers | Needed by |
| --- | --- | --- |
| E3 | The editor on the v6 types: pages, `outputs` and `defaultOutput` in the document, a stable document id, and commands with undo on `outputs` (Page setup's output edits are such commands) | E6a-06, E6a-07, E6a-12a, E6a-12b |
| E3 | Today's single selected printer kept through the switch to v6, and `printer.model` written into a thermal profile as intent only; no bindings | E6a-07 |
| E3 | The editor's v5 `exportSheetPdf` removed with the rest of the v5 code (`engine/printer-sdk-adapter.ts:573-598`) | E6a-13 |
| E3 | Converted labels with their thermal output (E1-17), and the thermal printer settings edited on the profile | E6a-06, E6a-12b |
| E3 | The v6 `planSheet` (E2 decision 12) | E6a-03 (task 2), E6a-04a |
| E3 | `materialize` reading `data.quantityField` in Rust and returning each record's copy count | E6a-04a, E6a-08, E6a-09 |
| E3 | The v6 to v5 print projection for the local agent and the cloud until C2 (E1 decision 7) | E6a-06 |
| E3 | The `.mbs` package writer, for shared criterion 5's test | all |
| E4 | The page scene and `renderPage` for any output | E6a-04b, E6a-08 |
| E4 | The krilla vector PDF backend for sRGB, grey and spot channels | E6a-04b, E6a-05, E6a-09 |
| E4 | Mono output: the Studio module renders a grey raster at the profile's dpi, the printer module dithers it (mb-printer-core `raster/`, the only place dithering happens, plan 3.2), and the Studio module writes the dots into the PDF; the engine worker composes the two modules as it does for `Engine.planPrint` (`docs/engine-api.md:75-80`) | E6a-04b, E6a-09 |
| E4 | `Engine.export` for `pdf` with pages, records and copies, progress and cancellation, and its module precached | E6a-04b, E6a-09, E6a-10 |
| E5 | The format registry and the `pdf` export adapter, which takes over today's PDF exports, the batch PDF among them; the sheet PDF and its print window are E6a-11's (plan 5.2, `:826`; Appendix D.1, P7) | E6a-09, E6a-10, E6a-11 |
| E5 | Open, save and the file exports out of `App.svelte` (E0 Appendix B) | E6a-06 takes the print half |
| E7 | The export dialog, which Review's **Export** opens (group 2, decision 3) | E6a-08 keeps today's Export tab until it lands |
| E7 | Home's **New** with its default outputs, and the `sheet` preferences as the label sheet defaults | E6a-11's "New label sheet output" until then |
| E7 | U6's **Proof** view, the meta bar's output and the Output section of the inspector for the active output | E6a-12a leaves its "Proof" entry hidden until then |
| E7 | Saving an export to Drive (plan 3.7) | no E6a story (Appendix A) |

## Appendix D: where the plan and other documents disagree with the code

### D.1 The plan

| # | The plan says | The code |
| --- | --- | --- |
| P1 | "Turn `PrinterSdk` into a `PrintTarget` interface" (6.2, `:962-964`). | E1 and E2 already split `PrinterSdk` into `Engine` and `PrinterClient` (`engine/engine.ts`), which E3 adopts. What E6a generalises is `PrintRoute` (`output/print-types.ts:107-137`). The PWA already has an interface named `PrintTarget` (`apps/pwa/src/app/integrations.svelte.ts:62-78`): an option of the route select, not a target with capabilities. E6a-06 replaces it with the output layer's. |
| P2 | System print: `engine.export(pdf)` goes to the browser print dialog (3.7, `:515`), and the dialog "Uses the vector PDF at its exact size" (6.1, `:936`). | No code opens a print dialog: the sheet PDF opens in a new tab and the maker prints from the viewer (`browser-files.ts:56-83`). Browsers choose the scale; the sheet guidance asks for Actual size and Fit to page off (`SheetPanel.svelte:310-313`, `docs/label-sheet-qualification.md:20`), and the sheet plan left new tab or print frame open (`classic-printer-label-sheets-plan.md:1067-1068`). E6a-01 measures it. |
| P3 | Section 1: "Classic A4/Letter label sheets go through PDF" (`:36`). | Through a 300 DPI bilevel raster PDF without marks (`sheet.rs:405-436`, `export.rs:59`); only the legacy raster path, which mb-printer-cli calls, draws cut ticks (`sheet.rs:78`, `:648-686`). The editor's sheets are A4 or Letter only (`normalize.ts:5-8`), while v6 grids take any paper. |
| P4 | ZPL and TSPL arrive in 1.1 (6.2, item 3). | TSPL exists for one model: `Protocol::Tspl` (mb-printer-sdk `capabilities.rs:160`, `protocol.rs:493-530`) prints the PM-241-BT (`printers.json:337-357`), "its supported print subset, not the full TSPL command language" (`docs/protocols/README.md:21`). E6b's TSPL work is for other printers and S8's choice. |
| P5 | `mb-printer-core` has `language/` with a `PageLanguage` trait and `plan/` (3.2). | Neither exists: the protocols are one enum (`capabilities.rs:153-162`) handled in `protocol.rs`, and `page.rs` plans pages (`plan_pages`, `:357-368`). E2 found the same (E2 Appendix D, P8). E6b. |
| P6 | "Where today's settings go when E3 moves the editor to v6": `defaultPrinterId` and `defaultRoute` become the first binding (6, `:896-903`; `output-binding.ts:15-24` says the same). | `output-binding.ts:3-5` says nothing stores or reads a binding before E6a, and `defaultRoute` chooses no route today (declared at `App.svelte:98`, set at `:143` and `:163`, restored at `:250` and saved at `:264`, never read to choose a route). The E3 and E6a stories give the move to E6a-07, and E3 keeps today's single selected printer (question 5 asks the owner to confirm). |
| P7 | 5.2 maps "the sheet PDF and its print window" to the `pdf` adapter (E5, `:826`). | The window is a print path, as `formats/format-adapter.ts:64-65` says ("a `pdf` export that the system output then shows"), and the v6 sheet is a new export (E6a-04b). E6a-11 moves both: its label sheet target builds the sheet through `Engine.export` and prints it through the `browser-print` target (E6a-09), and E6a-13 deletes the old panel. E5 leaves the sheet PDF out of its move. |
| P8 | X1: Safari, iPadOS and Firefox get system print (10.6). | No test can see a print dialog, and the `engines` job runs only `engine-worker.spec.ts` (`playwright.config.ts:45`, `scripts/engines-test.sh:18`). E6a-09 and E6a-11 add their specs with a stubbed dialog, and question 10 adds device checks. |
| P9 | X3: 1,000 records per job "as today" (10.6). | The sheet path uses every record and ignores the quantity column (`SheetPanel.svelte:81`, `docs/user-guide.md:356-357`), and v5's sheet plan stops at 100 pages (`limits.rs:50`). E6a-04a and E6a-11 use the chosen records, the quantities and 1,000 labels per job. |
| P10 | With no binding, "Studio proposes the printer last used for a profile of the same kind and printer model, then asks once" (6, `:893-895`). | Only a thermal output has a printer to choose. E6a-07 asks once for thermal outputs; a label sheet, page print or PDF output starts on its default route ("Routes by output kind": the system print dialog, or Download for PDF) without asking, and "On this device" changes it. |
| P11 | X3 counts 1,000 records per job (10.6, `:1213`). | Today's limits count output, not records: 1,000 labels per batch (`maxBatchLabels`, `quantities.ts:3`) and 1,000 pages per batch PDF (`maxBatchPdfPages`, `batch-pdf.ts:14`), and E3 counts output pages too (E3 Appendix D, F15). E6a keeps them: 1,000 labels for thermal and label sheet jobs (E6a-04a), 1,000 pages for system print (E6a-09), so a two-page design prints at most 500 records at a time. |
| P12 | Plan 3.2 (`:231`): mb-printer-core's `raster/` is "the only place" dithering happens. | The Studio module keeps a copy of the raster types and the dithering the v5 render ends with (`mb-studio-render` `src/v5/mod.rs:9-13`, `src/v5/raster.rs:94`, beside mb-printer-core's `raster.rs:94`), and v5 sheets are 1-bit rasters drawn there (`sheet.rs:405-436`). E6a-04b adds no dithering to the Studio module: its mono sheets render grey there and dither in the printer module, composed by the worker (Appendix C, E4). |

### D.2 The SDK documents and the code comments

| # | The document says | The code |
| --- | --- | --- |
| S1 | `OutputBinding` holds the document, the profile, the route and a printer id (E1-08, `output-binding.ts:53-65`). | A thermal profile without a model, which every converted label has, cannot be planned without a model chosen on the device (`App.svelte:429-430`), and the binding has no place for it. E6a-07 adds `model`. |
| S2 | `studio-output-profile.md:52` cites `sheet::plan` at `sheet.rs:354`; `:75` cites `limits.rs:54`. | `pub fn plan` is at `sheet.rs:329`, and `max_sheet_slots: 1_000` at `limits.rs:52`. E6a-03 fixes both. |
| S3 | `output-binding.ts:44` cites `direct.ts:48`; `:39` cites `direct.ts:44`; `:19` cites `App.svelte:191`. | The route id is set at `direct.ts:57`, the class `DirectPrintRoute` is declared at `direct.ts:43`, and the printer lookup is at `App.svelte:193`. E6a-07 fixes all three. |
| S4 | The schema's `fillOrder` applies to every sheet; the shape sampler fixture sets `column-major` on an explicit sheet (`shape-sampler-sheets.json:113-128`). | v5 keeps an explicit sheet's slots in their order and applies fill order to grids only (`sheet.rs:169-252`). Question 9. |
| S5 | `imposition` and `marks` describe sheets and print marks. | The schema allows both on any kind (only three conditions, `studio-v6.schema.json:858-862`), and "no marks on thermal" is description text. E6a-04a reads `imposition` only for `label-sheet`, and E6a-05 draws no marks on `thermal`. |
| S6 | `ExportRequest` exports "pdf, svg, png or a cut file, with its pages, records and copies" (`engine/engine.ts:282-297`). | `copies` is one number for every record (`:291-292`), and the comments do not say whether `export` applies `data.quantityField` (`studio-v6.schema.json:890`), the quantity column that today's batches honour in TypeScript (`quantities.ts:6-27`). E3's `materialize` reads it in Rust; E6a-04a has `export` apply it, so the rule has one implementation (plan section 3, rule 2), and `copies` multiplies it. |
| S7 | Plan 5.2 (`:826`) and `formats/format-adapter.ts:41-43` cite Export PNG and PDF at `App.svelte:391-392`. | `exportFile` is at `App.svelte:388-399`. Left to E5, whose file it is. |
| S8 | The shape sampler fixture is valid v6 (`fixtures/v6/valid/shape-sampler-sheets.json`). | It has two pages, `front` and `back`, and its label sheet outputs `o-a4-preset` and `o-a4-explicit` (`:106-128`) name no `pages`, so they print both, against the one-page rule (D5; `studio-output-profile.md:64`). E6a-04a sets `"pages": ["front"]` on both, in both copies. |
| S9 | `defaultOutput`: "Absent: the first profile" (`studio-v6.schema.json:36`). | The first profile can be a cutter output, which Studio hides in 1.0: the sticker fixture lists `o-silhouette` first and has no `defaultOutput` (`sticker-print-and-cut.json:84`). E6a-07 takes the first output Studio shows, here "Sticker shop PDF"; the schema's rule stays for other readers. |
| S10 | `output-binding.ts:3-5`: "Nothing stores or reads a binding before E6a". | The same header says today's settings become bindings "when E3 moves the editor to v6" (`:15-16`), as plan 6 does (`:896-903`). E3 keeps today's single selected printer, so E6a-07 moves them and rewrites the header. |

### D.3 The prototype

| # | The prototype | The code or a decision |
| --- | --- | --- |
| R1 | Density "of 15", from 1 to 15 (`single-inspector.html:17397`, `:18017`). | The schema caps `printer.density` at 8 (S11 of the E1 stories' Appendix C.4), as `protocol::plan` does. E6a-12b offers 1 to 8. |
| R2 | Avery-branded presets (`l7160`, `l7163`, `a5160`, `:16055-16148`). | The catalogue is generic, and a branded preset needs a primary manufacturer specification (`docs/user-guide.md:384-390`). E6a-03 ships generic grids. |
| R3 | Registration marks only on cutter outputs (`:17423-17433`). | Plan 6.2 lists registration marks for 1.0 sheets (item 2) and cutter registration marks for 1.1 (item 4). Question 7. |
| R4 | Review's first slot stepper changes the output (`:18700-18708`). | `ExportRequest.firstSlot` overrides the profile's for one export (`engine.ts:295-296`), and group 2, decision 2 keeps the export dialog's one-off options out of the output. E6a-11 applies the first slot to one print. |
| R5 | The synthetic "System print" target leaves spot channels out (`spots: 'omit'`, `:17962-17973`). | Question 3 recommends the schema's `process` rule instead, so ink spots still print. |
| R6 | Every system print target's row reads "System print dialog · Vector PDF" (`:18007-18008`), whatever its route. | E6a-08 keeps the prototype's row, and shows "Download" as the route of an output bound to Download, which the prototype's sample bindings have (`:16550-16556`) but its row does not show. |
| R7 | Choosing a catalogue sheet writes `sheet: { preset: id }` (`:16251`, `:16474`, `:16530`, `:18625`, `:18862`). | Question 4 recommends writing the grid, so that a file opens in a Studio that lacks a newer preset. |

## Questions for the product owner

Each question has a recommended answer.

1. **Where is the line between E6a and E7 for U4 and U5?** Both epics are
   blocked by U4 and U5 (plan 10.4), and plan 8 gives phase 7 "the export
   dialog and the panels that depend on the profile". Recommended: E6a
   builds U4's Output panel, its list, default and On this device (E6a-12a)
   and its new and edit form (E6a-12b), and Review's Print tab (the second
   half of U5, E6a-08). E7 builds the rest of U4, the meta bar's output and
   the Output section of the inspector that follows it (plan 7), and also
   the export dialog (the first half of U5), U6's Proof view (E3 renames
   the status bar's preview to Proof) and Home's **New** with the default
   outputs it creates (U1). Plan 7's "Panels that depend on the profile"
   (`:980-984`) then means that Output section of the inspector, while the
   same rules (density only for thermal, bleed and crop marks for print and
   PDF) shape E6a-12b's form. Until E7's dialog lands, Review keeps its
   Export tab.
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
   roles never print, and for ink spots `separate` prints as `process`
   (each in its fallback colour, the schema's rule: group 1, decision 8;
   `studio-v6.schema.json:800`) while `omit` stays `omit`. The "System
   print" entry uses `process`, where the prototype's leaves every spot out
   (Appendix D.3, R5). Review says "Cut lines and other special channels
   are not printed." A download keeps the output's setting.
4. **Does Studio write a sheet preset id or its grid into an output
   (E6a-03, E6a-12b)?** The schema allows either, and the accepted
   prototype writes the id (`sheet: { preset: id }`,
   `single-inspector.html:16251`, `:16474`, `:16530`, `:18625`, `:18862`;
   Appendix D.3, R7). Recommended,
   against the prototype: Studio writes the catalogue's grid
   (`kind: grid`). A file then prints the same in a Studio whose catalogue
   lacks a preset added later, which would otherwise reject it with
   `sheet.unknown_preset`, and in other programs that read v6 without the
   catalogue. The Output panel shows the preset's name when the grid
   matches an entry, so the maker sees what the prototype shows. A
   `preset` written by another program still prints through the engine's
   catalogue, whose ids never change geometry. Writing the id, as the
   prototype does, is the other choice: smaller files, and a design that
   names the stock it was made for.
5. **Confirm that E6a owns output bindings (E6a-07).** Plan 6 says today's
   settings become bindings when E3 moves the editor to v6 (`:896-903`), and
   `output-binding.ts` says both that and that nothing stores a binding
   before E6a (`:3-5`, `:15-16`); `defaultRoute` chooses no route today
   (Appendix D.1, P6). The E3 and E6a stories now agree: E3 keeps today's
   single selected printer and writes `printer.model` into a thermal
   profile as intent only, and E6a-07 stores bindings and moves
   `defaultPrinterId` and `defaultRoute` into them. Recommended: confirm.
6. **What do crop and registration marks look like, and what happens when
   they do not fit (E6a-05)?** Recommended: crop marks are black lines of
   0.25 pt, 5 mm long, starting 3 mm from the trim, or at the bleed edge
   when the bleed is output and wider; a generic registration target is a
   5 mm circle with a cross at the middle of each side; a grid sheet gets
   its marks in the paper margins only. Marks print in black only in 1.0;
   marks on every plate (the PDF `All` colourant) wait for E9 and print
   shops. A page with marks then grows on each side by the larger of 3 mm
   and its bleed, plus 5 mm: 8 mm for a bleed up to 3 mm, 10 mm for a 5 mm
   bleed. Two effects follow, and the recommended behaviour for each:
   - A page that grows no longer fits office paper. An A5 page with crop
     marks becomes 164 × 226 mm and still prints on A4; an A4 page becomes
     226 × 313 mm, which no office printer holds, so the print dialog would
     shrink or cut it. Recommended: a `page-print` output leaves its marks
     and bleed out when the page with them is larger than both A4 and
     Letter, in either orientation, and its form and Review say so; a `pdf`
     output, which goes to a print shop, always keeps them.
   - Most catalogue sheets get no crop marks. The two A4 presets have paper
     margins of 0 to 4.5 mm and no gaps (`sheet-layouts.json`), and
     `a4-4up-a6` a 0.5 mm top margin, so a mark 3 mm out from the trim does
     not fit, or would be shorter than 2 mm; the Letter preset's side
     margins of 7.9 mm give shortened marks of about 4.9 mm. Office printers
     also leave a few millimetres at the paper's edge unprinted
     (`docs/user-guide.md:379`), which clips a mark's outer end, away from
     the trim, and keeps the part that matters. Recommended: accept it, as
     the prototype's hint says ("Pre-cut labels usually need no marks."),
     report the marks left out in the preview, and give plain paper grids
     with margins, such as the price tags sheet (17.5 and 14.5 mm), their
     marks in full.
7. **Are registration marks offered in 1.0 (E6a-05, E6a-12b)?** Plan 6.2 lists
   them for 1.0 sheets; the accepted prototype offers them only on cutter
   outputs, which are 1.1. Recommended: follow the prototype in the Output
   panel, and let the engine draw `generic` marks on any print output whose
   file asks for them, so files from 1.1 or other programs print as asked.
8. **What colour does a label sheet output made from a thermal label start
   with (E6a-11)?** Today every sheet is 300 DPI black and white.
   Recommended: Colour (sRGB), so grey images print in grey on an office
   printer; Black and white stays one choice away and gives today's look,
   dithered at 300 DPI.
9. **What does `fillOrder` mean on an explicit sheet (E6a-04a, E6a-12b)?**
   v5 fills explicit slots in their order, and the shape sampler fixture sets
   `column-major` on one. `fillOrder` has no description
   (`studio-v6.schema.json:836`). Recommended: slots in their order, as v5;
   a description says that `fillOrder` applies to grids and presets, and
   the Output panel disables Fill order for an explicit sheet.
10. **Who checks system print on devices and on paper, and to what
    tolerance (E6a-01, E6a-09, E6a-11)?** No CI job can see a print dialog,
    and the owner waived E2-33's Safari device check. Recommended: CI checks the
    PDF and the click with a stubbed dialog in Chromium, Firefox and WebKit;
    the owner runs E6a-01's checklist once before 1.0 on Safari on macOS,
    Safari on iPadOS and Chrome on Android, and prints the price tags sheet
    on plain paper on one office printer, accepting crop marks and slot
    edges within 1 mm of where they belong. A browser nobody can run is
    recorded as not measured and prints through the new tab (E6a-01). The
    sheet plan left that
    tolerance as "a measured product decision"
    (`classic-printer-label-sheets-plan.md:1069-1070`), and the
    qualification checklist asks for one (`label-sheet-qualification.md:21`).
