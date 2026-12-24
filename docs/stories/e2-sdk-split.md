<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E2 stories: SDK split and engine

Epic E2 is phase 2 of the [universal editor plan](../universal-editor-plan.md).
It moves the Studio document code out of mb-printer-sdk into the new
`mb-studio-sdk` repository with its history, keeps mb-printer-sdk for
printers, gives the editor and the CLI a pin on each SDK, builds the two
WebAssembly packages, and gives the editor its engine: a worker host, a
resource store by hash, cancellation, typed errors and an inline host. The
editor stays on v5. E3 switches it to v6. Thermal output stays byte-identical.
Nothing changes for users.

E2 is a technical epic. Each story is written for the developer who does the
work and names the maker workflow it serves (decision D1). Almost every story
serves "labels unchanged": its purpose is that today's labels print the same
dots after the split. The maker persona (D2) is the user those workflows are
for. Stories are in English (D7). Five stories write text that users can see:
the build information in the footer (E2-18), the fixed message of each engine
error (E2-36, E2-37), the message shown when the engine worker dies (E2-32)
and one CLI error (E2-19). Each gives its English copy.
Users also download less from E2-18 on (a printers-only printer module) and
from E2-38 on (PDF import in its own module); nothing they do changes.

Every claim about the code was checked on 2026-12-23 against mb-studio at
`83cafb6` (`origin/main`), mb-printer-sdk at `1ede124` (`origin/main`; the
editor pins `4b82961`, seven CI-only commits older), mb-printer-cli at
`origin/main` `6adcfce` (its local, unpushed `45e9cd9` is cited only), the root
`makersbrain` repository at `423ac1c`, and GitHub on the same day. The first
review of these stories (2026-12-23) was checked the same way and its fixes
are folded in; the CLI's open PR MakersBrain/mb-printer-cli#5 (head
`5aa345f`, the eight local commits plus fixes, pinned to `97bbea4`) is cited where its lines differ
from `origin/main`. Four
research notes prepared the stories; where they disagreed with each other or
with the code, the stories follow the code (Appendix D.2). Where the plan
disagrees with the code, the stories follow the code and Appendix D.1 records
the difference.

## Settled before these stories

- **C1's repository exists.** The owner created `MakersBrain/mb-studio-sdk`
  on 2026-12-23. It is public, because mb-studio's CI checks out the SDKs
  without a token (`.github/workflows/ci.yml:91-103`) and because the org is
  on the Free plan, where branch protection needs a public repository. It is
  empty and has no branch protection yet. Branch protection, required
  checks, secrets, npm scope access and the first push are owner actions.
  Each story that needs one names it in its acceptance criteria as a manual
  step that the owner approves.
- **Names** come from mb-printer-sdk's `docs/studio-sdk-names.md` (E1-02):
  repository `mb-studio-sdk`, crate `mb-studio-render` with the `model`
  feature, WASM crate `mb-studio-wasm`, npm package `@makersbrain/studio-sdk`.
  Rust 1.98.0 (`rust-toolchain.toml`, `rust-version = "1.98"`).
- **Phase 2 stays on v5** for the editor (plan 8). Thermal output stays
  byte-identical. The v3 import is left out of both repositories; the CLI
  still calls it as a fallback, so a CLI story drops it with a changelog
  entry (E2-19).
- **Nothing was ever published.** mb-printer-sdk has no tags and no
  releases, and crates.io and npm answer 404 for every crate and package
  name of both SDKs. The split breaks no public API. Question 1 proposes how
  the versions move.
- **The CLI does not build against today's SDK, and E2-01 is landing that.**
  `mb-printer-cli` `origin/main` pins `9c163ca` (`.github/sdk-ref`), 214
  commits behind SDK `main`, and a scratch build against `1ede124` fails with
  46 errors, all on the printer side (the `Transport` trait became async). The
  owner's eight local commits (HEAD `45e9cd9`) fix that, but they also call
  `set_property` (`src/main.rs:1735` at `45e9cd9`), which came from the
  owner's unpushed SDK commit `350fc96`. That commit landed as
  MakersBrain/mb-printer-sdk#41, merged on 2026-12-23 as `97bbea4`. The CLI
  work is open as MakersBrain/mb-printer-cli#5, with its pin moving to
  `97bbea4`. This is story E2-01, which the owner handles outside the agents;
  no agent pushes or merges it.
- **Org Actions policy:** GitHub-owned and verified creators, plus a listed
  set (`dtolnay/rust-toolchain`, `anchore/sbom-action/*` and others), SHA
  pinning required. `Swatinem/rust-cache` is not allowed; caches use
  `actions/cache/restore` and `actions/cache/save`, as mb-printer-sdk's
  `ci.yml:100-111` and `:142-152` do. mb-printer-sdk's required checks use
  aggregator jobs (`ci.yml:155-169`) and a macOS fallback (`:321-379`); the
  new repository builds no native code and needs Linux runners only.
- **History check:** mb-printer-sdk's CI rejects PDFs and research payloads
  anywhere in history (`scripts/check_research_boundary.py:14-23`, run by
  `ci.yml:114`). E2-13 adapts the copy in mb-studio-sdk (question 6).
- **Way of working** (plan 10.7): one agent implements each story and
  another reviews it. SDK changes merge first, then consumers re-pin; the pin
  scripts refuse a commit that is not on the SDK's `main`. A story that spans
  repositories has one issue and one PR in each.

## Shared acceptance criteria

These apply to every E2 story, in addition to its own criteria:

1. No behaviour change. The editor opens, saves, previews, exports and prints
   v5 as today. The E2-02 plan records, the v5 corpus thermal records
   (`tools/convert-v5/fixtures/expected/*.thermal.json`), the WASM goldens
   (`fixtures/wasm/equivalence.json`, `render-goldens.json`) and the protocol
   fixtures (`fixtures/protocol/`) are unchanged, wherever they live by then.
2. CI of every repository the story touches passes as it runs today.
   mb-printer-sdk: `ci.yml` (fmt, schema projection, the history check,
   `cargo test --workspace --all-features --locked`, clippy with
   `-D warnings`, `cargo doc`, the wasm32 builds, `cargo package`, the mirror
   checks, the dependency inventory, the npm tests and the native feature
   checks). mb-studio: `npm test`, `npm run check`, lint with the warning cap
   not raised (`--max-warnings 85`), `npm run format:check`,
   `npm run test:package`, `npm run check:workflows`, the browser suite and
   the visual baselines. mb-printer-cli: its `ci.yml` and
   `tests/release_gate.rs`. mb-studio-sdk: its own CI from E2-14 on.
3. A move is committed separately from the changes that make it build: one
   commit of `git mv` only, then the fixes, so `git log --follow` and
   `git blame -C -C` trace every moved line. One known exception: E2-11
   moves `tests/render.rs` whole and E2-43 copies its two raster tests back
   into a new file, so in mb-printer-sdk
   `git log --follow crates/mb-printer-core/tests/raster.rs` stops at
   E2-43; `git blame -C -C` still traces those lines. (`tests/core.rs`
   comes back at its old path, and `--follow` finds its history through
   copy detection.)
4. Owner actions (pushing to an empty repository, branch protection, secrets,
   org settings, tags, moving root gitlinks, landing the owner's own
   unpushed work) are manual steps in the acceptance criteria. Agents prepare
   them and never take them.
5. Every workflow change uses only allowed actions, pinned by SHA, with
   `actions/cache` restore and save.
6. Every new dependency has its licence recorded:
   `scripts/generate_dependency_inventory.py` in each SDK and
   `npm run check:licenses` in mb-studio.
7. Tools run in a dev shell (the shared `makersbrain` profile of
   `~/projects-caddy/nix-dev-shells`, as mb-printer-sdk uses through a
   git-ignored `.envrc`), and compiling cargo commands run as
   `cargo reapi -- <args>`.
8. The plan gets one dated handoff line. The user guide is not touched,
   because nothing changes for users.

## Sizes and test levels

| Size | Effort for one developer |
| --- | --- |
| S | up to 1 day |
| M | 1 to 2 days |
| L | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning |
| --- | --- |
| unit | `cargo test` in an SDK or the CLI, Vitest in `packages/studio-editor/tests`, `node --test` for scripts |
| contract | records both sides run: the E2-02 plan records, the error fixtures, the WASM equivalence tests in Node and Chromium |
| package | `npm run test:package` against the packed editor tarball, `npm pack --dry-run` of an SDK package |
| browser | Playwright suite and visual baselines; from E2-33 one spec also in Firefox and WebKit (in CI only, see E2-33) |
| perf | a timing measured at 4x CPU throttling: the median of at least 5 runs, recorded in the PR or by a separate perf job, never a required browser test, because shared runners vary (S3 measured on a desktop) |
| release | `npm run test:pwa-release`, a production build under a sub-path with the service worker |
| emulator | a print to `mb-printer-emulator` (its M02, M110s and QL-1110NWB/QL-1115NWB profiles over Bluetooth), run by hand on a Linux machine |
| manual | an owner step, or a check on a device that CI does not have |

## Where each contract lives

| Contract | Home today | After E2 | Stories |
| --- | --- | --- | --- |
| v6 schema, fixtures, `mb-studio-render` (model, validation), `.mbs` package contract, converter | mb-printer-sdk | mb-studio-sdk, with history | E2-13 |
| v5 document code (`document`, `template`, `materialize`, `render`, `export`, `resources`, `sheet`, `laposte`, `pdf_import`) | `crates/mb-printer-core/src/` | `mb-studio-render`, `src/v5/`, features `v5` and `import-pdf` (question 2) | E2-11, E2-13 |
| Studio WebAssembly bindings, `@makersbrain/studio-sdk` | half of `crates/mb-printer-wasm` | `crates/mb-studio-wasm` in mb-studio-sdk | E2-12, E2-13 |
| Printer bindings, `@makersbrain/printer-sdk` | `crates/mb-printer-wasm` | the same crate, printers only, small: first as a build without the default `studio` feature (E2-12, shipped by E2-18), then for good | E2-12, E2-22 |
| The page boundary: `MediaSpec`, `Page` (a packed mono page with its dpi and media), head fitting, planning from pages | inside `render.rs` and the WASM glue | `mb_printer_core::page`, exports `plan` and `parseStatus` | E2-07 to E2-09 |
| Document to plan records | none | `fixtures/thermal-plan/` (end to end, goes to mb-studio-sdk) | E2-02 |
| Page to plan records | none | `fixtures/protocol/page-plans.json` (stays in mb-printer-sdk) | E2-02 |
| `Engine` and `PrinterClient` types | mb-studio `src/engine/engine.ts`, internal | the same file, exported from `/engine` | E2-25, E2-40, E2-45a, E2-47 |
| The Rust side of the engine API | mb-printer-sdk `docs/engine-api.md` | `Engine` half in mb-studio-sdk, `PrinterClient` half in mb-printer-sdk | E2-12, E2-22, E2-45a, E2-45b, E2-46, E2-47 |
| Engine error codes and their fixtures | 22 exports throw text (`docs/engine-api.md:185-189`) | a fixture per module, run by both repositories | E2-36, E2-37, E2-47 |
| SDK pins | `.github/sdk-ref` in mb-studio and the CLI | two named refs in each | E2-17, E2-20 |
| Root submodule | none | `mb-studio-sdk` in the root `.gitmodules` | E2-16 |

C1 is three parts: the names (done in E1-02), the repository (created
2026-12-23, empty) and the two pins (E2-17, E2-20). E2-13 fills the
repository and E2-16 adds it to the root.

From E2-13 until E2-22 the Studio code exists in both SDKs. mb-studio-sdk is
the only place it changes: E2-13 adds a check to mb-printer-sdk's CI that
refuses any change under the extracted Studio paths, which only E2-22's
deletion lifts (question 13).

## The print path across the split

This is the largest behaviour risk in E2, and it decides the order of the
SDK stories.

Today the editor prints with one call. `renderProtocolPlanWithOptions` and
its batch variant (`crates/mb-printer-wasm/src/lib.rs:748-809`, `:811-908`,
called by `printer-sdk-adapter.ts:247-269` and `:270-292`) parse the v5
document, render it for the printer and plan it in one go:

- `render::render_for_printer_with_limits` (`render.rs:512-578`) renders the
  page and dithers it at the end of the render (`render.rs:182-184`).
- It then does printer work on the page: the Brother media match and
  `fit_mono_to_box` to the DK printable strip (`:519-542`, `:579-623`), from
  each document's own media width and height; the rotation; the head
  placement; the packing (`:544-576`).
