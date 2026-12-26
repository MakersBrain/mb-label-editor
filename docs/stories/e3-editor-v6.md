<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E3 stories: editor on v6, pages, profiles and the package

Epic E3 is phase 3 of the [universal editor plan](../universal-editor-plan.md).
It moves the editor onto the v6 document of E1: the generated types, pages,
output profiles, the `.mbs` zip package and a blob store by hash. Templates
are evaluated in the engine, and `sdk-document.ts`, `editor-metadata.ts`,
`thermal-svg.ts`, `thermal-qr.ts` and the TypeScript evaluator are deleted.
Every known v5 file is converted once, then the converter is deleted (D6),
and Studio says that a v5 file uses an old format. Thermal output stays
byte-identical: until E4 builds the scene, the engine draws a v6 page by
projecting it onto the v5 renderer that prints today.

E3 is the first epic that users see. Each story is written for the developer
who does the work and names the maker workflow it serves (decision D1): A to
D, or "labels unchanged" when its purpose is that today's labels survive the
switch. The maker persona (D2) is the user those workflows are for. Stories
are in English (D7). Twenty-five stories write text that users see; each
gives its English copy, and Appendix C lists every string for the French
batch before release 1.0.

Every claim about the code was checked on 2026-12-26 and 2026-12-27 against
mb-studio at `68cbc74` (`origin/main`), and against mb-studio-sdk at
`16d268b` and mb-printer-sdk at `d7d1a3b`, the commits mb-studio pins
(`.github/studio-sdk-ref`, `.github/printer-sdk-ref`). mb-infra was read at
`5ff12fa` for its Drive registration file. Three research notes mapped the
code for these stories; where they disagreed with the code, the stories
follow the code. Where the plan disagrees with the code, the stories follow
the code and Appendix D records the difference.

Paths are short where the folder is clear: `model/`, `core/`, `engine/`,
`formats/`, `output/`, `persistence/`, `sources/`, `data/` and `ui/` are
under `packages/studio-editor/src/`; `google-drive/`, `google-sheets/` and
`local-agent/` are under `apps/pwa/src/integrations/`; `App.svelte`,
`app/` and `home/` are under `apps/pwa/src/`. A path that starts with
`src/` or `crates/` in mb-studio-sdk says so. `:N` after a file is a line
in the file named last.

Spike S7, which picks the zip library (fflate in TypeScript or the `zip`
crate in WebAssembly) and checks reads of parts of a Drive file with HTTP
range requests, had not reported when these stories were written. The
package stories state the behaviour and the acceptance criteria, which hold
for either library, and mark each part that depends on the library "per S7".

## Settled before these stories

- **E1 and E2 are done.** The v6 schema, its fixtures and the generated
  TypeScript types (`packages/studio-editor/src/model/generated.ts`, from
  mb-studio-sdk `16d268b`, internal: only `output/output-binding.ts:34`,
  `formats/format-adapter.ts:102` and `engine/engine.ts:54` import it), the
  `.mbs` package contract with its oracle (mb-studio-sdk
  `schema/studio-package.md`, rules P1 to P19, 15 valid and 68 invalid
  fixtures in `fixtures/package/`, seven cases built by the test, the
  reference reader in `crates/mb-studio-render/tests/package_support/reader.rs`
  with the tables `VALID` and `INVALID` of `tests/package_contract.rs`), the
  `Engine` and `PrinterClient` contracts (`engine/engine.ts`, exported from
  `/engine` since E2-40; the Rust side in mb-studio-sdk
  `docs/engine-api.md`), the output profile and binding contracts
  (`schema/studio-output-profile.md`, `output/output-binding.ts`), the
  Sheets template contract (C3, [README](../../integrations/google-sheets/README.md#template-contract-for-v6-c3))
  and the converter with its goldens (`tools/convert-v5`, 18 corpus
  documents with their thermal records in `tools/convert-v5/fixtures/expected/`,
  and the four known files in `fixtures/v6/converted/`).
- **The engine already has** a worker host and an inline host, the resource
  store by hash (`putResource`, `retainResources`, E2-35 and E2-47), typed
  errors, `evaluate` in the inline host (E2-39) and v6 `validate` (E2-40).
  Nothing renders a v6 document: `mb_studio_render::model` validates only,
  and every render, export and materialization takes a v5 `Document`
  (`src/v5/render.rs:97`, `:114`, `:198`), which accepts versions 4 and 5
  (`src/v5/document.rs:9-13`).
- **Product owner decisions this epic implements:**
  - D4: a document stores output intent only; the device keeps the printer
    and the route (`OutputBinding`). D5: each record produces a full copy of
    every page, n-up imposition takes single-page designs first, no duplex.
    D6: known v5 files are converted once; a v5 file opened later shows that
    it uses an old format.
  - 2026-12-21 (E1 stories, last decision): documents stored in the browser
    (the library, autosaves, the recent list and the
    `makersbrain.sheets.layout` key) are not migrated, converted or
    exported. Studio v6 clears that storage. Users start from their v6 files
    and choose Sheets library templates again.
  - E1 question 6: a binding belongs to a document and a profile; without
    one, Studio proposes the last printer used for the same profile kind and
    printer model, then asks once. Question 7: E3 keeps a v6 to v5 print
    projection in Rust for the local agent and the cloud, which C2 deletes.
    Question 9: the package is `application/vnd.makersbrain.studio+zip` with
    the extension `.mbs`, registered with Drive only. Question 10: flat
    files are capped at 16 MiB, so large artwork needs a package; the
    renderer's limits follow in E4.
  - E2 question 2: E3 and E4 lift the version-neutral parts of the v5 code
    (template expressions, sheet planning, the La Poste crop). Question 12:
    the v6 `planSheet`, `importPdf` and `importLaPoste` are built in E3.
  - C4 (E1-20): no new OAuth scope; registering the package with Drive is a
    manual step for the project owner, made with E3's release in each
    environment (`DEPLOYMENT.md`, step 2).
  - U2 (Pages panel) was accepted on 2026-12-21 with its decisions: an added
    page takes the current page's size, one history per document whose undo
    goes to the page it changes, selection per page, a shared clipboard that
    pastes in place and offers to fit when the page is too small
    ([handoff](../mb-studio-redesign-handoff.md), group 1, decisions 4 to 6).
    U1's decision 3 says every length field uses the document unit from E3;
    U6's decision 5 says "Proof" is used everywhere once labels open as v6
    designs.
- **Every push to `main` deploys.** Half-done v6 work must never reach users
  through `main`, which decides the order below.
- **Way of working** (plan 10.7): one agent implements each story and
  another reviews it. A story that changes mb-studio-sdk and mb-studio has
  one issue and one PR in each; the SDK merges first and mb-studio re-pins
  with `npm run sdk:pin`, which refuses a commit that is not on the SDK's
  `main`.

## Shared acceptance criteria

These apply to every E3 story, in addition to its own criteria:

1. **Thermal output stays byte-identical.** The E2-02 plan records
   (mb-studio-sdk `fixtures/thermal-plan/`), the corpus thermal records
   (`tools/convert-v5/fixtures/expected/*.thermal.json` and
   `fixtures/v6/converted/*.thermal.json`, wherever question 7 keeps them), the WASM
   goldens and the protocol fixtures do not change. The one intended change
   is E3-43: new text uses embedded DejaVu Sans, which changes documents
   created after it and no fixture.
2. **Nothing changes for users before E3-22.** Until the switch deploys, the
   editor opens, saves, previews, exports and prints v5 as today, and
   `npm run check:v5-corpus` passes in the form E3-07 gives it. Two small
   visible changes are named where they happen: the **Layer** field shows
   the paint order (E3-09), and **Show cut line** leaves the undo history
   (E3-14).
3. **CI passes as it runs today.** mb-studio: `npm test`, `npm run check`,
   lint with the warning cap not raised (`--max-warnings 85`),
   `npm run format:check`, `npm run test:package`, `npm run check:workflows`,
   the browser suite and the visual baselines. mb-studio-sdk: its own CI.
   A visual baseline that changes is updated in the same PR, with the reason.
4. **English copy only** (D7). Each new string is in the story's English
   copy. Where the code shows a string through `tr` or `libraryText`
   (`apps/pwa/src/locale.ts:4-17`), which pick French outside an English
   Sheets session, the story passes the English text as both arguments
   until the French batch, and Appendix C lists the string.
5. **Accessibility (X4).** Every new action works from the keyboard, every
   new touch target is at least 44 px, and pages, profiles and units have
   screen reader names.
6. **Untrusted files (X6).** A file is checked against its limits before
   anything is inflated or parsed beyond them, and no error or notice
   quotes the file's content (the rule of E2's P17).
7. **Lengths shown to users** are millimetres until E3-40 lands and the
   document's unit after it.
8. **Each user-facing story updates the section of the user guide it
   changes** (plan 10.7); E3-47 covers the rest. The plan gets one dated
   handoff line per story.
9. Tools run in the dev shell (the shared `makersbrain` and `web` profiles
   of `~/projects-caddy/nix-dev-shells`), compiling cargo commands run as
   `cargo reapi -- <args>`, and every new dependency has its licence
   recorded (`npm run check:licenses`, and the SDK's dependency inventory).
10. Owner actions (Google Cloud console changes, the Drive conversion
    window, mb-infra merges, releases and tags) are manual steps in the
    acceptance criteria. Agents prepare them and never take them.

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | `cargo test` in mb-studio-sdk, Vitest in `packages/studio-editor/tests`, `node --test` for scripts |
| contract | records both sides run: the corpus thermal records, the E2-02 plan records, the package oracle's `VALID` and `INVALID` tables and built cases, the converter's goldens as canonical bytes, the engine error fixtures |
| package | `npm run test:package` against the packed editor tarball |
| browser | the Playwright suite and the visual baselines |
| perf | a timing at 4x CPU throttling in desktop Chromium: the median of at least 5 runs, recorded in the PR or by a separate perf job, never a required browser test (as in E2); X2's phone run is manual |
| release | `npm run test:pwa-release`, a production build under a sub-path with the service worker |
| emulator | a print to `mb-printer-emulator`, run by hand on a Linux machine |
| manual | an owner step, a Drive console change, or a check on a device that CI does not have |

## Where each contract lives

| Contract | Home | What E3 does with it | Stories |
| --- | --- | --- | --- |
| v6 schema and fixtures | mb-studio-sdk `schema/studio-v6.schema.json`, `fixtures/v6/` | The editor's model becomes the generated types; `VERSIONING.md` makes the schema stable when E3 ships | E3-08 to E3-15, E3-25, E3-49 |
| Canonical flat file | the converter's output rules (E1-12, task 4) and its goldens | The TypeScript writer produces the same bytes | E3-16 |
| `.mbs` package | `schema/studio-package.md`, `fixtures/package/`, the reference reader | The TypeScript reader runs the oracle's tables; the writer follows P19 | E3-17, E3-18 |
| `Engine` | `engine/engine.ts`, `docs/engine-api.md` | Implemented for v6 over the projection; replaces `validateV6` and `StudioValidator` | E3-01 to E3-06, E3-20 |
| v6 to v5 projection | new, `mb_studio_render::project` | Renders v6 through the v5 code until E4; feeds the agent and the cloud until C2 | E3-01, E3-02, E3-06 |
| Output profile and binding | `schema/studio-output-profile.md`, `output/output-binding.ts` | The document's profiles drive output; bindings stored per document and profile | E3-14, E3-37, E3-38 |
| Sheets template contract (C3) | `integrations/google-sheets/README.md#template-contract-for-v6-c3` | Its tests are written first; templates stay flat; packages refused | E3-26, E3-29 |
| Drive registration (C4) | `DEPLOYMENT.md` step 2, mb-infra `environments/studio-google-drive.json`, the OAuth plan | The owner registers the type per environment | E3-27, E3-31 |
| Format adapter | `formats/format-adapter.ts` (types only, E5) | Unchanged; E3's file code is written so E5 can wrap it | E3-16 to E3-18 |

## How the editor reaches v6

The editor's model is version 4 (`model/model.ts:279-292`); files and SDK
calls are v5, through `toSdkDocument` and `toThermalDocument`
(`engine/sdk-document.ts:113-120`). The model is read by 125 files: 106 in
the editor package (26,252 lines) and 19 in the PWA (5,107 lines), plus 68
of the 84 test files. Changing its type in one commit would be far bigger
than L, and every push to `main` deploys. E3 therefore moves in three
stages, beside an engine track.

**The engine track (E3-01 to E3-06)** gives the `Engine` its v6 methods
without a v6 renderer. A new module of `mb-studio-render`, the projection,
turns one v6 page and an output profile into the v5 document the editor
sends to print today: geometry, paint order, groups, colours, stories,
resources by hash, and the profile's dpi, media and raster settings. What
v5 cannot draw (polygons, stars, paths, gradients, patterns, dashes, rounded
corners, round caps and fitted QR codes) the editor turns into SVG drawings
today (`engine/thermal-svg.ts:13-23`, `sdk-document.ts:299-311`); the
projection draws the same SVGs in Rust. The acceptance test for the whole
track is the corpus: projecting each converted golden and rendering it gives
its thermal record's raster. E4 then replaces the projection with the scene,
behind the same `Engine` API.

**Stage 1, convergence (E3-07 to E3-15).** The in-memory model becomes the
v6 one field family at a time, on `main`, with no behaviour change. Each
step replaces part of `model.ts` with the generated types and changes every
reader of that part; `sdk-document.ts` and `editor-metadata.ts` keep
writing the same v5 files and the same thermal input, which
`check:v5-corpus` proves at every step. E3-07 first stores browser
documents as v5 file values instead of the in-memory model, so no step
breaks a user's library or autosave. After E3-15 the editor holds a
one-page `StudioDocument` and still saves v5.

**Stage 2, the switch (E3-16 to E3-25).** The flat file reader and writer
and the package reader and writer are built and tested while unused. Then
the editor previews, exports and prints through the v6 engine (E3-20) and
evaluates templates there (E3-21), still saving v5. E3-22 is the switch:
the editor opens and saves v6 flat files and packages, refuses v5 files,
and the four known v5 files in the repository are replaced by their
converted goldens in the same PR. E3-23 clears the v5 browser documents in
the same release. Right after the switch deploys, the team's Drive files are
converted in one announced window (E3-30). E3-24 and E3-25 then delete the
v5 code and give the types their Studio names.

**Stage 3, after the switch (E3-32 to E3-44).** The features users see:
pages and the Pages panel (U2), every record printing every page (D5), the
page setup and the thermal output, bindings, Home's profiles (W10), the
document's unit, saved guides (W12), embedded DejaVu Sans for new text
(W7) and the name Proof. Drive gets packages and thumbnails (E3-27,
E3-28), and the owner registers the package type (E3-31).

Question 1 asks the product owner to confirm this order against the
alternative, a long-lived integration branch merged once.

## Order

```text
Track A, engine            E3-01 -> E3-02 -> E3-04 -> E3-05 -> E3-06
(mb-studio-sdk, then        E3-03 -> E3-04
mb-studio)
Track B, convergence       E3-07 -> E3-09 -> E3-10 -> E3-11 -> E3-12 -> E3-14 -> E3-15
(mb-studio)                E3-07 -> E3-08 (any time after E3-07);  E3-07 -> E3-13 -> E3-12
                           E3-26 first, as the Sheets guard (no dependency)
Track C, files and         E3-16 (any time);  S7 -> E3-17 -> E3-18
the switch                 E3-13 + E3-07 -> E3-19
                           E3-15 + E3-05 + E3-06 -> E3-20 -> E3-21 (also E3-03)
                           E3-16 + E3-17 + E3-18 + E3-19 + E3-21 + E3-26 + E3-45 -> E3-22, with E3-23
                           E3-22 -> E3-24 -> E3-25
Track D, Drive, Sheets     E3-22 -> E3-27 -> E3-28;  E3-22 + E3-27 -> E3-29
                           E3-30 (tool any time; owner run right after E3-22 deploys)
                           E3-27 -> E3-31 (owner, per environment)
Track E, pages, profiles   E3-25 -> E3-32 -> E3-33 -> E3-34 -> E3-35
and units                  E3-32 + E3-20 -> E3-36;  E3-22 -> E3-37 -> E3-38
                           E3-37 -> E3-39;  E3-22 -> E3-40 -> E3-41;  E3-32 -> E3-42
                           E3-22 -> E3-43;  E3-20 -> E3-44
Track F, release           E3-45 (before E3-22);  E3-30 -> E3-46
                           E3-19 + E3-27 + E3-33 -> E3-48;  everything -> E3-47 -> E3-49 (owner)
```

- **Can start immediately:** E3-01, E3-03 (mb-studio-sdk), E3-07, E3-16,
  E3-26 and E3-45 (mb-studio), and the tool of E3-30. E3-17 starts when S7
  reports; until then its tests (running the oracle's tables over the
  fixtures) can be written against a stub.
- **The convergence stories are sequential.** They change the same files
  (`model.ts`, `core/commands.ts`, `sdk-document.ts`, `editor-metadata.ts`,
  the canvas and the inspector), so they merge one at a time. E3-08 and
  E3-13 are the exceptions that can run beside another one.
- **The switch lands as one release.** E3-22 and E3-23 merge together, and
  the owner runs the Drive conversion window (E3-30) right after they
  deploy, as the runbook's step 6 says. Before the switch the team runs the
  dry run of the runbook (E3-30) and the product owner announces the window.
- **Pages wait for the names.** E3-32 starts after E3-25, so the multi-page
  work does not merge against the rename of 125 files.
- **Four agents.** One way to keep four busy: agent 1 takes track A, then
  E3-20 and E3-21; agent 2 takes the convergence chain; agent 3 takes E3-16,
  E3-26, E3-45, E3-17 when S7 reports, E3-18 and E3-19; agent 4 takes the
  E3-30 tool, E3-13 and E3-08 beside agent 2, then waits for the switch and
  takes track D. After E3-25, agents 1 and 2 take track E and agents 3 and
  4 the rest.

## Stories

### E3-01 Project a v6 page onto a v5 document

As the Studio developer, I want the engine to turn one page of a v6
document and one of its output profiles into the v5 document that today's
renderer draws, so that the editor can preview, export and print v6 with
the dots it prints today until E4 builds the scene.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `mb_studio_render::project` (behind the `v5` feature) with one
     entry, `project_page(document, page, profile, options)`, which returns
     a `v5::Document`. It writes what the editor's `toThermalDocument`
     writes today (`packages/studio-editor/src/engine/sdk-document.ts:210-363`),
     read from v6 instead of the v4 model:
     - the page's size, round trim (`shape: round`), zones and background,
       and the profile's dpi (or `options.dpi` for a profile without one),
       `media.printableBounds` and `media.continuous`;
     - the elements in array order, as v5 `zOrder`; a group's `children`
       as v5 `children` and `groupId`; visibility, lock and opacity as the
       v5 fields;
     - colours: a swatch reference becomes the swatch's `color`, and a
       literal keeps its hex value;
     - a text frame and its story become a v5 text element with its runs,
       size, letter spacing, alignment and line height (absent stays absent:
       the v4 layout, E1 question 3); a `builtin: bitmap-8x8` font becomes
       `fontResource: null`, and an outline font its resource;
     - images and SVGs name their resource by hash; the profile's `raster`
       becomes the `makersbrain.render:dither` extension and each image's
       `rasterHint` its entry in `makersbrain.render:images`, as
       `sdk-document.ts:223-230` and `:356-361` write them;
     - an image crop is read as permille of the source (E1 question 4), so
       the projection converts it to the source's pixels, which v5 reads.
  2. `options.thermal` chooses between the two v5 forms the editor writes
     today: `toThermalDocument` for printing, PNG and PDF, which draws a
     fitted QR code (E3-02), and `toSdkDocument` for the local agent and the
     cloud, which keeps it a native code (`sdk-document.ts:113-120`,
     `:299-311`; E3-06).
  3. The projection reads no resource bytes except an image's header for
     its pixel size; resources stay in the store by hash (E2-35).
  4. Elements the v5 renderer cannot draw are refused with
     `project.unsupported` and the element's index until E3-02 draws them.
  5. A test projects every converted golden (the 18 corpus documents of
     `tools/convert-v5/fixtures/expected/` and the four of
     `fixtures/v6/converted/`) and renders it as the thermal record was
     made.
- **Acceptance criteria:**
  - Each golden whose thermal record has no editor drawing (`colours`,
    `example-label`, `images`, `media-continuous-fit`,
    `media-continuous-fixed`, `media-rectangle`, `media-round`,
    `product-label`, `resources`, `sdk-v5-text`) renders to its record's
    `editor` raster: the same width, height, black count and SHA-256.
  - `image-crop-small`, whose record is today's error "canvas is too large"
    because v5 read the crop as pixels, renders the cropped quarter of the
    image; its new raster is added to the record with the E1 question 4
    reason.
  - The projection never panics on any valid v6 fixture: it returns a
    document or a typed error.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** none.
- **English copy:** none; `project.unsupported` is internal and replaced by
  E3-02.

### E3-02 Draw in the projection what v5 cannot draw

As the Studio developer, I want the projection to draw, as SVG resources,
every element the editor turns into an SVG drawing today, so that shapes,
gradients, patterns, dashes and fitted QR codes print the same dots after
`thermal-svg.ts` and `thermal-qr.ts` are deleted.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Port `printsAsSvg` and `thermalSvgResource`
     (`packages/studio-editor/src/engine/thermal-svg.ts:13-72`) to Rust, in
     the projection: polygons, stars and paths always; rectangles,
     ellipses, triangles and lines when filled with a pattern or a gradient
     of at least two stops, dashed, a rectangle with rounded corners, or a
     line with round or square caps; the box3d face fills, path fill rules
     and rounded polygons and stars. The element becomes a v5 `svg`
     element whose drawing carries its opacity, as `sdk-document.ts:233-238`
     does.
  2. Port the fitted QR code (`engine/thermal-qr.ts:15-40`, used by
     `sdk-document.ts:299-311`): modules snapped to printer dots, ink snapped
     to black or white.
  3. Write the SVG text as the TypeScript does, number formatting included,
     so resvg draws the same pixels.
  4. Too few dots for a fitted QR code is the typed error
     `render.qr_too_small`, with the dots it needs in `details`; it joins
     the engine error fixtures.
- **Acceptance criteria:**
  - Every golden whose record lists editor drawings (`atelier-products`,
    `common`, `elements`, `groups`, `shapes-drawn`, `template`, `text`)
    renders to its record's `editor` raster. With E3-01 that is every
    raster record of the corpus.
  - The QR matrix the Rust encoder builds equals the editor's
    (`core/codes/encoders.ts`, the `qrcode` npm package) for every QR code
    in the corpus and the Sheets templates. If the two encoders choose
    another version or mask for some data, the story records the
    difference and the cases in the PR, because the canvas and the printer
    would then draw different modules.
  - Projecting a document with no drawn element writes no SVG resource.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E3-01.
- **English copy:** the message of `render.qr_too_small`, which replaces
  `thermal-qr.ts:20`: "This QR code needs at least {dots} printer dots.
  Enlarge it or shorten its data."

### E3-03 Evaluate templates on v6 in Rust

As the Studio developer, I want the engine to fill a v6 document with a
record, compute its derived columns and list the fields its expressions
read, so that the TypeScript evaluator can be deleted (plan, phase 3).

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged; B (data batches).
- **Tasks:**
  1. Lift the expression code out of `src/v5/template.rs` into a
     version-neutral `mb_studio_render::template` (E2 question 2), with the
     v5 functions as wrappers. The v5 tests and the equivalence goldens do
     not change.
  2. `materialize(document, record)`: a copy of the v6 document with every
     expression resolved in story texts and runs, barcode and QR `data`,
     after the record's derived columns (`data.derived`, in order) are
     computed. Today only the TypeScript computes them
     (`core/template/derived.ts:34-52`): the SDK checks that their
     expressions parse (`src/model/rules.rs:774-785`) and the v5 code reads
     the fields it is given (`src/v5/template.rs:46-87`).
  3. `fields(document)`: the field names the document's expressions read,
     in the order of `placeholderFields` and `documentInputs`
     (`core/template/placeholders.ts:5-42`), with the derived columns
     apart. The Sheets README requires that "the engine's field extraction
     must return the same names as `placeholderFields`".
  4. Quantity: `quantityField` names a field or a derived column
     (`rules.rs:787-795`); `materialize` returns the copy count it reads,
     as `reviewQuantities` does today (`output/print/quantities.ts:6-27`).
- **Acceptance criteria:**
  - For the corpus `template` golden, the Sheets templates and the
    template cases of `packages/studio-editor/tests/pure/derived.test.ts`
    and `placeholders.test.ts` (run by a test that reads their inputs),
    `materialize`, the derived values and `fields` equal what the
    TypeScript functions give.
  - An expression the TypeScript evaluator throws on gives the engine's
    `template.*` error, as E2-39 checks for `evaluate`.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** none.
- **English copy:** none.

### E3-04 Render, measure and materialize v6 in the engine

As the Studio developer, I want `renderPage`, `measure`, `materialize`,
`planZoneBatch` and `materializeZoneBatch` to take v6 documents, so that
the editor's previews, fit-content rolls and batches can move to v6.

- **Repository:** mb-studio-sdk, then mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:**
  1. In `mb-studio-wasm`, export the five `Engine` methods of
     `engine/engine.ts:419-433` over the projection and E3-03, as
     `docs/engine-api.md` names them. `renderPage` renders the projected
     page with `render_mono_page` (`src/lib.rs:1081-1100`) and returns it
     as `RgbaImage` (black and white, opaque); the page keeps its media in
     micrometres for the printer side, as E2-08 asked ("E3 keeps the media
     on the page"). A profile whose colour space is not `mono` is drawn in
     black and white too, at `RenderOptions.dpi`, because every preview and
     export of a design is 1-bit today (`App.svelte:388-399`); E4 draws
     colour.
  2. `measure` returns `MeasureResult` per page (`engine.ts:196-207`) from
     `measureDocument`'s layout, with a `layoutVersion` that changes with
     the SDK build.
  3. On the worker host, add the methods to the method table
     (`engine/document-methods.ts:40-78`) with their documents bounded by
     `boundDocument` (`:80-93`).
  4. Resources the store refused (`resource.store_full`, E2-47) travel in
     the call's document as `dataBase64`, as a flat file holds them.
  5. The v5 processing limits apply (8 MiB per resource, 100 pages,
     `src/v5/limits.rs:40-56`) until E4 sets the renderer's own (E1
     question 10); a larger resource is refused with the existing typed
     error.
- **Acceptance criteria:**
  - The worker's `renderPage` of each converted golden, sent as v6, gives
    the same raster as E3-01 and E3-02 in Node, in Chromium and in the
    worker.
  - `materialize` and `materializeZoneBatch` of the `template` golden with
    its records give the documents E3-03 gives, and the zone batch plans
    equal today's `planZoneBatch` for the same zones and record count.
  - Each method rejects only with an `EngineError`, with fixtures.
- **Test level:** unit, contract, browser.
- **Size:** L.
- **Depends on:** E3-01, E3-02, E3-03.
- **English copy:** none.

### E3-05 Export, plan sheets, import PDFs and plan prints on v6

As the Studio developer, I want `export`, `planSheet`, `importPdf`,
`importLaPoste` and `planPrint` on v6, so that every output and import the
editor has today can take a v6 document.

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** labels unchanged; B.
- **Tasks:**
  1. `export` (`engine.ts:283-297`): `pdf` renders each page of each
     record through the projection with `render_batch_pdf`, or with
     `build_sheet_pdf_json` for a `label-sheet` profile's imposition; `png` uses
     `render_png`. Until E4, `pdf` also reads `dpi`, as `png` does, for a
     profile without one, so Export PDF keeps today's resolution for a
     design whose profile is `pdf` (E3-39); `engine.ts` and
     `docs/engine-api.md` mark the field's wider use as provisional. `svg`
     and `cut` are refused with `export.unsupported` until E4 and E6b; the
     editor's SVG export stays `formats/svg-export.ts`.
  2. `planSheet` takes the profile's imposition in micrometres, as
     `output/sheets/normalize.ts:71-77` sends sizes today; lift the v5
     sheet planning into a version-neutral module (E2 question 2).
  3. `importPdf` returns `ImportedContent` and `importLaPoste` returns
     `LaPosteStamp[]` (`engine.ts:440-443`) in v6 terms, so the editor no
     longer builds a v4 document from a La Poste slot
     (`printer-sdk-adapter.ts:986-1011`). Lift the La Poste crop (E2
     question 2).
  4. `planPrint` (`engine.ts:444-457`) takes a v6 `PrintSource`: each
     document's pages for its profile, or a template and its records,
     rendered through `renderPage` and planned in the worker as E2-45a
     does today.
- **Acceptance criteria:**
  - A batch PDF and a sheet PDF of the `template` golden with three records
    equal, page for page, the PDFs today's adapter writes from the same v5
    document (`exportPdf`, `exportSheetPdf`), apart from the PDF's
    creation metadata if any.
  - The E2-02 plan records, replayed from the converted goldens through
    `planPrint`, give the same plan bytes.
  - A La Poste PDF fixture gives the same stamps and slot images as today.
- **Test level:** unit, contract, browser.
- **Size:** L.
- **Depends on:** E3-04.
- **English copy:** the message of `export.unsupported`: "This export
  format is not available yet."

### E3-06 Send v5 and v4 to the agent and the cloud until C2

As the Studio developer, I want the local agent and the cloud to keep
receiving the documents they accept, so that printing through them works on
v6 until C2 (E1 question 7).

- **Repository:** mb-studio-sdk, then mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. An engine method, `projectForPrint(document, profile, records)`,
     returns the v5 documents of a job as JSON with every resource's
     `dataBase64` filled from the store, because both services take whole
     documents over HTTP. It is marked in `engine.ts` and in
     `docs/engine-api.md` as deleted by C2.
  2. `output/print/local-api.ts` (`sdk()` at `:329-332`) and
     `output/print/cloud.ts` (`:142`, `:186`) send its result; the agent
     without the `document-v5` feature (`local-api.ts:161`, `:191`) and the
     cloud, which accepts only version 4, get it through
     `downgradeSdkDocument`.
  3. Move `downgradeSdkDocument` (`engine/sdk-document.ts:137-168`) and
     `runsDrawing` (`engine/text-runs-svg.ts:43-148`), which it uses for
     text with runs, into `output/print/v4-downgrade.ts`, with a comment
     that C2 deletes it. E4 then cannot delete `text-runs-svg.ts` before C2
     (Appendix D, F5).
- **Acceptance criteria:**
  - For each converted golden, the v5 JSON `projectForPrint` returns (the
    projection with `thermal` off) equals `toSdkDocument` of today's editor
    document for the same v5 file, apart from the
    `makersbrain.editor:state` extension, which v6 has no counterpart for,
    and resource ids, which become hashes; its downgrade equals today's
    downgrade the same way. Rendered by the v5 renderer, both give the
    golden's `saved` raster where its record has one.
  - The local-agent browser test (`tests/browser/local-api-process.spec.ts`)
    and the cloud print test (`cloud-print.spec.ts`) pass on v6 documents.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-04.
- **English copy:** none.

### E3-07 Store browser documents as files, and guard the convergence

As the Studio developer, I want the browser to store documents in the v5
file's form and the corpus check to compare only files and thermal input,
so that changing the in-memory model step by step never breaks a user's
library or autosave, and the check still proves that nothing else changed.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `EditorDatabase` stores today's in-memory model, structured-cloned, in
     `documents` and `autosaves` (`persistence/database.ts:78-99`). Store
     the v5 file's JSON value instead (`toSdkDocument` of the portable
     document), and read it back through `fromSdkDocument`. An entry still
     in the old form (`version: 4`) is converted with today's code when it
     is read, and written back.
  2. Give the callers that read `documents` directly one reader,
     `getDocument(id)`: Home's recent list (`apps/pwa/src/app/routes.svelte.ts:96-102`),
     the browser asset source (`sources/browser.ts:24-25`, `:93`, `:181`),
     `ui/data/DataView.svelte:230`, and the Sheets `Review.svelte:146`,
     `:165` and `TemplatePicker.svelte:35`.
  3. `check:v5-corpus` compares three outputs per corpus file with the SDK's
     committed copy (`tools/convert-v5-corpus/build.ts`, header): the v5
     file, the thermal input and `.editor.json`, which is the in-memory
     model as `parseDocument` reads it back. The convergence changes that
     model on purpose, so the check stops comparing `.editor.json`; it keeps
     comparing the v5 file and the thermal input byte for byte, and keeps
     its round trip and coverage checks. The SDK's committed `.editor.json`
     files stay as the converter's parity input (E1-13).
  4. Add the carry: what a v5 file holds and v6 has no field for travels
     beside the document, from `fromSdkDocument` to `toSdkDocument`, in the
     open session and in the stored entry, so that the convergence can drop
     it from the model while the saved v5 bytes stay the same. It starts
     empty; each convergence story that drops a value moves it there:
     `orientation` and `coordinateSystem`, the editor's resource ids (E3-13),
     **Show cut line** (E3-14) and any editor-state field without a v6
     place. New documents carry what today's editor writes for them.
     E3-24 deletes the carry with `sdk-document.ts`.
- **Acceptance criteria:**
  - A browser test seeds IndexedDB with a library document, an autosave and
    a Sheets library template written by today's build; after the change
    they open, list and print as before, and are stored in the new form.
  - `check:v5-corpus` passes, and fails when one byte of a v5 file or a
    thermal input changes.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** none.
- **English copy:** none.

### E3-08 Use the v6 names for codes (W9)

As the Studio developer, I want the editor's code elements to use the v6
names, so that the model and the files agree and the names change once.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** rename `qr` to `qr-code`, `value` to `data`, `upca` to
  `upc-a` and `showText` to `humanReadable` in the model
  (`model/model.ts`, the barcode and QR elements) and every reader: about
  68 lines in 20 editor and PWA files (decision W9), among them
  `core/codes/machine-readable.ts`, `ui/inspector/CodeSection.svelte`,
  `core/insert.ts`, `formats/svg-export.ts:156-173`,
  `core/template/materialize.ts:18-23` and `placeholders.ts:20-22`. The
  translations in `engine/sdk-document.ts` (`:289-320`, `:500-516`) become
  plain copies.
- **Acceptance criteria:**
  - No string `'qr'` remains as an element type, and the v5 files and
    thermal inputs are unchanged (`check:v5-corpus`).
  - Layer names and the inspector show the same text as before.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E3-07.
- **English copy:** none.

### E3-09 Paint order and group children (W2)

As the Studio developer, I want the element list's order to be the paint
order and groups to own their children, so that the model has no `zIndex`
or `groupId`, as v6 says.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Remove `zIndex` and `groupId` from `ElementBase` (`model/model.ts:108`,
     `:113`) and rename `childIds` (`:256`) to `children`. The list's order
     is the paint order, bottom first; `indexDocument` derives each
     element's parent (`model.ts:393-417`).
  2. Commands: `reorderElement` (`core/commands.ts:817-838`) moves the
     element in the list; `duplicateElements` (`:687`) inserts each copy
     above its source; `groupElements`, `createGroup`, `moveToGroup` and
     `ungroup` (`:839-966`) keep each group's `children` in paint order;
     `patchElement` refuses `children` (`:170`); `assertGroupInvariants`
     (`:102`) checks the new form.
  3. Every other reader of `zIndex`, `groupId` or `childIds`: the canvas
     sort (`ui/canvas/ElementLayer.svelte:149`), `Layers.svelte:42`, `:48`,
     `:59`, `:95`, `element-style.ts:18`, `formats/svg-export.ts:44`,
     `core/clipboard.ts:16-17`, `core/geometry/boolean-operations.ts:33`,
     `:72`, `zones.ts:99`, `insert.ts:219`, `text/text-outline.ts:85`,
     `:88`, `template/layout.ts:59-62`, `output/print/current-label.ts:77`,
     `sources/asset-placement.ts:39`, `data/mapping.ts:89`,
     `engine/printer-sdk-adapter.ts:1005`, and in the PWA
     `google-drive/session.svelte.ts:422`, `google-drive/assets.ts:250`,
     `google-sheets/thermal.ts:40` and `testing/fake-asset-sources.ts:90`.
  4. `sdk-document.ts` writes v5 `zOrder` from the position (`:94`, `:97`,
     `:157-158`, `:322`) and reads it back in order (`:374-377`, `:519`).
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`),
    which includes the `groups` corpus file.
  - Undo and redo of every arrange and group command restore the list
    exactly (unit tests over `DocumentHistory`).
  - The one visible change: the inspector's **Layer** field
    (`ui/inspector/TransformSection.svelte:78-84`) shows and edits the
    element's position in the paint order, counted from 1 at the bottom,
    where it showed the stored `zIndex`.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-07.
- **English copy:** the Layer field's title: "Position in the paint order.
  1 is the bottom."

### E3-10 Transforms in micrometres, millidegrees and permille

As the Studio developer, I want element positions and sizes in integer
micrometres, rotations in millidegrees and opacity in permille, so that the
model stores what v6 stores and the editor converts only at its edges.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `model/units.ts`: conversions between micrometres and millimetres,
     millidegrees and degrees, permille and fractions, with the rounding v6
     uses (half away from zero, the precision 1,000 of today's
     `coordinateSystem`, `model.ts:312`).
  2. `Transform` (`x`, `y`, `width`, `height`, `rotation`) and
     `ElementBase.opacity` take the v6 units. Commands (`core/commands.ts`:
     move, resize, rotate, align, distribute, duplicate), geometry
     (`core/geometry/canvas-geometry.ts`, `snapping.ts`, `zones.ts`,
     `boolean-operations.ts`, `path-operations.ts`), `core/insert.ts`,
     `core/clipboard.ts` and `core/view.ts` work in micrometres, or convert
     at their entry and exit, and round once per command.
  3. The canvas (`ui/canvas/interaction.svelte.ts`, the overlays,
     `element-style.ts`, `ElementLayer.svelte`), the inspector
     (`TransformSection.svelte`, the opacity field of `ShapeSection.svelte:61-62`),
     `formats/svg-export.ts`, `ui/canvas/print-image.ts`, the sources that
     place assets and the outputs read the new units. Fields still show
     millimetres, degrees and 0 to 1 opacity as today.
  4. `sdk-document.ts` stops converting (`mm()` at `:67`, the rotation at
     `:93`), because v5 already stores these units.
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`).
  - A move, resize or rotation by the keyboard nudge (0.1 mm,
    `ui/shell/keyboard.ts:113`) or by a drag lands on whole micrometres,
    and a hundred nudges right then left return the element to its start.
  - The visual baselines do not change.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-09.