- The glue derives the protocol options from the document: the TSPL label
  size (`lib.rs:765-777`), the Brother media with a 62 x 29 mm inference for
  single labels (`:778-805`), the continuous checks (`protocol_options`,
  `:910-965`; `validate_continuous_document`, `:967-983`, which reads the
  document's height in micrometres at `:979`).
- The batch variant refuses more than 1,000 documents (`:819-824`), is
  Brother only, needs every document to share the roll width, dpi and media
  mode (`:829-836`), caps a job at 255 labels (`:850`) and sets the Brother
  media without the 62 x 29 inference (`:870-887`).

After the split the printer module never sees a document (plan 3.2), so that
call becomes a render on the Studio side and a plan on the printer side, and
the plan bytes must stay identical. No golden covers that stretch today: the
WASM goldens and the v5 corpus records stop at the page raster, before the
printer fitting, rotation, head placement and planning. So:

1. **E2-02 records the golden first,** before any code moves: document to
   head raster to plan bytes, for every protocol family, and a small set of
   page to plan records that the printer side keeps.
2. **Preparatory cuts inside mb-printer-sdk** make the extraction a pure move:
   the limits split (E2-06), the head fitting moved into
   `mb-printer-core` (E2-07), planning from pages (E2-08) and the page
   exports (E2-09). The old calls become wrappers, and the golden proves each
   step. Because every check above reads a document's own media, each page
   that crosses the boundary carries its full media (width and height in
   micrometres, continuous or not) and its dpi, not only its rows.
3. **The editor prints through the page and the plan** (E2-10) while one
   package still holds both halves, so nothing waits for the extraction.

**Dithering stays where it is in phase 2.** It runs at the end of the v5
render, and every document export is 1-bit (`export.rs`, `sheet.rs`). The
Studio side renders a dithered mono page; mono pages cross the boundary as
packed bytes (`PackedMonoRaster`, `raster.rs:358-422`, the `mono` page of
`engine.ts:383`); the printer side fits, places and plans them. `raster.rs`
exists on both sides until phase 4 moves dithering to `mb-printer-core` and
deletes the Studio copy. A test in mb-studio-sdk checks that both copies
dither the render goldens to the same bits. This deviates from plan 3.2 and
3.3, which say that dithering happens only in `mb-printer-core`; that is the
state after phase 4 (Appendix D, P4). `PrinterClient.prepare` and the grey,
RGBA and PDF pages wait for E4: in E2, `plan` refuses any page that is not
mono with a typed error.

**`limits` is split.** `ProcessingLimits` (`limits.rs:22-58`) mixes document
limits with plan limits (`max_copies`, `max_plan_actions`, `max_plan_bytes`),
which `protocol.rs:4` imports, the one printer-to-document import in the
crate. E2-06 gives the printer side `PlanLimits` and keeps the two functions
the CLI calls with `ProcessingLimits` as wrappers until E2-11. `WireLimits`
(`:6-18`) is copied to both sides.

## Order

```text
Track A, SDK preparation      E2-02 -> E2-06 -> E2-07 -> E2-08 -> E2-09 -> E2-10 (mb-studio)
(mb-printer-sdk)              E2-09 + E2-03 -> E2-11 -> E2-43
                              E2-11 + E2-05 -> E2-12
                              E2-02 -> E2-03, E2-05 (they merge after E2-02);  E2-04 any time
Track B, extraction           E2-12 + E2-43 -> E2-13 -> E2-14, E2-15, E2-16
Track C, consumers            E2-01 (owner, in progress) -> E2-19
                              E2-13 + E2-14 -> E2-17;  E2-17 + E2-16 + E2-12 -> E2-44 -> E2-18
                              E2-01 + E2-14 + E2-16 -> E2-20 -> E2-21 (also needs E2-19)
                              E2-18 + E2-21 -> E2-22 -> E2-23 -> E2-24 (owner)
Track D, engine on today's    E2-25 -> E2-28 -> E2-29 -> E2-33 (also needs E2-27)
package (mb-studio)           E2-28 -> E2-30;  E2-28 -> E2-31 -> E2-32
                              E2-26 (reviewed), E2-27 any time;  E2-29 also needs E2-05
Track E, engine on the two    E2-18 + E2-29 -> E2-34 -> E2-35, E2-36, E2-38, E2-39
packages                      E2-34 + E2-36 -> E2-40;  E2-39 + E2-40 -> E2-41
                              E2-23 -> E2-37;  E2-34 + E2-35 -> E2-42
                              E2-37 + E2-42 -> E2-45a, E2-45b
                              E2-35 -> E2-46 -> E2-47 (E2-42 decided both)
```

- **State on 2026-12-23:** E2-01 is with the owner (#41 merged, the CLI's #5
  open at `5aa345f`, pinned to `97bbea4`). E2-02, E2-05 and E2-27 are in
  progress. E2-26 and E2-25 are reviewed, as MakersBrain/mb-studio#60 and
  #61.
- **Can start immediately:** E2-03 and E2-04 (E2-03 merges after E2-02).
  Nothing waits on the product owner: on 2026-12-23 the owner accepted every
  recommended answer (see "Decisions on the open questions"). The stories
  that read a decision are E2-11 (question 2), E2-13 (questions 5, 6 and 13), E2-15
  (questions 1 and 3), E2-17 and E2-20 (question 4), E2-04 (questions 7, 8
  and 15), E2-12 (question 14), E2-18 (questions 10 and 14), E2-22 (question
  1), E2-24 (questions 1 and 15), E2-27 (question 11), E2-36 and E2-37
  (question 9) and E2-40 (question 12).
- **Five agents.** One way to keep five busy: agent 1 takes the golden chain
  E2-02, E2-06, E2-07, E2-08, E2-09 and then E2-11 and E2-12; agent 2 takes
  E2-03, E2-04, then E2-19 once E2-01 lands, then E2-10 and E2-43; agent 3
  takes E2-05 and E2-27; agents 4 and 5 take track D (E2-25, then E2-28 and
  the stories after it). After E2-12, agent 1 does track B, agents 2 and 3
  track C, and agents 4 and 5 track E.
- **Track D runs on today's single package.** The worker host, the module
  posting, cancellation, the page-side resource protocol, crash recovery and
  the Firefox and WebKit proof need no SDK change, so they deliver most of
  the engine before the split lands. **Track E needs the two packages**
  (E2-18): the two hosts on two modules, the Rust resource store, typed
  errors, the PDF import module, the inline host and the v6 methods.
- **Two-pass consumer switch.** Consumers pin both SDKs while mb-printer-sdk
  still carries the Studio code (E2-17, E2-18, E2-20, E2-21). Only then does
  mb-printer-sdk delete it (E2-22), and only then do consumers move their
  printer pin past the deletion (E2-23). Until E2-22 the printer package
  still exports everything, so mb-studio can follow printer fixes at any
  time. The CLI cannot pin a printer commit after E2-03 before E2-19, or
  after E2-11 before E2-21, because it calls the v3 import and the document
  code from `mb-printer-core`. E2-06 does not add a window: it keeps
  `plan_with_limits` and `plan_batch_with_limits` with their
  `&ProcessingLimits` signature, which the CLI calls
  (`src/api/jobs.rs:933-937` in #5), until E2-11.
- **E2-01 against E2-03.** E2-01's pin must contain `set_property`, so it is
  `97bbea4` (#41's merge) or later, and it must not contain E2-03, which
  deletes the v3 import the CLI still calls. If E2-03 merges first, #5 pins
  `97bbea4` itself. If the CLI ever has to move past E2-03 before E2-19, E2-19
  lands in the same CLI PR.
- **Shared files and merge order in mb-printer-sdk.** E2-02, E2-03, E2-04 and
  E2-05 run at the same time and overlap: `CHANGELOG.md` (E2-03, E2-04),
  `.github/workflows/ci.yml` (E2-02's mirror check, E2-03 at `:136`, E2-05),
  `crates/mb-printer-wasm` tests and `wasm-node-equivalence.cjs` (E2-02,
  E2-03), `scripts/build_wasm_packages.sh` (E2-05, then E2-12) and the
  workspace `Cargo.toml` (E2-05, then E2-11). They merge in the order E2-02,
  E2-03, E2-04, E2-05. `main` is protected with `strict: true`, so each merge
  makes the others update their branch and run CI again (about 30 minutes);
  batch the updates. E2-09 and E2-11 both touch
  `crates/mb-printer-wasm/src/lib.rs`, which is why E2-11 waits for E2-09.

## Stories

### E2-01 Land the CLI's local work and pin it to SDK main (owner)

As the CLI owner, I want the CLI's local work on `main` and its pin on an SDK
`main` commit that has everything it calls, so that every later CLI story
starts from a CLI that builds against the SDK it is about to split.

- **Repository:** mb-printer-sdk, then mb-printer-cli.
- **Serves:** labels unchanged.
- **State on 2026-12-23:** step 1 is done; step 2 is open as
  MakersBrain/mb-printer-cli#5. The owner handles this story outside the
  agents.
- **Tasks:**
  1. The owner's SDK commit `350fc96` (confirmed SNMP property writes,
     `set_property`), which the CLI work calls (`src/main.rs:1735` at
     `45e9cd9`) and which was not on SDK `main`, lands on `main`:
     MakersBrain/mb-printer-sdk#41, merged as `97bbea4`.
  2. The CLI's eight local commits above `origin/main` `6adcfce` (async
     transports, Phomemo identification, saved-printer SNMP commands,
     continuous-roll batches, v5 document support, the Studio dev origin in
     CORS) land through #5. #5 also fixes two clippy lints in the batch
     executor and limits the release gate's "Unreleased entries" check to
     tagged releases, because it refused any pending changelog entry in CI.
  3. #5 pins `.github/sdk-ref` with `scripts/pin_sdk.sh` to `97bbea4`, or a
     later SDK `main` commit that does not contain E2-03 (see "Order").
- **Acceptance criteria:**
  - Manual step, done by the owner: #41 and #5 are merged by the owner; no
    agent pushes or merges them.
  - `.github/sdk-ref` names `97bbea4` or a later commit on SDK `main`
    without E2-03, and `scripts/check_sdk_pin.sh` passes.
  - The CLI's CI is green (`cargo test --all-targets`, clippy and the
    feature checks of `ci.yml`, and `tests/release_gate.rs`).
- **Test level:** unit.
- **Size:** S (owner).
- **Depends on:** nothing. Every other CLI story depends on it. E2-03 must
  not be in its pin.
- **English copy:** none.

### E2-02 Record what the editor prints today, as plan bytes

As the SDK developer, I want golden records from a document through the
printer raster to the protocol plan bytes, taken before any code moves, so
that every later story proves that labels print the same dots and commands.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **State:** in progress on 2026-12-23.
- **Tasks:**
  1. Add `crates/mb-printer-wasm/tests/thermal_plan_records.rs`. It calls the
     WASM crate's plain functions natively, the code the browser runs:
     `render_protocol_plan_with_options` (`lib.rs:748`) and
     `render_protocol_batch_plan_with_options` (`:811`), and
     `render::render_for_printer_with_limits` (`render.rs:512`) for the
     head raster.
  2. Inputs: the 18 `tools/convert-v5/fixtures/v5/*.thermal-input.json`
     (what the editor sends when it prints, E1-11) and the 6 documents of
     `fixtures/wasm/render-goldens.json`. Models, one for each protocol of
     `crates/mb-printer-core/data/printers.json`: `p12`, `m02-pro` (300
     dpi), `m03`, `m04s-53`, `m110`, `pm241` (TSPL), `d-series`, `ql-1100`
     and `ql-1110nwb`. Options: the editor's defaults; three copies with a
     density; streaming and LZO on Brother; each continuous cut mode
     (`after-each`, `after-job`, `none`) with extra feed and chained copies
     on the continuous corpus files; the Brother batch with two copies, on
     die-cut and on continuous media. Three batch cases whose documents
     differ, because the batch path checks and fits each document's own
     media (`lib.rs:829-836`, `render.rs:519-531`): a batch of two roll
     widths (records today's error, "batch documents must use the same roll
     width, DPI, and media mode"), a continuous batch of two lengths, and a
     die-cut batch of two heights.
  3. Write `fixtures/thermal-plan/records.json`: for each case its inputs by
     name, then either the head raster's `width_bytes`, `height` and SHA-256
     with the plan JSON's length and SHA-256, or the error text.
     `UPDATE_THERMAL_PLANS=1` rewrites it, as `UPDATE_THERMAL_RECORDS=1`
     does for `tools/convert-v5/tests/thermal_records.rs`.
  4. For 9 cases, one for each of the 8 protocols and the Brother continuous
     roll,
     also store the page raster (the dithered `MonoRaster` before fitting,
     packed MSB first, as base64), its dpi, the document's media (width and
     height in micrometres, continuous), the options, the head raster
     hash and the plan hash in `fixtures/protocol/page-plans.json` and its
     crate mirror, so the printer side can check page to plan after the
     split without the renderer.
  5. In `wasm-node-equivalence.cjs`, check that the WASM build gives the
     same plan hash, or the same error text, for every case (it takes
     seconds), because the records are produced natively and E2-05 changes
     only the wasm32 build. The head-raster hash stays a native check: no
     WASM export returns the head raster, and this story changes only tests
     and fixtures. Nothing is lost, because the plan's raster writes carry
     the head raster's rows.
- **Acceptance criteria:**
  - At least 250 records. Every protocol, every continuous cut mode, both
    batch kinds and the three mixed batches appear, and `image-crop-small`
    records today's error (MakersBrain/mb-printer-sdk#31).
  - The Node WASM build reproduces every record's plan hash or error text.
  - Two runs write the same file. Changing one byte of a render or a plan
    fails the test and names the case.
  - `page-plans.json` is under 500 KB (the history check refuses files over
    1,000,000 bytes, `check_research_boundary.py:14`).
  - No file outside tests, fixtures and the CI mirror check changes.
- **Test level:** contract.
- **Size:** M.
- **Depends on:** nothing. Every story that moves or changes printing code
  depends on it.
- **Review note:** the three mixed batches (task 2), the ninth page (task 4)
  and "every case" in Node (task 5) were added after the first review, while
  E2-02 was in progress. If E2-02 merges without them, a follow-up PR adds
  them before E2-08 starts.
- **English copy:** none.

### E2-03 Leave the v3 import out of the SDK

As the SDK developer, I want the v3 import deleted before the extraction, so
that neither repository carries it (D6) and the filter-repo path list leaves
its history behind.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:** delete `crates/mb-printer-core/src/importer.rs` (319 lines, only
  `import_v3`, `:19`) and `pub mod importer;` (`lib.rs:15`),
  `tests/import_v3_snapshots.rs`, the two v3 tests of `tests/core.rs` (`:63`,
  `:72`), `fixtures/v3` and its crate mirror with the `diff -qr fixtures/v3`
  part of `ci.yml:136`, `import_v3_json` (`crates/mb-printer-wasm/src/lib.rs:304-309`)
  and the `importV3` binding (`src/wasm/bindings.rs:194-197`), and the
  `importV3` check of `wasm-node-equivalence.cjs:20`. In
  `docs/engine-api.md`, move `importV3` from the table of today's functions
  to a short "Removed in E2" list, and update the count that
  `tests/engine_api.rs:157` checks. Add a CHANGELOG "Removed" entry.
- **Acceptance criteria:**
  - `git grep -n -e import_v3 -e importV3` finds only the CHANGELOG and
    `docs/engine-api.md`.
  - The E2-02 records are unchanged.
  - The PR says that the CLI calls `import_v3`
    (`mb-printer-cli` `src/main.rs:1917-1925` at `6adcfce`, `:2099` in #5),
    so the CLI may not pin this commit or a later one before E2-19 lands.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** E2-02 (it merges after E2-02, which guards it).
- **English copy:** none.

### E2-04 Fix the release workflow before it is copied

As the SDK developer, I want mb-printer-sdk's release workflow to work before
mb-studio-sdk copies it, because it has never run and would fail on its first
tag.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Publish `mb-printer-executor` before `mb-printer-native`. Native and
     WASM require `=0.1.0` of it (`crates/mb-printer-native/Cargo.toml:37`,
     `crates/mb-printer-wasm/Cargo.toml:24`), and `release.yml:123-130`
     publishes core, native and WASM only. Drop the wait loop after core
     (`:125-128`): since cargo 1.66, `cargo publish` waits for the index
     itself.
  2. Mark `mb-printer-agent` and `mb-printer-agent-proto`
     `publish = false` (question 8). Today neither says so, and
     `cargo package --workspace` packages them.
  3. Make the SBOM with an action the org allows (question 7).
     `release.yml:78` uses `anchore/sbom-action@e22c389…`, and the allow-list
     names `anchore/sbom-action/*@*`, which matches only its sub-actions.
  4. Add a `concurrency` group for tags, and stop `npm pack` building a
     second time: `prepack` runs `npm run build` (`package.json`), which
     `release.yml:69` already ran.
  5. `VERSIONING.md` names the crates that publish instead of "the three
     Cargo crates" (lines 3-4).
  6. The two registry steps (`cargo publish`, `npm publish`) run only when
     the repository variable `PUBLISH_TO_REGISTRIES` is `true`; it is unset,
     so a tag makes a GitHub release only until the owner decides to publish
     (question 15).
- **Acceptance criteria:**
  - A script check (`scripts/check_release_order.py`, run in CI) reads the
    `cargo publish -p` lines of `release.yml` and fails unless they follow
    the dependency order of `cargo metadata` and cover every crate without
    `publish = false`. A single `cargo package` of several members would
    not prove this, because it resolves them against each other locally.
  - Every `uses:` is pinned by SHA and matches the org allow-list.
  - No tag is pushed: the workflow first runs in E2-24.
  - Manual step for the owner only if question 7 is answered by changing
    the org allow-list.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** nothing; reads questions 7, 8 and 15.
- **English copy:** none.

### E2-05 Build the WebAssembly packages small

As the SDK developer, I want the release build that spike S3 measured, so
that both packages are smaller and compile faster before they are split and
copied.

- **Repository:** mb-printer-sdk; mb-studio follows with a pin.
- **Serves:** labels unchanged.
- **State:** in progress on 2026-12-23.
- **Tasks:**
  1. Add a `[profile.wasm-release]` to the workspace `Cargo.toml`, which has
     no profile today: it inherits `release`, with `lto = true`,
     `codegen-units = 1` and `opt-level = "s"`. A custom profile keeps the
     native release builds as they are.
  2. `scripts/build_wasm_packages.sh` builds the cdylib alone
     (`cargo rustc -p mb-printer-wasm --lib --crate-type cdylib --target wasm32-unknown-unknown --profile wasm-release`),
     because the crate is a `cdylib` and an `rlib` (`Cargo.toml:21`) and
     cargo passes no `-C lto` to that pair (S3), reads the module from
     `target/wasm32-unknown-unknown/wasm-release/`, then runs
     `wasm-opt -Oz` on the wasm-bindgen output.
  3. The script installs binaryen 129, the version S3 used, into
     `.tools/binaryen` from its release archive with a SHA-256 check, as it
     installs wasm-bindgen into `.tools/` (`:6-9`), so mb-studio's CI and
     Dockerfile need no change. The shared `makersbrain` dev shell already
     has binaryen.
  4. Print the raw and brotli sizes of each module in the build log.
  5. Leave the `opt-level = 3` setting for parley's crates to E4, which adds
     parley.
- **Acceptance criteria:**
  - The module is at most 6.1 MB raw and 2.0 MB brotli (S3: 6,027,952 and
    1,992,542 bytes with LTO and `-Oz`, against 9,647,669 and 2,312,891
    shipped), and has no name section.
  - `npm run test:wasm-node` and `npm run test:wasm-browser` pass; the WASM
    goldens are unchanged, and the Node build reproduces every E2-02 record
    (plan hashes and error texts, E2-02 task 5).
  - mb-studio pins the commit: the browser suite, the visual baselines and
    the budgets of `tests/browser/perf.spec.ts:10-18` pass (S3 measured the
    first render call 8 % slower).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E2-02 (it merges after E2-02, whose records it must keep).
- **English copy:** none.

### E2-06 Split the processing limits

As the SDK developer, I want the printer side to have its own limits, so that
`protocol.rs` no longer imports the document limits and the two halves can
live in different repositories.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `PlanLimits` to `limits.rs`: `max_copies`, `max_plan_actions` and
     `max_plan_bytes` (today in `ProcessingLimits`, `:31-33`, read by
     `protocol.rs:202-320` and `:634-640`); `max_page_pixels` and
     `max_total_pixels` for the head fitting (`render.rs:557-561` reads
     `max_canvas_pixels` and `max_total_pixels`); `max_status_frames` and
     `max_status_bytes` for the status parsers, which borrow
     `max_plan_actions` and `max_resource_bytes` today
     (`crates/mb-printer-wasm/src/lib.rs:701-720`).
  2. Add `protocol::plan_with` and `plan_batch_with`, which take
     `&PlanLimits`. `plan_with_limits` and `plan_batch_with_limits` keep
     their `&ProcessingLimits` signature as thin wrappers, because the CLI
     calls `plan_batch_with_limits` (`src/api/jobs.rs:933-937` in
     MakersBrain/mb-printer-cli#5); E2-11 deletes them. `ProcessingLimits`
     gains `plan_limits()`, which the wrappers use, so callers keep their
     values; E2-11 deletes it too. The WASM's `processing_limits()`
     (`lib.rs:207-212`) becomes one function per side, and the printer one
     keeps the 32 MiB plan cap it computes (`max_output_bytes / 4`).
  3. `WireLimits` stays as it is.
- **Acceptance criteria:**
  - Every default keeps its value (`limits.rs:39-58`), and a test in a new
    printer-side file, `tests/plan_limits.rs`, checks
    `ProcessingLimits::default().plan_limits()`. (`tests/limits.rs` moves to
    `mb-studio-render` in E2-11.)
  - No printer module names `ProcessingLimits` except the two wrappers.
  - The CLI at #5 still builds against this commit.
  - The E2-02 records are unchanged.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** E2-02.
- **English copy:** none.

### E2-07 Move the head fitting into mb-printer-core

As the SDK developer, I want the printer work that today runs inside the
renderer to live in `mb-printer-core`, taking a mono page and the media as
plain values, so that the renderer stops calling printer code.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add the module `mb_printer_core::page` with
     `MediaSpec { width_um, height_um, continuous }`,
     `Page { raster: PackedMonoRaster, dpi, media: MediaSpec }` and
     `fit_to_head(page: &MonoRaster, printer: &PrinterDefinition, media: &MediaSpec, limits: &PlanLimits) -> Result<protocol::Raster, PageError>`.
     Move into it, unchanged, the code of `render.rs:513-577` that follows
     the render (the Brother media match, the printable strip, the rotation,
     the head placement and the packing) and `fit_mono_to_box`
     (`:579-623`). It reads only the width, height and continuous flag of
     `doc.media` (`:519-531`), which `MediaSpec` carries.
  2. `render::render_for_printer` and `render_for_printer_with_limits`
     (`:503-578`) become a render followed by `page::fit_to_head`, and map
     its errors back to today's `RenderError` text. A comment marks them as
     the last call from document code into printer code; E2-11 deletes
     them.
  3. Add `fit_to_head` tests that read the pages of `page-plans.json`.
- **Acceptance criteria:**
  - The E2-02 records are byte-equal, error texts included.
  - `page.rs` imports no document module.
  - `fit_to_head` gives the recorded head raster hash for every page of
    `page-plans.json`.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E2-06.
- **English copy:** none.

### E2-08 Plan from pages in mb-printer-core

As the SDK developer, I want `mb-printer-core` to plan a job from mono pages,
each with its own media, and the job options, so that a printer client can
plan without a document and the editor can print through two modules.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `page::plan_pages(printer, pages: &[Page], options: &JobOptions, limits: &PlanLimits) -> Result<Plan, PageError>`.
     It unpacks each page, calls `fit_to_head` with that page's own media,
     and plans as today's glue does from a document (see "The print path
     across the split"): the options and their capability checks
     (`lib.rs:910-965`), the continuous length check per page (`:967-983`),
     the TSPL label size (`:765-777`), the Brother media with the 62 x 29 mm
     inference (`:778-805`), and with `batch: true` the Brother native batch
     (`:811-905`): at most 1,000 pages (`:819-824`, same error text), every
     page with the first page's width, dpi and continuous flag (`:829-836`,
     same error text), the 255-label cap, and the media without the
     inference.
  2. `JobOptions` reads today's options JSON plus `batch`, and refuses
     unknown fields as today.
  3. Each page carries its document's full media, in micrometres, and its
     dpi, because every check above reads them (`lib.rs:829-836`, `:979`,
     `render.rs:519-531`) and page rows in dots cannot give them back to
     the micrometre. E3 keeps the media on the page.
  4. `render_protocol_plan*` in `mb-printer-wasm` become: parse, render,
     pack, `plan_pages`.
- **Acceptance criteria:**
  - The E2-02 records are byte-equal through the wrappers.
  - Every record of `page-plans.json` is reproduced from its page alone.
  - A test pins that a batch of one document still plans as today's batch
    path, which differs from the single path.
  - The three mixed batches of E2-02 give the same plan or the same error.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E2-07.
- **English copy:** none.

### E2-09 Export the page render and the page plan

As the SDK developer, I want the WebAssembly package to render a document to a
mono page and to plan from pages, so that the editor can print in two steps
while one package still holds both.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `renderMonoPage(documentJson)` returns
     `{ kind: 'mono', width, height, dpi, pixels: Uint8Array, media: { widthUm, heightUm, continuous } }`:
     the page the thermal print renders today, dithered with the document's
     setting (`options_for_document`, `render.rs:70-91`) and packed MSB
     first. It is Studio side and v5 only; E3 replaces it with
     `renderPage`.
  2. `plan(model, pages, optionsJson)` returns today's plan JSON
     (`bounded_json`), so the editor parses it as it does now. Each page
     brings its own media. E2-37 turns the writes into `Uint8Array`s, as
     `docs/engine-api.md:104-106` asks.
  3. `parseStatus(model, frames)` composes `brother_parse_status` or
     `phomemo_parse_status` with `match_media`, as the adapter does today
     (`printer-sdk-adapter.ts:305-323`). `parseBrotherStatus` and
     `parsePhomemoStatus` stay until E2-22, which removes them: nothing but
     the adapter calls them (`git grep` finds only `bindings.rs:321-328`),
     and the adapter moves to `parseStatus` in E2-18.
  4. Add the three to `docs/engine-api.md`, so `tests/engine_api.rs`
     passes.
- **Acceptance criteria:**
  - In Node, `plan(model, [renderMonoPage(doc)], options)` equals
    `renderProtocolPlanWithOptions(doc, model, options)` byte for byte for
    every single-label E2-02 case, and the batch call with `batch: true`
    equals `renderProtocolBatchPlanWithOptions` for every batch case.
  - Pages cross as `Uint8Array`, never as JSON arrays of numbers.
  - `parseStatus` equals today's composition on the Brother and Phomemo
    status fixtures.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E2-08.
- **English copy:** none.

### E2-10 Print through the page and the plan in the editor

As the Studio developer, I want the editor to print by rendering a page and
then planning it, so that the call that renders and plans in one go can be
deleted before the two modules separate.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Pin E2-09's commit (`npm run sdk:pin`).
  2. In `printer-sdk-adapter.ts`, `plan` (`:247-269`) and `planBatch`
     (`:270-292`) render each document with `renderMonoPage`, whose pages
     carry their own media, and call `plan`, with `batch: true` for
     `planBatch`. The old batch call refused more than 1,000 documents or
     16 MiB of JSON in one request (`lib.rs:819-824`, `enforce_json_wire`);
     `plan` keeps the count check with its error text, and the 16 MiB check
     now applies to each document's `renderMonoPage` call. Record that in
     the CHANGELOG-style note of the PR.
     `PrinterSdkWasm` (`:43-65`) trades `renderProtocolPlanWithOptions` and
     `renderProtocolBatchPlanWithOptions` for `renderMonoPage` and `plan`.
     The composition stays in the adapter for now; E2-34 splits it when
     the render runs in the worker and the plan on the page.
  3. Update `packages/studio-editor/tests/printer-sdk-wasm-types.ts`.
  4. Add a Vitest test on the Node build: for every E2-02 case the editor
     can produce (the corpus files with the editor's options, single and
     batch), the old call and the new path give identical plan JSON.
- **Acceptance criteria:**
  - Identical plan bytes for every case, the three mixed batches of E2-02
    included.
  - The browser suite, including the print specs and the CLI integration,
    and the visual baselines pass.
  - No other adapter method changes.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E2-09.
- **English copy:** none.

### E2-11 Move the v5 document code into mb-studio-render

As the SDK developer, I want the v5 document code, its tests and their
fixtures inside `mb-studio-render`, so that `mb-printer-core` holds only
printers and the extraction is a pure move with history.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Scope:** the move and the features, with every test and CI step green.
  E2-43 finishes it: the mixed test files, the dependency trim, packaging
  and the feature matrix in CI.
- **Tasks:**
  1. First commit, moves only: `git mv` `document.rs`, `template.rs`,
     `materialize.rs`, `render.rs`, `render/runs.rs`, `export.rs`,
     `resources.rs`, `sheet.rs`, `laposte.rs`, `pdf_import.rs` and
     `schema_types_generated.rs` from `crates/mb-printer-core/src/` to
     `crates/mb-studio-render/src/v5/` (question 2); the 13 whole test files
     that use only them (`colour`, `laposte`, `limits`, `materialize`,
     `pdf_import`, `resources`, `schema`, `schema_projection`, `semantic`,
     `template_corpus`, `text_runs`, `text_style`, `wasm_fixture`) to
     `crates/mb-studio-render/tests/v5_<name>.rs`; `tests/fixtures/demo-font.ttf.base64`;
     the crate mirrors `fixtures/{v4,v5,template,wasm,materialize}` and
     `schema/mb-label-*`; and, for now whole, the two mixed test files
     `tests/core.rs` and `tests/render.rs` (as `tests/v5_core.rs` and
     `tests/v5_render.rs`), whose printer tests run through the core path
     dev-dependency until E2-43 splits them.
  2. Second commit, the fixes: copy `raster.rs` to `src/v5/raster.rs` and
     give `src/v5/limits.rs` the document fields of `ProcessingLimits` and a
     copy of `WireLimits`; rewrite `crate::` to `crate::v5::`; add the
     features `v5` (png, qrcode, barcoders, font8x8, fontdue, rustybuzz,
     wuff, image, resvg, base64, tracing, at today's versions) and
     `import-pdf` (`v5` plus hayro and `pdf_import`), keeping
     `default = ["model"]`; delete `render_for_printer*` (E2-07), whose
     composition moves into `mb-printer-wasm`'s glue (render, pack,
     `page::fit_to_head`), and point E2-02's
     `crates/mb-printer-wasm/tests/thermal_plan_records.rs` at that
     composition for its head-raster hash; rewrite the printer test at
     `tests/core.rs:285`
     (`protocol_rejects_copy_action_and_owned_byte_limits_before_expansion`),
     which calls `plan_with_limits(&ProcessingLimits)`, to
     `plan_with(&PlanLimits)`; delete
     `ProcessingLimits::plan_limits()` and the two `*_with_limits` wrappers
     of E2-06 from core (the CLI cannot pin past this commit before E2-21
     anyway), so `mb-studio-render` never needs a normal dependency on core;
     the WASM glue keeps its two per-side limit functions.
  3. `mb-printer-wasm` takes its document code from `mb-studio-render` with
     both features until E2-22; `tools/convert-v5` switches its
     `mb-printer-core` dependency (`Cargo.toml:37`) to `mb-studio-render`'s
     `v5` feature.
  4. Keep CI green with the smallest edits: the paths of the mirror checks
     (`ci.yml:135-138`), the output paths of
     `scripts/generate_schema_projection.py`, and the exclude list of the
     `mb-studio-render` archive for the tests that now need core
     (`Cargo.toml:16-19` states the rule).
- **Acceptance criteria:**
  - `cargo test --workspace --all-features --locked` runs the same test
    names as before, none lost; the E2-02 records, the WASM goldens and the
    v5 corpus thermal records are unchanged.
  - `git log --follow` on each moved file reaches its first commit in
    `mb-printer-core`.
  - No module left in `mb-printer-core/src` names a moved module, and every
    CI step passes as it runs today.
  - `mb-studio-render` builds natively with no default features, with
    `model`, with `v5` and with `import-pdf`.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E2-03, E2-09, answer to question 2.
- **English copy:** none.

### E2-12 Add the Studio WebAssembly crate and its package

As the SDK developer, I want `mb-studio-wasm` and `@makersbrain/studio-sdk` to
exist beside the printer package, so that mb-studio can load two packages and
the extraction takes a crate that already works.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `crates/mb-studio-wasm` (`publish = false`, cdylib and rlib, its own
     `build.rs` and `BuildInfo` without `protocolSourceCommit`), exporting
     the 17 Studio functions of Appendix A under today's names, with
     `package.json` for `@makersbrain/studio-sdk`: `.`, `./web`, `./node`
     and the `./schema*` exports, which today sit in the printer package
     (`crates/mb-printer-wasm/package.json:21-24`). Copy
     `schema-corpus.mjs`, `schema-types.generated.ts`, LICENSE and a
     README. `extractLaPoste` is not carried over: nobody calls it
     (`docs/engine-api.md:240`).
  2. `mb-printer-wasm` keeps every export until E2-22, so consumers can keep
     following it, but puts its Studio exports, the three render-and-plan
     calls and its dependency on `mb-studio-render` behind a default
     feature, `studio`. Built with `--no-default-features` it is the
     printers-only module of Appendix A (with `parseBrotherStatus` and
     `parsePhomemoStatus` still in it). `build_wasm_packages.sh` takes
     `MB_WASM_FEATURES=printers` (or an `npm run build:printers` script) to
     make that build into the same `pkg/` and `dist/` folders. mb-studio
     ships it from E2-18 on (question 14), so users never download two full
     engines; E2-22 deletes the feature with the code behind it.
  3. Give the new crate its own `tests/engine_api.rs` over the `Engine`
     table of `docs/engine-api.md`, its Studio half of
     `wasm-node-equivalence.cjs` and `browser-equivalence.html`, and the
     end-to-end test that moves E2-02's document records to
     `crates/mb-studio-render/tests/thermal_plan.rs` (render in
     `mb-studio-render`, then `page::plan_pages` through the core path
     dev-dependency), plus a test that the two copies of `raster.rs` dither
     the render goldens to the same bits.
  4. Add a check, run in CI, that the `wasm-bindgen-cli` version
     `build_wasm_packages.sh` installs (`:8`, 0.2.127) equals the
     `wasm-bindgen` crate in `Cargo.lock`, because a Dependabot bump of one
     without the other breaks the build, and after the split there are two
     locks and two scripts.
  5. Generalise `build_wasm_packages.sh`, `stamp_wasm_bindings.py`,
     `test_wasm_node.sh` and `test_wasm_browser.sh` to take the crate, with
     E2-05's profile for both; `.gitignore`; CI's `npm-wasm-runtime` builds
     and tests both packages and the printers-only build; `release.yml`
     still publishes only the
     printer package.
- **Acceptance criteria:**
  - The Studio package passes its Node and Chromium equivalence tests and
    `npm pack --dry-run`.
  - The E2-02 document records pass from `mb-studio-render`.
  - `cargo tree -p mb-studio-wasm` holds no `mb-printer-*` crate.
  - mb-studio can pin this commit with no change.
  - History (as done): the records test moves with `git mv` to
    `crates/mb-studio-render/tests/thermal_plan.rs`, then a new
    `crates/mb-printer-wasm/tests/thermal_plan_records.rs` holds the page
    plans half, so `git log --follow` on that printer path stops at E2-12;
    `git blame -C -C` still traces its lines.
- **Test level:** unit, contract, package.
- **Size:** L.
- **Depends on:** E2-09, E2-11, E2-05 (its profile and build script),
  answer to question 14.
- **English copy:** none.

### E2-13 Extract mb-studio-sdk with its history

As the SDK developer, I want `mb-studio-sdk` filled from mb-printer-sdk with
`git filter-repo`, so that the Studio code keeps its history and blame and
builds on its own.

- **Repository:** mb-studio-sdk (new), from mb-printer-sdk; one small PR in
  mb-printer-sdk for the freeze check.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Expand Appendix B.1 into `studio-paths.txt`, one path per line (or
     `glob:` and `regex:` lines as `--paths-from-file` allows), and commit it
     to the new repository as `docs/extraction/studio-paths.txt` with the
     message-rewrite file, for the record.
  2. On a fresh single-branch clone of mb-printer-sdk `main`, without tags,
     run `git filter-repo --analyze` first and check that the kept paths are
     the expected ones, then `git filter-repo --paths-from-file
     studio-paths.txt` with the message rewrite of Appendix B.2, which turns
     `(#NN)` and `pull request #NN` into references to
     `MakersBrain/mb-printer-sdk#NN`. Filter `main` only, so the spike and
     Dependabot branches do not come along.
  3. Add commits on top: delete what the old paths bring to the tip (the
     printer copies of `crates/mb-printer-core/src/raster.rs`, `limits.rs`,
     `tests/core.rs` and `crates/mb-printer-wasm/`); a workspace `Cargo.toml` (`repository`
     and `homepage` pointing at mb-studio-sdk, members
     `crates/mb-studio-render`, `crates/mb-studio-wasm`, `tools/convert-v5`,
     excluding `tools/generate-types`); `Cargo.lock` derived from
     mb-printer-sdk's with `cargo update --workspace`, so no kept package
     changes version; a `.gitignore`; a README; `THIRD_PARTY_LICENSES.md`
     generated by the dependency inventory script; the core dev-dependency
     as a git revision of mb-printer-sdk `main` (question 5), in
     `crates/mb-studio-render` and in `tools/convert-v5`, which E2-11 gave
     a core dev-dependency for its catalogue test helper; and the Studio
     package's `PROVENANCE.json` `source` pointing at mb-studio-sdk.
     `rust-toolchain.toml`, `.gitattributes`, LICENSE and NOTICE.md come with
     their history (B.1) and need no new commit.
  4. Adapt `scripts/check_research_boundary.py` (question 6): no protocol
     metadata check (it reads `fixtures/protocol/*`, lines 91-127), `.pdf`
     allowed in fixture folders only, the 1,000,000-byte limit and the
     history scan kept. Run it on the result. E2-14 wires it into CI.
  5. In mb-printer-sdk, add a CI step that fails when a pull request changes
     a path of the Studio tree (the first group of Appendix B.1:
     `crates/mb-studio-*`, `tools/convert-v5`, `tools/generate-types`, the
     Studio and label schemas, the Studio fixture folders and the two Studio
     docs) relative to the extraction's source commit, recorded in a file
     next to the check (question 13). The shared files of B.1, such as
     `crates/mb-printer-wasm/src/lib.rs`, stay open, because the printer
     side keeps changing them. E2-22 removes the step with the paths.
- **Acceptance criteria:**
  - Manual step, approved by the owner: the first push of `main` to the
    empty `MakersBrain/mb-studio-sdk`, before any branch protection exists
    there, because the history holds merge commits and E2-14's protection
    asks for a linear history.
  - In the dev shell: `cargo test --workspace --all-features --locked`, the
    Studio package's `npm run build` and Node equivalence, the WASM
    goldens, the v5 corpus records and the E2-02 document records pass.
  - `git log --follow crates/mb-studio-render/src/v5/render.rs` reaches the
    commit that created `crates/mb-printer-core/src/render.rs`;
    `git log -- crates/mb-printer-core/src/protocol.rs` is empty.
  - No commit message holds an unqualified `(#NN)` or `pull request #NN`,
    and colour values such as `#000000` are untouched; every kept package in
    `Cargo.lock` has the version it has in mb-printer-sdk.
  - The adapted history check passes on the whole history.
  - In mb-printer-sdk, a test branch that edits a Studio path fails the
    freeze step.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E2-12, E2-43, answers to questions 5, 6 and 13.
- **English copy:** none.

### E2-14 Set up CI for mb-studio-sdk

As the SDK developer, I want mb-studio-sdk checked on every pull request, with
required checks like mb-printer-sdk's, so that its `main` is always a commit
the consumers can pin.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `.github/workflows/ci.yml`, Linux only, from mb-printer-sdk's: job
     `rust-tests` (the type generator's fmt, clippy and `--check`, then
     `cargo test --workspace --all-features --locked`), job
     `rust-checks-and-packages` (fmt, `generate_schema_projection.py --check`,
     the history check, clippy, `cargo doc`, the wasm32 build of
     `mb-studio-wasm`, wasm32 clippy of `mb-studio-render` without default
     features, with `v5` and with `import-pdf`, the mirror checks, the
     dependency inventory with `tools/generate-types` and the Studio
     package lock, the release version check), the aggregator
     `rust-and-packages` (`if: always()`, as `ci.yml:155-169`), and
     `npm-wasm-runtime` for the Studio package. The same SHA-pinned actions
     as mb-printer-sdk, `actions/cache` restore and save, saving only on
     `main`, and a `timeout-minutes` on every job.
  2. Run E2-13's adapted `scripts/check_research_boundary.py` in
     `rust-checks-and-packages`.
  3. Add a boundary check: a script over `cargo metadata` fails if any crate
     has a normal or build dependency on an `mb-printer-*` crate; a
     dev-dependency is allowed (plan 3.2).
  4. Check that the `mb-printer-core` git revision in `Cargo.lock` is on
     mb-printer-sdk `main`, as mb-studio's CI does for its pins with the
     GitHub `compare/main...<sha>` call (`ci.yml:87-103`).
  5. Run E2-12's check that the `wasm-bindgen-cli` version the build script
     installs equals the locked `wasm-bindgen` crate.
- **Acceptance criteria:**
  - CI passes on a pull request and on `main`; the two required check names
    are `rust-and-packages` and `npm-wasm-runtime`.
  - The boundary check fails on a test branch that adds a normal dependency
    on `mb-printer-core`; the revision check fails on a revision that is not
    on mb-printer-sdk `main`.
  - Manual step, approved by the owner, after E2-13's first push: branch
    protection on `main` with those two required checks, strict, linear
    history, conversation resolution, no force pushes or deletions, as on
    mb-printer-sdk; and Dependabot security updates, secret scanning and
    push protection.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E2-13.
- **English copy:** none.

### E2-15 Version and release mb-studio-sdk

As the SDK developer, I want mb-studio-sdk to have its own version line and
a release workflow, so that its builds name a version and a release can be
made without touching mb-printer-sdk.

- **Repository:** mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `VERSION`, the workspace version and the package version at 0.1.0
     (question 1); `VERSIONING.md`: one lockstep version for
     `mb-studio-render`, `mb-studio-wasm` and `@makersbrain/studio-sdk`, and
     the v6 schema and package contract may change in a minor version until
     E3 ships; `CHANGELOG.md` starts with the extraction and names the
     mb-printer-sdk commit it came from.
  2. `scripts/check_release_version.sh` with the new names.
  3. `release.yml` on `v*` tags, from mb-printer-sdk's as fixed by E2-04:
     the version check, the tests, `npm pack`, the SBOM, `SHA256SUMS`,
     provenance and a GitHub release with the `.tgz` and `.crate` archives.
     It publishes to no registry (question 3).
- **Acceptance criteria:**
  - `sh scripts/check_release_version.sh v0.1.0` passes and fails on
    `v0.1.1`.
  - Each step of the package job passes in the dev shell; the first real
    run is E2-24.
  - Manual step for the owner only if question 3 is answered with
    publishing: the registry tokens or trusted publishing, and access to the
    `@makersbrain` npm scope for the new package.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E2-13, E2-04, answers to questions 1 and 3.
- **English copy:** none.

### E2-16 Add mb-studio-sdk to the root repository

As the workspace developer, I want mb-studio-sdk checked out beside the other
repositories and allowed into the root build context, so that the root stack
and the Dockerfiles of mb-studio and the CLI can copy it.

- **Repository:** root `makersbrain`.
- **Serves:** labels unchanged.
- **Tasks:** add the submodule (`.gitmodules` entry in the style of the 13
  others, and its gitlink); whitelist it in `.dockerignore` beside
  `!mb-printer-sdk/` (`:4-5`); pass `MB_STUDIO_SDK_GIT_COMMIT` to the studio
  build in `compose.yml` (beside `MB_SDK_GIT_COMMIT`, `:67`),
  `scripts/build-studio-stack.sh` (`:130`) and
  `scripts/infisical-studio-stack.sh` (`:91-92`); extend
  `scripts/test_build_studio_stack.py` (`:97`); name the new SDK in
  `COMPOSE.md` (`:11`) and `PRODUCT-REQUIREMENTS.md` (`:324`).
- **Acceptance criteria:**
  - Manual step, done by the owner before the story starts: the staged
    `mb-print-asset-catalog` change and the unstaged edits in the root
    working tree are committed or set aside, so this story's commit holds
    only its own files. The agent works in its own worktree and never
    commits them.
  - `python3 -m pytest scripts/test_build_studio_stack.py` (or the way the
    root runs it) passes.
  - The `.dockerignore` line lands before any Dockerfile copies
    `mb-studio-sdk` (E2-44, E2-20).
- **Test level:** unit.
- **Size:** S.
- **Depends on:** E2-13.
- **English copy:** none.

### E2-17 Give mb-studio a pin on each SDK

As the Studio developer, I want one pin for each SDK, checked by every
workflow, and the scripts that read Studio content reading the Studio SDK, so
that the editor can follow each SDK on its own.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Rename `.github/sdk-ref` to `.github/printer-sdk-ref` and add
     `.github/studio-sdk-ref` (question 4). `scripts/pin-sdk.mjs`
     (`:13-36`) takes `printer` or `studio` and a commit, and with no name
     pins both to their `main`, each checked against its own `origin/main`.
  2. `scripts/check-workflows.mjs` (`:23-25`, `:43-54`) checks both files,
     and that every workflow naming `MakersBrain/mb-printer-sdk` or
     `MakersBrain/mb-studio-sdk` checks it out at its pin and compares it
     with that SDK's `main`. The four workflows (`ci.yml`,
     `deploy-pages.yml`, `release.yml`, `service-release.yml`) check out
     both SDKs; `service-release.yml`'s loop becomes
     `for dep in printer-sdk studio-sdk ui; do repo=mb-$dep`.
  3. The readers of Studio content read the Studio checkout:
     `scripts/generate-model-types.mjs` (`:17`, `:22`, the banner at `:121`),
     `packages/studio-editor/tests/pure/model-generated.test.ts:95-96`,
     `tools/convert-v5-corpus/build.ts:84-85`,
     `packages/studio-editor/tests/fourth-pass.test.ts:5-6`,
     `packages/studio-editor/tests/template.test.ts:3` and
     `tests/browser/sdk-wasm.spec.ts:11`. `MB_PRINTER_SDK_DIR` becomes
     `MB_STUDIO_SDK_DIR`, because all three readers of it read Studio
     content.
  4. Regenerate `packages/studio-editor/src/model/generated.ts`; only its
     banner changes.
  5. Update the other mentions of `.github/sdk-ref` and
     `MB_PRINTER_SDK_DIR`: `README.md:88`,
     `tools/convert-v5-corpus/README.md` (`:14`, `:17`, `:54`, `:70`) and
     `docs/v6-schema/README.md` (`:23`, `:27-28`, `:77`, `:85`).
- **Acceptance criteria:**
  - `npm run check:workflows` fails when either pin is missing, is not a
    full SHA, or a workflow checks out an SDK at another ref.
  - `npm run check:model-types` and `npm run check:v5-corpus` read the
    Studio checkout and pass.
  - The build still loads only `@makersbrain/printer-sdk`; the browser
    suite passes.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E2-13, E2-14, answer to question 4.
- **English copy:** none.

### E2-18 Load both WebAssembly packages in the editor

As the Studio developer, I want the editor to take its document functions
from the Studio package and its printer functions from a printers-only
printer package, so that the editor no longer needs the document code from
mb-printer-sdk and users download one full engine, not two.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `PrinterSdkWasm` splits into `StudioSdkWasm` (the 11 Studio functions
     the editor calls, `buildInfo` and `renderMonoPage`) and
     `PrinterSdkWasm` (the 7 printer functions, `buildInfo`, `plan` and
     `parseStatus`, which replaces `parseBrotherStatus` and
     `parsePhomemoStatus` in the adapter); `createPrinterSdk` takes both
     modules; `loadPrinterSdk()` keeps its signature and loads both. One
     type test per package replaces
     `packages/studio-editor/tests/printer-sdk-wasm-types.ts`.
  2. The Node imports of `packages/studio-editor/tests/text-runs.test.ts`,
     `packages/studio-editor/tests/batch-pdf.test.ts`,
     `tests/browser/google-sheets.spec.ts`, `tests/browser/sdk-wasm.spec.ts`,
     `tests/fixtures/wasm-smoke.cjs` and `tools/pptx-to-label/sdk-check.cjs`
     move to the Studio package; `packages/studio-editor/tests/print.test.ts`
     keeps the printer package.
  3. ESLint's package ban (`eslint.config.js:116`),
     `scripts/check-layers.test.mjs` and `scripts/test-package.mjs:74-85`
     refuse `@makersbrain/studio-sdk` in the editor package as they refuse
     the printer package (E0-16).
  4. Every build of the printer package (CI, the three workflows, the
     `Dockerfile`, `build-public-editor.sh`) switches to E2-12's
     printers-only build (question 14). The feature set goes into the CI
     cache key (for example `sdk-wasm-printers-v1-<os>-<ref>-...` beside
     today's `sdk-wasm-v1-...`, `ci.yml:112`), so CI never restores E2-44's
     full printer module, cached under the same pin, for the printers-only
     build.
  5. The footer shows both builds (`App.svelte:779-781`, question 10).
     README, DEPLOYMENT and both THIRD_PARTY_NOTICES name both SDKs.
- **Acceptance criteria:**
  - `npm run test:package` still finds no SDK import in the editor package.
  - The browser suite and the visual baselines pass; the E2-10 plan test
    passes with the two packages.
  - The built app holds one printer module of at most 250 KB brotli (S3:
    161,487 bytes shipped for the printers-only module, before E2-05).
  - `tests/browser/perf.spec.ts:55` and `visual.spec.ts:19` still find
    `sdk-` and a digit in the footer.
- **Test level:** unit, package, browser.
- **Size:** L.
- **Depends on:** E2-44, answers to questions 10 and 14.
- **English copy:** the footer label stays `sdk-<version>` for the Studio
  SDK; its tooltip reads "Studio SDK `<name>` `<version>`, commit
  `<commit>`. Printer SDK `<name>` `<version>`, commit `<commit>`.", each
  build followed by " (modified tree)" when its tree was dirty, as today.

### E2-19 Drop the v3 fallback from the CLI

As the CLI developer, I want the CLI to stop reading v3 documents, so that it
can follow an SDK without the v3 import (D6).

- **Repository:** mb-printer-cli.
- **Serves:** labels unchanged.
- **Tasks:** remove the `import_v3` fallback of `load_document`
  (`src/main.rs:2099` in MakersBrain/mb-printer-cli#5, `:1917-1925` at
  `origin/main` `6adcfce`); change the test that validates a v3 file
  (`legacy_direct_inputs_rotation_fit_and_sheet_export_execute`,
  `tests/commands.rs:133` in #5, `:128-146` at `6adcfce`) to expect the
  error; add a CHANGELOG entry under "Unreleased"; rewrite
  `docs/migration.md:5`, which says the CLI reads legacy v3 JSON through the
  SDK importer.
- **Acceptance criteria:**
  - `mb-printer document validate` on the test's v3 file exits non-zero with
    the message below; v4 and v5 files behave as before.
  - The CHANGELOG says that version 3 label documents are no longer read,
    and `docs/migration.md` no longer says they are.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** E2-01.
- **English copy:** "Version 3 label documents are no longer supported."

### E2-20 Give the CLI a pin on each SDK

As the CLI developer, I want one pin for each SDK, checked in CI and release
builds, so that the CLI can build its document commands from mb-studio-sdk.

- **Repository:** mb-printer-cli.
- **Serves:** labels unchanged.
- **Tasks:** rename `.github/sdk-ref` to `.github/printer-sdk-ref` and add
  `.github/studio-sdk-ref` (question 4); `scripts/pin_sdk.sh` and
  `scripts/check_sdk_pin.sh` take `printer` or `studio`; `ci.yml`
  (`:13-22`) and `release.yml` check out `MakersBrain/mb-studio-sdk` at its
  pin with `fetch-depth: 0`, verify it is on `main` and link or copy it to
  `../mb-studio-sdk`; `scripts/build_release_candidate.sh` archives both;
  `tests/release_gate.rs:65-108` checks both refs and both checkouts; the
  `Dockerfile` (`:27-28`) copies `mb-studio-sdk`; `docs/release.md` and
  `NOTICE.md` name both SDKs.
- **Acceptance criteria:**
  - `tests/release_gate.rs` fails when either pin is malformed or a
    workflow lacks either checkout.
  - CI is green; Cargo does not use the Studio checkout yet.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E2-01, E2-14, E2-16, answer to question 4.
- **English copy:** none.

### E2-21 Move the CLI's document code to mb-studio-render

As the CLI developer, I want the CLI's document commands to use
`mb-studio-render` and its printing to compose the render with
`mb-printer-core`'s head fitting, so that the CLI can follow mb-printer-sdk
after E2-11.

- **Repository:** mb-printer-cli.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Before the move, add a test that records the CLI's plan bytes through
     `plan_document` (`src/main.rs`) for the 18 corpus files on `m03`,
     `pm241` and `ql-1100`.
  2. Add `mb-studio-render = { path = "../mb-studio-sdk/crates/mb-studio-render", default-features = false, features = ["v5", "import-pdf"] }`.
     Move the document imports to `mb_studio_render::v5`: `src/raster.rs`,
     `src/laposte.rs` (with `raster::Dither`, now Studio side, `:4`),
     `src/main.rs`, `src/api.rs`, `src/api/jobs.rs` and `tests/commands.rs`;
     `src/raster.rs:5` and `:289` take `ProcessingLimits` from the Studio
     side for `sheet::pdf_rasters` (line numbers in #5).
  3. Replace `render::render_for_printer` (`src/raster.rs:47-63`,
     `src/api/jobs.rs:194-210`) with a `src/job.rs`: render with
     `mb-studio-render`, then call `mb_printer_core::page::fit_to_head`
     (E2-07) on the mono page with its media.
  4. The batch call `protocol::plan_batch_with_limits(..., &ProcessingLimits::default())`
     (`src/api/jobs.rs:933-937` in #5) becomes `protocol::plan_batch_with`
     with `PlanLimits::default()`, because E2-11 deletes the wrapper.
  5. `scripts/check_release_version.sh:42-47` applies its rule to the
     printer crates only.
  6. Pin both SDKs past E2-11 and E2-13.
- **Acceptance criteria:**
  - The recorded plan bytes are identical after the move; `cargo test --all-targets`
    and the feature checks pass.
  - `cargo tree` shows hayro, resvg and fontdue only under
    `mb-studio-render`.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E2-19, E2-20, E2-11, E2-13.
- **English copy:** none.

### E2-22 Remove the Studio code from mb-printer-sdk

As the SDK developer, I want mb-printer-sdk to hold printers only once every
consumer reads documents from mb-studio-sdk, so that the boundary of plan 3.2
holds and the printer package is small.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Delete `crates/mb-studio-render`, `crates/mb-studio-wasm`,
     `tools/convert-v5`, `tools/generate-types`, `schema/studio-*`,
     `schema/mb-label-*`, `fixtures/{v4,v5,v6,package,template,wasm,thermal-plan}`
     and `scripts/generate_schema_projection.py`; leave a pointer to
     mb-studio-sdk in `docs/studio-sdk-names.md`.
  2. Cut `mb-printer-wasm` to the 11 printer exports of Appendix A: drop the
     `studio` feature of E2-12 with everything behind it (the Studio
     exports, the three render-and-plan calls, the dependency on
     `mb-studio-render`), `parseBrotherStatus` and `parsePhomemoStatus`
     (replaced by `parseStatus` in E2-09; their Rust functions stay for
     `parseStatus` and the tests), the `./schema*` exports and the label
     schemas that `build_wasm_packages.sh:23-24` copies; the printers-only
     build switch of E2-12 becomes the only build; describe the package as
     the thermal-printer protocol SDK.
  3. Split what is mixed: the printer halves of `tests/equivalence.rs`,
     `wasm-node-equivalence.cjs` and `browser-equivalence.html` stay; the
     `PrinterClient` half of `docs/engine-api.md` becomes
     `docs/printer-client-api.md`, which `tests/engine_api.rs` reads.
  4. Prune `Cargo.lock` (no kept package changes version), regenerate
     `THIRD_PARTY_LICENSES.md`, drop the Studio steps from `ci.yml`
     (`:49-61`, the type generator's cache save at `:80-86`, `:113`,
     `:119-122`, `:132-134`, `:137-138`, and the Studio parts of
     `:135-136`) and E2-13's freeze step, and add the boundary check of
     E2-14 the other way: no crate may depend on an `mb-studio-*` crate.
  5. Version 0.2.0 in the workspace, the npm package and `VERSION`
     (question 1), with a CHANGELOG entry that lists what moved; README and
     `VERSIONING.md` describe the printer SDK only.
  6. Undo E2-11's packaging exception, which held only while
     `mb-printer-wasm` depended on the unpublished `mb-studio-render`: remove
     `publish = false` from `crates/mb-printer-wasm/Cargo.toml`, drop
     `--exclude mb-printer-wasm` from the package steps of `ci.yml` and
     `release.yml`, put `mb-printer-wasm` back in `release.yml`'s artifact
     loop and its `cargo publish` step, and delete the paragraph of
     `VERSIONING.md` that explains the exception.
- **Acceptance criteria:**
  - The printer module is at most 170 KB brotli (S3: 161,487 shipped,
    108,847 with LTO and `-Oz`).
  - `page-plans.json`, the protocol fixtures and the execution contract
    pass; the boundary check passes.
  - Every native feature check and the macOS fallback pass as before.
- **Test level:** unit, contract, package.
- **Size:** L.
- **Depends on:** E2-13, E2-18, E2-21, answer to question 1.
- **English copy:** none.

### E2-23 Follow the printer SDK without the Studio code

As the Studio and CLI developer, I want both consumers pinned past E2-22, so
that they receive printer fixes again and the root stack builds from commits
that work together.

- **Repository:** mb-studio and mb-printer-cli (one PR each); the root
  gitlinks are an owner step.
- **Serves:** labels unchanged.
- **Tasks:**
  1. mb-studio: `npm run sdk:pin -- printer`; the browser job builds the CLI
     at the commit of E2-21 instead of the fixed `6adcfce` (`ci.yml:172`),
     reads both of the CLI's refs instead of `.github/sdk-ref`
     (`:175-185`), checks out mb-studio-sdk into `cli-integration/`, and
     puts both refs in the CLI cache keys (`:203-206`).
  2. mb-studio: the E2-10 test compared the old render-and-plan call with
     the new path, and E2-22 deletes the old call. Switch it to the recorded
     hashes: it reads `fixtures/thermal-plan/records.json` from the
     mb-studio-sdk checkout and checks every case the editor can produce
     against them.
  3. mb-printer-cli: pin the printer SDK past E2-22. The path dependencies
     on `mb-printer-core` and `mb-printer-native` say `version = "0.1.0"`
     (`Cargo.toml:39-40` in #5, `:38-39` at `6adcfce`), which 0.2.0 crates
     do not satisfy: they follow the SDK's version, and
     `check_release_version.sh` checks them against the printer SDK's
     `VERSION` instead of the CLI's version.
- **Acceptance criteria:**
  - Both CIs are green; the browser suite's print specs pass against the
    new CLI; the switched plan test passes on the records.
  - Manual emulator check, by the owner or the developer on a Linux machine
    with Bluetooth: one corpus label printed from the editor to
    `mb-printer-emulator`'s M110s profile and one to its QL-1110NWB profile;
    the captured bytes equal the plan's writes.
  - Manual step, done by the owner: the root gitlinks of mb-studio,
    mb-printer-cli, mb-printer-sdk and mb-studio-sdk move to the commits of
    this story, and the root stack builds.
- **Test level:** unit, browser, emulator.
- **Size:** M.
- **Depends on:** E2-22.
- **English copy:** none.

### E2-24 Make the first release of each SDK (owner)

As the owner, I want a first tagged release of each SDK once the consumers
run on both, so that each version is recorded with its artifacts.

- **Repository:** mb-printer-sdk and mb-studio-sdk.
- **Serves:** labels unchanged.
- **Tasks:** tag mb-printer-sdk `v0.2.0` and mb-studio-sdk `v0.1.0` on the
  commits the consumers pin (question 1), and let the release workflows run.
  Before the printer tag, set the release workflow's registry steps as
  question 15 decides: by default they are skipped, so the tag makes a
  GitHub release only.
- **Acceptance criteria:**
  - Manual step, done by the owner: pushing the tags. Publishing to
    crates.io and npm cannot be undone and would be the first ever, so it
    happens only if the owner answers question 15 with yes; then it uses the
    repository secrets `CARGO_REGISTRY_TOKEN` and `NPM_TOKEN`, which exist.
    The Studio tag publishes nowhere unless question 3 says so.
  - Each GitHub release holds the archives, `SHA256SUMS`, the SPDX SBOM and
    provenance.
- **Test level:** manual.
- **Size:** S (owner).
- **Depends on:** E2-15, E2-22, E2-23, answers to questions 1 and 15.
- **English copy:** none.

### E2-25 Build the engine message host

As the Studio developer, I want a page client and a worker dispatcher that
speak the engine's message envelope, so that any table of methods can run in
a worker with cancellation, progress and typed errors.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **State:** reviewed, MakersBrain/mb-studio#61 (`engine/host.ts`,
  `engine/document-methods.ts`; any error that is not an `EngineError`
  becomes the new `engine.unknown`).
- **Tasks:**
  1. Make the envelope of `engine.ts:494-533` generic over a method table
     (requests, results, `cancel`, `progress`, `ready`, `start-failed`,
     `error`); the v6 `Engine` envelope becomes one instance of it, and the
     v5 document methods of `BrowserSdk` another.
  2. A page client: call ids, a pending map, transfer of each `Uint8Array`
     buffer, an `AbortSignal` sent as `cancel`, `progress` delivered to the
     call's callback, rejection with an `EngineError` checked by
     `isEngineError`, and any other value reported as an unknown error that
     is never shown or logged as it is (`docs/engine-api.md:191-193`).
  3. A worker dispatcher with a first-in, first-out queue that drops a
     queued call on `cancel`.
- **Acceptance criteria:**
  - A type test finds `IsStructuredClone` true for every request and result
    of both tables, `LabelDocument` included.
  - Vitest over a Node `MessageChannel`: results, errors, cancellation of a
    queued call (`engine.cancelled`), progress in order, and transferred
    buffers detached on the sender.
  - No call site changes; the layer lint passes.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** nothing.
- **English copy:** none.

### E2-26 Move `EvaluationContext` out of the TypeScript evaluator

As the Studio developer, I want the evaluation context type to live apart from
the evaluator that E3 deletes, so that the engine contract keeps it.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **State:** reviewed and approved, MakersBrain/mb-studio#60. The type lives in
  `core/template/context.ts`, and both root entry points export it
  (`src/index.ts`, `src/core/index.ts`), so
  `packages/studio-editor/tests/root-type-exports.ts:84`, which names it,
  needs no change.
- **Tasks:** move `EvaluationContext` (`core/template/evaluate.ts:2-7`) to
  `core/template/context.ts`; `engine.ts:23`, `evaluate.ts`, `derived.ts`
  and `materialize.ts` import it from there; document `now` as page-only,
  because the WASM takes `currentDate` only (mb-printer-sdk
  `src/wasm/bindings.rs:202-211`); update the comment at `engine.ts:20-22`.
- **Acceptance criteria:**
  - No behaviour change; the root export tests and the layer lint pass.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** nothing.
- **English copy:** none.

### E2-27 Precache the engine and keep it across releases

As the Studio developer, I want the service worker to cache the engine at
install and keep unchanged engine files across releases, so that the editor
renders offline without having opened a document online first.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **State:** in progress on 2026-12-23.
- **Tasks:**
  1. The build lists its hashed engine files (the WASM module, its glue and,
     after E2-28, the engine worker chunk) and writes the list into `sw.js`
     beside `SHELL` (`apps/pwa/public/sw.js:5`), through `build.manifest` or
     a `generateBundle` hook next to the cache-key plugin
     (`apps/pwa/vite.config.ts:62-69`).
  2. `install` precaches the list. `activate` (`sw.js:44-48`) copies the
     entries whose hashed URL did not change into the new cache before it
     deletes the old ones, because each release changes `CACHE`
     (`vite.config.ts:26`).
  3. The PDF import module (E2-38) is not precached (question 11).
  4. Check whether the deployed host compresses `.wasm`; neither
     `deploy/nginx.conf` (`:58-61`) nor `deploy/public-editor.conf` turns on
     gzip. If the host does not, enable gzip for `.wasm` and JavaScript in
     both.
- **Acceptance criteria:**
  - `npm run test:pwa-release`: after install, with the test server
    stopped, the engine starts and renders without a document having been
    opened; a rebuild with an unchanged module keeps the cached module and
    does not fetch it again.
  - A `.wasm` request with `Accept-Encoding: gzip` to the built image comes
    back compressed, at most half the module's raw size. The PR records the
    build it measured: for today's shipped module S3 gives 3,221,302 bytes
    with gzip -9 against 9,647,669 raw; after E2-05 the raw module is about
    6.0 MB.
- **Test level:** release.
- **Size:** M.
- **Depends on:** nothing (it lists the worker chunk once E2-28 exists),
  answer to question 11.
- **English copy:** none.

### E2-28 Run today's adapter in a worker

As the Studio developer, I want every document call to run in a worker,
behind a proxy with today's shape, so that renders, measurements, exports and
imports stop blocking the page.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `apps/pwa/src/app/engine-worker.ts` imports the SDK glue and calls a
     package function (`serveEngine(module)`, exported from `/engine`) that
     serves `createPrinterSdk` over E2-25's dispatcher. The worker file
     lives in the app, because the editor package may not import the SDK
     (`scripts/test-package.mjs:74-85`, E0-16); it starts as the data
     workers do (`apps/pwa/src/data/files.ts`).
  2. `loadPrinterSdk()` (`apps/pwa/src/app/printer-sdk.ts:8-13`) keeps its
     signature and returns a proxy with the `BrowserSdk` shape: the
     document methods go to the worker; `executePlan`, `statusPlan`,
     `parseStatus`, `mediaPresets` and `printerDefinitions` stay on the
     page, on their own instance for now. `onCall` still counts on the page
     before the call is posted. The `diagnostics` callback
     (`printer-sdk.ts:11`) cannot cross to the worker: the sheet methods that
     call it (`printer-sdk-adapter.ts:202-237`) run there, so the worker
     posts each diagnostics event to the page as a message and the page
     calls the callback.
  3. Errors keep today's text until E2-36. The adapter throws `Error`s,
     `DocumentMaterializationError`s (`materialization.ts:37`, with a
     `code`) and the Rust error's text, and E2-25's `serveHost` would turn
     each into `engine.unknown`. As `engine/document-methods.ts` (E2-25)
     says, the worker maps each to an `EngineError` that carries today's
     message, and the page proxy turns it back into an `Error`, or a
     `DocumentMaterializationError` with its `code`, with that same message.
     So call sites that show `error instanceof Error ? error.message :
     String(error)` show what they show today, never "[object Object]" or
     an unknown error. Question 9's fixed messages replace these texts in
     E2-36.
  4. Vite builds workers as ES modules (`worker: { format: 'es' }`), so the
     worker can load the PDF module later (E2-38).
- **Acceptance criteria:**
  - Every browser test passes unchanged, including the 7 calls of
    `loadPrinterSdk()` (6 in `tests/browser/editor.spec.ts`, 1 in
    `tests/browser/google-sheets.spec.ts`); the visual baselines and the
    perf spec pass.
  - A browser test finds no `renderPng`, `measureDocument`,
    `materializeRecord` or other document call on the main thread.
  - A sheet PDF export still shows "Sheet PDF built in N ms." in the status
    line, and a failed one "Sheet export failed (code)."
    (`create-app.svelte.ts:80-81`).
  - One known SDK error text (a Rust error string and one fixed adapter
    message such as "PDF contains no page.", `printer-sdk-adapter.ts:358`)
    reaches the status line or `previewError` exactly as today.
  - The equivalence fixture rendered through the worker gives the same
    bytes as on the page.
- **Test level:** unit, browser.
- **Size:** L.
- **Depends on:** E2-25.
- **English copy:** none.

### E2-29 Compile the module once, in the worker

As the Studio developer, I want the worker to compile, warm up and post the
module, and the page only to instantiate it, so that start-up no longer
stalls the page (spike S3).

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** the worker compiles with `WebAssembly.compileStreaming`,
  instantiates, makes the page's calls once (warm-up), and posts the
  `WebAssembly.Module` in `ready` (`engine.ts:505-508`); the page
  instantiates it for its printer functions; where `ready` carries no module
  the page compiles the module itself. Start the engine when the app starts,
  as `ensureSdk` does today (`create-app.svelte.ts:76-87`, `:238`).
- **Acceptance criteria:**
  - A browser test finds no `WebAssembly.compile*` call on the page when the
    module is posted.
  - Perf (see "Sizes and test levels"): at 4x CPU throttling, the median
    over at least 5 runs of the longest main-thread stall from start to
    `ready` is at most 16 ms, measured with S3's `MessageChannel` ticker
    (S3: 85 to 171 ms when the page compiles; 6.5 ms median with the worker
    and warm-up, up to 21.2 ms in one run). The PR records the numbers; it
    is not a required browser test.
  - With the module withheld in Chromium, the fallback passes the same
    subset of the suite.
- **Test level:** browser, perf.
- **Size:** M.
- **Depends on:** E2-28, E2-05 (the numbers are taken on the small build).
- **English copy:** none.

### E2-30 Cancel stale calls and report progress

As the Studio developer, I want stale previews dropped and long calls cut into
chunks with progress, so that one worker stays responsive.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** `ThermalPreview` and `ProofPreview` pass an `AbortSignal` that
  their effect's clean-up aborts (the preview runs 120 ms after a change,
  `ui/canvas/ProofPreview.svelte:61-64`); the batch PDF export (chunks of
  100 pages and a 4 MiB input budget, `output/print/batch-pdf.ts:7-10`) and
  zone batches run chunk by chunk in the worker with a cancel check and a
  progress message between chunks; the queue runs a pending preview before
  the next chunk of a batch. No new UI.
- **Acceptance criteria:**
  - Ten edits within the debounce cause at most two worker renders.
  - A 300-record batch export reports progress that only rises, stops
    within one chunk after an abort, and gives the same bytes as before.
  - A preview asked for during that export renders before the export's next
    chunk starts.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E2-28.
- **English copy:** none.

### E2-31 Send each resource to the worker once

As the Studio developer, I want artwork and fonts sent to the worker once and
documents posted without them, so that a call carries the document's
structure, not every image and font again.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** the proxy keeps the set of hashes the worker holds; it puts a
  new resource or embedded font once (from `sha256` and `data` of
  `resources[]` and `fonts[]`, `core/template/layout.ts:123-127`) and posts
  documents with empty data for held hashes, in both directions (a
  materialized record comes back without the data, and the page restores
  it); the worker restores the data from a store keyed by SHA-256 before it
  calls the module, and answers `resource.missing` for a hash it lacks,
  after which the proxy puts it again and retries once. E2-35 replaces the
  worker's store with the Rust store.
- **Acceptance criteria:**
  - For `tests/fixtures/product-label.mbs.json` (181,742 bytes, of which
    178,304 are the base64 of one image), each call after the first posts
    at most 4 KB, counted in a browser test.
  - A batch of 1,000 records of that label posts at most 15 MB in all,
    against about 546 MB today (one `materializeRecord` per record with the
    artwork in and out, then the print or export call, each about 182 KB).
  - Every output is byte-identical.
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** E2-28.
- **English copy:** none.

### E2-32 Recover from a worker crash

As the Studio developer, I want a crashed worker to fail its pending calls
once and be replaced on the next call, so that one failure does not leave the
editor without an engine.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** when the worker dies (an `error` event, a trap, or a test-mode
  hook that terminates it), the client rejects the pending calls with
  `engine.crashed`; the next call starts a new worker, and resources come
  back on demand through E2-31's retry. Add the code and its fixed message
  to `engine.ts`; `docs/engine-api.md` gains it in E2-36. An `EngineError`
  is a plain object, so `String(error)` would show "[object Object]": the
  page proxy of E2-28 turns `engine.crashed` into an `Error` whose
  `message` is the code's message, like every other error it maps.
- **Acceptance criteria:**
  - A browser test kills the worker during a render: `ProofPreview`'s
    `previewError` (`ProofPreview.svelte:109-114`) holds "The label engine
    stopped. Try again." once, and the next preview renders and clears it.
- **Test level:** browser.
- **Size:** S.
- **Depends on:** E2-28, E2-31.
- **English copy:** "The label engine stopped. Try again." (the message of
  `engine.crashed`, shown only when the worker dies).

### E2-33 Prove the worker host in Firefox and WebKit

As the Studio developer, I want the worker host tested in every X1 browser,
so that Safari, iPadOS and Firefox keep editing, export and system print.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** Playwright projects `firefox` and `webkit` for one spec,
  `tests/browser/engine-worker.spec.ts`; CI installs both browsers (it
  installs Chromium only, `ci.yml:248`); record for each browser whether
  `ready` carries the module; write the manual steps for Safari on iOS and
  iPadOS, which Playwright's WebKit only approximates. The Firefox and
  WebKit projects run in CI only: the dev shell's Firefox and WebKit builds
  do not speak the protocol of the Playwright version mb-studio pins (S3,
  `docs/spikes/s3-wasm-size.md`), so a developer runs them locally only
  after bumping the shell's Playwright browsers to that version. Add one test that
  serves the app with `script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'`,
  so a later Content-Security-Policy costs nothing (mb-studio sets none
  today).
- **Acceptance criteria:**
  - In all three engines: the worker answers `ready`, the equivalence
    fixture renders to the same bytes, a cancelled queued call rejects with
    `engine.cancelled`, and the worker serves offline after one online
    start.
  - The fallback path runs in Chromium with the module withheld.
  - The policy test passes in Chromium.
  - Manual check, by the owner or the developer on a device: the written
    Safari steps pass on one iPhone or iPad.
- **Test level:** browser, manual.
- **Size:** M.
- **Depends on:** E2-29, E2-27 (offline needs the precache).
- **English copy:** none.

### E2-34 Run the two modules in their hosts

As the Studio developer, I want the worker to load the Studio module and the
page to load the printer module, so that the page compiles only the small
module and the posted Studio module serves the inline host.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** the worker loads `@makersbrain/studio-sdk` (compile, warm-up,
  post); the page loads `@makersbrain/printer-sdk` for `executePlan`, status,
  presets, definitions and `plan`; the page instantiates the posted Studio
  module as the inline host, with an empty resource store in E2 (the fonts
  that plan 3.3 keeps in the inline store arrive with `measureText` in E4);
  the print composition of E2-10 splits: `renderMonoPage` in the worker,
  `plan` on the page, the mono pages transferred. Both modules load when the
  app starts, as today's one module does; plan 3.2 says the PWA loads each
  only when needed, and loading the printer module on the first print or
  printer view is left to E5 (Appendix D, P15). The status line keeps
  "Loading printer SDK…".
- **Acceptance criteria:**
  - The page never compiles the Studio module.
  - Perf: the printer module the page compiles is E2-18's printers-only
    build; at 4x CPU throttling the median over at least 5 runs of its
    stall on the page is at most 16 ms (S3: 14.5 ms compile, ready in 30.2
    ms, for the printers-only module). The PR records the numbers.
  - The E2-10 plan test and the browser print specs pass; the inline store
    holds no resource.
- **Test level:** browser, perf.
- **Size:** M.
- **Depends on:** E2-18, E2-29.
- **English copy:** none.

### E2-35 Keep resources in the Studio module's store

As the Studio developer, I want the Studio module to hold resources by hash,
so that artwork crosses into WebAssembly once and is hashed once.

- **Repository:** mb-studio-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:**
  1. mb-studio-sdk: `put_resource(sha256, media_type, bytes)` in
     `mb-studio-wasm` over a `ResourceStore` (`docs/engine-api.md:110-124`):
     it hashes the bytes, refuses a mismatch with `resource.hash_mismatch`
     and more than 50 MiB with `resource.too_large`, and storing a hash
     twice succeeds. The v5 document reader takes an empty `dataBase64`,
     which the v5 schema allows (`schema/mb-label-v5.schema.json:14`), as
     "read it from the store", skips the hash check for it (today every
     validation hashes every resource, `document.rs:539-552`), and answers
     `resource.missing` with the field. A resource whose `sha256` is the
     hash of zero bytes (`e3b0c442...b855`) is a real empty resource and
     keeps today's behaviour. Embedded fonts go through the same store. v5
     rendering keeps its 8 MiB limit per resource (`limits.rs:44`) until E4.
     `resource.hash_mismatch` and `resource.too_large` move, with the
     messages `docs/engine-api.md` gives them since E2-36, into `ErrorCode`
     and `fixtures/engine-errors.json` (its codes, with a case each).
  2. mb-studio: the worker puts each resource and font into the module once
     and drops E2-31's store. The two codes join `STUDIO_ERROR_CODES`
     (`engine/studio-errors.ts`).
- **Acceptance criteria:**
  - Per render of `product-label.mbs.json`, at most 4 KB of document JSON
    enters WebAssembly after the first put, against 181,742 bytes today.
  - SHA-256 runs once per resource per session (a counter in a test build).
  - Every output is byte-identical; the Node and Chromium equivalence tests
    pass with a store-backed variant of each fixture.
- **Test level:** unit, contract, browser.
- **Size:** L.
- **Depends on:** E2-14, E2-31, E2-34.
- **English copy:** none.

### E2-36 Typed errors from the Studio module

As the Studio developer, I want every Studio export to fail with the wire
error of the architecture review plan (8.2), so that errors carry codes and
never document data.

- **Repository:** mb-studio-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:**
  1. mb-studio-sdk: every export of `mb-studio-wasm` rejects with the 8.2
     object (`docs/engine-api.md:169-193`); today only five functions return
     structured errors and the others throw the Rust error's text. Write
     `fixtures/engine-errors.json` with each code, its fixed message and a
     request that triggers it, run natively and in Node; add
     `engine.cancelled`, `engine.crashed` and the resource codes to
     `docs/engine-api.md`.
  2. mb-studio: a Vitest test runs the fixture through the Node build and
     checks `isEngineError` and the list of codes; the editor shows each
     code's message where it showed the Rust text (question 9).
- **Acceptance criteria:**
  - Every code the Studio exports return is in the fixture, and no error
    message holds a value from the request (a test feeds requests with a
    marker string and searches every message for it).
  - Where the editor showed a fixed message before, it shows the same text.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E2-14, E2-34, answer to question 9.
- **English copy:** one plain sentence per code, written in the fixture, for
  example "A reference names nothing of the kind it must name."
  (`docs/engine-api.md:176`) and "The call was cancelled."
  (`engine.cancelled`).

### E2-37 Typed errors and byte results from the printer module

As the Studio developer, I want the printer module to fail with the same wire
error and return plan writes and status frames as bytes, so that
`PrinterClient` matches its contract.

- **Repository:** mb-printer-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:** every export of `mb-printer-wasm` rejects with the 8.2 object
  (`executePlan` already returns an `Error` with a `code`); `plan` and
  `statusPlan` return each write as a `Uint8Array` instead of a JSON array
  of numbers, and `parseStatus` takes the Phomemo frames as `Uint8Array`s
  (`docs/engine-api.md:150-158`); `fixtures/printer-errors.json` as in
  E2-36; mb-studio's adapter reads the bytes. The plan test that E2-23
  switched to the recorded hashes rebuilds today's plan JSON from the bytes
  (each write as a JSON array of numbers) before it hashes it, so the
  records stay the reference.
- **Acceptance criteria:**
  - The plan bytes the editor executes are identical: the rebuilt plan JSON
    matches every record of `fixtures/thermal-plan/records.json`.
  - Every code is in the fixture, and no message holds request data.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E2-23, answer to question 9.
- **English copy:** one plain sentence per code, written in the fixture.

### E2-38 Load PDF import as a worker-only module

As the Studio developer, I want PDF and La Poste import in a second module
that only the worker fetches, when the user first imports a PDF, so that the
module every session loads loses hayro (S3: 59 % of it after brotli).

- **Repository:** mb-studio-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:**
  1. mb-studio-sdk: the build script makes a second cdylib from the
     `import-pdf` feature, exported as `@makersbrain/studio-sdk/pdf`;
     `normalizePdf` and `extractLaPostePdf` move to it and return pixels as
     `Uint8Array` instead of a JSON array of numbers.
  2. mb-studio: the worker fetches and instantiates the module on the first
     `importFirstPdfPage` or `inspectLaPoste`; the adapter still returns
     the same PNG and sizes (`printer-sdk-adapter.ts:356-390`).
- **Acceptance criteria:**
  - A browser test finds no request for the PDF module from the page, and
    none before the first import.
  - The main Studio module is at least 1.0 MB brotli smaller (S3: 1.91 MB
    to 0.78 MB with LTO and `-Oz`).
  - Import results are byte-identical; PDF import runs only in the worker
    (X6).
- **Test level:** contract, browser.
- **Size:** M.
- **Depends on:** E2-34.
- **English copy:** none.

### E2-39 Evaluate templates in the inline host

As the Studio developer, I want `Engine.evaluate` on the inline host, so that
E3 can delete the TypeScript evaluator.

- **Repository:** mb-studio-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:** mb-studio-sdk exports `evaluate(source, contextJson)`
  (`docs/engine-api.md:61`) over today's `evaluate_template_context_json`;
  mb-studio calls it synchronously on the inline instance, mapping `now` to
  `currentDate`. The UI keeps the TypeScript evaluator until E3.
- **Acceptance criteria:**
  - Same output as the TypeScript evaluator for every case of
    `fixtures/template/corpus.json` (which `tests/template.test.ts:3` reads).
  - Perf: with the module cached, at 4x CPU throttling, the median over at
    least 5 runs puts the inline host ready within 300 ms of start with no
    stall through the first call above 16 ms (S3's criteria for X2). The PR
    records the numbers.
- **Test level:** unit, browser, perf.
- **Size:** S.
- **Depends on:** E2-34, E2-26.
- **English copy:** none.

### E2-40 Validate v6 in the engine and export the engine contract

As the Studio developer, I want the engine to validate a v6 file to its
contract and the `Engine` types exported, so that E3 starts from a working
engine for v6.

- **Repository:** mb-studio-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:** `Engine.validate` (v6, over `mb_studio_render::model::validate`
  with both containers, E1-05) in `mb-studio-wasm` and on the worker host,
  as `engine.ts` types it; export `engine.ts` from `/engine` and remove it
  from the internal list of
  `packages/studio-editor/tests/layer-entry-points.test.ts`. `buildInfo`
  exists already, and `putResource` (E2-35) and `evaluate` (E2-39) are
  built beside it in their own stories, which E2-40 does not wait for; the v6
  `planSheet`, `importPdf` and `importLaPoste` move to E3, beside their v6
  callers (question 12). No call site uses `validate` before E3.
- **Acceptance criteria:**
  - `validate` accepts every valid v6 fixture and rejects every invalid one
    with its expected code.
  - It rejects only with an `EngineError`.
- **Test level:** unit, contract.
- **Size:** S.
- **Depends on:** E2-34, E2-36, answer to question 12.
- **English copy:** none.

### E2-41 Measure what `measureText` costs before E4

As the Studio developer, I want the cost of sending a whole document on each
keystroke measured, so that E4 builds `measureText` with the right signature
(plan 3.3, "Open for E2 and E4").

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:** build a 200-page v6 document from mb-studio-sdk's `fixtures/v6/valid/leaflet-a5.json`; at 4x CPU
  throttling, time `JSON.stringify` on the page and its parse in the inline
  instance (E2-40's `validate`, run inline for the measurement, as the upper
  bound) for 200 calls, median of at least 5 runs; write a short decision
  record in `docs/spikes/`.
- **Acceptance criteria:**
  - The record gives the median and p95 per call. If p95 exceeds 8 ms, half
    the 16 ms keystroke budget, it proposes narrowing `measureText` to the
    story, the frame and their styles, with the change to `engine.ts` and
    `docs/engine-api.md`.
- **Test level:** perf.
- **Size:** S.
- **Depends on:** E2-39, E2-40.
- **English copy:** none.

### E2-42 Measure page-side planning and the store's memory

As the Studio developer, I want planning a 1,000-record job on the page and
the worker store's memory measured, so that the printer module's host and
the store's eviction rule are decided with numbers.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Time `plan` for 1,000 mono pages of a 62 x 29 mm label at 300 dpi on
     the page at 4x CPU throttling, in jobs of at most 255 labels, the
     Brother batch cap (mb-printer-sdk `lib.rs:850`).
  2. Put 50 MB of images (X2: a 20-page document with 50 MB of images) into
     the worker store, and record the WebAssembly memory before and after;
     WebAssembly memory never shrinks, so eviction only frees space inside
     it.
  3. Write a decision record in `docs/spikes/`.
- **Acceptance criteria:**
  - Planning: if the longest main-thread task exceeds 50 ms (the perf
    spec's drag budget, `perf.spec.ts:12`), the record proposes moving the
    printer module to the worker and keeping only `execute` on the page.
  - Store: the record gives the memory growth for the bytes held. If it is
    more than 1.2 times those bytes, the record names the copies that cause
    it and proposes the fix (for example one allocation per put) as a
    follow-up story. Either way it decides the eviction rule (a list of
    hashes to keep, from the open documents, or a size cap) and the contract
    change in `engine.ts` and `docs/engine-api.md`.
- **Test level:** perf.
- **Size:** M.
- **Depends on:** E2-34, E2-35.
- **English copy:** none.
- **Outcome:** the decision record `docs/spikes/e2-42-plan-and-store.md`
  (its harness on the kept branch `spike/e2-42-harness`, `b263584`) and
  four stories:
  E2-45a and E2-45b (planning in the worker, execute without JSON), E2-46
  (one allocation per put) and E2-47 (eviction by a keep-list, under a
  ceiling).

### E2-43 Finish the v5 move: split the mixed tests, trim core, package

As the SDK developer, I want the work that E2-11 leaves for after the move
done before the extraction, so that `mb-printer-core` names only printer
dependencies and every test sits on its own side.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Split `crates/mb-studio-render/tests/v5_core.rs` and `v5_render.rs` by
     test function (Appendix B.3): the printer tests go back to
     `crates/mb-printer-core/tests/core.rs` and a new `tests/raster.rs` (so
     `git log --follow` on `raster.rs` starts here; shared criterion 3
     notes the exception); the
     two head raster tests (`render.rs:264`, `:274` today) stay in
     `mb-studio-render` as end-to-end tests on the core dev-dependency.
  2. Remove from `mb-printer-core`'s `Cargo.toml` every dependency only the
     moved code used, and update its description and keywords (`lib.rs:2`,
     `Cargo.toml`).
  3. CI: the `cargo package` and archive steps (`ci.yml:123-134`), with the
     `mb-studio-render` archive still leaving out every test that needs core;
     wasm32 clippy of `mb-studio-render` with no default features, with
     `model`, with `v5` and with `import-pdf`; the dependency inventory and
     `THIRD_PARTY_LICENSES.md`.
- **Acceptance criteria:**
  - `cargo test --workspace --all-features --locked` runs the same test
    names as before E2-11, none lost.
  - `mb-printer-core`'s normal dependencies are exactly serde, serde_json,
    thiserror, sha2, uuid and lzokay-native; `cargo tree -p mb-printer-core`
    names no hayro, resvg, image, fontdue, rustybuzz or png.
  - `mb-studio-render` builds natively and for wasm32 with each of the four
    feature sets, and clippy passes on each for wasm32.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E2-11.
- **English copy:** none.

### E2-44 Build both packages in mb-studio's CI, workflows and images

As the Studio developer, I want every build of the editor to build the Studio
package at its pin beside the printer package, so that E2-18 can switch the
editor to it without touching the build.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `apps/pwa/package.json` (`:15`) adds
     `"@makersbrain/studio-sdk": "file:../../../mb-studio-sdk/crates/mb-studio-wasm"`;
     the lock file follows. Nothing imports it yet, so the app bundle does
     not change.
  2. CI builds both packages and caches each by its own pin (today one
     `sdk-wasm-v1` key, `ci.yml:109-116`, `:188-195`), with both package
     locks in `setup-node`'s cache paths; `deploy-pages.yml`, `release.yml`
     and `service-release.yml` build both.
  3. The `Dockerfile` (`:31-43`) copies `mb-studio-sdk`, builds it and takes
     `MB_STUDIO_SDK_GIT_COMMIT`; its `PATH` names
     `/workspace/mb-printer-sdk/.tools/wasm-bindgen/bin` (`:4`), so add the
     Studio SDK's `.tools` path or build each package with its own;
     `scripts/build-public-editor.sh:32-42` archives it;
     `apps/pwa/vite.config.ts:77` allows it.
- **Acceptance criteria:**
  - Every workflow and the Docker image build both packages; a second CI run
    on the same pins restores both from the cache.
  - The built app bundles no Studio package asset: the package is built but
    nothing imports it yet.
  - `npm run check:workflows` passes.
- **Test level:** unit, release.
- **Size:** M.
- **Depends on:** E2-17, E2-16, E2-12.
- **English copy:** none.

### E2-45a Plan prints in the engine worker

As the Studio developer, I want the engine worker to render and plan each
print job, so that a batch never blocks the page (E2-42: one 255-label plan
blocks it 1,717 ms at 4x).

- **Repository:** mb-studio, and mb-studio-sdk for a docs-only PR (task 5).
- **Serves:** labels unchanged; a batch print no longer freezes the editor.
- **Tasks:**
  1. The worker loads the printers-only printer module beside the Studio
     module: it compiles it, warms it up (the page's printer calls once and
     a one-page `plan` of a synthetic packed page, as the adapter's
     `blankPage` builds one, not of a Studio render, which would wait for
     the Studio compile) and posts it in a message of its own as soon as it
     is compiled, not in `ready`. The page instantiates it for `execute`,
     `statusPlan`, `parseStatus` and the catalogue, and no longer compiles or
     warms it at start (`apps/pwa/src/app/printer-sdk.ts:46-53`). Where no
     module arrives (no worker, or a worker that posts none), the page
     compiles it itself, as today. The `chromium-module-withheld` project's
     `withholdEngineModule` (`tests/browser/engine-worker.spec.ts`) drops
     the new printer-module message as well as the Studio module.
  2. A new worker method, `Engine.planPrint(source, model, options, call?)`,
     with `source` either the job's documents or a template and its records
     (`PrintSource`, the E2-42 record, D1): the worker materializes,
     renders and plans in one call, so the pages never cross to the page,
     and transfers each write's `Uint8Array` with the answer. A type test
     checks `IsStructuredClone` of its arguments and of `ProtocolPlan`.
     `PrinterClient.plan` and `prepare` take `call?: EngineCall` and run in
     the worker (`PrinterWorkerMethod`); the batch print and the single
     print call `planPrint` instead of `plan` and `planBatch`.
  3. Rendering stays chunked, with the abort checked between chunks (E2-30);
     the plan step runs to its end once started, and a cancelled call's plan
     is dropped. A preview asked for during a print runs after the chunk or
     plan step in progress.
  4. The page posts no job's documents in one task over the budget: a batch
     goes as its template and records, or in parts (E2-42 measured up to
     101 ms at 4x for 255 documents).
  5. mb-studio-sdk, a docs-only PR: the host row of `PrinterClient` in
     `docs/engine-api.md` (line 34) says that `plan` and `prepare` run in
     the engine worker, and the method table lists `Engine.planPrint` as a
     worker method with no export of its own: the worker composes the Studio
     module's `materialize_record` and `render_mono_page` with the printer
     module's `plan`, and its errors are those of the three exports.
- **Acceptance criteria:**
  - Perf: with the E2-42 harness (`spike/e2-42-harness`, `e2e` mode), 1,000
    labels in four jobs at 4x CPU throttling, no main-thread task over 50 ms,
    median over at least 5 runs, from the first job's call to its last plan.
  - Perf: in the page-start window that Appendix D.1 P18 left unowned, from
    navigation until the SDK is ready and the inline host has made its first
    calls, each start task of the printer module on the page and each of the
    inline host is at most 16 ms at 4x, median over at least 5 runs, with
    the module cached. The app's first render (11 to 16 ms in P18), which
    this story does not change, is recorded separately as a measurement.
    The PR records all of these numbers with the load.
  - The 397 plan records and 12 page plans of E2-02 give the same bytes
    through `planPrint`; the engine-worker tests pass in Chromium, Firefox
    and WebKit.
  - In the `chromium-module-withheld` project, which withholds both modules,
    the page compiles the printer module itself and the engine-worker and
    direct-print specs pass.
- **Test level:** unit, contract, browser, perf.
- **Size:** L.
- **Depends on:** E2-37, E2-42.
- **English copy:** none.

### E2-45b Start execute without parsing the plan

As the Studio developer, I want `execute` to start printing a large plan at
once, so that the page does not stall before the first write (E2-42: 775 ms
at 4x for 255 labels, 274 ms without the editor's JSON).

- **Repository:** mb-printer-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged; a batch starts printing without freezing the
  editor.
- **Tasks:**
  1. mb-printer-sdk: `executePlan` reads a plan object's actions straight
     into its `Plan`, copying each `Uint8Array` once, instead of writing the
     object out as JSON text and parsing it (`plan_text`,
     `crates/mb-printer-wasm/src/wasm/bindings.rs:364`, and `:709`). Plan
     JSON stays accepted; both forms execute the same bytes, checked against
     `fixtures/protocol/` and the E2-02 page plans, and an object the module
     cannot read rejects with `execute.invalid_plan` as today
     (`fixtures/printer-errors.json`). `docs/printer-client-api.md` says so
     in the `executePlan` row, and its host row of `PrinterClient` (line 32,
     "on the page, where `execute` reaches the transports") becomes: `plan`
     and `prepare` run on the page or in the engine worker, `execute` on the
     page, which holds true before and after E2-45a.
  2. mb-studio: the executor passes the plan object with its `Uint8Array`
     writes, which E2-37 accepts, and `toSdkPlanJson`
     (`engine/sdk-executor.ts`) goes. What it fills in stays
     (`sdk-executor.ts:36-41`): `source_commit` defaults to
     `EDITOR_PLAN_SOURCE`, and a plan without `sdkActions` (one the editor
     assembled) gets its actions from `toSdkPlanActions(plan)`. The editor
     pins the new printer SDK commit.
- **Acceptance criteria:**
  - Perf: with the E2-42 harness (`exec` mode, a stub transport), execute's
    first task, from the call to the first transport write, is at most 50 ms
    at 4x CPU throttling for one 255-label plan, median over at least 5
    runs. The PR records the numbers with the load.
  - The plan test still matches all 397 records byte for byte, a unit test
    executes a plan without `sdkActions` or `sdkSourceCommit` to the same
    bytes as before, and the direct-print browser specs pass.
- **Test level:** unit, contract, browser, perf.
- **Size:** M.
- **Depends on:** E2-37, E2-42.
- **English copy:** none.

### E2-46 One allocation per put

As the Studio developer, I want each resource put into the Studio module to
take one block of WebAssembly memory, so that the store grows by the bytes it
holds (E2-42: 1.03 to 2.03 times, from two copies per put).

- **Repository:** mb-studio-sdk and mb-studio (one PR each; mb-studio moves
  its pin).
- **Serves:** labels unchanged.
- **Tasks:**
  1. mb-studio-sdk: `put_resource` takes `bytes: Vec<u8>`
     (`crates/mb-studio-wasm/src/wasm/bindings.rs:89`, `src/lib.rs:58`), and
     `StoredBytes` holds `Arc<Vec<u8>>` (`store.rs:65`, `:177`), so the block
     wasm-bindgen copies the argument into is the block the store keeps. The
     `Engine.putResource` row of `docs/engine-api.md` (line 63) says so.
  2. mb-studio: the editor pins the new commit. Optionally, the worker skips
     a put whose hash its module already holds, by hash rather than by key
     (`createResourceStore`, `engine/resource-store.ts:436`), which saves the
     copy in of a re-put (E2-42: 6.5 MB for a 50 MB document put again).
- **Acceptance criteria:**
  - A test shows that a put does not copy the stored bytes.
  - Perf: with the E2-42 harness (`store` mode, direct and through the app,
    or `store-node.mjs`), the WebAssembly memory grows at most 1.05 times the
    50,000,000 bytes held in each of the five orders (equal, mixed, largest
    first, smallest first, one image). The PR records the numbers.
  - Every output is byte-identical; the Node and Chromium equivalence tests
    and `tests/resource_store.rs` pass.
- **Test level:** unit, contract, perf.
- **Size:** S.
- **Depends on:** E2-35.
- **English copy:** none.

### E2-47 Retain only the open documents' resources

As the Studio developer, I want the resource stores to keep only what the
open documents use, under a hard ceiling, so that closing a document frees
its images and many open images cannot crash the worker.

- **Repository:** mb-studio-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged; long sessions with many large images keep
  working.
- **Tasks:**
  1. mb-studio-sdk: `ResourceStore::retain` and the export
     `retain_resources(keep_json)`: it drops every resource whose hash is not
     in the JSON array; text that is not a JSON array of strings, or a string
     that is not 64 lower-case hex digits, rejects with
     `request.invalid_json` and leaves the store as it was.
     `ResourceStore::put` refuses a put that would take the bytes it holds
     over 256 MiB (`MAX_STORE_BYTES`) with a new code,
     `resource.store_full`. `fixtures/engine-errors.json` gains the code and
     a case each for it and the two refusals; as for E2-39's `evaluate`, a
     new case's `text` is the text the new export gives. No request of JSON
     arguments can carry 256 MiB, so a test-build feature, `small-store`
     (like `hash-count`), lowers `MAX_STORE_BYTES` to 1 KiB; the
     `resource.store_full` case runs natively with it, and the Node and
     Chromium runs of the shipped build skip it. `docs/engine-api.md`
     replaces "The stores live as long as the engine and evict nothing"
     (line 210) with the rule, adds the method row and the code (the E2-42
     record, D3).
  2. mb-studio: `Engine.retainResources(keep, call?)` in `engine.ts`, run by
     both hosts; the `WorkerMethod` comment (`engine.ts:382`) and
     `putResource`'s comment name it. The editor sends the hashes of every
     resource and embedded font that its open documents and running jobs
     use. When a document is closed or replaced (by one opened, created or
     imported), it sends them at once, before any call for the next
     document, so the old document's bytes are freed before the new one's
     are put. Only edits inside an open document (an image or font replaced
     or deleted) are debounced, to one call a second. The worker's `held`
     keys (`engine/resource-store.ts:438`) and the page's sender forget the
     dropped hashes. `resource.store_full` joins `STUDIO_ERROR_CODES`; a put
     refused with it falls back to inline data, as E2-35's refusals do.
     `receive` skips a key held in `kept` (`resource-store.ts:458`), so on
     each retain the worker also drops from `kept` the keys refused with
     `resource.store_full`, and the next call that names one puts it again.
- **Acceptance criteria:**
  - A browser test: a first document of 20 images, 50 MB in the E2-42
    record's mixed sizes, is replaced by a second of 20 other images, the
    same sizes in reverse order. The worker's WebAssembly memory is then at
    most 10 % above what the first alone took (read as the E2-42 harness's
    `store` mode reads it; the record measured 5.2 % with the keep-list sent
    first, 98.8 % with it sent after the second's puts), and calls of the
    second document put nothing of the first.
  - A churn test (as `retain-churn.mjs` on `spike/e2-42-harness`): twenty
    documents of 20 images and 50 MB each, their sizes and orders varying,
    each replacing the last, leave the memory at most 20 % above what the
    first took (the record measured 11.1 %). One
    image larger than any freed block still grows the memory by its size
    (98.8 % for one 50 MB image after small ones); the test does not bound
    that case, and the PR records it.
  - A test in a `small-store` build puts past the ceiling and gets
    `resource.store_full`, then renders the document from inline data; no
    worker is replaced. After a retain that frees room, the next call puts
    the refused resource into the store.
  - Every output is byte-identical; the Node and Chromium equivalence tests
    pass with the retain cases.
- **Test level:** unit, contract, browser, perf.
- **Size:** M.
- **Depends on:** E2-46.
- **English copy:** none. The message of `resource.store_full` is the
  fixture's fixed sentence, "The label engine has no room for more images or
  fonts.", not editor text: a refused put falls back to inline data, so no
  user sees it.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E2-01 | Land the CLI's local work and pin it (owner, in progress) | mb-printer-sdk, mb-printer-cli | S | none |
| E2-02 | Record what the editor prints, as plan bytes (in progress) | mb-printer-sdk | M | none |
| E2-03 | Leave the v3 import out of the SDK | mb-printer-sdk | S | E2-02 |
| E2-04 | Fix the release workflow before it is copied | mb-printer-sdk | S | none |
| E2-05 | Build the WebAssembly packages small (in progress) | mb-printer-sdk, mb-studio | M | E2-02 |
| E2-06 | Split the processing limits | mb-printer-sdk | S | E2-02 |
| E2-07 | Move the head fitting into mb-printer-core | mb-printer-sdk | M | E2-06 |
| E2-08 | Plan from pages in mb-printer-core | mb-printer-sdk | M | E2-07 |
| E2-09 | Export the page render and the page plan | mb-printer-sdk | M | E2-08 |
| E2-10 | Print through the page and the plan | mb-studio | M | E2-09 |
| E2-11 | Move the v5 document code into mb-studio-render | mb-printer-sdk | L | E2-03, E2-09 |
| E2-12 | Add the Studio WebAssembly crate and package | mb-printer-sdk | L | E2-09, E2-11, E2-05 |
| E2-13 | Extract mb-studio-sdk with its history | mb-studio-sdk, mb-printer-sdk | L | E2-12, E2-43 |
| E2-14 | Set up CI for mb-studio-sdk | mb-studio-sdk | M | E2-13 |
| E2-15 | Version and release mb-studio-sdk | mb-studio-sdk | M | E2-13, E2-04 |
| E2-16 | Add mb-studio-sdk to the root repository | root | S | E2-13 |
| E2-17 | Give mb-studio a pin on each SDK | mb-studio | M | E2-13, E2-14 |
| E2-18 | Load both WebAssembly packages in the editor | mb-studio | L | E2-44 |
| E2-19 | Drop the v3 fallback from the CLI | mb-printer-cli | S | E2-01 |
| E2-20 | Give the CLI a pin on each SDK | mb-printer-cli | M | E2-01, E2-14, E2-16 |
| E2-21 | Move the CLI's document code to mb-studio-render | mb-printer-cli | M | E2-19, E2-20, E2-11, E2-13 |
| E2-22 | Remove the Studio code from mb-printer-sdk | mb-printer-sdk | L | E2-13, E2-18, E2-21 |
| E2-23 | Follow the printer SDK without the Studio code | mb-studio, mb-printer-cli | M | E2-22 |
| E2-24 | First release of each SDK (owner) | both SDKs | S | E2-15, E2-22, E2-23 |
| E2-25 | Build the engine message host (reviewed, PR #61) | mb-studio | M | none |
| E2-26 | Move `EvaluationContext` out of the evaluator (reviewed, PR #60) | mb-studio | S | none |
| E2-27 | Precache the engine and keep it across releases (in progress) | mb-studio | M | none |
| E2-28 | Run today's adapter in a worker | mb-studio | L | E2-25 |
| E2-29 | Compile the module once, in the worker | mb-studio | M | E2-28, E2-05 |
| E2-30 | Cancel stale calls and report progress | mb-studio | M | E2-28 |
| E2-31 | Send each resource to the worker once | mb-studio | M | E2-28 |
| E2-32 | Recover from a worker crash | mb-studio | S | E2-28, E2-31 |
| E2-33 | Prove the worker host in Firefox and WebKit | mb-studio | M | E2-29, E2-27 |
| E2-34 | Run the two modules in their hosts | mb-studio | M | E2-18, E2-29 |
| E2-35 | Keep resources in the Studio module's store | mb-studio-sdk, mb-studio | L | E2-14, E2-31, E2-34 |
| E2-36 | Typed errors from the Studio module | mb-studio-sdk, mb-studio | L | E2-14, E2-34 |
| E2-37 | Typed errors and byte results from the printer module | mb-printer-sdk, mb-studio | M | E2-23 |
| E2-38 | Load PDF import as a worker-only module | mb-studio-sdk, mb-studio | M | E2-34 |
| E2-39 | Evaluate templates in the inline host | mb-studio-sdk, mb-studio | S | E2-34, E2-26 |
| E2-40 | Validate v6 in the engine and export the contract | mb-studio-sdk, mb-studio | S | E2-34, E2-36 |
| E2-41 | Measure what `measureText` costs | mb-studio | S | E2-39, E2-40 |
| E2-42 | Measure page-side planning and store memory | mb-studio | M | E2-34, E2-35 |
| E2-43 | Finish the v5 move: split the mixed tests, trim core, package | mb-printer-sdk | M | E2-11 |
| E2-44 | Build both packages in mb-studio's CI, workflows and images | mb-studio | M | E2-17, E2-16, E2-12 |
| E2-45a | Plan prints in the engine worker | mb-studio, mb-studio-sdk (docs) | L | E2-37, E2-42 |
| E2-45b | Start execute without parsing the plan | mb-printer-sdk, mb-studio | M | E2-37, E2-42 |
| E2-46 | One allocation per put | mb-studio-sdk, mb-studio | S | E2-35 |
| E2-47 | Retain only the open documents' resources | mb-studio-sdk, mb-studio | M | E2-46 |

| Size | Stories | Count |
| --- | --- | --- |
| S | E2-01, E2-03, E2-04, E2-06, E2-16, E2-19, E2-24, E2-26, E2-32, E2-39, E2-40, E2-41, E2-46 | 13 |
| M | E2-02, E2-05, E2-07, E2-08, E2-09, E2-10, E2-14, E2-15, E2-17, E2-20, E2-21, E2-23, E2-25, E2-27, E2-29, E2-30, E2-31, E2-33, E2-34, E2-37, E2-38, E2-42, E2-43, E2-44, E2-45b, E2-47 | 26 |
| L | E2-11, E2-12, E2-13, E2-18, E2-22, E2-28, E2-35, E2-36, E2-45a | 9 |

That is 48 stories, about 57 to 92 developer days, counted as in E0 and E1
(S as one day, M as one to two, L as two to three); two of them (E2-01,
E2-24) are the owner's, and E2-25 and E2-26 are reviewed. E2-43 and E2-44 were split off
E2-11 and E2-18 after the first review, which found both bigger than L; the
ids of the other stories did not change. E2-45a, E2-45b, E2-46 and E2-47
came from E2-42's decision record on 2026-12-24; E2-45 is split in two
because each half ships alone. Thirteen agent stories change two
repositories and need two linked issues and two PRs (E2-05, E2-13, E2-23,
E2-35 to E2-40, E2-45a, E2-45b, E2-46, E2-47); E2-45a's second PR changes
only docs. The longest chain is E2-02, E2-06, E2-07, E2-08, E2-09, E2-11,
E2-12, E2-13, E2-14, E2-17, E2-44 and E2-18, then either E2-22, E2-23 and
E2-37 or E2-34, E2-35 and E2-42, then E2-45a (1 S, 9 M and 6 L), about 22 to
37 days; with five agents the other tracks fit beside it.

## Appendix A: the WebAssembly functions by side

`crates/mb-printer-wasm/src/wasm/bindings.rs` exports 31 functions
(`executePlan` at `:365`); 30 wrap a plain function of `src/lib.rs`. The
editor calls 21 of them, the members of `PrinterSdkWasm`
(`printer-sdk-adapter.ts:43-65`).

| Side after the split | Functions | Editor calls |
| --- | --- | --- |
| Studio (`mb-studio-wasm`, E2-12) | `validateDocument`, `evaluateTemplate`, `evaluateTemplateContext`, `materializeRecord`, `planZoneBatch`, `materializeZoneBatch`, `renderPacked`, `renderPng`, `measureDocument`, `renderPdf`, `renderBatchPdf`, `planSheet`, `buildSheetPdf`, `normalizePdf`, `extractLaPostePdf`, plus `buildInfo` and the new `renderMonoPage`: 17 | 11, plus `buildInfo` |
| Printer (`mb-printer-wasm`, E2-22) | `printerCapabilities`, `protocolPlan`, `mediaPresets`, `matchMedia`, `statusPlan`, `decodeIpp`, `encodeIpp`, `executePlan`, plus `buildInfo` and the new `plan` and `parseStatus`: 11 | 5, plus `buildInfo`, `plan` and `parseStatus` |
| Printer, replaced by `parseStatus` (E2-09, E2-18), deleted in E2-22; still in the printers-only build of E2-12 | `parsePhomemoStatus`, `parseBrotherStatus` | 2 |
| Render and plan in one call, replaced by `renderMonoPage` then `plan` (E2-09, E2-10), deleted in E2-22 | `renderProtocolPlan`, `renderProtocolPlanWithOptions`, `renderProtocolBatchPlanWithOptions` | 2 |
| Dropped | `importV3` (E2-03, D6), `extractLaPoste` (E2-12, nobody calls it) | 0 |

`buildInfo` counts once among the 31 and exists in both modules. In E2-18
the editor's interface splits into 11 Studio functions plus `buildInfo` and
`renderMonoPage`, and 5 printer functions plus `buildInfo`, `plan` and
`parseStatus`. The printers-only build that E2-12 adds and E2-18 ships
holds the 11 printer exports and the two old status parsers: 13.

## Appendix B: the extraction

### B.1 Paths kept by `git filter-repo` (E2-13)

Paths after E2-11, E2-43 and E2-12, then the old paths whose history the
moved and copied files continue. The list below is for reading: it puts
several paths on a line, uses braces and comments, and
`crates/mb-printer-core/schema/` means its `mb-label-*` files only.
`git filter-repo --paths-from-file` needs one path per line, so E2-13
expands it into `studio-paths.txt`, commits that file, and checks the kept
paths with `--analyze` before it filters.

```text
# the Studio tree as it is after E2-12
crates/mb-studio-render/          (includes the old tests/support/hostile.rs)
crates/mb-studio-wasm/
tools/convert-v5/
tools/generate-types/
schema/studio-v6.schema.json  schema/studio-v6.md  schema/studio-package.md  schema/studio-output-profile.md
schema/mb-label-v4.schema.json  schema/mb-label-v5.schema.json  schema/mb-label-v5.projection.json
schema/mb-label-v4.projection.json                 # renamed to v5 in ca0ba05
fixtures/v4/  fixtures/v5/  fixtures/v6/  fixtures/package/  fixtures/template/  fixtures/wasm/  fixtures/thermal-plan/
docs/engine-api.md  docs/studio-sdk-names.md
scripts/generate_schema_projection.py
scripts/build_wasm_packages.sh  scripts/stamp_wasm_bindings.py  scripts/test_wasm_node.sh  scripts/test_wasm_browser.sh
scripts/generate_dependency_inventory.py  scripts/check_research_boundary.py  scripts/check_release_version.sh  scripts/check_wasm_bindgen_version.py
rust-toolchain.toml  .gitattributes  LICENSE  NOTICE.md
# old locations of the moved v5 code (E2-11)
crates/mb-printer-core/src/document.rs  crates/mb-printer-core/src/template.rs  crates/mb-printer-core/src/materialize.rs
crates/mb-printer-core/src/render.rs  crates/mb-printer-core/src/render/
crates/mb-printer-core/src/export.rs  crates/mb-printer-core/src/resources.rs  crates/mb-printer-core/src/sheet.rs
crates/mb-printer-core/src/laposte.rs  crates/mb-printer-core/src/pdf_import.rs  crates/mb-printer-core/src/schema_types_generated.rs
crates/mb-printer-core/schema/                     # mb-label-* only, and the old v4 projection
crates/mb-printer-core/fixtures/v4/  crates/mb-printer-core/fixtures/v5/  crates/mb-printer-core/fixtures/template/
crates/mb-printer-core/fixtures/wasm/  crates/mb-printer-core/fixtures/materialize/
crates/mb-printer-core/tests/{colour,laposte,limits,materialize,pdf_import,resources,schema,schema_projection,semantic,template_corpus,text_runs,text_style,wasm_fixture}.rs
crates/mb-printer-core/tests/fixtures/demo-font.ttf.base64
# shared or split files, whose printer copies stay in mb-printer-sdk (deleted at the tip by E2-13)
crates/mb-printer-core/src/raster.rs  crates/mb-printer-core/src/limits.rs
crates/mb-printer-core/tests/core.rs  crates/mb-printer-core/tests/render.rs
crates/mb-printer-wasm/src/lib.rs  crates/mb-printer-wasm/src/wasm/bindings.rs  crates/mb-printer-wasm/build.rs
crates/mb-printer-wasm/tests/equivalence.rs  crates/mb-printer-wasm/tests/engine_api.rs  crates/mb-printer-wasm/tests/thermal_plan_records.rs
crates/mb-printer-wasm/wasm-node-equivalence.cjs  crates/mb-printer-wasm/browser-equivalence.html
crates/mb-printer-wasm/schema-corpus.mjs  crates/mb-printer-wasm/schema-types.generated.ts
```

Left out: everything printer-only (`protocol*`, `capabilities`, `media`,
`ipp`, `snmp`, `discovery`, `probe`, `administration`, `providers`, `data/`,
`fixtures/protocol`, `fixtures/hardware`, the native, agent and executor
crates), the v3 files E2-03 deleted, and the workspace files written fresh
(`Cargo.toml`, `Cargo.lock`, README, CHANGELOG, VERSIONING, VERSION, the
workflows), whose history is mostly printer history. The first commit of the
new repository names the mb-printer-sdk commit it came from.

The paths were found with `git log 1ede124 --name-only` against
`git ls-tree -r 1ede124`: only five paths ever existed that are gone today,
and the two that matter are `mb-label-v4.projection.json` (both copies) and
`crates/mb-studio-render/tests/support/hostile.rs`, which the crate path
already covers. mb-printer-sdk's `main` has 256 commits; commits that touched
only left-out paths become empty and filter-repo drops them.

### B.2 Steps

```text
git clone --single-branch --branch main --no-tags https://github.com/MakersBrain/mb-printer-sdk mb-studio-sdk
cd mb-studio-sdk
git filter-repo --analyze                   # check the kept paths first
git filter-repo --paths-from-file ../studio-paths.txt --replace-message ../pr-refs.txt
python3 scripts/check_research_boundary.py  # E2-13's adapted version, history scan included
# then the commits of E2-13, task 3; the owner pushes main to the empty repository
```

`pr-refs.txt` rewrites only pull request references, not every `#` and
digits, so colour values such as `#000000` in messages stay as they are:

```text
regex:\(#(\d+)\)==>(MakersBrain/mb-printer-sdk#\1)
regex:pull request #(\d+)==>pull request MakersBrain/mb-printer-sdk#\1
```

Pushing about 250 messages that name `MakersBrain/mb-printer-sdk#NN` makes
GitHub add a cross-reference to each of those pull requests. That is
wanted (each PR then links to the code's new home), but the owner should
expect the notifications.

`git blame -C -C -C` follows the lines of the copied files (`raster.rs`,
`limits.rs`, the bindings) to their mb-printer-sdk history.

### B.3 How `tests/core.rs` and `tests/render.rs` split (E2-43)

Line numbers are at `1ede124`. E2-11 moves both files whole; E2-43 splits
them.

- `core.rs`, Studio: `template_is_deterministic_and_allowlisted` (`:40`),
  the numeric conditional test (`:49`), `strict_json_rejects_unknown_fields`
  (`:81`), the QR quiet zone test (`:325`). Printer: the tests at `:11`,
  `:19`, `:86`, `:120`, `:150`, `:208`, `:230`, `:252` and `:285`. The v3
  tests (`:63`, `:72`) went in E2-03.
- `render.rs`, Studio: `fixed_point_rounding` (`:20`), the deterministic
  render and export tests (`:62`, `:78`, `:89`) and the font, zone,
  measurement, rotation, barcode, inversion and WOFF tests (`:105-253`,
  `:304-396`). Printer: `mirror_padding_and_offsets_are_deterministic`
  (`:47`) and `dithers_rotation_fitting_and_packing_are_stable` (`:25`),
  whole, because core keeps its whole `raster.rs`, dither included, until
  E2-22; the Studio side gains `dithers_and_packing_are_stable`, the dither
  and pack half on the v5 copy of `raster.rs` (as done in E2-43, a
  deliberate added test name). End to end, on the core dev-dependency:
  `render_to_printer_raster_is_plan_ready` (`:264`) and the Brother
  continuous roll test (`:274`).

## Appendix C: what each consumer changes

| Consumer | Pins today | After E2 | Stories |
| --- | --- | --- | --- |
| mb-studio | `.github/sdk-ref` (`4b82961`); `apps/pwa` depends on `file:../../../mb-printer-sdk/crates/mb-printer-wasm`; the browser job builds the CLI at a fixed `6adcfce` with the CLI's own pin | `printer-sdk-ref` and `studio-sdk-ref`, both packages, the CLI at its two-pin commit | E2-10, E2-17, E2-44, E2-18, E2-23 |
| mb-printer-cli | `.github/sdk-ref` (`9c163ca`), path dependencies on `mb-printer-core` and `mb-printer-native` | two pins, a path dependency on `mb-studio-render`, its own `job.rs` | E2-01, E2-19 to E2-21, E2-23 |
| root `makersbrain` | 13 submodules, gitlinks moved by hand, no CI | `mb-studio-sdk` added; `.dockerignore`, compose and the stack scripts pass both SDK commits | E2-16, E2-23 |
| mb-printer-emulator | its own fixture script pins an SDK commit and uses printer crates only | nothing | none |
| mb-printer-agent | a crate inside mb-printer-sdk, printer modules only | nothing | none |

Nothing else in the workspace builds against mb-printer-sdk; mb-print-cloud
treats documents as opaque JSON, and contract C2 (E6b) changes its job
format later.

## Appendix D: where the plan and the research were wrong about the code

### D.1 The plan

| # | The plan says | The code |
| --- | --- | --- |
| P1 | Extract `importer` with history (3.2). | `importer.rs` is only the v3 import (`:19`), which phase 2 and D6 leave out of both repositories. E2-03 deletes it; the CLI still calls it (`src/main.rs:1917-1925` at `6adcfce`), so E2-19 drops the fallback. |
| P2 | The move list names ten modules (3.2). | It leaves out `render/runs.rs`, `schema_types_generated.rs` (the v5 projection), `raster.rs` and `limits.rs`, which both sides need, `tools/generate-types` (a workspace of its own, `Cargo.toml:4-7`) and the fixture folders `package`, `template`, `wasm` and `crates/mb-printer-core/fixtures/materialize`. Appendix B lists them. |
| P3 | The repository tree shows `mb-studio-render` as new in mb-studio-sdk, with `schema/` at the root (3.2). | The crate exists in mb-printer-sdk since E1-02, and the schemas and fixtures live twice, at the root and in the crate, compared by CI (`ci.yml:135-138`). |
| P4 | `raster/` in `mb-printer-core` holds "dithering (the only place it happens)" (3.2); `prepare` dithers for the thermal preview "because dithering happens only in `mb-printer-core`" (3.3). | Dithering runs at the end of the v5 render (`render.rs:182-184`), and every document export is 1-bit (`export.rs`, `sheet.rs`). In phase 2 the Studio side dithers, mono pages cross, and `raster.rs` exists on both sides; phase 4 moves dithering, as its own text says. `prepare` waits for E4. |
| P5 | The job glue wraps the renderer's output in plain buffers without copying (3.2). | True for mono pages (`PackedMonoRaster::try_new` takes the vector, `raster.rs:366`), but the printer fitting runs inside the renderer today (`render.rs:512-623`), so it moves to `mb-printer-core` first (E2-07). |
| P6 | The thermal check runs "document to packed raster" against the SDK's shared packed-raster fixtures (3.2). | Those fixtures stop at the page raster. Nothing pins document to head raster to plan bytes, which is the stretch that crosses the boundary. E2-02 records it. |
| P7 | `mb-printer-wasm` stays `@makersbrain/printer-sdk`, small (3.2). | Today the package also exports the v4 and v5 schemas and the v5 types (`package.json:21-24`) and describes itself as "Deterministic v4 label rendering and thermal-printer protocol SDK" (`:6`). Those exports move to the Studio package. |
| P8 | `mb-printer-core` modules: capabilities, media, raster, language, plan, status, IPP, SNMP, discovery, probe (3.2). | It also has `administration.rs`, `providers/brother/snmp.rs`, `protocol/ieee1284.rs` and `protocol/brother/{report,status,wifi}.rs`. `language/` and `plan/` are phase 6; phase 2 adds `page`. |
| P9 | The CLI moves its `Document`, `export`, `pdf_import`, `laposte`, `template` and `sheet` imports; protocol, capabilities, raster, SNMP and limits stay on core (3.2). | The CLI also calls `render::render_for_printer` (`src/raster.rs:47-63`, `src/api/jobs.rs:194-210`), which straddles the boundary, and the v3 import; its `raster::Dither` (`src/laposte.rs:4`) is Studio side, and `ProcessingLimits` is split. E2-21. |
| P10 | `docs/engine-api.md` moves to mb-studio-sdk in phase 2 (its own header, line 17). | Its `PrinterClient` half documents `mb-printer-wasm`, whose `tests/engine_api.rs` reads it. E2-12 and E2-22 split it. |
| P11 | The editor print path is one plan call (3.3 maps `renderProtocolPlanWithOptions` to `renderPage` then `plan`). | The batch call differs from the single one: at most 1,000 documents, Brother only, every document with the same roll width, dpi and mode, at most 255 labels, and no 62 x 29 mm inference (`lib.rs:819-887`), and the editor calls it with a single document too (`output/print/direct.ts:171`). `plan` needs a `batch` flag (E2-08, E2-09). |
| P12 | `PrinterPage` mono pages carry width, height, dpi and pixels (3.2 and `engine.ts:383`). | The fitting, the batch checks and the continuous length check read each document's media in micrometres (`render.rs:519-531`, `lib.rs:829-836`, `:979`), which rows at a dpi do not give back exactly. A page also carries its media (E2-08), so E2-34 dropped `plan`'s separate media argument: `plan(model, pages, options)` checks each page's own media. |
| P13 | The render package is large because of fonts, hayro and resvg (3.2). | S3 measured hayro at 59 % of the render module after brotli and the printers at 0.16 MB; the plan text still has the old sentence. E2-38 splits hayro off. |
| P14 | Each repository has its own versions (3.2). | `VERSIONING.md` puts the printer crates and the npm package in one lockstep version, and the CLI's release gate requires its printer path dependencies to carry the CLI's own version (`scripts/check_release_version.sh:42-47`), which a 0.2.0 printer SDK breaks. E2-23 changes that rule. |
| P15 | "The PWA loads each one only when it is needed" (3.2). | Today the one module loads when the app starts (`create-app.svelte.ts:76-87`, `:238`), and E2-34 keeps that for both modules: the printer module is about 0.16 MB brotli and compiles in about 15 ms (S3). Loading it on the first print or printer view is left to E5. |
| P16 | Phase 2 extracts the Studio code (plan 8). | From E2-13 to E2-22 the code exists in both SDKs, and the consumers build from the mb-printer-sdk copy until E2-18 and E2-21. E2-13 freezes that copy with a CI check (question 13). |
| P17 | Engine failures reach the editor as the wire error of 8.2, with a fixed message and no document data. | Since E2-36 every Studio export that can fail does, but `validateDocument` does not fail: it returns the validation's texts as its result. Those texts can quote the document, and they still reach the UI through `formats/files.ts:36` ("Document validation failed: ...") until E3 moves the editor to the v6 `Engine.validate` (E2-40). |
| P18 | X2 and E2-39: with the module cached, at 4x, no main-thread stall from the start of compile through the first inline call exceeds 16 ms (S3, plan 10). | S3 measured that on a page that did nothing else. In the app the window also holds the page's own start, so E2-39's criterion is read as the inline host's own stall, as S3's harness measured it: the instantiation of the posted module and its first calls block the page 5.7 to 9.2 ms (medians), and the host is ready about 66 ms after the worker starts. The longest block of the whole window is about 16 to 26 ms (medians, on `main` and on E2-39 alike). It comes from three tasks of 11 to 16 ms each at 4x: the app's first render, the page's compile of the printer module, and the first call of the printer warm-up (E2-34). E2-45a owns the whole start window: the worker compiles and warms the printer module and posts it, and the window is measured against a 16 ms task limit (E2-42). |

### D.2 The research notes

Four research notes, written for these stories, disagreed with each other or
with the code in places. The stories follow the code:

| Note said | The code |
| --- | --- |
| The editor calls 22 WebAssembly functions (one note); 21 (another). | `PrinterSdkWasm` has 21 members (`printer-sdk-adapter.ts:43-65`); 31 are exported. |
| `fixtures/wasm/render-goldens.json` holds 11 documents. | It holds 6 cases (shapes, codes, text, group, embedded-font, svg). |
| `mb-printer-core` 0.1.0 is published on crates.io, so the split is a breaking release. | Nothing was ever published; crates.io and npm answer 404, and `release.yml` never ran. |
| The CLI's v3 fallback is at `src/main.rs:2098-2101`. | That is the local `45e9cd9`; on `origin/main` (`6adcfce`) it is `:1917-1925`. |

## Questions for the product owner

Each question has a recommended answer. All fifteen were decided on
2026-12-23, when the product owner accepted every recommended answer; the
last section records the decisions.

1. **How do the versions move (E2-15, E2-22, E2-24)?** Nothing was ever
   published, so no public API breaks. Recommended: mb-printer-sdk goes from
   0.1.0 to 0.2.0 when the Studio code leaves it (E2-22), because 0.x
   treats a minor version as breaking and the editor and CLI show
   `buildInfo().version`; mb-studio-sdk starts at 0.1.0 with its own
   lockstep for `mb-studio-render`, `mb-studio-wasm` and
   `@makersbrain/studio-sdk`. Consumers keep pinning commits; the CLI's path
   dependencies follow the printer SDK's version (E2-23).
2. **Where does the v5 code live in mb-studio-sdk (E2-11)?** Recommended:
   `crates/mb-studio-render/src/v5/`, behind the features `v5` and
   `import-pdf`, with `default = ["model"]` so a consumer that only
   validates v6 compiles no renderer (plan 3.2). The rewrite is mechanical,
   and E3 and E4 lift the version-neutral parts (template expressions,
   sheet planning, the La Poste crop) into the modules of plan 3.2. The
   alternative, a temporary crate `mb-studio-v5` deleted with v5, keeps
   `mb-studio-render` lighter but needs a new name and a third crate to
   pin.
3. **Does `@makersbrain/studio-sdk` go to npm (E2-15, E2-24)?** The crates
   are settled: `docs/studio-sdk-names.md:17-19` says crates.io never
   receives `mb-studio-render`, and `mb-studio-wasm` follows it.
   Recommended: not in E2. Each release attaches the npm tarball and the
   crate archives to the GitHub release. Every consumer pins a commit, so no
   registry is needed until a third party wants the package; this also
   spares the owner new tokens and npm scope settings now.
4. **What are the pin files called (E2-17, E2-20)?** Recommended: rename
   `.github/sdk-ref` to `.github/printer-sdk-ref` and add
   `.github/studio-sdk-ref`, in mb-studio and in the CLI. Each file then
   names its repository (`mb-<name>`), and mb-studio's service release loop
   reads `printer-sdk`, `studio-sdk` and `ui` the same way.
5. **In which form does mb-studio-sdk pin `mb-printer-core` for its tests
   (E2-13)?** That it is a pinned dev-dependency for tests only is settled
   by plan 3.2, and `mb-studio-render` already has one as a path
   (`Cargo.toml:59-66`, for `tests/catalogue.rs`). Only the form is open.
   Recommended: a git revision of mb-printer-sdk `main`
   (`git = "https://github.com/MakersBrain/mb-printer-sdk", rev = "<sha>"`),
   which E2-14 checks is on `main`, as mb-studio checks its pins. It works
   before any release; a crates.io version would need a publish first
   (question 15).
6. **Does mb-studio-sdk's history check allow PDF files (E2-13)?**
   mb-printer-sdk bans `.pdf` everywhere (`check_research_boundary.py:15-19`),
   but plan 3.2 puts PDF outputs in the Studio fixtures, and PDF import and
   E4's PDF backend need PDF fixtures. Recommended: allow `.pdf` only under
   `fixtures/` and `crates/*/fixtures/`, keep every other ban and the
   1,000,000-byte limit, and drop the protocol metadata check, which reads
   printer fixtures the repository will not have.
7. **How does the release make its SBOM (E2-04)?** The org allow-list names
   `anchore/sbom-action/*@*`, which matches the action's sub-actions, not
   `anchore/sbom-action` itself, unless Anchore counts as a verified creator,
   which nobody has proven. Recommended: install Syft with the allowed
   sub-action `anchore/sbom-action/download-syft` and run it in a step, so
   no org setting changes. The alternative is that the owner adds
   `anchore/sbom-action@*` to the allow-list.
8. **Do `mb-printer-agent` and `mb-printer-agent-proto` go to crates.io
   (E2-04)?** Recommended: no, `publish = false`, as `VERSIONING.md` only
   ever meant the library crates. They can be published later when someone
   outside the workspace needs them.
9. **What does the editor show when an engine call fails (E2-36,
   E2-37)?** Today 22 exports throw the Rust error's text, which can hold
   document data, and the editor shows some of it in its status line.
   Recommended: the editor shows the fixed English message of the error's
   code where it showed that text, and keeps its own messages where it had
   them. Besides the footer tooltip (E2-18) and one CLI message (E2-19),
   this is the only text users could see change in E2, and only when
   something fails.
10. **What does the footer show once there are two SDKs (E2-18)?** It shows
    `sdk-<version>` with the printer SDK's build in its tooltip
    (`App.svelte:779-781`), and two tests wait for `sdk-` and a digit.
    Recommended: keep `sdk-<version>` for the Studio SDK, which renders
    every label, and name both builds in the tooltip (E2-18's English copy).
11. **Is PDF import available offline before the first import (E2-27)?**
    Recommended: no. The PDF import module (about 1.1 MB brotli once split,
    S3) is fetched on the first PDF or La Poste import and then cached by
    the service worker like any other file, so PDF import works offline
    after one online import. Editing, export and printing work offline from
    the first visit.
12. **Which v6 engine methods does E2 build (E2-40)?** Plan 8 lists the
    packages, the store and the worker host for phase 2, not the v6
    methods. `putResource` (E2-35) and `evaluate` (E2-39) are built anyway.
    Recommended: E2-40 adds only v6 `validate` and exports the `Engine`
    contract from `/engine`, because E3 needs them on day one; the v6
    `planSheet`, `importPdf` and `importLaPoste` go to E3, where their v6
    callers are. That keeps E2-40 small and off the longest chain.
13. **Is the Studio code in mb-printer-sdk frozen from the extraction until
    its deletion (E2-13, E2-22)?** Between E2-13 and E2-22 the Studio code
    exists in both SDKs, mb-studio-sdk changes it (E2-35 to E2-39), and the
    consumers still build from the mb-printer-sdk copy until E2-18 and
    E2-21. A fix, an E1 follow-up or a Dependabot bump that lands only in
    that copy would be lost at E2-22, or would make the two copies differ.
    Recommended: yes. After E2-13's source commit, mb-printer-sdk accepts no
    change under the extracted Studio paths except E2-22's deletion, and a
    CI step enforces it. An urgent fix lands in mb-studio-sdk, and the
    consumer moves to it early.
14. **How do users avoid downloading two full engines between E2-18 and
    E2-23?** In E2-18 the editor loads the Studio package and the printer
    package; until E2-22 cuts it, the printer package is still the full
    module (9,647,669 bytes raw, 2,312,891 brotli, S3), and
    `deploy-pages.yml` deploys every push to `main`. Option (a): E2-12 puts
    the Studio half of `mb-printer-wasm` behind a default `studio` feature,
    and mb-studio builds the printer package without it from E2-18 on, so
    users get a printers-only module at the same pin. This holds against
    the code: the Studio exports are separate `#[wasm_bindgen]` functions in
    `bindings.rs` and plain functions in `lib.rs`, so each can take a
    `#[cfg(feature = "studio")]`, and the printer functions use only core.
    Option (b): no deploy of mb-studio `main` from E2-18 until E2-23.
    Recommended: (a). It costs one feature and one build switch, keeps
    deploys open, and E2-22 deletes it.
15. **May the first printer SDK tag publish to crates.io and npm (E2-24)?**
    Publishing cannot be undone, it would be the first ever, and
    `CARGO_REGISTRY_TOKEN` and `NPM_TOKEN` already exist on mb-printer-sdk,
    so the release workflow would publish on the tag. Recommended: no, not
    in E2. The `v0.2.0` tag makes a GitHub release with the archives, the
    SBOM and provenance, and the registry steps are skipped; the owner
    publishes later, once a consumer outside the workspace needs it.

## Decisions on the open questions

The product owner accepted every recommended answer on 2026-12-23. Each
answer below is now the decision.

1. **Versions (E2-15, E2-22, E2-24).** Decided: mb-printer-sdk goes from
   0.1.0 to 0.2.0 when the Studio code leaves it (E2-22); mb-studio-sdk
   starts at 0.1.0, one lockstep version for `mb-studio-render`,
   `mb-studio-wasm` and `@makersbrain/studio-sdk`. Consumers keep pinning
   commits, and the CLI's path dependencies follow the printer SDK's
   version (E2-23).
2. **Where the v5 code lives (E2-11).** Decided:
   `crates/mb-studio-render/src/v5/`, behind the features `v5` and
   `import-pdf`, with `default = ["model"]`. No temporary crate.
3. **npm for `@makersbrain/studio-sdk` (E2-15, E2-24).** Decided: not in
   E2. Releases attach the npm tarball and the crate archives to the GitHub
   release; the crates never go to crates.io.
4. **Pin file names (E2-17, E2-20).** Decided: `.github/printer-sdk-ref` and
   `.github/studio-sdk-ref`, in mb-studio and in the CLI.
5. **Form of the core dev-dependency (E2-13, E2-14).** Decided: a git
   revision of mb-printer-sdk `main`, as a dev-dependency only, which E2-14
   checks is on `main`.
6. **PDFs in the history check (E2-13).** Decided: `.pdf` allowed only under
   `fixtures/` and `crates/*/fixtures/`; every other ban and the
   1,000,000-byte limit stay; no protocol metadata check in mb-studio-sdk.
7. **SBOM (E2-04).** Decided: Syft installed with the allowed sub-action
   `anchore/sbom-action/download-syft` and run in a step; no org setting
   changes.
8. **Agent crates (E2-04).** Decided: `mb-printer-agent` and
   `mb-printer-agent-proto` get `publish = false`.
9. **Error text (E2-28, E2-36, E2-37).** Decided: the editor shows the fixed
   English message of each error's code where it showed the Rust text, and
   keeps its own messages where it had them. Until E2-36 lands, the worker
   passes today's texts through unchanged (E2-28).
10. **Footer (E2-18).** Decided: the visible label stays `sdk-<version>`
    for the Studio SDK; the tooltip names both builds.
11. **Offline PDF import (E2-27).** Decided: the PDF import module is not
    precached; it is cached on the first PDF or La Poste import.
12. **Which v6 methods E2 builds (E2-40).** Decided: only v6 `validate` and
    the `/engine` export of the `Engine` contract; the v6 `planSheet`,
    `importPdf` and `importLaPoste` go to E3.
13. **Freeze of the Studio code in mb-printer-sdk (E2-13, E2-22).** Decided:
    yes. After E2-13's source commit, mb-printer-sdk accepts no change under
    the extracted Studio tree except E2-22's deletion, enforced by a CI
    step.
14. **Two engines between E2-18 and E2-23 (E2-12, E2-18).** Decided: option
    (a), a printers-only build of `mb-printer-wasm` behind a default
    `studio` feature, which mb-studio ships from E2-18 on; no deploy freeze.
15. **First registry publish of the printer SDK (E2-04, E2-24).** Decided:
    not in E2. The `v0.2.0` tag makes a GitHub release only, with the
    registry steps gated off by the unset `PUBLISH_TO_REGISTRIES` variable;
    the owner publishes later.