- **English copy:** none.

### E3-11 Paints and strokes (W4)

As the Studio developer, I want shapes to hold a `fill` paint and a
`stroke`, with hex colours and swatch references, so that the model's
paints are v6's.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Replace the shape fields for fill colour, gradient and pattern, stroke
     colour, width, dash, cap and join, and their per-stop opacity, with
     `ShapePaint` (`fill?: Paint`, `stroke?: Stroke`,
     `model/generated.ts:414-423`, `:407-413`) and the colour values with
     `#RRGGBB` or `#RRGGBBAA` (W4). Stroke widths, corner radii and pattern
     scales are micrometres, and so are the lengths of the path generators
     (spiral, box3d, dip pen), which v6 stores without loss (E1 question 11,
     S4). Polygon, star and randomness fields take their v6 forms.
  2. Readers: `ui/inspector/ShapeSection.svelte`, `core/document-settings.ts`
     (`gradientSetting`, `patternSetting`), `core/geometry/shape-geometry.ts`,
     `ElementLayer.svelte` and `element-style.ts`, `svg-export.ts`, the
     colour picker's output, `boolean-operations.ts` and the tool settings.
  3. `thermal-svg.ts` and `sdk-document.ts` read the new fields and write
     the same v5 values and drawings.
  4. A colour the editor cannot express as hex (a named or `rgb()` CSS
     colour typed in an old file) is converted when the file is read, as
     the converter does (`colour.unparsed` in its report).
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    `colours` and `shapes-drawn` corpus files included.
  - The visual baselines do not change.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-10.
- **English copy:** none.

### E3-12 Text frames and stories (W3)

As the Studio developer, I want text elements to be frames that show a
story, so that text is stored as v6 stores it and flow mode needs no
format change.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. A text element becomes a `TextFrame` (`model/generated.ts:71-84`) that
     names a `Story` (`:428-456`) in `document.stories`: the text, its runs,
     the paragraph settings and the defaults (font id, size in
     micrometres, colour, alignment, line height in permille, letter
     spacing). One frame per story (rule 5 of `studio-v6.md`).
  2. Commands that add, duplicate, paste, delete or convert text keep the
     story with its frame: a copy gets its own story, and deleting the
     frame deletes the story.
  3. Readers: `core/text/text-runs.ts`, `text-outline.ts`,
     `ui/components/RichTextEditor.svelte`, `ui/inspector/TextSection.svelte`,
     `ui/canvas/text-fit.ts`, `overlays/TextEditOverlay.svelte`,
     `core/template/materialize.ts:34-41` (`mergeText`), `placeholders.ts`,
     `sources/fonts/bundled-fonts.ts:92-137`, `svg-export.ts:116` and
     `print-image.ts`. The clipboard of text runs
     (`application/x-makersbrain-runs+json`,
     `RichTextEditor.svelte:283-294`) keeps its format.
  4. `sdk-document.ts`, `editor-metadata.ts` and `text-runs-svg.ts` read
     frames and stories and write the same v5 text.
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    `text`, `template` and `sdk-v5-text` corpus files included.
  - Editing, undo, redo, copy and paste of rich text behave as before
    (`tests/browser/text-runs.spec.ts`).
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-11, E3-13.
- **English copy:** none.

### E3-13 Resources by hash, fonts by source (W6, W7)

As the Studio developer, I want resources keyed by their SHA-256 with no
other id, and fonts that name their source, so that the model's resources
are v6's.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `Resource` (`model/model.ts:70-78`) loses its `id`; images and SVGs
     name their resource by `sha256` (`resource` in v6). The same bytes
     inserted twice are one entry with the first insert's name and origin
     (W6): `addResource` (`core/commands.ts:1011`) deduplicates by hash, as
     `addFont` already does (`:1019`). `mimeType` becomes `mediaType`, with
     `byteLength`, and `data` becomes `dataBase64`, as a flat file holds it,
     until E3-19 moves the bytes out of the document.
  2. A font (`Font`, `generated.ts:495-513`) has an id, a family, weight,
     style and `source`: `{ resource: <sha256> }` or
     `{ builtin: 'bitmap-8x8' }`. Text without an embedded face, which
     prints in the bitmap face today, names the builtin font (W7).
  3. Readers: the sources (`sources/asset-insert.ts`, `asset-placement.ts`,
     `browser.ts`, `fonts/`), the canvas's image URLs, `svg-export.ts:154`,
     `print-image.ts`, `core/resources.ts`, the Drive asset code
     (`google-drive/assets.ts`) and the Sheets logo
     (`google-sheets/thermal.ts`).
  4. The browser's `assets` store keys resources by hash already
     (`persistence/database.ts:103-105`); it reads entries in both forms
     and writes the new one.
  5. `sdk-document.ts` writes the same v5 resources: the editor's resource
     ids, which v5 files hold and v6 drops, go to the carry (E3-07).
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    `resources` and `images` corpus files included.
  - Inserting the same image twice stores one resource and two elements
    with their own names.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-07.
- **English copy:** none.

### E3-14 The page and the output profile

As the Studio developer, I want the document to hold one page and one
output profile instead of `media`, so that every reader of the media reads
the page or the profile, as v6 splits them.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `LabelDocument.media` and `elements` become `pages[0]` (`size`,
     `trim`, `bleed`, `safeArea`, `background`, `paperColor`, `zones`,
     `elements`) and `outputs` with one profile, as the converter maps them
     (E1-17): a thermal profile with the media's `dpi`,
     `media.printableBounds`, `media.continuous`, and `raster` from the
     document's dither (`makersbrain.render:dither`); an image's own dither
     and inversion become its `rasterHint`. Registration marks become the
     profile's `marks.registration`. `orientation` goes to the carry
     (E3-07): only `sdk-document.ts:333` and `:581` read it. The cut line is
     view state in v6 (the converter drops it as `view.dropped`), so **Show
     cut line** becomes a view setting, and its value for a v5 file rides in
     the carry so the saved file keeps it.
  2. Add `activePage(document)` and `defaultProfile(document)` to
     `model/`, and change every reader of `document.media` (listed in
     Appendix B), among them `core/continuous.ts`, `core/view.ts`,
     `output/continuous-media.ts`, `output/print/current-label.ts`,
     `ui/canvas/PageView.svelte:47-84`, `Viewport.svelte:97-107`,
     `Canvas.svelte:133-214`, `StatusBar.svelte:9-28`,
     `MediaPanel.svelte`, `DirectPrintPanel.svelte`, `BatchPanel.svelte`,
     `SheetPanel.svelte`, `apps/pwa/src/App.svelte:285-296` and `:483-493`,
     and the Sheets `preview.ts:22-55`, `thermal.ts:41-81`,
     `Review.svelte:411` and `TemplatePicker.svelte:125`.
  3. A document's dpi for the canvas and outputs is the default profile's.
     Every document has a thermal profile in this stage, because every v5
     file has a dpi.
  4. The continuous resolution stamp (`core/continuous.ts:9-18`) marks the
     resolved profile and page.
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`), the
    four `media-*` corpus files included.
  - The **Media & zones** dialog, the printer panels, the Sheets preview and
    the status bar show the same values as before.
  - The one visible change: switching **Show cut line** is no longer a step
    in the undo history, because it is a view setting.
  - Fit-content continuous labels resolve to the same lengths
    (`continuous-media.test.ts`).
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-12.
- **English copy:** none.

### E3-15 Constraints, data and the generated types

As the Studio developer, I want the rest of the model in v6 form and the
model's types to be the generated ones, so that the editor holds a v6
`StudioDocument` before the switch.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Constraints keep `preserveAspect` and `zone` only (W8): `inside-media`
     and `min-size` go from `model.ts:85` and the decoder
     (`editor-metadata.ts:473`).
  2. `template` becomes `data` (`fields`, `derived`, `quantityField`,
     `records`, `previewRecord`, `generated.ts:639-659`). The `templates`
     store (`persistence/database.ts:100-102`) reads entries in both forms
     and writes the new one. Readers: `core/template/`, `data/mapping.ts`,
     the data panels, the Sheets `editing.ts`, `inventory.ts` and
     `templates.ts`.
  3. The document gets `format`, `version: 6`, `display` (absent: mm) and
     `extensions` (other programs' keys only, W14);
     `coordinateSystem` goes.
  4. `model.ts` keeps its functions (`defaultDocument`, `indexDocument` and
     the others) and its types become aliases of the generated ones
     (`LabelDocument = StudioDocument` and so on, renamed in E3-25).
     `check:model-types` covers them. `assertV4Document` becomes
     `assertStudioDocument` over `Engine.validate`'s rules that the editor
     can check without the engine (ids unique, references resolve).
- **Acceptance criteria:**
  - The v5 files and thermal inputs are unchanged (`check:v5-corpus`).
  - `tsc` proves the in-memory document is a `StudioDocument`: a test
    passes `defaultDocument()` and each corpus file as read to a function
    typed with the generated type, and the engine's `validate` accepts each
    of them serialised as JSON.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-14, E3-08.
- **English copy:** none.

### E3-16 Read and write v6 flat files

As the Studio developer, I want a reader and a canonical writer for flat
`.mbs.json` files, so that the switch opens v6 files through the engine and
saves bytes that match the converter's.

- **Repository:** mb-studio.
- **Serves:** labels unchanged; A, B.
- **Tasks:**
  1. A writer in `formats/` that writes a `StudioDocument` as the converter
     does (E1-12, task 4): keys sorted by code point at every level,
     `JSON.stringify(value, null, 2)` and a final newline, scalars with a
     schema default always written, empty arrays and maps left out, absent
     optional fields left out. The defaults come from a table that
     `scripts/generate-model-types.mjs` generates from the pinned schema
     beside `model/generated.ts`, checked by `check:model-types`. Resources
     carry `dataBase64`, from the blob store once E3-19 lands.
  2. A reader that sends the bytes to `Engine.validate` with
     `container: 'flat'` (E2-40) and uses the document it returns, with the
     schema defaults filled (`docs/engine-api.md`). Before validating, a
     JSON object with `version` below 6 or without `format` is refused as an
     old format, without validation.
  3. This decides E2-40's open point: saving always writes the canonical
     bytes of the document in memory, never the bytes that were opened.
- **Acceptance criteria:**
  - Reading then writing each converted golden (the 18 corpus documents,
    the four known files, and `fixtures/v6/valid/*.json`) gives its bytes
    exactly.
  - A key outside the Basic Multilingual Plane sorts by code point (a unit
    test).
  - A v5 file, a v4 file and a file over 16 MiB are refused with the
    messages below, which quote nothing from the file.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** none (E2-40 is done).
- **English copy:**
  - Old format: "{name} uses an older Studio format and cannot be opened."
  - Not a Studio file: "{name} is not a Studio file."
  - Invalid: "{name} is not a valid Studio document."
  - Too large: "{name} is larger than 16 MiB, the limit for a .mbs.json
    file."

### E3-17 Read a `.mbs` package

As the Studio developer, I want a package reader that agrees with the
contract's oracle and reads resources only when they are needed, so that
large designs open fast and untrusted packages are refused safely.

- **Repository:** mb-studio (and mb-studio-sdk if S7 picks the `zip`
  crate).
- **Serves:** A, B.
- **Tasks:**
  1. A reader over a range source (`size`, `read(offset, length)`), with
     a source for a `File` (slices) and, in E3-27, one for Drive. It applies
     the contract's rules in its reading order (`schema/studio-package.md`,
     "Reading order", steps 1 to 9) and reports the first refusal with its
     code and `details`, and the notices sorted as step 9 says. The zip
     parsing is per S7: fflate in TypeScript, or the `zip` crate in the
     Studio module.
  2. Two modes. Eager reads every resource at open, as P15 asks of a reader
     under test. Lazy reads the directory, the local headers,
     `mimetype` and `document.json` at open, and each resource when it is
     first needed, reporting P15's refusals then. Whether the lazy reader
     checks each resource's local header (P9) when it reads that resource,
     rather than at open as the reading order says, is per S7, because each
     local header is a separate range request on Drive (Appendix D, F13).
  3. `document.json` goes to `Engine.validate` with
     `container: 'package'`; each resource read is checked against its hash
     and put in the blob store (E3-19) and the engine's store.
  4. Run the parsing off the main thread if S7 measures a task over 50 ms
     for a 1,004-entry directory.
- **Acceptance criteria:**
  - Run over every file of `fixtures/package/valid` and
    `fixtures/package/invalid` and the seven built cases, read from the
    pinned mb-studio-sdk commit as E1-06 reads the schema, the eager reader
    returns the results of the tables `VALID` and `INVALID` of
    `tests/package_contract.rs`: the same code and `details`, and for valid
    packages the same notices.
  - No error or notice repeats `USERDATA-7f3a` (the contract's check).
  - A counting source proves that the lazy reader, opening a package with
    20 pages and 50 MB of images, reads no resource entry before one is
    needed.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** S7.
- **English copy:** the contract's fixed messages (`studio-package.md`,
  "Errors and notices"), after "Could not open {name}: ". A notice is not
  shown.

### E3-18 Write a `.mbs` package

As the Studio developer, I want a package writer that follows P19, so that
Studio saves designs of any size up to X3 without base64.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Write the entries in P19's order: `mimetype` (the 38 bytes of P12),
     `document.json` (the canonical bytes of E3-16 without `dataBase64`),
     `meta.json` (P17: `generator` `{ "name": "MakersBrain Studio",
     "version": <the build's version> }`, `schemaVersion` 6 and the
     document's times), `thumbnail.png` when given, then one
     `resources/<sha256>` per resource in hash order, read from the blob
     store. Store `mimetype`, the thumbnail and every resource; deflate
     `document.json` and `meta.json` only where the ratio stays under 100
     (P19). Zip writing per S7.
  2. Write as a stream of `Blob` parts, so a 500 MB package is never one
     buffer.
  3. The thumbnail: at most 1,024 px on its longest side and 512 KiB
     (P18), rendered from the first page by the export path of the
     document's default profile (E3-20). E3-28 also sends it to Drive.
- **Acceptance criteria:**
  - Packages written from `fixtures/v6/valid/label-thermal.json` and
    `leaflet-a5.json` pass the writer rules (a TypeScript port of
    `check_writer_rules`) and the eager reader of E3-17 with no notice, and
    the reference reader accepts them with no notice (run once in the PR
    with mb-studio-sdk's test over a folder, recorded there).
  - Writing then reading a document gives the same canonical
    `document.json` and the same resource bytes.
  - A document of 10,000 near-identical elements is written with
    `document.json` stored, not deflated past the ratio.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E3-16, E3-17.
- **English copy:** none.

### E3-19 Keep resources as blobs by hash

As a maker with large artwork, I want Studio to keep images and fonts once,
by hash, outside the document, so that autosave stays instant and large
designs do not fill memory with base64 (plan 5.1).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. A blob store in `persistence/`: a new IndexedDB store `blobs` keyed by
     SHA-256 (database version 2, `persistence/database.ts:5-6`), and an
     in-memory index of the open documents' blobs. The document holds
     resources as v6 metadata (hash, name, media type, byte length,
     origin), with no bytes.
  2. Autosave and the library store the document's structure and only the
     blobs that are new (`createAutosaver`, `database.ts:150-203`). The
     stored structure is the v5 file without its resource data until
     E3-22, then the v6 `document.json`.
  3. Every reader of resource bytes reads the blob store: the canvas's
     image URLs (object URLs by hash, revoked when unused), the engine's
     `putResource` (E2-35), `svg-export.ts`, `print-image.ts`, the Drive
     asset code and the Sheets logo. `retainResources` (E2-47) and the blob
     store's own clean-up use the same list of hashes in use.
  4. Blobs no document, autosave or job uses are deleted when the library
     changes.
- **Acceptance criteria:**
  - Autosave of a design with 50 MB of images takes under 100 ms after the
    first save (X2), measured as perf; E3-48 measures it again with 20
    pages.
  - Inserting the same image in two designs stores one blob.
  - The browser suite and the visual baselines pass; files and thermal
    inputs are unchanged (`check:v5-corpus`).
- **Test level:** unit, browser, perf.
- **Size:** L.
- **Depends on:** E3-13, E3-07.
- **English copy:** none.

### E3-20 Preview, export and print through the v6 engine

As the Studio developer, I want every engine call of the editor to send the
v6 document, so that `toThermalDocument` leaves the output path while the
editor still saves v5.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. The editor gets the `Engine` object for the worker and inline hosts,
     which replaces the provisional `validateV6` and `StudioValidator`
     (`engine/printer-sdk-adapter.ts:296-315`, `:822-831`). The adapter's
     v5 methods (`createStudioMethods`, `:434-641`) give way to the
     `Engine` methods: the thermal preview (`ui/components/ThermalPreview.svelte`)
     to `renderPage`; `measure` (output preparation, fit-content rolls) to
     `measure`; batches (`output/print/batch-documents.ts`) to
     `materialize` and the zone batch methods; Export PNG and PDF, the batch
     PDF (`output/print/batch-pdf.ts`), the sheet PDF
     (`ui/components/SheetPanel.svelte:144`, `:176`) and La Poste
     (`output/laposte/workflow.ts`) to `export`, `planSheet` and
     `importLaPoste`; PDF import (`formats/imports.ts:99`) to `importPdf`;
     printing to `planPrint`.
  2. The batch PDF no longer measures each document's JSON against a
     4 MiB budget (`batch-pdf.ts:8-13`, `:46-64`), which existed because
     resource bytes counted toward the SDK's 16 MiB request; resources go
     by hash. It keeps 100 pages per call, the v5 limit, until E4.
  3. Export PNG and PDF use the default profile's dpi, as they use the
     media's dpi today (`apps/pwa/src/App.svelte:388-399`).
  4. `rotatedLabel` (`output/print/current-label.ts:41-83`) builds a v6
     document.
- **Acceptance criteria:**
  - The emulator browser tests, the print-shop and downloads specs and the
    visual baselines pass unchanged.
  - The thermal preview of each corpus file shows the record's raster
    (a browser test over a few files).
  - `toThermalDocument` has no caller left outside the corpus tool.
- **Test level:** unit, browser, emulator.
- **Size:** L.
- **Depends on:** E3-15, E3-05, E3-06.
- **English copy:** none.

### E3-21 Evaluate templates in the engine and delete the TypeScript evaluator

As the Studio developer, I want the canvas, the data panels and the outputs
to evaluate templates in the engine, so that the TypeScript evaluator can be
deleted and every output resolves fields the same way (plan, phase 3).

- **Repository:** mb-studio.
- **Serves:** B; labels unchanged.
- **Tasks:**
  1. The canvas and the panels that show evaluated text
     (`ui/canvas/ElementLayer.svelte`, `text-fit.ts`, `DataPanel.svelte`,
     `DataSheet.svelte`, `TemplateSyntaxPanel.svelte`,
     `ui/data/DataMapping.svelte`) call `Engine.evaluate` in the inline host
     (E2-39). Until the inline host is ready, about 66 ms after the worker
     starts (E2's P18), the canvas draws text with its expressions as
     written.
  2. Outputs resolve records with the engine: `materialize` replaces
     `resolveRecord` (`output/output-preparation.ts:153`,
     `batch-documents.ts:63`) and the sheet job's TypeScript
     `materializeRecord` (`output/sheets/job.ts:7-21`).
  3. Field lists come from E3-03's `fields`: `documentInputs` and
     `documentFields` (`core/template/placeholders.ts:17-42`), used by the
     data mapping (`data/mapping.ts`) and by Sheets
     (`google-sheets/templates.ts:24`, `:45-47`).
  4. Delete `core/template/evaluate.ts`, `derived.ts`, `materialize.ts` and
     `placeholders.ts`, and their exports from `src/index.ts:56-60` and
     `:104-110`, keeping `EvaluationContext` (`context.ts`, E2-26) and the
     CSV helpers.
- **Acceptance criteria:**
  - The template, derived and placeholder unit tests run against the
    engine and pass unchanged in their expectations.
  - E3-26's Sheets contract tests pass.
  - No main-thread task over 16 ms comes from evaluation while typing in a
    text with five expressions, at 4x throttling (perf).
- **Test level:** unit, browser, perf.
- **Size:** L.
- **Depends on:** E3-20, E3-03.
- **English copy:** none.

### E3-22 Open and save v6 files: the switch

As a maker, I want Studio to open and save v6 designs as packages or flat
files, so that my designs keep their pages, profiles and artwork, and an old
file tells me why it does not open.

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged.
- **Tasks:**
  1. Open: `openDocument` (`formats/files.ts:59-71`) reads a `.mbs` with
     the package reader (lazy) and a `.mbs.json` with the flat reader,
     choosing by content (a zip's first bytes), not by name. The open
     inputs accept both: `App.svelte:652` and `home/StudioHome.svelte:330`
     (`accept=".mbs.json,.json,application/json"` today), and the picker
     types (`labelFileTypes`, `files.ts:54`).
  2. Save follows question 2: a new design saves as a package; a design
     opened from a flat file saves back to it while it fits in 16 MiB,
     and Studio offers a package when it no longer fits. `studioFileName`
     and `isStudioFileName` (`files.ts:40-51`) know both extensions, the
     picker offers both types, and the download fallback uses the
     package's media type or `application/json` (`files.ts:87`).
  3. The **Export JSON** button (`App.svelte:657`, `exportJson` at
     `:307-319`) becomes **Export flat JSON** (plan 5.1, "Export > Flat
     JSON"), refused over 16 MiB.
  4. Replace the four known v5 files with their converted goldens, as the
     runbook's step 4 says (`docs/v6-schema/README.md`), checked with
     `cmp`: `integrations/google-sheets/atelier-products.mbs.json`,
     `integrations/google-sheets/example-label.json` (bundled by
     `Review.svelte:7`), `tests/fixtures/product-label.mbs.json` and
     `packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json`, and
     follow the references the Sheets README lists ("Template files that E3
     replaces"), among them `tests/browser/google-sheets.spec.ts:119-121`
     (`data.fields[].key` and `title`).
  5. Rewrite the inline v5 test documents as v6 (E1 stories, Appendix A):
     in `schema-compat.test.ts`, `asset-sources.test.ts`,
     `continuous-media.test.ts` and `empty-layout.test.ts`, and in the
     browser specs `editor.spec.ts`, `google-drive.spec.ts` and
     `google-sheets.spec.ts`. Run the converter over them once, before
     E3-46 deletes it, and commit the results as fixture files.
  6. `serializeDocument`, `parseDocument` and `parseDocumentStrict`
     (`files.ts:15-38`) write and read v6; `sdk-document.ts` has no caller
     left in the file path. The comment in `formats/format-adapter.ts:31-35`
     follows (its line numbers are stale, Appendix D).
  7. `studio-files.test.ts` and `routes.test.ts:440-443` follow the new
     names and messages.
- **Acceptance criteria:**
  - A design made in Studio saves as a `.mbs` that opens again with the
    same canonical `document.json` and resources; a flat file opened and
    saved keeps its name and Drive id.
  - Opening any v5 file shows the old-format message of E3-16 and leaves
    the open design as it was.
  - The browser suite passes with the converted fixtures; the corpus
    thermal records hold (shared criterion 1).
  - `check:v5-corpus` is removed from CI (`.github/workflows/ci.yml:166`)
    in this PR, because the editor no longer writes v5; E3-24 deletes the
    tool.
- **Test level:** unit, browser, release.
- **Size:** L.
- **Depends on:** E3-16, E3-17, E3-18, E3-19, E3-21, E3-26, E3-45.
- **English copy:**
  - Save picker type: "MakersBrain Studio design" (`.mbs`) and "MakersBrain
    Studio flat file" (`.mbs.json`).
  - Button: "Export flat JSON"; its status: "Exported flat JSON."
  - A flat file grown past 16 MiB: "{name} no longer fits in a .mbs.json
    file (16 MiB). Save it as a Studio design (.mbs)?" with "Save as .mbs"
    and "Cancel".
  - Too large to export flat: "This design is larger than 16 MiB. Save it
    as a Studio design (.mbs) instead."

### E3-23 Clear the browser's v5 documents

As a maker, I want Studio to tell me once that the designs it kept in this
browser are gone, so that I know to open my files again (decision of
2026-12-21).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. On the first start of the v6 build, clear the stores that hold v5
     content or point at it: `documents`, `autosaves`, `templates` (the
     data rows of those documents), `recent` and the v5 blobs, and the
     `makersbrain.sheets.layout` key (`google-sheets/Review.svelte:168`,
     `:305`). Keep what is not a document (question 5): `assets`,
     `preferences` (with the asset favourites and recents), `jobs` (their
     snapshots are requests already sent, which the agent and the cloud
     accept until C2), the Drive cache of assets
     (`google-drive/cache.ts`) and every other localStorage key.
  2. A marker in `preferences` records that the clear ran, so it runs once
     per browser profile, and the notice shows once.
  3. Home's recent list and the Sheets library lists are empty afterwards,
     and a Sheets mapping saved against a library template shows
     "Template unavailable in this browser. Choose it again in Sheets."
     (`Review.svelte:150-153`, unchanged).
- **Acceptance criteria:**
  - A browser test seeds every store and key with today's content, starts
    the v6 build and finds the cleared ones empty, the kept ones unchanged
    and the notice shown once.
  - Wherever the v6 build starts first, the editor or a Sheets dialog, the
    clear runs there, and the notice shows at the next start of the
    editor.
- **Test level:** browser.
- **Size:** S.
- **Depends on:** E3-22 (merges with it).
- **English copy:** the notice, in Home: "Studio now uses a new file
  format. Designs kept in this browser were removed, because they used the
  old format. Open your saved files to keep working. Your assets and
  settings are still here." with "OK".

### E3-24 Delete the v5 document code

As the Studio developer, I want the v5 conversion code gone, so that the
editor has one document model (plan, phase 3).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** delete `engine/sdk-document.ts` (keeping what E3-06 moved),
  `engine/editor-metadata.ts`, `engine/thermal-svg.ts`,
  `engine/thermal-qr.ts`, the v5 parts of `engine/sdk-types.ts` and the
  v5 methods of `engine/printer-sdk-adapter.ts`, and the E3-07 carry of
  values v6 drops. Their tests go or move to the engine: `thermal-svg.test.ts`,
  `thermal-qr.test.ts`, `schema-compat.test.ts` and the v5 cases of
  `printer-sdk-adapter.test.ts`, `persistence.test.ts` and
  `text-runs.test.ts`. The importers in `tests/browser/engine-worker.spec.ts`
  (`:148` to `:1129`) follow. `tools/convert-v5-corpus` imports them, so it
  goes too, with the scripts `check:v5-corpus` and `generate:v5-corpus`
  (`package.json:23-24`); E3-22 already took the check out of CI. The
  converter itself stays in mb-studio-sdk until E3-46.
- **Acceptance criteria:**
  - `rg "toSdkDocument|toThermalDocument|fromSdkDocument|editor-metadata"`
    finds nothing in `packages/`, `apps/` and `tests/`.
  - The browser suite, the package test and the corpus records pass.
- **Test level:** unit, browser, package.
- **Size:** M.
- **Depends on:** E3-22.
- **English copy:** none.

### E3-25 Take the Studio names and make the v6 major release

As the Studio developer, I want the types and the editor component to have
their Studio names and the deprecated API gone, in one release, so that the
names change only once (plan 2, "Rename").

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Rename, in a commit of renames only: `LabelDocument` to
     `StudioDocument`, `LabelElement` to `Element`, `LabelEditor` to
     `StudioEditor` (`ui/components/LabelEditor.svelte`), across the 125
     files that import the model and the tests.
  2. Export the model types from `/model` and the package root; remove the
     model from the internal list of `tests/layer-entry-points.test.ts`.
  3. Remove the deprecated API, which the root keeps "until the v6 major
     release" (`tests/root-exports.test.ts:10`, `CHANGELOG.md` line 60):
     `AssetPanel` (`src/index.ts:81-82`, not rendered anywhere) with
     `AssetPanel.svelte`, after moving its types `PersonalAssetPanel` and
     `PersonalAssetContext`, still imported by `LabelEditor.svelte:18` and
     `ui/services-context.ts:9`, or dropping them with the props below; the
     16 deprecated props of `LabelEditor` (`:48-104`) and their mapping
     (`servicesFromProps`, `ui/services-context.ts:61-86`), whose only user
     is the test host `apps/pwa/src/testing/ServicesHost.svelte:19`;
     `StudioAssetServices.catalog` (`services.ts:40`) and `personal` and
     `personalPanel` (`services-context.ts:16-21`); and `toSdkPlanJson`
     (`engine/sdk-executor.ts:87-90`), which nothing calls.
  4. Update `tests/fixtures/root-exports.json` and `root-type-exports.json`
     deliberately, and the CHANGELOG with the version this release takes.
- **Acceptance criteria:**
  - `npm run test:package` passes against the packed tarball with the new
    names.
  - `rg "LabelDocument|LabelElement|LabelEditor"` finds only the
    CHANGELOG and the docs that describe history.
- **Test level:** unit, package, browser.
- **Size:** M.
- **Depends on:** E3-24.
- **English copy:** none.

### E3-26 Test the Sheets template contract before the switch

As the Studio developer, I want the Sheets template contract's two tests in
the repository, so that every convergence step and the switch prove that the
Sheets templates keep their fields, id and title (C3).

- **Repository:** mb-studio.
- **Serves:** B.
- **Tasks:** E1-19 wrote the contract, but its two acceptance tests are not
  in the repository (`rg validMapping_` finds only
  `integrations/google-sheets/addon/Addon.gs`, and no test reads the
  converted goldens). Write them:
  1. A Vitest test that opens each Sheets template
     (`integrations/google-sheets/atelier-products.mbs.json` and
     `example-label.json`) with today's editor, computes `documentInputs`,
     and checks that the converted golden's inputs, its id and its title
     are the same. It reads the goldens from the pinned mb-studio-sdk commit
     with `git show`, as E1-06 reads the schema. The golden's inputs come
     from a small helper that E3-21 replaces with the engine's `fields`.
  2. A `test:sheets` case (`scripts/google-sheets-addon.test.mjs`) that
     feeds those fields, as a stored reference, through the add-on's
     `validMapping_` and passes.
- **Acceptance criteria:**
  - Both tests pass on `main` now, and E3-21 and E3-22 keep them passing.
  - The add-on's stored reference format does not change.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** none.
- **English copy:** none.

### E3-27 Open and save packages in Drive

As a maker who keeps designs in Google Drive, I want to open and save `.mbs`
packages there, large ones included, so that Drive works for every design
Studio makes.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. **Open with:** the check in `google-drive/session.svelte.ts:163-170`
     accepts a name ending in `.mbs` or `.mbs.json`. For `.mbs` it trusts
     the package's `mimetype` entry, not the type Drive reports, which may
     be `application/vnd.makersbrain.studio+zip`, `application/zip` or
     `application/octet-stream` (plan 5.1). The messages of `:169`,
     `:190-191` and `DriveDialogs.svelte:28` name both extensions.
  2. **Picker:** the editor's `label` view (`google.ts:159`) adds the
     package type and `application/zip`; the Sheets views get their own
     list without them (E3-29).
  3. **Save:** `create` (`index.ts:307-329`) sets the package's media type
     in the metadata and the media part, and the blob type of a Drive save
     follows the format (`session.svelte.ts:292`). Above 5,000,000 bytes,
     `create` and `update` (`index.ts:330-340`) upload with a resumable
     session, as the library's `storage.ts:160-191` already does.
  4. **Limits:** the 8 MiB limit on labels and templates (`assets.ts:27`,
     `:59-64`, `:200-202`, `session.svelte.ts:294-297`) becomes 16 MiB
     for a flat file and 500 MB for a package (X3). The library's
     Studio-file check (`assets.ts:57`, `isStudioFileName`) knows both
     extensions.
  5. **Lazy reads, per S7:** a Drive range source reads parts of the file
     with `Range` requests on `alt=media`; if the file's `version` changes
     between two reads, the open stops with "The file changed while loading.
     Open it again." (`index.ts:207`). If S7 finds range requests unusable,
     the package is downloaded whole, with the byte limit of
     `index.ts:92-108`, and read lazily from memory.
  6. The Data view's **Template from Drive** (`pickTemplate`,
     `session.svelte.ts:142-152`, registered by `register.ts:31`) is an
     editor path, not a Sheets one, so it opens packages too (Appendix D,
     F12).
  7. Tests: `tests/browser/mock-drive.ts` serves packages and range reads;
     `google-drive.spec.ts` and `google-drive-library.spec.ts:204-205` cover
     a package's open, save, copy and template.
- **Acceptance criteria:**
  - A 50 MB package opens from the mock Drive with range reads, and saves
    back as a new revision with the same file id.
  - An unrelated zip renamed to `.mbs` is refused with the package
    reader's `package.mimetype` message.
  - A flat file opened from Drive saves back as a flat file with the same
    id and type.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-22, E3-17, E3-18.
- **English copy:**
  - "Choose a .mbs or .mbs.json file in Drive." (replaces `:169` and
    `DriveDialogs.svelte:28`: "Select a single .mbs or .mbs.json file in
    Drive and try again.")
  - "Invalid Studio document. Choose a Studio file (.mbs or .mbs.json)."
    (replaces `:191`)
  - "This design is larger than 500 MB." and "This file is larger than
    16 MiB. Save it as a Studio design (.mbs)." (replace "Label exceeds
    8 MiB. Export it locally.")

### E3-28 Attach a thumbnail to each save

As a maker browsing my Drive, I want each Studio file to show a picture of
the design, so that I can find it in the grid (plan 5.1, C4).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. On each explicit save of a package, render one PNG of the first page
     through the default profile (E3-20), at most 1,024 px on its longest
     side and 512 KiB (P18; question 12), and use it as the package's
     `thumbnail.png` (E3-18).
  2. On a Drive save, send the same image as `contentHints.thumbnail`
     (URL-safe base64, `image/png`) in the request that writes the content,
     as the thumbnails plan describes for each kind of save: a new file or
     copy (multipart, or the initial request of a resumable upload), a
     linked file (a multipart `PATCH`, since `uploadType=media` carries no
     metadata) and the library. A flat file gets the hint too, as the
     thumbnails plan proposes; nothing sends one today (no `contentHints`
     in `apps/` or `packages/`).
  3. Autosave never renders a thumbnail. If rendering fails or takes over
     2 s, the file is saved without one and the status says so.
- **Acceptance criteria:**
  - The mock Drive receives a hint with every explicit save, and none with
    autosave.
  - A save whose render fails still saves, with the message below.
  - Manual: in each environment's Drive grid, a package and a flat file
    show their thumbnails (with E3-31).
- **Test level:** unit, browser, manual.
- **Size:** M.
- **Depends on:** E3-27, E3-18, E3-20.
- **English copy:** "Saved without a thumbnail." (the thumbnails plan's
  copy; its French is "Enregistré sans miniature").

### E3-29 Keep packages out of Sheets and update its copy

As a workshop that prints inventory labels from Google Sheets, I want the
Sheets dialogs to take only flat v6 templates and to say clearly when a file
is not one, so that the add-on keeps working on templates it can read (C3).

- **Repository:** mb-studio.
- **Serves:** B.
- **Tasks:**
  1. `readLayout` (`google-sheets/templates.ts:8-16`) refuses a package
     before it opens it, and a v5 file with the old-format message.
     `Review.svelte` (`readTemplate`, `:269-297`) and `TemplatePicker.svelte`
     (`:55-64`) go through it; their file inputs keep
     `accept=".json,application/json"` (`Review.svelte:472`,
     `TemplatePicker.svelte:103`).
  2. The Sheets Drive picker uses its own list of types without the
     package (E3-27).
  3. The library lists (`TemplatePicker.svelte:35`, `Review.svelte:165`)
     show only documents that fit a flat file, so a package-only design is
     not offered as a template.
  4. Copy: `integrations/google-sheets/README.md:173` says "document v5";
     the README's "Work for E3" section and the add-on README
     (`addon/README.md:421`) are brought up to date.
  5. External users' v5 templates in Drive are not converted (D6): their
     saved references show the old-format message.
- **Acceptance criteria:**
  - `tests/browser/google-sheets.spec.ts` covers a package refused from the
    file input, from Drive and from the library, and a v5 template refused
    with the old-format message.
  - E3-26's tests pass.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-22, E3-27.
- **English copy:**
  - "Choose a .mbs.json template. Sheets cannot use a Studio design
    package (.mbs)."
  - "This template uses an older Studio format and cannot be used. Ask for
    the converted file."
  - README line 173 (French, kept in French as the section is): "Utilisez
    une étiquette MakersBrain Studio (fichier .mbs.json) au format
    souhaité."

### E3-30 Convert the team's v5 files in Drive (owner)

As the product owner, I want the team's v5 files in Drive converted in
place in one announced window, so that every Sheets reference, link and
share keeps working after the switch (D6, the runbook's "The team's Drive
files").

- **Repository:** mb-studio (the tool); the owner runs it.
- **Serves:** labels unchanged; B.
- **Tasks:**
  1. Write the tool the runbook leaves to E3 ("E3 chooses the tool that
     makes these Drive calls", `docs/v6-schema/README.md`, end): a Node
     script under `tools/convert-drive/` that runs steps 1 to 3, 6 and 7 of
     the runbook with an access token the owner provides (an account that
     may edit each file, because Studio's `drive.file` grant cannot see
     them), and calls the converter of the pinned mb-studio-sdk for step 4.
     It never creates or deletes a file, writes its list and every outcome
     to a record file, and defaults to a dry run that changes nothing. A
     file the converter refuses as `document.too_large` is recorded as
     "needs a package", the runbook's wording. Only if the owner passes a
     flag does the tool write it as a package, with the E3-18 writer and a
     converter option to emit a document over 16 MiB, and rename the file
     to `.mbs` with the package's media type, keeping its id, because that
     changes the file's type and extension (question 6).
  2. Before E3-22 merges, the team runs the dry run ("Before E3: the dry
     run") and fixes the refusals in today's Studio.
  3. Manual, owner: the product owner names the folders and shared drives
     (D6) and announces the window. Right after E3-22 and E3-23 deploy, the
     owner runs the tool in update mode (step 6) and ends the window when
     every file is converted or recorded as not converted.
  4. The record (step 8) goes into the PR that deletes the converter
     (E3-46).
- **Acceptance criteria:**
  - Against the mock Drive, the tool converts files in place with the same
    ids, keeps each head revision forever before the update, refuses a file
    whose `version` or `sha256Checksum` changed since its download, and
    rolls back from its backup folder.
  - Manual: every listed file opens in Studio v6, or is recorded with its
    reason.
- **Test level:** unit, manual.
- **Size:** M.
- **Depends on:** the tool none (its package flag E3-18); the run E3-22
  and E3-23 deployed.
- **English copy:** none (an owner tool).

### E3-31 Register the package with Drive (owner)

As the product owner, I want Drive to offer Studio for `.mbs` files in each
environment once that environment runs E3, so that **Open with** works for
packages (C4, E1-20).

- **Repository:** mb-infra (the record); the Google Cloud console (manual).
- **Serves:** A, B.
- **Tasks:**
  1. Manual, owner: in each project's Drive UI integration, when that
     environment gets the E3 build (development, then staging, then
     production), set the primary MIME type
     `application/vnd.makersbrain.studio+zip` and the primary extensions
     `mbs` and `mbs.json`, keep `json` as a secondary extension only if
     still needed, and never register `application/zip`,
     `application/octet-stream` or `zip` (`DEPLOYMENT.md`, step 2).
  2. An agent prepares the mb-infra PR that records the same values in
     `environments/studio-google-drive.json` (today `primaryExtension`
     `mbs.json`, `secondaryExtension` `json`, no MIME type) and in
     `docs/google-oauth-clients.md`; the owner merges it.
  3. Manual, owner: repeat step 5 of `DEPLOYMENT.md` with a disposable
     `.mbs` file and an unrelated zip renamed to `.mbs`, and keep the
     results as section 3 of the OAuth plan says
     (`docs/studio-google-oauth-verification.md`). No scope changes.
- **Acceptance criteria:**
  - In each environment, **Open with → MakersBrain Studio** opens a
    package; the renamed zip is refused with the `package.mimetype`
    message.
  - mb-infra's file and the console agree.
- **Test level:** manual.
- **Size:** S.
- **Depends on:** E3-27, and the environment's deploy.
- **English copy:** none.

### E3-32 Pages in the store, the commands and the history

As a maker designing a leaflet, I want a design to hold several pages that I
can add, duplicate, delete and reorder, with one undo history, so that a
card or a leaflet is one design (workflow A, U2).

- **Repository:** mb-studio.
- **Serves:** A; B.
- **Tasks:**
  1. `EditorStore` (`ui/store.svelte.ts`) gains `activePageId` (plan 3.5).
     Selection belongs to a page: each page keeps its own, and the active
     page's is the one shown (U2, decision 5). The document index maps each
     element id to its page; ids are unique across pages (schema rule 1).
  2. Commands take a page id, which defaults to the active page
     (`core/commands.ts`, `boolean-operations.ts`, `selection-operations.ts`,
     the inline command of `interaction.svelte.ts:269-271`).
  3. Page commands: add a page after the active one, with the active page's
     size (U2, decision 4); duplicate a page with new ids for its elements
     and stories; delete a page (never the last one), which also removes it
     from every profile's `pages`, and a profile left with an empty list
     outputs every page again; move a page; set a page's size. At most 200
     pages (X3).
  4. One history per document (`core/history.ts`, unchanged in shape):
     undoing or redoing a change on another page makes that page active
     (U2, decision 5).
  5. The clipboard (`core/clipboard.ts`, in memory) keeps a copied group's
     children and the copied text's stories. Paste on the page that was
     copied from offsets by 1 mm as today; paste on another page keeps the
     position (U2, decision 6), and when the elements do not fit on that
     page, Studio offers to fit them. A paste is one undo step, where today
     each element is one (`ui/shell/keyboard.ts:136-140`).
- **Acceptance criteria:**
  - Unit tests cover each page command with undo and redo, ids unique after
    a duplicate, and a profile's `pages` after a delete.
  - Undo of a change on page 2 while page 1 is active shows page 2 with
    the change undone.
  - A design of 200 pages refuses another page with the message below.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-25.
- **English copy:**
  - Default page name: "Page {n}". Duplicated page: "{name} copy".
  - History labels: "Add page", "Duplicate page", "Delete page", "Move
    page", "Change page size", "Paste".
  - Too many pages: "A design can have up to 200 pages."
  - Paste that does not fit: "The pasted objects do not fit on this page.
    Fit them to the page?" with "Fit to page" and "Keep as pasted".

### E3-33 Show one page and move between pages

As a maker, I want the canvas to show the page I work on and to move to the
previous or next page, so that I can work through a multi-page design (U2).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:**
  1. `Canvas.svelte` draws the active page (one `PageView`,
     `Canvas.svelte:157-181`), and `Viewport.svelte` fits it when the page
     changes size or another page becomes active (`:97`, `:107`). Layers,
     the inspector, the measure and the guides show the active page.
  2. The canvas footer gets **Previous page**, the page number and **Next
     page**, as the U2 prototype has them
     (`integrations/asset-catalog/single-inspector.html`); hidden for a
     one-page design. The page number opens the Pages panel (E3-34).
  3. The status bar shows the active page's size
     (`ui/components/StatusBar.svelte:9-28`).
- **Acceptance criteria:**
  - A browser test moves through three pages of different sizes with the
    buttons and the keyboard, and the canvas fits each one.
  - A one-page design looks as before (visual baselines).
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E3-32.
- **English copy:** "Previous page", "Next page", the number "Page {i} /
  {n}" with the accessible name "Page {i} of {n}. Open pages".

### E3-34 Pages panel on desktop and tablet

As a maker, I want a Pages panel with thumbnails, where I add, duplicate,
delete and reorder pages by mouse, touch or keyboard, so that I can manage
the pages of a design at a glance (U2, X4).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:**
  1. A third inspector tab, **Pages**, beside Properties and Layers
     (`ui/shell/sidebar.svelte.ts:9-19`, the tab list at
     `LabelEditor.svelte:313-327`, `StudioEditor` after E3-25).
  2. The panel, as the U2 prototype shows it: the page count and whether
     sizes are mixed, **Add page**, and a list of thumbnails, each with its
     number, name and size, a group of page actions (**Duplicate page**,
     **Delete page**, disabled for the last page, **Move page earlier**,
     **Move page later**, which keep the focus) and a size button that opens
     the page setup (E3-37).
  3. Thumbnails are drawn from the page with `formats/svg-export.ts` at a
     small size and redrawn after edits, at most once a second. E4, which
     deletes `svg-export.ts`, draws them with `renderPage` (Appendix A).
  4. Reorder by dragging with a mouse or a pen, and by Alt with an arrow
     key on a focused thumbnail; each move is announced.
  5. When the design holds records, a note says how many pages each output
     makes (D5).
- **Acceptance criteria:**
  - A browser test adds, duplicates, moves and deletes pages with the
    keyboard only, and checks the announcements and the focus.
  - Each control has an accessible name and a 44 px target on a tablet
    viewport (`tests/browser/viewports.spec.ts`).
- **Test level:** browser.
- **Size:** L.
- **Depends on:** E3-32, E3-33.
- **English copy:**
  - Tab: "Pages", with the accessible name "Pages: {n}".
  - Summary: "{n} pages", or "{n} pages · mixed sizes".
  - "Add page". The list's accessible name: "Pages".
  - Thumbnail: "Page {i} of {n}, {name}, {size}".
  - Action group: "Page {i} actions": "Duplicate page", "Delete page",
    "Move page earlier", "Move page later"; the size button "Page {i} size,
    {size}".
  - Hint: "Drag a page, or focus it and press Alt with an arrow key. Copy
    objects on one page and paste them on another at the same position."
  - Note: "Each record prints every page: {pages} pages × {records}
    records = {total} pages."
  - Announcements: "{name} moved to position {x} of {n}.", "Added page {x}
    of {n}.", "Duplicated page {x} of {n}.", "Deleted {name}. Undo brings
    it back."

### E3-35 Pages strip on phones

As a maker on a phone, I want the pages as a horizontal strip that I can
reorder by touch without moving pages by accident, so that pages work on a
small screen (U2).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:** on the narrow layout (`check:breakpoints`), the Pages panel is
  a horizontal strip; a touch drag moves a page only from its grip, so
  scrolling the strip never reorders it; the actions sit in a menu per
  page.
- **Acceptance criteria:**
  - A browser test on the phone viewport scrolls the strip without moving a
    page, and moves one by its grip.
  - Every target is at least 44 px.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E3-34.
- **English copy:** the grip: "Move {name}"; the menu: "Actions for {name}".

### E3-36 Every record prints every page

As a maker printing a batch of a two-page design, I want each record to
produce every page, so that a front and a back stay together (D5).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. Thermal batches, the batch PDF and printing the current design output
     the profile's pages (`pages`, or every page), in page order, for each
     record in turn; copies repeat a record's pages. Export PNG writes the
     active page.
  2. The job limit counts output pages: `maxBatchLabels`
     (`output/print/quantities.ts:3`) stays 1,000, and a multi-page design
     counts each page (Appendix D, F15).
  3. Label sheets (`SheetPanel.svelte`), zone batches and La Poste take
     one-page designs (D5: n-up imposition takes single-page designs
     first); for a multi-page design they are disabled with a reason.
  4. Fit-content continuous media resolves each page's length.
- **Acceptance criteria:**
  - Emulator: a two-page design with three records prints six labels in
    the order record 1 page 1, record 1 page 2, record 2 page 1, and so on.
  - The batch PDF of the same design has six pages in that order.
  - The quantity review counts pages (`QuantityReview.svelte`).
- **Test level:** unit, browser, emulator.
- **Size:** L.
- **Depends on:** E3-32, E3-20.
- **English copy:**
  - "Label sheets print one-page designs. This design has {n} pages."
  - "The batch exceeds 1,000 pages by {n}." (for a multi-page design;
    one-page designs keep "The batch exceeds 1,000 labels by {n}.")

### E3-37 Page setup and the thermal output

As a maker, I want one dialog to set up the page and, separately, the
thermal output, so that the design's geometry and its printer settings are
no longer mixed (D4, W1).

- **Repository:** mb-studio.
- **Serves:** labels unchanged; A.
- **Tasks:**
  1. **Media & zones** (`ui/components/MediaPanel.svelte`, opened from
     `EditorMenus.svelte:147`) becomes **Page setup**, with two parts:
     - **Page**, for the active page: name, width and height, shape
       (rectangle or round, the page's `trim`), bleed, safe inset, paper
       colour, background and zones. **Show cut line** is a view setting
       (E3-14).
     - **Output**, for the default profile. For a thermal profile: printer,
       media for this printer, label stock, generic preset, DPI and the
       **Continuous roll** settings, which today are the third value of
       **Shape** (`MediaPanel.svelte:346`); continuous media is the
       profile's (W1). For another kind, a line says how the design is
       output and offers **Add thermal output**, which adds a thermal
       profile from the selected printer and makes it the default.
  2. The section shows the profile's name. The converter names thermal
     profiles "Thermal {w} × {h} mm, {dpi} dpi" (E1-17); new thermal
     profiles get the same pattern. Renaming, choosing and creating other
     profiles is U4 (E6a, E7).
  3. Changing the page size recomputes the thermal profile's printable
     bounds and the safe area as today (`MediaPanel.svelte:175-179`), and
     choosing a printer writes the profile's `printer.model` and stock
     media (`MediaPanel.svelte:226-247`, `App.svelte:483-493`).
  4. Every design prints on a label printer today. So that a design whose
     outputs have no thermal profile still does, printing it adds one
     from the selected printer, as one undo step, and the status says
     so.
- **Acceptance criteria:**
  - Every field round-trips through save and open, and the thermal output
    of each corpus file prints the same dots after opening and saving the
    dialog without changes.
  - A design whose default profile is `pdf` can add a thermal output and
    print, and printing it without one adds it.
- **Test level:** unit, browser, emulator.
- **Size:** L.
- **Depends on:** E3-22.
- **English copy:**
  - Menu item and title: "Page setup…" and "Page setup"; parts "Page" and
    "Output".
  - Fields: "Name", "Shape" with "Rectangle" and "Round", "Continuous
    roll".
  - "This design is output as {kind}. Add a thermal output to print it on a
    label printer." with "Add thermal output"; {kind} is "PDF", "a page
    for an office printer", "a label sheet", "an image" or "a cut file".
  - New thermal profile name: "Thermal {w} × {h} mm, {dpi} dpi".
  - Status: "Added the output {profile name} to print on {printer}."

### E3-38 Remember where a profile prints on this device

As a maker with two printers, I want Studio to remember which printer each
design's thermal output uses on this device, so that a design prints where
it printed last without asking again (D4, E1 question 6).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Store `OutputBinding`s (`output/output-binding.ts`) in the
     preferences, keyed by document id and profile id, never in the
     document (question 4: the file's comment, `:3-4`, says nothing stores
     one before E6a).
  2. Where today's settings go (plan 6): `defaultPrinterId` and
     `defaultRoute` (`preferences.ts:15-16`) become the last printer used
     for a thermal profile of that printer model, or of no model. A profile
     without a binding gets that proposal in the printer panel; Studio asks
     once, with today's printer chooser, when nothing matches.
  3. Printing records the binding. `continuousPrint` stays a job option;
     `sheet` stays as it is until E7.
  4. The Drive settings backup keeps its portable subset
     (`google-drive/settings.ts:16`): bindings name devices and are never
     backed up.
- **Acceptance criteria:**
  - Design A printed on printer X, then design B whose thermal profile has
    the same printer model, proposes X. A fresh browser profile asks.
  - The saved file of a printed design is byte-identical before and after
    printing.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-37.
- **English copy:** "Prints on {printer} on this device." and "Choose a
  printer for {profile name} on this device."

### E3-39 Create designs with their output profile on Home

As a maker starting a design, I want Home to give it the right output, so
that a blank design exports and a label prints without setting anything
(W10).

- **Repository:** mb-studio.
- **Serves:** A; labels unchanged.
- **Tasks:**
  1. `createDesign` (`apps/pwa/src/App.svelte:281-298`) builds a v6
     document: a **Blank design** (a size chip or **Custom size**) gets a
     `pdf` profile (sRGB, no DPI) named "PDF"; a **Label** gets a thermal
     profile with the form's DPI, the printer model when the size came from
     a printer's stock (`LabelStock.printerId`,
     `home/StudioHome.svelte:10-11`) and continuous media when chosen; a
     **Print shop** product, a label at 300 DPI with the cut line shown and
     no marks today (`StudioHome.svelte:167-176`), gets a `pdf` profile
     named "Print shop PDF" at 300 DPI, with the product's bleed and safe
     area on the page. Crop marks for print shop designs come with U1's
     types in E7 (group 1, decision 1).
  2. Where the editor needs a resolution and the default profile has none
     (the image resolution shown in the Image section, Export PNG and PDF),
     it uses the selected printer's, as Home's label defaults do
     (`App.svelte:603`).
  3. Home's recent list shows the first page's size
     (`StudioHome.svelte:351`).
  4. Home has no label sheet entry until U1 (E7), so no design gets a
     `label-sheet` profile in E3 (S10, Appendix A).
- **Acceptance criteria:**
  - Each Home path creates a document `Engine.validate` accepts, with the
    profile above (`tests/browser/home.spec.ts`).
  - A label from a printer's stock prints on that printer without asking.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E3-37.
- **English copy:** profile names "PDF", "Print shop PDF" and "Thermal
  {w} × {h} mm, {dpi} dpi".

### E3-40 Choose the document's unit: page setup and the inspector

As a maker who works in inches, I want to choose the unit a design shows,
so that every length field speaks my unit (U1, decision 3).

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. **Unit** in Page setup writes `display.unit` (mm, cm, in, pt or px)
     and, for pixels, `pxPerInch` (`model/generated.ts:297-300`; absent: mm
     and 96).
  2. `model/units.ts` (E3-10) gains helpers that format and parse lengths in the unit, with a
     precision per unit (mm 0.01, cm 0.001, in 0.001, pt 0.1, px 1), and
     round to whole micrometres.
  3. Every length field uses them: the inspector (`TransformSection.svelte`
     X, Y, width and height, `ShapeSection.svelte:73`, `:198`, `:235`, the
     letter spacing of `TextSection.svelte:316`), Page setup (every field
     of today's `MediaPanel.svelte:319-513`), `GuidesPanel.svelte:25` and
     the tool settings (`ToolSettings.svelte`, eight `mm` labels). Font
     sizes stay in points (`TextSection.svelte:300`), as type is measured.
  4. New designs use millimetres (question 11).
- **Acceptance criteria:**
  - Switching the unit relabels every field and shows the same lengths;
    typing a value in any unit stores whole micrometres, and switching back
    shows the value typed.
  - The unit is saved with the design and survives open and save.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E3-22.
- **English copy:** "Unit", with "Millimetres (mm)", "Centimetres (cm)",
  "Inches (in)", "Points (pt)" and "Pixels (px)"; "Pixels per inch";
  field labels as today with the unit in brackets, such as "X ({unit})" and
  "Bleed ({unit})".

### E3-41 Show the document's unit on the canvas and in the panels

As a maker, I want the rulers, the status bar, the measurements and the
output panels in the design's unit, so that nothing on screen still says
millimetres when I chose inches.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:** the rulers (`core/view.ts:82-111`, steps per unit;
  `Viewport.svelte:106-114` and the corner label at `:171`), the status bar
  (`StatusBar.svelte:18`, `:24`, `:28`), the measure overlay
  (`overlays/Measure.svelte:52`), the cut length and bleed labels
  (`Canvas.svelte:192`, `PageView.svelte:71`, `:84`), the grid size
  (`EditorMenus.svelte:226`), the sheet, batch and printer panels
  (`SheetPanel.svelte:260-347`, `BatchPanel.svelte:301-365`,
  `DirectPrintPanel.svelte:338-560`) and the simplify tolerance
  (`EditorMenus.svelte:97`). The keyboard nudge stays 0.1 mm and 1 mm.
- **Acceptance criteria:** a browser test in inches finds no `mm` on the
  canvas, the status bar or the output panels, and the rulers tick in
  inches.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E3-40.
- **English copy:** the unit symbols of E3-40 after each value.

### E3-42 Save guides on their page

As a maker, I want the guides I place to stay with their page, so that they
are there when I reopen the design (W12).

- **Repository:** mb-studio.
- **Serves:** A.
- **Tasks:** manual guides move from `ViewState.manualGuides`
  (`ui/store.svelte.ts:41`) to the active page's `guides`, in micrometres,
  through commands that undo; snapping guides stay view state. The guides
  panel edits the active page's guides; opening another design shows its
  own, where today the previous design's stay (`store.svelte.ts:118-123`).
- **Acceptance criteria:** guides survive save and open, stay on their
  page, and undo restores a moved guide.
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E3-32.
- **English copy:** history labels "Add guide", "Move guide", "Remove
  guide".

### E3-43 Write new text in an embedded font

As a maker, I want new text to use a font Studio embeds, so that the canvas,
the PDF and the printer show the same letters (W7).

- **Repository:** mb-studio.
- **Serves:** A, B; labels unchanged for existing files.
- **Tasks:**
  1. New text (`core/insert.ts:229` sets `fontFamily: 'sans-serif'` today,
     which prints in the printer's bitmap face) names DejaVu Sans, embedded
     from the bundled fonts (`sources/fonts/bundled-fonts.ts:16-17`).
  2. A font without its file goes: `applyFamily`
     (`sources/fonts/fonts.ts:140-142`) sets a family with no resource, and
     the font list offers only families with a file, bundled or imported.
  3. Text that names the builtin bitmap face keeps it, so converted labels
     print byte-identical; the inspector names it.
- **Acceptance criteria:**
  - New text's story names a font whose source is the DejaVu Sans resource,
    and prints in DejaVu Sans on the emulator.
  - The corpus thermal records hold.
- **Test level:** unit, browser, emulator.
- **Size:** M.
- **Depends on:** E3-22.
- **English copy:** the builtin face in the font list: "Printer font
  (8 × 8, ASCII only)".

### E3-44 Call the preview Proof

As a maker, I want the preview of the output called Proof, so that the name
is the same for labels and every other design (U6, decision 5).

- **Repository:** mb-studio.
- **Serves:** labels unchanged; A.
- **Tasks:** the status bar's rendering mode (`LabelEditor.svelte:416-430`,
  "SVG editor" and "Thermal preview") becomes "Design" and "Proof"; the
  preview shows the default profile through `renderPage`; the PWA's File
  menu entry (`App.svelte:663-664`) and its status (`:383`) follow; the
  preview's texts (`ThermalPreview.svelte:107-108`,
  `ProofPreview.svelte:136-138`) follow. The Proof view of U6 is E7's.
- **Acceptance criteria:** the browser suite and the visual baselines pass
  with the new names.
- **Test level:** browser.
- **Size:** S.
- **Depends on:** E3-20.
- **English copy:** "Design" and "Proof" (group "Rendering mode"); titles
  "Show the output's proof" and "Choose a printer to show the proof"; the
  canvas's accessible name "Proof of {profile name}"; "Proof unavailable";
  "Choose a printer to show its proof."; status "Proof: {w} × {h} dots".

### E3-45 Retire `tools/pptx-to-label`

As the Studio developer, I want the hand-run PowerPoint tool removed before
the switch, so that nothing silently writes the v4 model after it (E1
stories, Appendix A; question 8).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** `tools/pptx-to-label/pptx_to_label.py` writes the v4 model
  (`:486-501`), and `save.mts` saves it with `serializeDocument`
  (`:21-32`), which E3-22 changes; no npm script or CI job runs it. Delete
  the folder, and change plan 5.2's PPTX row (line 842) to port it from the
  last commit that has it, which the row names.
- **Acceptance criteria:** nothing in the repository references the folder
  except the plan's row and the stories.
- **Test level:** unit (CI passes).
- **Size:** S.
- **Depends on:** none; lands before E3-22.
- **English copy:** none.

### E3-46 Delete the converter

As the Studio developer, I want the one-time converter gone once the team's
files are converted, so that no v5 reader is left beside the renderer (D6).

- **Repository:** mb-studio-sdk; mb-studio for the record.
- **Serves:** labels unchanged.
- **Tasks:**
  1. mb-studio-sdk: delete `tools/convert-v5` (its README says it is deleted
     after E3). Keep the converted goldens and their thermal records as the
     v6 corpus that E3-01, E3-02 and E4 test against, in
     `fixtures/v6/corpus/` (question 7); the four known files stay in
     `fixtures/v6/converted/`.
  2. `crates/mb-studio-render/tests/thermal_plan.rs` reads the corpus's v5
     thermal inputs (`:96-108`); it reads the v6 corpus through the
     projection instead, which E3-05 showed gives the same plan bytes, and
     the records keep their names.
  3. The Drive conversion record (E3-30) goes into this PR (the runbook's
     step 8), and `docs/v6-schema/README.md` says the runbook is done.
- **Acceptance criteria:** both repositories' CI passes; the E2-02 plan
  records and the corpus thermal records are unchanged.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E3-30 (the window ended), E3-05.
- **English copy:** none.

### E3-47 Update the guides and the docs

As a maker reading the guide, I want it to describe designs, pages,
packages and units as Studio now has them.

- **Repository:** mb-studio, mb-studio-sdk.
- **Serves:** A, B.
- **Tasks:**
  1. The user guide: the storage paragraph (`docs/user-guide.md:18-22`,
     which calls `.mbs.json` files "portable v4 documents"; they are v5
     today), the Drive sections (`:40-54`, `:101-121`), and new sections for
     pages, Page setup, units, saving a package or a flat file, and Proof.
     The device guide follows.
  2. `DEPLOYMENT.md` step 2 (the package is registered), the OAuth plan's
     package section with the installed-user results (E3-31), the
     thumbnails plan's status, the Sheets READMEs and plan 5.1's checklist.
  3. mb-studio-sdk: the "until E3" sentences of `docs/engine-api.md`
     (`:82`, `:135`, `:282`, `:461`, `:548`, `:570`, `:595`, `:652`) and of
     `CHANGELOG.md`.
- **Acceptance criteria:** `rg "until E3|E3 deletes|E3 replaces"` in both
  repositories finds only history (handoff lines, CHANGELOG entries of
  past releases and the stories).
- **Test level:** manual (review).
- **Size:** M.
- **Depends on:** the user-facing stories.
- **English copy:** the guide's new sections.

### E3-48 Check X2 on v6

As the product owner, I want the performance numbers of X2 measured on the
v6 editor, so that release 1.0 meets them or names what misses.

- **Repository:** mb-studio.
- **Serves:** A, B.
- **Tasks:**
  1. `tests/browser/perf.spec.ts` gains: opening a 20-page package with
     50 MB of images from disk and from the mock Drive with range reads;
     autosave after an edit; a 100-page batch PDF with its progress.
  2. Manual: the same on a mid-range Android phone (question 9).
- **Acceptance criteria:**
  - At 4x throttling: open under 3 s, autosave under 100 ms (X2).
  - The 100-page PDF shows progress; its time is recorded. X2's 30 s
    target applies to E4's vector PDF (question 9).
  - Each miss becomes a named follow-up in the PR.
- **Test level:** perf, manual.
- **Size:** M.
- **Depends on:** E3-19, E3-27, E3-33.
- **English copy:** none.

### E3-49 Release the v6 editor (owner)

As the product owner, I want the v6 editor released in one announced
window, so that users and the team's files move together.

- **Repository:** mb-studio, mb-studio-sdk (tags only).
- **Serves:** A, B; labels unchanged.
- **Tasks (manual, owner):**
  1. Announce the window; deploy E3-22 and E3-23; run E3-30's update.
  2. Register the package type in each environment as it gets the build
     (E3-31).
  3. Release mb-studio-sdk with the contracts stable: `VERSIONING.md:37`
     says the schema, the package contract and the output profile may
     change incompatibly "until epic E3 ... ships"; from this release they
     follow its rules. Release the editor package as the v6 major
     (E3-25's CHANGELOG version).
- **Acceptance criteria:** the plan's handoff records the release, the
  window's outcome and the registration of each environment.
- **Test level:** manual, release.
- **Size:** S.
- **Depends on:** every other story.
- **English copy:** none.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E3-01 | Project a v6 page onto a v5 document | mb-studio-sdk | L | none |
| E3-02 | Draw in the projection what v5 cannot draw | mb-studio-sdk | L | E3-01 |
| E3-03 | Evaluate templates on v6 in Rust | mb-studio-sdk | L | none |
| E3-04 | Render, measure and materialize v6 in the engine | mb-studio-sdk, mb-studio | L | E3-01, E3-02, E3-03 |
| E3-05 | Export, plan sheets, import PDFs and plan prints on v6 | mb-studio-sdk, mb-studio | L | E3-04 |
| E3-06 | Send v5 and v4 to the agent and the cloud until C2 | mb-studio-sdk, mb-studio | M | E3-04 |
| E3-07 | Store browser documents as files, and guard the convergence | mb-studio | M | none |
| E3-08 | Use the v6 names for codes | mb-studio | S | E3-07 |
| E3-09 | Paint order and group children | mb-studio | L | E3-07 |
| E3-10 | Transforms in micrometres, millidegrees and permille | mb-studio | L | E3-09 |
| E3-11 | Paints and strokes | mb-studio | L | E3-10 |
| E3-12 | Text frames and stories | mb-studio | L | E3-11, E3-13 |
| E3-13 | Resources by hash, fonts by source | mb-studio | M | E3-07 |
| E3-14 | The page and the output profile | mb-studio | L | E3-12 |
| E3-15 | Constraints, data and the generated types | mb-studio | M | E3-14, E3-08 |
| E3-16 | Read and write v6 flat files | mb-studio | M | none |
| E3-17 | Read a `.mbs` package | mb-studio (per S7) | L | S7 |
| E3-18 | Write a `.mbs` package | mb-studio | M | E3-16, E3-17 |
| E3-19 | Keep resources as blobs by hash | mb-studio | L | E3-13, E3-07 |
| E3-20 | Preview, export and print through the v6 engine | mb-studio | L | E3-15, E3-05, E3-06 |
| E3-21 | Evaluate templates in the engine, delete the TypeScript evaluator | mb-studio | L | E3-20, E3-03 |
| E3-22 | Open and save v6 files: the switch | mb-studio | L | E3-16 to E3-19, E3-21, E3-26, E3-45 |
| E3-23 | Clear the browser's v5 documents | mb-studio | S | E3-22 (merges with it) |
| E3-24 | Delete the v5 document code | mb-studio | M | E3-22 |
| E3-25 | Take the Studio names and make the v6 major release | mb-studio | M | E3-24 |
| E3-26 | Test the Sheets template contract before the switch | mb-studio | S | none |
| E3-27 | Open and save packages in Drive | mb-studio | L | E3-22, E3-17, E3-18 |
| E3-28 | Attach a thumbnail to each save | mb-studio | M | E3-27, E3-18, E3-20 |
| E3-29 | Keep packages out of Sheets and update its copy | mb-studio | M | E3-22, E3-27 |
| E3-30 | Convert the team's v5 files in Drive (owner) | mb-studio | M | tool: none; run: E3-22, E3-23 |
| E3-31 | Register the package with Drive (owner) | mb-infra, console | S | E3-27 |
| E3-32 | Pages in the store, the commands and the history | mb-studio | L | E3-25 |
| E3-33 | Show one page and move between pages | mb-studio | M | E3-32 |
| E3-34 | Pages panel on desktop and tablet | mb-studio | L | E3-32, E3-33 |
| E3-35 | Pages strip on phones | mb-studio | M | E3-34 |
| E3-36 | Every record prints every page | mb-studio | L | E3-32, E3-20 |
| E3-37 | Page setup and the thermal output | mb-studio | L | E3-22 |
| E3-38 | Remember where a profile prints on this device | mb-studio | M | E3-37 |
| E3-39 | Create designs with their output profile on Home | mb-studio | M | E3-37 |
| E3-40 | Choose the document's unit: page setup and the inspector | mb-studio | L | E3-22 |
| E3-41 | Show the document's unit on the canvas and in the panels | mb-studio | M | E3-40 |
| E3-42 | Save guides on their page | mb-studio | S | E3-32 |
| E3-43 | Write new text in an embedded font | mb-studio | M | E3-22 |
| E3-44 | Call the preview Proof | mb-studio | S | E3-20 |
| E3-45 | Retire `tools/pptx-to-label` | mb-studio | S | none |
| E3-46 | Delete the converter | mb-studio-sdk, mb-studio | M | E3-30, E3-05 |
| E3-47 | Update the guides and the docs | mb-studio, mb-studio-sdk | M | user-facing stories |
| E3-48 | Check X2 on v6 | mb-studio | M | E3-19, E3-27, E3-33 |
| E3-49 | Release the v6 editor (owner) | mb-studio, mb-studio-sdk | S | all |

| Size | Stories | Count |
| --- | --- | --- |
| S | E3-08, E3-23, E3-26, E3-31, E3-42, E3-44, E3-45, E3-49 | 8 |
| M | E3-06, E3-07, E3-13, E3-15, E3-16, E3-18, E3-24, E3-25, E3-28, E3-29, E3-30, E3-33, E3-35, E3-38, E3-39, E3-41, E3-43, E3-46, E3-47, E3-48 | 20 |
| L | E3-01, E3-02, E3-03, E3-04, E3-05, E3-09, E3-10, E3-11, E3-12, E3-14, E3-17, E3-19, E3-20, E3-21, E3-22, E3-27, E3-32, E3-34, E3-36, E3-37, E3-40 | 21 |

That is 49 stories, about 70 to 111 developer days, counted as in E0 to E2
(S as one day, M as one to two, L as two to three). Three are owner stories
(E3-30's run, E3-31, E3-49); E3-30's tool is agent work. Seven stories
change mb-studio-sdk and need an issue and a PR there too (E3-01 to E3-06
and E3-46; E3-01, E3-02 and E3-03 change only the SDK), E3-47 changes its
docs, E3-17 changes its WebAssembly module if S7 picks the `zip` crate, and
E3-31 changes mb-infra. The longest chain is E3-07, E3-09, E3-10, E3-11,
E3-12, E3-14, E3-15, E3-20, E3-21, E3-22, E3-24, E3-25, E3-32, E3-33,
E3-34, E3-35, E3-47 and E3-49 (1 S, 7 M and 10 L), about 28 to 45 days;
the engine track, the file stories and the Drive and Sheets stories fit
beside it.

## Appendix A: what earlier documents left to E3, and where it went

Collected from the plan, the E1 and E2 stories, the mb-studio-sdk docs, the
Sheets README, the runbook and the code's comments. Each item lands in a
story, or is placed elsewhere with the reason.

| Left to E3 | Where it says so | Where it went |
| --- | --- | --- |
| How the editor shows the thermal profile's name | E1 stories, introduction; E1-17 | E3-37 |
| Schema, package and profile contracts may change until E3 ships | E1-03; mb-studio-sdk `VERSIONING.md:37`; E2-15 | E3-49 releases them as stable |
| Model types exported from no entry point until E3 | E1-06; mb-studio `CHANGELOG.md` (E2-40 entry) | E3-25 |
| The TypeScript package reader agrees with the oracle | E1-07; `studio-package.md`, "How to check a reader" | E3-17 |
| The writer produces the converter's bytes, keys sorted by code point | E1-12, task 4; E1-13 | E3-16 |
| DejaVu Sans embedded for new text, no font without its file | E1-16; W7; `studio-v6.md`, "After the workshop" | E3-43 |
| Write the converted documents over the four known files | E1-18; runbook, "The known files", step 4 | E3-22 |
| The dry run before E3 | runbook, "Before E3: the dry run" | E3-30 |
| Rewrite `documentInputs`, `documentFields`, `emptyLayout` and `validMedia` for v6 | E1-19; Sheets README, "Work for E3" | the convergence stories change every reader (E3-12, E3-14, E3-15); the field lists come from the engine in E3-21 |
| Replace the two Sheets template files and follow their references | E1-19; Sheets README, "Template files that E3 replaces" | E3-22 |
| E1-19's two acceptance tests, which were never written | E1-19 (finding F11 below) | E3-26 |
| Keep packages out of the Sheets path; the Sheets picker's own list; the "document v5" copy | Sheets README, "Work for E3" | E3-29 |
| Mappings to library templates stop working | Sheets README; E1 decision on browser storage | E3-23 (the existing message stays) |
| Register the package type with Drive, record it in mb-infra, test as an installed user | E1-20; plan 5.1; `DEPLOYMENT.md` step 2; OAuth plan, "Studio packages" | E3-31 |
| Convert the team's Drive files; ask the owner for the folders; choose the tool | E1 Appendix A; runbook, "The team's Drive files" | E3-30 (question 6) |
| Rewrite the inline v5 test documents as v6 | E1 Appendix A | E3-22 |
| The local agent and the cloud receive v5 or v4 until C2 | E1 question 7, finding F11 | E3-06 |
| mb-printer-cli builds v4 from editor jobs | E1 Appendix A | not E3: the agent keeps receiving the v5 documents it accepts today (E3-06); C2 changes the CLI |
| `tools/pptx-to-label`: point it at v6 or retire it until E5 | E1 Appendix A | E3-45 (question 8) |
| Browser storage cleared, not migrated | E1, decision after question 12; plan 8, phase 3 | E3-23 (question 5) |
| A printed page keeps its media in micrometres | E2-08 | E3-04 |
| `renderMonoPage` becomes `Engine.renderPage` for v6 | E2-09; `engine-api.md:135`, `:595`, `:652` | E3-04 |
| The v5 adapter sends prints in parts of 16 until E3 | `engine-api.md:82` | E3-05 (`planPrint` over a v6 source) |
| Delete the TypeScript evaluator; the UI keeps it until E3 | E2-26, E2-39; plan 3.3; `engine-api.md:548`, `:570`; `engine/inline-host.ts:9`; `apps/pwa/src/app/printer-sdk.ts:123` | E3-21 |
| Saving writes the validated document or the original bytes | E2-40 | E3-16: always the canonical bytes of the document in memory |
| `validateV6` and `StudioValidator` are provisional | E2-40; `printer-sdk-adapter.ts:296-304`; `CHANGELOG.md` (E2-40 entry) | E3-20 |
| Validation texts reach the UI through `formats/files.ts:36` | E2's finding P17; `engine-api.md:461`; mb-studio-sdk `CHANGELOG.md:70` | E3-16 (typed errors, fixed messages) |
| v6 `planSheet`, `importPdf` and `importLaPoste` | E2 question 12 | E3-05 |
| Lift the template expressions, sheet planning and the La Poste crop | E2 question 2 | E3-03 (expressions), E3-05 (sheets, La Poste) |
| `resource.store_full` falls back to inline data | E2-47 | E3-04 (`dataBase64` in the call's document) |
| `toSdkPlanJson`, `AssetPanel`, the deprecated `LabelEditor` props, `catalog` and `personal`, kept until the v6 major release | E2-45b; plan 3.1; `tests/root-exports.test.ts:10`; `sdk-executor.ts:87-90`; `CHANGELOG.md:60` | E3-25 |
| Rename `LabelDocument`, `LabelElement` and `LabelEditor` with v6 | plan 2 | E3-25 |
| Content-addressed resources, lazy load, blobs in IndexedDB, resources sent once, limits, flat files for fixtures and Export > Flat JSON | plan 5.1 | E3-17, E3-19, E3-20, E3-22 |
| "What E3 changes" in files, the PWA, Drive, Sheets, tests, the guide and mb-infra | plan 5.1 | E3-22, E3-27, E3-29, E3-31, E3-47 |
| A format reads a whole `File` and writes whole bytes, which rules out lazy Drive reads | plan 5.2, "Open for E3 and E5" | E3-17's range source and E3-18's streamed writer; changing the `FormatAdapter` signature stays E5's |
| Today's preferences move: printer and route to bindings, media to the profile, sheet defaults to E7 | plan 6; `output/output-binding.ts:14-31` | E3-38 (question 4), E3-14; sheet defaults E7 |
| Delete `sdk-document.ts`, `editor-metadata.ts`, `thermal-svg.ts`, `thermal-qr.ts`; delete the converter | plan 8, phase 3 | E3-24, with the drawings ported by E3-02; E3-46 |
| A fitted QR code drawn with the same modules | E1 Appendix A (written for E4) | E3-02, because the projection needs it before E4 |
| Every length field uses the document unit from E3 | U1, decision 3 | E3-40, E3-41 |
| Pages panel | U2; plan 7 | E3-32 to E3-35 (question 3) |
| Call it Proof once labels open as v6 designs | U6, decision 5; plan 4.3 | E3-44 (question 10) |
| Home creates the profile of each kind of design | W10; `studio-v6.md`, "After the workshop" | E3-39 |
| A label sheet design gets a `label-sheet` profile | S10 of the E1 stories' Appendix C.3 | E7: Home has no label sheet entry until U1, so no E3 path creates one |
| Saved guides | W12 | E3-42 |
| The v6 names of codes | W9 | E3-08 |
| A package save attaches a Drive thumbnail; check the grid before release | plan 5.1; thumbnails plan, "Studio packages" | E3-28, E3-31 |
| The converter is deleted after E3; only the four known files stay | `tools/convert-v5/README.md` | E3-46, which keeps the corpus goldens (question 7) |
| A file over 16 MiB needs a package | runbook, "Reading the report" | E3-30 (question 6) |
| Deploy "the Sheets add-on version that E3 ships" | runbook, step 6 | no add-on change is needed (finding F10) |
| `mbs` adapter: "nothing reads or writes it yet" | `formats/format-adapter.ts:35` | E3-17, E3-18; E5 wraps them as adapters |
| Thumbnails in the Pages panel | (new in E3-34) | E4 draws them with `renderPage` when it deletes `svg-export.ts` |
| `text-runs-svg.ts` deleted in phase 4 | plan 8, phase 4 | E3-06 moves it with the v4 downgrade; C2 deletes it (finding F5) |
| The installed app opening `.mbs` from the desktop | plan 5.1 ("a separate choice") | not E3 (question 13) |
| `measureText` for the canvas | E2-41 | E4; the canvas keeps the browser's text layout in E3 |
| Choosing, creating and renaming profiles | U4 | E6a and E7; E3-37 only adds a thermal output |
| French copy | D7 | the batch before 1.0; Appendix C lists E3's strings |

## Appendix B: the model, field by field

The v4 model (`packages/studio-editor/src/model/model.ts`) against the v6
types (`model/generated.ts`), with the story that changes each part.

| v4 | v6 | Story |
| --- | --- | --- |
| `version: 4`, `coordinateSystem` | `format: "makersbrain.studio"`, `version: 6`; no coordinate system | E3-15 |
| `media.width`, `media.height`, millimetres | `pages[].size`, micrometres | E3-14 |
| `media.unit: 'mm'` | `display.unit`, how lengths are shown | E3-15, E3-40 |
| `media.dpi`, `printableBounds`, `continuousSettings` | the profile's `dpi`, `media.printableBounds`, `media.continuous` | E3-14 |
| `media.shape` | `rectangle` and `round`: the page's `trim`; `continuous`: the profile's `media.continuous` | E3-14 |
| `media.orientation` | none (read only by `sdk-document.ts:333`, `:581`) | E3-14 |
| `media.bleedMm`, `safeArea`, `zones`, `background`, `paperColor` | the page's `bleed`, `safeArea`, `zones`, `background`, `paperColor` | E3-14 |
| `media.showCutLine` | none: a view setting | E3-14 |
| `media.registrationMarks` | the profile's `marks.registration` | E3-14 |
| the document's dither (`makersbrain.render:dither`) | the profile's `raster` | E3-14 |
| an image's `dither` and `invert` | its `rasterHint` | E3-14 |
| `elements` | `pages[].elements`, in paint order | E3-09, E3-14 |
| `zIndex` | the position in the list | E3-09 |
| `groupId`, `childIds` | the group's `children` | E3-09 |
| `transform` in millimetres and degrees, `opacity` 0 to 1 | micrometres, millidegrees, permille | E3-10 |
| shape fill, stroke, gradient and pattern fields | `fill` (`Paint`) and `stroke` (`Stroke`), hex colours | E3-11 |
| `TextElement` with `text`, `runs` and font fields; `textPathId` | `TextFrame` naming a `Story`; `path.element` | E3-12 |
| `qr`, `value`; `upca`, `showText` | `qr-code`, `data`; `upc-a`, `humanReadable` | E3-08 |
| `Resource.id`, `mimeType`, `data` | keyed by `sha256`, `mediaType`, `byteLength`; bytes in `dataBase64` in a flat file, in `resources/` in a package, in the blob store in memory | E3-13, E3-19 |
| `FontResource` | `Font` with `source` (a resource or `builtin: bitmap-8x8`) | E3-13 |
| `Constraint` (`inside-media`, `aspect`, `min-size`, `zone`) | `constraints.preserveAspect`, `constraints.zone` | E3-15 |
| `template` (`TemplateData`) | `data` | E3-15 |
| `extensions` | other programs' keys only | E3-15 |
| `ViewState.manualGuides` (not saved) | `pages[].guides` | E3-42 |
| none | `stories`, `swatches`, `outputs`, `defaultOutput`, `display` | E3-12, E3-14, E3-40; swatches UI in E7 |

The readers of `document.media` that E3-14 changes, by layer:
`model/model.ts:301-311`, `:367`, `:397`; `core/continuous.ts`,
`core/commands.ts:49`, `core/view.ts:38-77`, `core/insert.ts:212`,
`core/geometry/zones.ts:47`, `snapping.ts:151-152`; `engine/sdk-document.ts`,
`editor-metadata.ts:147-155`, `batch-jobs.ts:22`, `:30`,
`printer-sdk-adapter.ts:184-189`, `:994`; `formats/svg-export.ts:33-51`,
`files.ts:17`; `output/continuous-media.ts`, `print-types.ts:29-46`,
`output-preparation.ts:65`, `print/current-label.ts:15-60`,
`sheets/normalize.ts:74-75`; `sources/asset-insert.ts:62-63`,
`asset-placement.ts:136`, `:198`, `browser.ts:98`; `data/mapping.ts:82`;
in `ui/`, `MediaPanel.svelte`, `PageView.svelte`, `Viewport.svelte`,
`Canvas.svelte`, `StatusBar.svelte`, `ElementLayer.svelte`,
`interaction.svelte.ts`, the overlays, `SelectionBar.svelte`,
`Inspector.svelte:61`, `BatchPanel.svelte`, `DirectPrintPanel.svelte`,
`SheetPanel.svelte`, `print-image.ts`, `ImageSection.svelte:80`,
`AssetImport.svelte:101`, `LibraryPanel.svelte:69`,
`QuantityReview.svelte:107`, `DataMapping.svelte:182-186`; in
`apps/pwa/src/`, `App.svelte:285-296`, `:444`, `:483-493`,
`google-sheets/thermal.ts`, `preview.ts:22-55`, `Review.svelte:411`,
`TemplatePicker.svelte:125`, `google-drive/assets.ts:230-280`,
`session.svelte.ts:398-416`, `DriveBrowser.svelte:77`,
`home/StudioHome.svelte:351` and `testing/fake-asset-sources.ts:69-70`.

## Appendix C: strings for the French batch

D7 adds French in one batch before release 1.0. These are E3's new or
changed strings; where a string replaces one that has French today, the
French it replaces is given, so the batch can start from it.

| Story | English | French today, where it replaces a string |
| --- | --- | --- |
| E3-02 | This QR code needs at least {dots} printer dots. Enlarge it or shorten its data. | (English only today) |
| E3-05 | This export format is not available yet. | |
| E3-09 | Position in the paint order. 1 is the bottom. | |
| E3-16 | {name} uses an older Studio format and cannot be opened. / {name} is not a Studio file. / {name} is not a valid Studio document. / {name} is larger than 16 MiB, the limit for a .mbs.json file. | |
| E3-17 | Could not open {name}: and the contract's fixed messages | |
| E3-22 | MakersBrain Studio design / MakersBrain Studio flat file / Export flat JSON / Exported flat JSON. / the two 16 MiB messages | |
| E3-23 | Studio now uses a new file format. ... Your assets and settings are still here. | |
| E3-27 | Choose a .mbs or .mbs.json file in Drive. | Choisissez un fichier .mbs.json dans Drive. (`session.svelte.ts:169`) |
| E3-27 | Invalid Studio document. Choose a Studio file (.mbs or .mbs.json). | Étiquette invalide. Choisissez un fichier Studio (.mbs.json). (`:191`) |
| E3-27 | This design is larger than 500 MB. / This file is larger than 16 MiB. Save it as a Studio design (.mbs). | Étiquette de plus de 8 Mio. Exportez-la localement. (`:294-297`) |
| E3-28 | Saved without a thumbnail. | Enregistré sans miniature (the thumbnails plan) |
| E3-29 | Choose a .mbs.json template. Sheets cannot use a Studio design package (.mbs). / This template uses an older Studio format and cannot be used. | Modèle invalide. Choisissez un fichier Studio (.mbs.json). (`Review.svelte:292`) |
| E3-32 | Page {n} / {name} copy / the history labels / A design can have up to 200 pages. / the paste dialog | |
| E3-33, E3-34, E3-35 | the page navigation, the Pages panel, its hint, note and announcements, the strip's grip and menu | |
| E3-36 | Label sheets print one-page designs. This design has {n} pages. / The batch exceeds 1,000 pages by {n}. | |
| E3-37 | Page setup / Page / Output / Name / Shape / Rectangle / Round / Continuous roll / the output line and Add thermal output / Thermal {w} × {h} mm, {dpi} dpi / Added the output {profile name} to print on {printer}. | |
| E3-38 | Prints on {printer} on this device. / Choose a printer for {profile name} on this device. | |
| E3-39 | PDF / Print shop PDF | |
| E3-40, E3-41 | Unit and the unit names, Pixels per inch, field labels with the unit | |
| E3-42 | Add guide / Move guide / Remove guide | |
| E3-43 | Printer font (8 × 8, ASCII only) | |
| E3-44 | Design / Proof / the proof's titles and messages | |

## Appendix D: where the plan was wrong about the code

### D.1 The plan

The findings are numbered F1 to F19, so that they do not read as the
package contract's rules P1 to P19.

| # | The plan says | The code |
| --- | --- | --- |
| F1 | The pages panel is phase 7 (plan 7, plan 8 phase 7), while U2 blocks E3 (10.4) and phase 3 adds pages. | Nothing in the editor knows document pages outside `model/generated.ts`, and the canvas draws one `PageView` (`Canvas.svelte:157-181`). Multi-page designs need a way to add and reach pages, so E3 builds U2 (question 3). |
| F2 | Sending resources once "removes the 16 MiB request budget workaround in batch PDF export" (5.1). | Resources already go once to the worker's store (E2-31, E2-35), but `batch-pdf.ts` still measures each editor document's JSON, data included, against a 4 MiB budget (`:10-12`, `:56`) beside 100 documents per call (`:8`), under the SDK's 16 MiB request (`src/v5/limits.rs:14-15`). E3-20 drops the budget and keeps the 100, which is the v5 renderer's page limit (`limits.rs:50`) until E4. |
| F3 | A save attaches the grid thumbnail "as the thumbnails plan proposes for flat files" (5.1). | The thumbnails plan is a proposal: no `contentHints` exists in `apps/` or `packages/`. E3-28 builds it for packages and flat files. |
| F4 | Phase 3 deletes `thermal-svg.ts` and `thermal-qr.ts`; the E1 stories leave the fitted QR code to E4. | Until E4 the engine renders v6 through the v5 renderer, which needs those drawings, so E3-02 ports them to the projection. |
| F5 | Phase 4 deletes `text-runs-svg.ts`. | The cloud accepts only v4 and the agent without `document-v5` takes v4, both through `downgradeSdkDocument`, which draws text with runs with `runsDrawing` (`sdk-document.ts:148-158`). That lasts until C2 (E6b, release 1.1), so E3-06 moves both into a module C2 deletes, and E4 cannot delete `text-runs-svg.ts` first. |
| F6 | Today's printer and route preferences become bindings "when E3 moves the editor to v6" (6). | `output/output-binding.ts:3-4` says nothing stores or reads a binding before E6a. Question 4. |
| F7 | `renderPage` returns an sRGB image (3.3, `engine.ts:274-280`). | Through the v5 renderer it can only draw black and white, so until E4 every profile's page is drawn that way, as today's previews and exports are (E3-04). The colour canvas stays the DOM and `svg-export.ts`. |
| F8 | X2: export a 100-page PDF in under 30 s with progress. | Today's PDF is the 1-bit raster batch PDF, at most 100 documents per call and merged with pdf-lib (`batch-pdf.ts:84-111`). The vector PDF is E4's. Question 9. |
| F9 | Phase 3 evaluates templates "through the inline engine". | The SDK computes no derived columns and extracts no field names: mb-studio-sdk `src/model/expression.rs:29-51` only checks that expressions parse, and `src/v5/template.rs:46-87` evaluates the fields it is given; the editor computes derived columns in TypeScript (`core/template/derived.ts:34-52`, `engine/editor-metadata.ts:121-128`). E3-03 adds both in Rust. |
| F10 | The runbook's step 6 deploys "the Sheets add-on version that E3 ships". | The add-on stores only a template's title, reference and field names (`TemplatePicker.svelte:93`), and E1-19 keeps that format, so no add-on change is needed; E3-47 corrects the runbook. |
| F11 | The handoff and E1-19 record the Sheets contract as written. | Its two acceptance tests are not in the repository (`rg validMapping_` finds only `Addon.gs`; no test reads the converted goldens). E3-26. |
| F12 | 5.1 lists `pickTemplate` in `google-drive/session.svelte.ts` with the Sheets paths that must refuse packages. | `pickTemplate` (`:142-152`) is the Data view's **Template from Drive** (`google-drive/register.ts:31`), an editor path; E3-27 lets it open packages. |
| F13 | S7 checks reads "the central directory, then `document.json`, then each resource when it is needed" (contract, "Reading order"). | The reading order checks every entry's local header (step 5, P9) before `document.json`, and each local header sits before its entry's data, so a lazy reader on Drive makes one range request per entry at open, up to 1,004. P15 lets a lazy reader defer only the resource refusals. E3-17 asks S7 to settle whether a lazy reader may check a resource's local header when it reads it, which would change the contract's reading order. |
| F14 | The user guide's file note (5.1, `user-guide.md:20`) is about `.mbs.json`. | It calls `.mbs.json` files "portable v4 documents"; they are v5 (`sdk-document.ts:326`). E3-47 rewrites it. |
| F15 | X3: 1,000 records per job, as today. | Today's limit counts labels, copies included (`output/print/quantities.ts:3`, `batch.ts:57`), and the guide says "up to 1,000 pages including copies" (`user-guide.md:15`). E3-36 counts output pages. |
| F16 | `AssetPanel.svelte` is deleted in the v6 major (3.1). | It is rendered nowhere, but its types `PersonalAssetPanel` and `PersonalAssetContext` are imported by `LabelEditor.svelte:18` and `ui/services-context.ts:9`. E3-25 handles them first. |
| F17 | `check:v5-corpus` guards the editor's v5 behaviour (E1-11). | It also compares `.editor.json`, the in-memory model, which E3's convergence changes on purpose. E3-07 narrows it to the files and the thermal input. |
| F18 | `format-adapter.ts` cites `openDocument` at `:55-65` and `saveDocument` at `:66-83`, and says `parseDocument` has no caller outside the tests (`:31-34`). | They are at `files.ts:59-71` and `:72-89`, and `parseDocument` is called by `tools/pptx-to-label/save.mts:22` and `tools/convert-v5-corpus/build.ts:134-144`. E3-22 rewrites the comment. |
| F19 | The converter's README keeps only the four known files after it is deleted. | E3-01 and E3-02 test the projection against all 18 corpus goldens and their thermal records, and E4 needs them for the shapes. Question 7. |

### D.2 The research notes

Three research notes mapped the code for these stories. Where they differed
from the code, the stories follow the code:

| A note said | The code |
| --- | --- |
| `batch-pdf.ts` splits at 16 MiB. | It splits at 4 MiB of input and 100 documents (`:8-12`); 16 MiB is the SDK's request limit the budget leaves room under. |
| `direct.ts` sends `toSdkDocument` output to the SDK. | It sends the editor document; `toSdkDocument` is only the job journal's snapshot (`output/print/direct.ts:122`). |
| `mergeDither` and `importFirstPdfPage` are exported helpers of `sdk-document.ts` and `imports.ts`. | `mergeDither` is private (`sdk-document.ts:635-638`); `importFirstPdfPage` is an adapter method that `importAsset` calls (`formats/imports.ts:99`). |
| The Drive cache holds documents. | It holds asset blobs only (`google-drive/library.svelte.ts:213-216`, `assets.ts:162`). |

## Questions for the product owner

Each question has a recommended answer. None is decided yet; the stories
are written to the recommended answers, and the ones that read a decision
are named.

1. **How does the editor reach v6 while every push to `main` deploys?**
   Recommended: converge the in-memory model on `main` in nine steps with
   no behaviour change (E3-07 to E3-15), then switch the files in one
   release (E3-22, E3-23) with the Drive window right after. Each step is
   at most L, is reviewed alone, and is proved by `check:v5-corpus` and the
   thermal records. The alternative, a long-lived integration branch merged
   once, needs no v5 writer during the work, but its merge would touch
   about 125 files at once, review would come late, and `main` would move
   under it for weeks.
2. **Which format does Save write (E3-22)?** Recommended: a new design
   saves as a package (`.mbs`); a design opened from a flat `.mbs.json`
   saves back to that file, keeping its name and Drive id, while it fits in
   16 MiB, and Studio offers to save a package when it no longer fits.
   **Export flat JSON** writes a flat copy. Sheets templates stay flat (C3).
   The alternative, flat by default with packages only when needed, keeps
   one format for small labels but carries base64 in every save and
   autosave, which plan 5.1 wants to end.
3. **Does E3 build the U2 Pages panel, or only pages in the model and a
   page switcher (E3-32 to E3-35)?** Plan 7 and 8 put the pages panel in
   phase 7, while 10.4 says U2 blocks E3. Recommended: E3 builds U2 as
   accepted, the panel on desktop and tablet and the strip on phones,
   because a design with pages is not usable without it, and E7 keeps U1,
   U3, U4, U5 and U6. The alternative leaves workflow A without a way to
   manage pages until E7.
4. **Do bindings start in E3 (E3-38)?** Plan 6 moves today's printer and
   route preferences into bindings when E3 moves the editor to v6;
   `output/output-binding.ts:3-4` says nothing stores one before E6a.
   Recommended: E3 stores bindings per document and profile from the
   printer panel it has, and turns the preferences into the "last printer
   used" proposal; E6a and E7 add U4's "On this device" view. The
   alternative keeps one global printer until E6a, so a design made for one
   printer prints on whichever was used last.
5. **What exactly does the switch clear, and does Studio say so (E3-23)?**
   The decision of 2026-12-21 names the library, the autosaves, the recent
   list and `makersbrain.sheets.layout`. Recommended: also clear the data
   rows kept for those documents (`templates`) and their blobs; keep the
   private assets, preferences, favourites, the print job journal and the
   Drive asset cache, which are not documents; show one notice, in Home,
   once per browser profile.
6. **Which folders, and which tool, for the team's Drive files (E3-30)?**
   The runbook leaves both to E3. Recommended: the product owner lists the
   folders and shared drives; the tool is a Node script in mb-studio
   (`tools/convert-drive/`), run by the owner with an access token for an
   account that may edit the files, dry run by default, deleted with the
   converter. A file over 16 MiB is converted to a package only when the
   owner asks for it, because that changes its type and extension; the
   default records it as not converted.
7. **Do the corpus goldens stay after the converter goes (E3-46)?** The
   converter's README keeps only the four known files. Recommended: keep
   the 18 corpus documents and their thermal records as `fixtures/v6/corpus/`
   in mb-studio-sdk, because E3-01 and E3-02 test the projection against
   them and E4 needs them for byte-identical shapes; delete the v5 inputs,
   the reports and the code.
8. **What happens to `tools/pptx-to-label` (E3-45)?** It writes the v4
   model, is run by hand, and breaks at the switch. Recommended: delete it
   before the switch, and let E5's PPTX port (plan 5.2) start from the last
   commit that has it. The alternative, pointing the Python at v6, rewrites
   its 514 lines for a tool E5 replaces.
9. **How is X2 measured, and which export does its 30 s apply to (E3-48)?**
   Recommended: at 4x CPU throttling in desktop Chromium as the perf level
   (the median of five runs), plus one manual run on a mid-range Android
   phone before release 1.0; the 100-page PDF target applies to E4's vector
   PDF, and E3 records the raster batch PDF's time with progress shown.
10. **Is the preview called Proof from E3 (E3-44)?** U6's decision 5 says
    Proof everywhere once labels open as v6 designs, which is E3.
    Recommended: yes, E3 renames the toggle and its texts; E7 builds the
    Proof view.
11. **Which unit do new designs use (E3-40)?** Recommended: millimetres for
    every new design, as today, with the unit chosen in Page setup. The
    alternative, inches where the print region is the United States or
    Canada (`preferredPrintRegion`, `StudioHome.svelte`), is easy to add
    later.
12. **One thumbnail for the package and for Drive (E3-18, E3-28)?** The
    package's entry is at most 1,024 px and 512 KiB (P18); the thumbnails
    plan proposed a Drive hint of about 1,600 px and under 2 MB.
    Recommended: one image within the package's limits for both, rendered
    once per explicit save; Drive's grid shows far smaller images. Flat
    files get the hint too.
13. **Does the installed app open `.mbs` files from the desktop?** Plan 5.1
    calls it a separate choice; the manifest has no `file_handlers` and no
    code reads `launchQueue`. Recommended: not in E3; it works only in
    Chromium and can follow 1.0 without a format change.
