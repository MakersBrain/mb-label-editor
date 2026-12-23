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
for. Stories are in English (D7). Three stories write text that users can see:
the build information in the footer (E2-18), the fixed message of each engine
error (E2-36, E2-37) and one CLI error (E2-19). Each gives its English copy.

Every claim about the code was checked on 2026-12-23 against mb-studio at
`83cafb6` (`origin/main`), mb-printer-sdk at `1ede124` (`origin/main`; the
editor pins `4b82961`, seven CI-only commits older), mb-printer-cli at
`origin/main` `6adcfce` (its local, unpushed `45e9cd9` is cited only), the root
`makersbrain` repository at `423ac1c`, and GitHub on the same day. Four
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
- **The CLI does not build against today's SDK.** `mb-printer-cli`
  `origin/main` pins `9c163ca` (`.github/sdk-ref`), 214 commits behind SDK
  `main`, and a scratch build against `1ede124` fails with 46 errors, all on
  the printer side (the `Transport` trait became async). The owner's eight
  local commits (HEAD `45e9cd9`) fix that. Landing them is the owner's
  precondition story E2-01; no agent pushes them.
- **Org Actions policy:** GitHub-owned and verified creators, plus a listed
  set (`dtolnay/rust-toolchain`, `anchore/sbom-action/*` and others), SHA
  pinning required. `Swatinem/rust-cache` is not allowed; caches use
  `actions/cache/restore` and `actions/cache/save`, as mb-printer-sdk's
  `ci.yml:100-111` and `:142-152` do. mb-printer-sdk's required checks use
  aggregator jobs (`ci.yml:155-169`) and a macOS fallback (`:321-379`); the
  new repository builds no native code and needs Linux runners only.
- **History check:** mb-printer-sdk's CI rejects PDFs and research payloads
  anywhere in history (`scripts/check_research_boundary.py:14-23`, run by
  `ci.yml:114`). The copy in mb-studio-sdk needs adapting (question 6).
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
   `git blame -C -C` trace every moved line.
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
| browser | Playwright suite and visual baselines; from E2-33 one spec also in Firefox and WebKit |
| release | `npm run test:pwa-release`, a production build under a sub-path with the service worker |
| manual | an owner step, or a check on a device that CI does not have |

## Where each contract lives

| Contract | Home today | After E2 | Stories |
| --- | --- | --- | --- |
| v6 schema, fixtures, `mb-studio-render` (model, validation), `.mbs` package contract, converter | mb-printer-sdk | mb-studio-sdk, with history | E2-13 |
| v5 document code (`document`, `template`, `materialize`, `render`, `export`, `resources`, `sheet`, `laposte`, `pdf_import`) | `crates/mb-printer-core/src/` | `mb-studio-render`, `src/v5/`, features `v5` and `import-pdf` (question 2) | E2-11, E2-13 |
| Studio WebAssembly bindings, `@makersbrain/studio-sdk` | half of `crates/mb-printer-wasm` | `crates/mb-studio-wasm` in mb-studio-sdk | E2-12, E2-13 |
| Printer bindings, `@makersbrain/printer-sdk` | `crates/mb-printer-wasm` | the same crate, printers only, small | E2-22 |
| The page boundary: `MediaSpec`, head fitting, planning from pages | inside `render.rs` and the WASM glue | `mb_printer_core::page`, exports `plan` and `parseStatus` | E2-07 to E2-09 |
| Document to plan records | none | `fixtures/thermal-plan/` (end to end, goes to mb-studio-sdk) | E2-02 |
| Page to plan records | none | `fixtures/protocol/page-plans.json` (stays in mb-printer-sdk) | E2-02 |
| `Engine` and `PrinterClient` types | mb-studio `src/engine/engine.ts`, internal | the same file, exported from `/engine` | E2-25, E2-40 |
| The Rust side of the engine API | mb-printer-sdk `docs/engine-api.md` | `Engine` half in mb-studio-sdk, `PrinterClient` half in mb-printer-sdk | E2-12, E2-22 |
| Engine error codes and their fixtures | 22 exports throw text (`docs/engine-api.md:185-189`) | a fixture per module, run by both repositories | E2-36, E2-37 |
| SDK pins | `.github/sdk-ref` in mb-studio and the CLI | two named refs in each | E2-17, E2-20 |
| Root submodule | none | `mb-studio-sdk` in the root `.gitmodules` | E2-16 |

C1 is three parts: the names (done in E1-02), the repository (created
2026-12-23, empty) and the two pins (E2-17, E2-20). E2-13 fills the
repository and E2-16 adds it to the root.

## The print path across the split

This is the largest behaviour risk in E2, and it decides the order of the
SDK stories.

Today the editor prints with one call. `renderProtocolPlanWithOptions` and
its batch variant (`crates/mb-printer-wasm/src/lib.rs:748-809`, `:811-908`,
called by `printer-sdk-adapter.ts:247-269` and `:270-292`) parse the v5
document, render it for the printer and plan it in one go.
`render::render_for_printer_with_limits` (`render.rs:512-578`) renders the
page, dithers it at the end of the render (`render.rs:182-184`), then does
printer work on it: the Brother media match and `fit_mono_to_box` to the DK
printable strip (`:519-542`, `:579-623`), the rotation, the head placement
and the packing (`:544-576`). The glue then derives the protocol options
from the document: the TSPL label size (`lib.rs:765-777`), the Brother media
with a 62 x 29 mm inference for single labels (`:778-805`), the continuous
checks (`protocol_options`, `:910-965`; `validate_continuous_document`,
`:967-983`). The batch variant is Brother only, needs one roll width, dpi and
media mode (`:826-836`), caps a job at 255 labels (`:850`) and sets the
Brother media without the 62 x 29 inference (`:870-887`).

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
   step.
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
crate. E2-06 gives the printer side `PlanLimits`. `WireLimits` (`:6-18`) is
copied to both sides.

## Order

```text
Track A, SDK preparation      E2-02 -> E2-06 -> E2-07 -> E2-08 -> E2-09 -> E2-10 (mb-studio)
(mb-printer-sdk)              E2-09 + E2-03 -> E2-11 -> E2-12
                              E2-03, E2-04, E2-05 any time
Track B, extraction           E2-12 -> E2-13 -> E2-14, E2-15, E2-16
Track C, consumers            E2-01 (owner) -> E2-19
                              E2-13 + E2-14 -> E2-17 -> E2-18      (E2-18 also needs E2-16)
                              E2-01 + E2-14 + E2-16 -> E2-20 -> E2-21 (also needs E2-19)
                              E2-18 + E2-21 -> E2-22 -> E2-23 -> E2-24 (owner)
Track D, engine on today's    E2-25 -> E2-28 -> E2-29 -> E2-33
package (mb-studio)           E2-28 -> E2-30;  E2-28 -> E2-31 -> E2-32
                              E2-26, E2-27 any time
Track E, engine on the two    E2-18 + E2-29 -> E2-34 -> E2-35, E2-36, E2-38, E2-39
packages                      E2-35 + E2-36 + E2-38 + E2-39 -> E2-40 -> E2-41
                              E2-23 -> E2-37;  E2-34 + E2-35 -> E2-42
```

- **Can start immediately:** E2-01 (owner), E2-02, E2-03, E2-04, E2-05,
  E2-25, E2-26 and E2-27. Nothing waits on the product owner except the
  stories that read an answer: E2-11 (question 2), E2-14 (question 6),
  E2-15 (questions 1 and 3), E2-17 and E2-20 (question 4), E2-04 (questions
  7 and 8), E2-18 (question 10), E2-27 (question 11), E2-36 and E2-37
  (question 9), E2-40 (question 12). Each has a recommended answer, so work
  can start on it.
- **Five agents.** One way to keep five busy: agent 1 takes the golden chain
  E2-02, E2-06, E2-07, E2-08, E2-09 and then E2-11 and E2-12; agent 2 takes
  E2-03, E2-04, then E2-19 once E2-01 lands, then E2-10; agent 3 takes E2-05,
  E2-27 and E2-26; agents 4 and 5 take track D (E2-25, then E2-28 and the
  stories after it). After E2-12, agent 1 does track B, agents 2 and 3 track
  C, and agents 4 and 5 track E.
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
  code from `mb-printer-core`.
- Stories in one repository that touch the same file merge in story order:
  E2-03 and E2-02 both touch `crates/mb-printer-wasm` tests; E2-09 and E2-11
  both touch `crates/mb-printer-wasm/src/lib.rs`, which is why E2-11 waits
  for E2-09.

## Stories

### E2-01 Land the CLI's local work and pin it to SDK main (owner)

As the CLI owner, I want the CLI's eight local commits on `main` and its pin
on today's SDK `main`, so that every later CLI story starts from a CLI that
builds against the SDK it is about to split.

- **Repository:** mb-printer-cli.
- **Serves:** labels unchanged.
- **Tasks:**
  1. The owner reviews, pushes and merges the eight local commits above
     `origin/main` `6adcfce` (HEAD `45e9cd9`: async transports, Phomemo
     identification, saved-printer SNMP commands, continuous-roll batches,
     v5 document support, the Studio dev origin in CORS). No agent pushes
     them.
  2. Run `scripts/pin_sdk.sh` to pin `.github/sdk-ref` to mb-printer-sdk
     `main`: `1ede124` today, and in any case a commit before E2-03 lands
     (see E2-19). `45e9cd9` still pins `64304c3`.
- **Acceptance criteria:**
  - Manual step, done by the owner: the commits reach `origin/main` through
    a PR the owner merges.
  - `.github/sdk-ref` names a commit on mb-printer-sdk `main`, not older
    than `1ede124`, and `scripts/check_sdk_pin.sh` passes.
  - The CLI's CI is green (`cargo test --all-targets` and the feature
    checks of `ci.yml`).
- **Test level:** unit.
- **Size:** S (owner).
- **Depends on:** nothing. Every other CLI story depends on it.
- **English copy:** none.

### E2-02 Record what the editor prints today, as plan bytes

As the SDK developer, I want golden records from a document through the
printer raster to the protocol plan bytes, taken before any code moves, so
that every later story proves that labels print the same dots and commands.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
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
     die-cut and on continuous media.
  3. Write `fixtures/thermal-plan/records.json`: for each case its inputs by
     name, then either the head raster's `width_bytes`, `height` and SHA-256
     with the plan JSON's length and SHA-256, or the error text.
     `UPDATE_THERMAL_PLANS=1` rewrites it, as `UPDATE_THERMAL_RECORDS=1`
     does for `tools/convert-v5/tests/thermal_records.rs`.
  4. For 8 cases, one for each protocol and the Brother continuous roll,
     also store the page raster (the dithered `MonoRaster` before fitting,
     packed MSB first, as base64), the media, the options, the head raster
     hash and the plan hash in `fixtures/protocol/page-plans.json` and its
     crate mirror, so the printer side can check page to plan after the
     split without the renderer.
  5. In `wasm-node-equivalence.cjs`, check that the WASM build gives the
     same plan hashes for 10 of the cases.
- **Acceptance criteria:**
  - At least 250 records. Every protocol, every continuous cut mode and
    both batch kinds appear, and `image-crop-small` records today's error
    (MakersBrain/mb-printer-sdk#31).
  - Two runs write the same file. Changing one byte of a render or a plan
    fails the test and names the case.
  - `page-plans.json` is under 500 KB (the history check refuses files over
    1,000,000 bytes, `check_research_boundary.py:14`).
  - No file outside tests, fixtures and the CI mirror check changes.
- **Test level:** contract.
- **Size:** M.
- **Depends on:** nothing. Every story that moves or changes printing code
  depends on it.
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
    (`mb-printer-cli` `src/main.rs:1917-1925` at `6adcfce`), so the CLI may
    not pin this commit or a later one before E2-19 lands.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** nothing.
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
     publishes core, native and WASM only. Wait for the index after each
     crate, not only after core (`:125-128`).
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
- **Acceptance criteria:**
  - One `cargo package -p mb-printer-core -p mb-printer-executor -p mb-printer-native -p mb-printer-wasm --locked`
    with verification passes, which proves the order resolves.
  - Every `uses:` is pinned by SHA and matches the org allow-list.
  - No tag is pushed: the workflow first runs in E2-24.
  - Manual step for the owner only if question 7 is answered by changing
    the org allow-list.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** nothing.
- **English copy:** none.

### E2-05 Build the WebAssembly packages small

As the SDK developer, I want the release build that spike S3 measured, so
that both packages are smaller and compile faster before they are split and
copied.

- **Repository:** mb-printer-sdk; mb-studio follows with a pin.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add a `[profile.wasm-release]` to the workspace `Cargo.toml`, which has
     no profile today: it inherits `release`, with `lto = true`,
     `codegen-units = 1` and `opt-level = "s"`. A custom profile keeps the
     native release builds as they are.
  2. `scripts/build_wasm_packages.sh` builds the cdylib alone
     (`cargo rustc -p mb-printer-wasm --lib --crate-type cdylib --profile wasm-release`),
     because the crate is a `cdylib` and an `rlib` (`Cargo.toml:21`) and
     cargo passes no `-C lto` to that pair (S3), then runs `wasm-opt -Oz`
     on the wasm-bindgen output.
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
    goldens and the E2-02 records are unchanged.
  - mb-studio pins the commit: the browser suite, the visual baselines and
    the budgets of `tests/browser/perf.spec.ts:10-18` pass (S3 measured the
    first render call 8 % slower).
- **Test level:** unit, browser.
- **Size:** M.
- **Depends on:** nothing.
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
  2. `protocol::plan_with_limits` and `plan_batch_with_limits` take
     `&PlanLimits`. `ProcessingLimits` keeps the document fields and gains
     `plan_limits()`, so callers keep their values. The WASM's
     `processing_limits()` (`lib.rs:207-212`) becomes one function per
     side, and the printer one keeps the 32 MiB plan cap it computes
     (`max_output_bytes / 4`).
  3. `WireLimits` stays as it is.
- **Acceptance criteria:**
  - Every default keeps its value (`limits.rs:39-58`), and a test in
    `tests/limits.rs` checks `ProcessingLimits::default().plan_limits()`.
  - No printer module names `ProcessingLimits`.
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
     `MediaSpec { width_um, height_um, continuous }` and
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
the media and the job options, so that a printer client can plan without a
document and the editor can print through two modules.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `page::plan_pages(printer, pages: &[PackedMonoRaster], media: &MediaSpec, options: &JobOptions, limits: &PlanLimits) -> Result<Plan, PageError>`.
     It unpacks each page, calls `fit_to_head`, and plans as today's glue
     does from a document (see "The print path across the split"): the
     options and their capability checks (`lib.rs:910-965`), the continuous
     length check per page (`:967-983`), the TSPL label size (`:765-777`),
     the Brother media with the 62 x 29 mm inference (`:778-805`), and with
     `batch: true` the Brother native batch (`:826-905`), including its
     255-label cap and its media without the inference.
  2. `JobOptions` reads today's options JSON plus `batch`, and refuses
     unknown fields as today.
  3. Each page carries the document's media height in micrometres
     (`length_um`) until E3, because the continuous length check reads the
     document's height (`lib.rs:979`), which page rows cannot reproduce to
     the micrometre.
  4. `render_protocol_plan*` in `mb-printer-wasm` become: parse, render,
     pack, `plan_pages`.
- **Acceptance criteria:**
  - The E2-02 records are byte-equal through the wrappers.
  - Every record of `page-plans.json` is reproduced from its page alone.
  - A test pins that a batch of one document still plans as today's batch
    path, which differs from the single path.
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
     `{ kind: 'mono', width, height, dpi, pixels: Uint8Array, lengthUm }`:
     the page the thermal print renders today, dithered with the document's
     setting (`options_for_document`, `render.rs:70-91`) and packed MSB
     first. It is Studio side and v5 only; E3 replaces it with
     `renderPage`.
  2. `plan(model, pages, mediaJson, optionsJson)` returns today's plan JSON
     (`bounded_json`), so the editor parses it as it does now. E2-37 turns
     the writes into `Uint8Array`s, as `docs/engine-api.md:104-106` asks.
  3. `parseStatus(model, frames)` composes `brother_parse_status` or
     `phomemo_parse_status` with `match_media`, as the adapter does today
     (`printer-sdk-adapter.ts:305-323`). The two old exports stay until
     E2-22.
  4. Add the three to `docs/engine-api.md`, so `tests/engine_api.rs`
     passes.
- **Acceptance criteria:**
  - In Node, `plan(model, [renderMonoPage(doc)], media, options)` equals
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
     (`:270-292`) render each document with `renderMonoPage`, take the
     media from `toThermalDocument(document).media` (width, height,
     continuous), and call `plan`, with `batch: true` for `planBatch`.
     `PrinterSdkWasm` (`:43-65`) trades `renderProtocolPlanWithOptions` and
     `renderProtocolBatchPlanWithOptions` for `renderMonoPage` and `plan`.
     The composition stays in the adapter for now; E2-34 splits it when
     the render runs in the worker and the plan on the page.
  3. Update `packages/studio-editor/tests/printer-sdk-wasm-types.ts`.
  4. Add a Vitest test on the Node build: for every E2-02 case the editor
     can produce (the corpus files with the editor's options, single and
     batch), the old call and the new path give identical plan JSON.
- **Acceptance criteria:**
  - Identical plan bytes for every case.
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
     `schema/mb-label-*`.
  2. Second commit, the fixes: copy `raster.rs` to `src/v5/raster.rs` and
     give `src/v5/limits.rs` the document fields of `ProcessingLimits` and a
     copy of `WireLimits`; rewrite `crate::` to `crate::v5::`; add the
     features `v5` (png, qrcode, barcoders, font8x8, fontdue, rustybuzz,
     wuff, image, resvg, base64, tracing, at today's versions) and
     `import-pdf` (`v5` plus hayro and `pdf_import`), keeping
     `default = ["model"]`; delete `render_for_printer*` (E2-07), whose
     composition moves into `mb-printer-wasm`'s glue; split `tests/core.rs`
     and `tests/render.rs` by test function (Appendix B lists them), with
     the two head raster tests (`render.rs:264`, `:274`) as end-to-end
     tests in `mb-studio-render` on the core path dev-dependency.
  3. `mb-printer-wasm` takes its document code from `mb-studio-render` with
     both features until E2-22; `tools/convert-v5` switches its
     `mb-printer-core` dependency (`Cargo.toml:37`) to `mb-studio-render`'s
     `v5` feature.
  4. Follow the moves in CI and scripts: the mirror checks
     (`ci.yml:135-138`), `scripts/generate_schema_projection.py` (its output
     paths), the `cargo package` and archive steps (`:123-134`; every test
     that needs core stays excluded from the `mb-studio-render` archive, as
     `Cargo.toml:16-19` says), the dependency inventory, and the
     description and keywords of `mb-printer-core` (`lib.rs:2`,
     `Cargo.toml`).
- **Acceptance criteria:**
  - `cargo test --workspace --all-features --locked` runs the same test
    names as before, none lost; the E2-02 records, the WASM goldens and the
    v5 corpus thermal records are unchanged.
  - `git log --follow` on each moved file reaches its first commit in
    `mb-printer-core`.
  - `mb-printer-core`'s normal dependencies are exactly serde, serde_json,
    thiserror, sha2, uuid and lzokay-native; `cargo tree -p mb-printer-core`
    names no hayro, resvg, image, fontdue, rustybuzz or png.
  - `mb-studio-render` builds natively and for wasm32 with no default
    features, with `model`, with `v5` and with `import-pdf`, and clippy
    passes on each for wasm32.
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
  2. `mb-printer-wasm` is unchanged and keeps every export until E2-22, so
     consumers can keep following it.
  3. Give the new crate its own `tests/engine_api.rs` over the `Engine`
     table of `docs/engine-api.md`, its Studio half of
     `wasm-node-equivalence.cjs` and `browser-equivalence.html`, and the
     end-to-end test that moves E2-02's document records to
     `crates/mb-studio-render/tests/thermal_plan.rs` (render in
     `mb-studio-render`, then `page::plan_pages` through the core path
     dev-dependency), plus a test that the two copies of `raster.rs` dither
     the render goldens to the same bits.
  4. Generalise `build_wasm_packages.sh`, `stamp_wasm_bindings.py`,
     `test_wasm_node.sh` and `test_wasm_browser.sh` to take the crate, with
     E2-05's profile for both; `.gitignore`; CI's `npm-wasm-runtime` builds
     and tests both packages; `release.yml` still publishes only the
     printer package.
- **Acceptance criteria:**
  - The Studio package passes its Node and Chromium equivalence tests and
    `npm pack --dry-run`.
  - The E2-02 document records pass from `mb-studio-render`.
  - `cargo tree -p mb-studio-wasm` holds no `mb-printer-*` crate.
  - mb-studio can pin this commit with no change.
- **Test level:** unit, contract, package.
- **Size:** L.
- **Depends on:** E2-09, E2-11.
- **English copy:** none.

### E2-13 Extract mb-studio-sdk with its history

As the SDK developer, I want `mb-studio-sdk` filled from mb-printer-sdk with
`git filter-repo`, so that the Studio code keeps its history and blame and
builds on its own.

- **Repository:** mb-studio-sdk (new), from mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. On a fresh single-branch clone of mb-printer-sdk `main`, run
     `git filter-repo` with the path list of Appendix B, which includes the
     old paths so that history survives, and rewrite bare `#NN` references
     in commit messages to `MakersBrain/mb-printer-sdk#NN`. Filter `main`
     only, so the spike and Dependabot branches do not come along.
  2. Add commits on top: delete what the old paths bring to the tip (the
     printer copies of `crates/mb-printer-core/src/raster.rs`, `limits.rs`,
     `tests/core.rs` and `crates/mb-printer-wasm/`); a workspace
     `Cargo.toml` (`repository` and `homepage` pointing at mb-studio-sdk,
     members `crates/mb-studio-render`, `crates/mb-studio-wasm`,
     `tools/convert-v5`, excluding `tools/generate-types`); `Cargo.lock`
     derived from mb-printer-sdk's with `cargo update --workspace`, so no
     kept package changes version; `rust-toolchain.toml`, `.gitattributes`
     (`*.mbs binary`), `.gitignore`, LICENSE, NOTICE.md (the DejaVu Sans
     subset), README; the core dev-dependency as a git revision of
     mb-printer-sdk `main` (question 5).
  3. Run the history check of `scripts/check_research_boundary.py` on the
     result (as adapted in E2-14).
- **Acceptance criteria:**
  - Manual step, approved by the owner: the first push of `main` to the
    empty `MakersBrain/mb-studio-sdk`.
  - In the dev shell: `cargo test --workspace --all-features --locked`, the
    Studio package's `npm run build` and Node equivalence, the WASM
    goldens, the v5 corpus records and the E2-02 document records pass.
  - `git log --follow crates/mb-studio-render/src/v5/render.rs` reaches the
    commit that created `crates/mb-printer-core/src/render.rs`;
    `git log -- crates/mb-printer-core/src/protocol.rs` is empty.
  - No commit message holds a bare `#NN`; every kept package in
    `Cargo.lock` has the version it has in mb-printer-sdk.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E2-12.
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
  2. Adapt `scripts/check_research_boundary.py`: no protocol metadata check
     (it reads `fixtures/protocol/*`, lines 91-127), and `.pdf` allowed in
     fixture folders only (question 6). Keep the 1,000,000-byte limit and
     the history scan.
  3. Add a boundary check: a script over `cargo metadata` fails if any crate
     has a normal or build dependency on an `mb-printer-*` crate; a
     dev-dependency is allowed (plan 3.2).
- **Acceptance criteria:**
  - CI passes on a pull request and on `main`; the two required check names
    are `rust-and-packages` and `npm-wasm-runtime`.
  - The boundary check fails on a test branch that adds a normal dependency
    on `mb-printer-core`.
  - Manual step, approved by the owner: branch protection on `main` with
    those two required checks, strict, linear history, conversation
    resolution, no force pushes or deletions, as on mb-printer-sdk; and
    Dependabot security updates, secret scanning and push protection.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E2-13, answer to question 6.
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
    `mb-studio-sdk` (E2-18, E2-20).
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
     `tools/convert-v5-corpus/build.ts:84-85`, `tests/fourth-pass.test.ts:5-6`,
     `tests/template.test.ts:3` and `tests/browser/sdk-wasm.spec.ts:11`.
     `MB_PRINTER_SDK_DIR` becomes `MB_STUDIO_SDK_DIR`, because all three
     readers of it read Studio content.
  4. Regenerate `src/model/generated.ts`; only its banner changes.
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

### E2-18 Build and load both WebAssembly packages in mb-studio

As the Studio developer, I want the editor built with the Studio package and
the printer package, each at its pin, so that the editor no longer needs the
document code from mb-printer-sdk.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:**
  1. `apps/pwa/package.json` (`:15`) adds
     `"@makersbrain/studio-sdk": "file:../../../mb-studio-sdk/crates/mb-studio-wasm"`;
     the lock file follows.
  2. CI builds both packages and caches each by its own pin (today one
     `sdk-wasm-v1` key, `ci.yml:109-116`, `:188-195`), with both package
     locks in `setup-node`'s cache paths; `deploy-pages.yml`, `release.yml`
     and `service-release.yml` build both; the `Dockerfile` (`:4`, `:31-43`)
     copies `mb-studio-sdk`, builds it and takes
     `MB_STUDIO_SDK_GIT_COMMIT`; `scripts/build-public-editor.sh:32-42`
     archives it; `apps/pwa/vite.config.ts:77` allows it.
  3. ESLint's package ban (`eslint.config.js`), `scripts/check-layers.test.mjs`
     and `scripts/test-package.mjs:74-85` refuse `@makersbrain/studio-sdk`
     in the editor package as they refuse the printer package (E0-16).
  4. `PrinterSdkWasm` splits into `StudioSdkWasm` (the 11 Studio functions
     the editor calls, `buildInfo` and `renderMonoPage`) and
     `PrinterSdkWasm` (the 7 printer functions, `buildInfo` and `plan`);
     `createPrinterSdk` takes both modules; `loadPrinterSdk()` keeps its
     signature and loads both. One type test per package replaces
     `packages/studio-editor/tests/printer-sdk-wasm-types.ts`. The Node imports of
     `text-runs.test.ts`, `batch-pdf.test.ts`, `google-sheets.spec.ts`,
     `sdk-wasm.spec.ts`, `tests/fixtures/wasm-smoke.cjs` and
     `tools/pptx-to-label/sdk-check.cjs` move to the Studio package;
     `print.test.ts` keeps the printer package.
  5. The footer shows both builds (`App.svelte:779-781`, question 10).
     README, DEPLOYMENT and both THIRD_PARTY_NOTICES name both SDKs.
- **Acceptance criteria:**
  - `npm run test:package` still finds no SDK import in the editor package.
  - The browser suite and the visual baselines pass; the E2-10 plan test
    passes with the two packages.
  - `tests/browser/perf.spec.ts:55` and `visual.spec.ts:19` still find
    `sdk-` and a digit in the footer.
- **Test level:** unit, package, browser.
- **Size:** L.
- **Depends on:** E2-17, E2-16, E2-12, answer to question 10.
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
  (`src/main.rs:1917-1925` at `origin/main`, `:2099` at `45e9cd9`); change
  `tests/commands.rs:128-146`, which validates a v3 file, to expect the
  error; add a CHANGELOG entry under "Unreleased"; mention v3 in
  `docs/migration.md` if it names v3 input.
- **Acceptance criteria:**
  - `mb-printer document validate` on the test's v3 file exits non-zero with
    the message below; v4 and v5 files behave as before.
  - The CHANGELOG says that version 3 label documents are no longer read.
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
     `src/main.rs`, `src/api.rs`, `src/api/jobs.rs` and `tests/commands.rs`.
  3. Replace `render::render_for_printer` (`src/raster.rs:47-63`,
     `src/api/jobs.rs:194-210`) with a `src/job.rs`: render with
     `mb-studio-render`, pack the page, then `mb_printer_core::page::fit_to_head`
     (E2-07). `ProcessingLimits` comes from the Studio side and `PlanLimits`
     from core.
  4. `scripts/check_release_version.sh:42-47` applies its rule to the
     printer crates only.
  5. Pin both SDKs past E2-11 and E2-13.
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
  2. Cut `mb-printer-wasm` to the 13 printer exports of Appendix A: drop the
     Studio exports and the three render-and-plan calls, its dependency on
     `mb-studio-render`, the `./schema*` exports and the label schemas that
     `build_wasm_packages.sh:23-24` copies; describe the package as the
     thermal-printer protocol SDK.
  3. Split what is mixed: the printer halves of `tests/equivalence.rs`,
     `wasm-node-equivalence.cjs` and `browser-equivalence.html` stay; the
     `PrinterClient` half of `docs/engine-api.md` becomes
     `docs/printer-client-api.md`, which `tests/engine_api.rs` reads.
  4. Prune `Cargo.lock` (no kept package changes version), regenerate
     `THIRD_PARTY_LICENSES.md`, drop the Studio steps from `ci.yml`
     (`:49-61`, `:113`, `:119-122`, `:132-134`, `:137-138`, and the Studio
     parts of `:135-136`), and add the boundary check of E2-14 the other way:
     no crate may depend on an `mb-studio-*` crate.
  5. Version 0.2.0 in the workspace, the npm package and `VERSION`
     (question 1), with a CHANGELOG entry that lists what moved; README and
     `VERSIONING.md` describe the printer SDK only.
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
     puts both refs in the CLI cache keys (`:205`, `:235`).
  2. mb-printer-cli: pin the printer SDK past E2-22. The path dependencies
     on `mb-printer-core` and `mb-printer-native` say `version = "0.1.0"`
     (`Cargo.toml:38-39`), which 0.2.0 crates do not satisfy: they follow
     the SDK's version, and `check_release_version.sh` checks them against
     the printer SDK's `VERSION` instead of the CLI's version.
- **Acceptance criteria:**
  - Both CIs are green; the browser suite's print specs pass against the
    new CLI.
  - Manual step, done by the owner: the root gitlinks of mb-studio,
    mb-printer-cli, mb-printer-sdk and mb-studio-sdk move to the commits of
    this story, and the root stack builds.
- **Test level:** unit, browser.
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
- **Acceptance criteria:**
  - Manual step, done by the owner: pushing the tags. A printer tag
    publishes to crates.io and npm with the repository secrets
    `CARGO_REGISTRY_TOKEN` and `NPM_TOKEN`; the Studio tag publishes nowhere
    unless question 3 says so.
  - Each GitHub release holds the archives, `SHA256SUMS`, the SPDX SBOM and
    provenance.
- **Test level:** manual.
- **Size:** S (owner).
- **Depends on:** E2-15, E2-22, E2-23.
- **English copy:** none.

### E2-25 Build the engine message host

As the Studio developer, I want a page client and a worker dispatcher that
speak the engine's message envelope, so that any table of methods can run in
a worker with cancellation, progress and typed errors.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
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
    back compressed, about 3.2 MB instead of 9.6 MB for today's module (S3:
    3,221,302 bytes with gzip -9).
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
     before the call is posted.
  3. Vite builds workers as ES modules (`worker: { format: 'es' }`), so the
     worker can load the PDF module later (E2-38).
- **Acceptance criteria:**
  - Every browser test passes unchanged, including the 14 calls of
    `loadPrinterSdk()` in `tests/browser/editor.spec.ts` and
    `google-sheets.spec.ts`; the visual baselines and the perf spec pass.
  - A browser test finds no `renderPng`, `measureDocument`,
    `materializeRecord` or `renderMonoPage` call on the main thread.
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
  - At 4x CPU throttling, the longest main-thread stall from start to
    `ready` is at most 16 ms, measured with S3's `MessageChannel` ticker
    (S3: 85 to 171 ms when the page compiles).
  - With the module withheld in Chromium, the fallback passes the same
    subset of the suite.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E2-28.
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

As the Studio developer, I want artwork sent to the worker once and documents
posted without it, so that a call carries the document's structure, not
every image again.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** the proxy keeps the set of hashes the worker holds; it puts a
  new resource once (from `Resource.sha256` and its data) and posts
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
  hook that terminates it), pending calls reject with `engine.crashed`; the
  next call starts a new worker, and resources come back on demand through
  E2-31's retry. Add the code to `engine.ts`; `docs/engine-api.md` gains it
  in E2-36.
- **Acceptance criteria:**
  - A browser test kills the worker during a render: the editor shows its
    existing error once, and the next preview renders.
- **Test level:** browser.
- **Size:** S.
- **Depends on:** E2-28, E2-31.
- **English copy:** none.

### E2-33 Prove the worker host in Firefox and WebKit

As the Studio developer, I want the worker host tested in every X1 browser,
so that Safari, iPadOS and Firefox keep editing, export and system print.

- **Repository:** mb-studio.
- **Serves:** labels unchanged.
- **Tasks:** Playwright projects `firefox` and `webkit` for one spec,
  `tests/browser/engine-worker.spec.ts`; CI installs both browsers (it
  installs Chromium only, `ci.yml:248`); record for each browser whether
  `ready` carries the module; write the manual steps for Safari on iOS and
  iPadOS, which Playwright's WebKit only approximates. Add one test that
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
- **Depends on:** E2-29.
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
  module as the inline host, with an empty resource store in E2; the print
  composition of E2-10 splits: `renderMonoPage` in the worker, `plan` on the
  page, the mono pages transferred. The status line keeps "Loading printer
  SDK…".
- **Acceptance criteria:**
  - The page never compiles the Studio module; at 4x CPU throttling the
    printer module's compile on the page stalls it at most 16 ms (S3: 14.5
    ms compile, ready in 30.2 ms).
  - The E2-10 plan test and the browser print specs pass; the inline store
    holds no resource.
- **Test level:** browser.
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
     `resource.missing` with the field. v5 rendering keeps its 8 MiB limit
     per resource (`limits.rs:44`) until E4.
  2. mb-studio: the worker puts each resource into the module once and
     drops E2-31's store.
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
  E2-36; mb-studio's adapter reads the bytes.
- **Acceptance criteria:**
  - The plan bytes the editor executes are identical to E2-10's.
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
  - With the module cached, at 4x CPU throttling, the inline host is ready
    within 300 ms of start and no stall through the first call exceeds
    16 ms (S3's criteria for X2).
- **Test level:** unit, browser.
- **Size:** S.
- **Depends on:** E2-34, E2-26.
- **English copy:** none.

### E2-40 Implement the document-free v6 methods

As the Studio developer, I want the `Engine` methods that take no document
built to their contract and exported, so that E3 starts from a working engine
for v6.

- **Repository:** mb-studio-sdk and mb-studio (one PR each).
- **Serves:** labels unchanged.
- **Tasks:** `buildInfo`, `putResource`, `validate` (v6, over
  `mb_studio_render::model::validate` with both containers, E1-05),
  `planSheet`, `importPdf`, `importLaPoste` and `evaluate`, as `engine.ts`
  types them; export `engine.ts` from `/engine` and remove it from the
  internal list of `tests/layer-entry-points.test.ts`. No call site uses
  them before E3 (question 12).
- **Acceptance criteria:**
  - `validate` accepts every valid v6 fixture and rejects every invalid one
    with its expected code.
  - Every method rejects only with an `EngineError`.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E2-35, E2-36, E2-38, E2-39, answer to question 12.
- **English copy:** none.

### E2-41 Measure what `measureText` costs before E4

As the Studio developer, I want the cost of sending a whole document on each
keystroke measured, so that E4 builds `measureText` with the right signature
(plan 3.3, "Open for E2 and E4").

- **Repository:** mb-studio.
- **Serves:** workflow A.
- **Tasks:** build a 200-page v6 document from mb-studio-sdk's `fixtures/v6/valid/leaflet-a5.json`; at 4x CPU
  throttling, time `JSON.stringify` on the page and its parse in the inline
  instance (E2-40's `validate` as the upper bound) for 200 calls; write a
  short decision record in `docs/spikes/`.
- **Acceptance criteria:**
  - The record gives the median and p95 per call. If p95 exceeds 8 ms, half
    the 16 ms keystroke budget, it proposes narrowing `measureText` to the
    story, the frame and their styles, with the change to `engine.ts` and
    `docs/engine-api.md`.
- **Test level:** browser.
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
  - Store: memory grows by at most 1.2 times the bytes held; the record
    decides the eviction rule (a list of hashes to keep, from the open
    documents, or a size cap) and the contract change in `engine.ts` and
    `docs/engine-api.md`.
- **Test level:** browser.
- **Size:** M.
- **Depends on:** E2-34, E2-35.
- **English copy:** none.

## Summary

| Story | Title | Repository | Size | Depends on |
| --- | --- | --- | --- | --- |
| E2-01 | Land the CLI's local work and pin it (owner) | mb-printer-cli | S | none |
| E2-02 | Record what the editor prints, as plan bytes | mb-printer-sdk | M | none |
| E2-03 | Leave the v3 import out of the SDK | mb-printer-sdk | S | none |
| E2-04 | Fix the release workflow before it is copied | mb-printer-sdk | S | none |
| E2-05 | Build the WebAssembly packages small | mb-printer-sdk, mb-studio | M | none |
| E2-06 | Split the processing limits | mb-printer-sdk | S | E2-02 |
| E2-07 | Move the head fitting into mb-printer-core | mb-printer-sdk | M | E2-06 |
| E2-08 | Plan from pages in mb-printer-core | mb-printer-sdk | M | E2-07 |
| E2-09 | Export the page render and the page plan | mb-printer-sdk | M | E2-08 |
| E2-10 | Print through the page and the plan | mb-studio | M | E2-09 |
| E2-11 | Move the v5 document code into mb-studio-render | mb-printer-sdk | L | E2-03, E2-09 |
| E2-12 | Add the Studio WebAssembly crate and package | mb-printer-sdk | L | E2-09, E2-11 |
| E2-13 | Extract mb-studio-sdk with its history | mb-studio-sdk | M | E2-12 |
| E2-14 | Set up CI for mb-studio-sdk | mb-studio-sdk | M | E2-13 |
| E2-15 | Version and release mb-studio-sdk | mb-studio-sdk | M | E2-13, E2-04 |
| E2-16 | Add mb-studio-sdk to the root repository | root | S | E2-13 |
| E2-17 | Give mb-studio a pin on each SDK | mb-studio | M | E2-13, E2-14 |
| E2-18 | Build and load both packages in mb-studio | mb-studio | L | E2-17, E2-16, E2-12 |
| E2-19 | Drop the v3 fallback from the CLI | mb-printer-cli | S | E2-01 |
| E2-20 | Give the CLI a pin on each SDK | mb-printer-cli | M | E2-01, E2-14, E2-16 |
| E2-21 | Move the CLI's document code to mb-studio-render | mb-printer-cli | M | E2-19, E2-20, E2-11, E2-13 |
| E2-22 | Remove the Studio code from mb-printer-sdk | mb-printer-sdk | L | E2-13, E2-18, E2-21 |
| E2-23 | Follow the printer SDK without the Studio code | mb-studio, mb-printer-cli | M | E2-22 |
| E2-24 | First release of each SDK (owner) | both SDKs | S | E2-15, E2-22, E2-23 |
| E2-25 | Build the engine message host | mb-studio | M | none |
| E2-26 | Move `EvaluationContext` out of the evaluator | mb-studio | S | none |
| E2-27 | Precache the engine and keep it across releases | mb-studio | M | none |
| E2-28 | Run today's adapter in a worker | mb-studio | L | E2-25 |
| E2-29 | Compile the module once, in the worker | mb-studio | M | E2-28 |
| E2-30 | Cancel stale calls and report progress | mb-studio | M | E2-28 |
| E2-31 | Send each resource to the worker once | mb-studio | M | E2-28 |
| E2-32 | Recover from a worker crash | mb-studio | S | E2-28, E2-31 |
| E2-33 | Prove the worker host in Firefox and WebKit | mb-studio | M | E2-29 |
| E2-34 | Run the two modules in their hosts | mb-studio | M | E2-18, E2-29 |
| E2-35 | Keep resources in the Studio module's store | mb-studio-sdk, mb-studio | L | E2-14, E2-31, E2-34 |
| E2-36 | Typed errors from the Studio module | mb-studio-sdk, mb-studio | L | E2-14, E2-34 |
| E2-37 | Typed errors and byte results from the printer module | mb-printer-sdk, mb-studio | M | E2-23 |
| E2-38 | Load PDF import as a worker-only module | mb-studio-sdk, mb-studio | M | E2-34 |
| E2-39 | Evaluate templates in the inline host | mb-studio-sdk, mb-studio | S | E2-34, E2-26 |
| E2-40 | Implement the document-free v6 methods | mb-studio-sdk, mb-studio | M | E2-35, E2-36, E2-38, E2-39 |
| E2-41 | Measure what `measureText` costs | mb-studio | S | E2-39, E2-40 |
| E2-42 | Measure page-side planning and store memory | mb-studio | M | E2-34, E2-35 |

| Size | Stories | Count |
| --- | --- | --- |
| S | E2-01, E2-03, E2-04, E2-06, E2-16, E2-19, E2-24, E2-26, E2-32, E2-39, E2-41 | 11 |
| M | E2-02, E2-05, E2-07, E2-08, E2-09, E2-10, E2-13, E2-14, E2-15, E2-17, E2-20, E2-21, E2-23, E2-25, E2-27, E2-29, E2-30, E2-31, E2-33, E2-34, E2-37, E2-38, E2-40, E2-42 | 24 |
| L | E2-11, E2-12, E2-18, E2-22, E2-28, E2-35, E2-36 | 7 |

That is 42 stories, about 49 to 80 developer days, counted as in E0 and E1
(S as one day, M as one to two, L as two to three); two of them (E2-01,
E2-24) are the owner's. Eight stories change two repositories and need two
linked issues and two PRs (E2-05, E2-23, E2-35 to E2-40). The longest chain
is E2-02, E2-06, E2-07, E2-08, E2-09, E2-11, E2-12, E2-13, E2-14, E2-17,
E2-18, E2-34, E2-35 and E2-40, about 18 to 31 days; with five agents the
other tracks fit beside it.

## Appendix A: the WebAssembly functions by side

`crates/mb-printer-wasm/src/wasm/bindings.rs` exports 31 functions
(`executePlan` at `:365`); 30 wrap a plain function of `src/lib.rs`. The
editor calls 21 of them, the members of `PrinterSdkWasm`
(`printer-sdk-adapter.ts:43-65`).

| Side after the split | Functions | Editor calls |
| --- | --- | --- |
| Studio (`mb-studio-wasm`, E2-12) | `validateDocument`, `evaluateTemplate`, `evaluateTemplateContext`, `materializeRecord`, `planZoneBatch`, `materializeZoneBatch`, `renderPacked`, `renderPng`, `measureDocument`, `renderPdf`, `renderBatchPdf`, `planSheet`, `buildSheetPdf`, `normalizePdf`, `extractLaPostePdf`, plus `buildInfo` and the new `renderMonoPage`: 17 | 11, plus `buildInfo` |
| Printer (`mb-printer-wasm`, E2-22) | `printerCapabilities`, `protocolPlan`, `mediaPresets`, `matchMedia`, `statusPlan`, `parsePhomemoStatus`, `parseBrotherStatus`, `decodeIpp`, `encodeIpp`, `executePlan`, plus `buildInfo` and the new `plan` and `parseStatus`: 13 | 7, plus `buildInfo` |
| Render and plan in one call, replaced by `renderMonoPage` then `plan` (E2-09, E2-10), deleted in E2-22 | `renderProtocolPlan`, `renderProtocolPlanWithOptions`, `renderProtocolBatchPlanWithOptions` | 2 |
| Dropped | `importV3` (E2-03, D6), `extractLaPoste` (E2-12, nobody calls it) | 0 |

`buildInfo` counts once among the 31 and exists in both modules. In E2-18
the editor's interface splits into 11 Studio functions plus `buildInfo` and
`renderMonoPage`, and 7 printer functions plus `buildInfo` and `plan`.

## Appendix B: the extraction

### B.1 Paths kept by `git filter-repo` (E2-13)

Paths after E2-11 and E2-12, then the old paths whose history the moved and
copied files continue:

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
scripts/generate_dependency_inventory.py  scripts/check_research_boundary.py  scripts/check_release_version.sh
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
crates/mb-printer-wasm/tests/equivalence.rs  crates/mb-printer-wasm/tests/engine_api.rs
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
git filter-repo --paths-from-file ../studio-paths.txt \
  --replace-message ../pr-refs.txt          # regex:(?<![\w/])#(\d+)==>MakersBrain/mb-printer-sdk#\1
python3 scripts/check_research_boundary.py  # the E2-14 version, history scan included
# then the commits of E2-13, task 2; the owner pushes main to the empty repository
```

`git blame -C -C -C` follows the lines of the copied files (`raster.rs`,
`limits.rs`, the bindings) to their mb-printer-sdk history.

### B.3 How `tests/core.rs` and `tests/render.rs` split (E2-11)

- `core.rs`, Studio: `template_is_deterministic_and_allowlisted` (`:40`),
  the numeric conditional test (`:49`), `strict_json_rejects_unknown_fields`
  (`:81`), the QR quiet zone test (`:325`). Printer: the tests at `:11`,
  `:19`, `:86`, `:120`, `:150`, `:208`, `:230`, `:252` and `:285`. The v3
  tests (`:63`, `:72`) went in E2-03.
- `render.rs`, Studio: `fixed_point_rounding` (`:20`), the deterministic
  render and export tests (`:62`, `:78`, `:89`) and the font, zone,
  measurement, rotation, barcode, inversion and WOFF tests (`:105-253`,
  `:304-396`). Printer: `mirror_padding_and_offsets_are_deterministic`
  (`:47`). Split in two: `dithers_rotation_fitting_and_packing_are_stable`
  (`:25`), dither and pack on the Studio side, rotate and fit on the
  printer side. End to end, on the core dev-dependency:
  `render_to_printer_raster_is_plan_ready` (`:264`) and the Brother
  continuous roll test (`:274`).

## Appendix C: what each consumer changes

| Consumer | Pins today | After E2 | Stories |
| --- | --- | --- | --- |
| mb-studio | `.github/sdk-ref` (`4b82961`); `apps/pwa` depends on `file:../../../mb-printer-sdk/crates/mb-printer-wasm`; the browser job builds the CLI at a fixed `6adcfce` with the CLI's own pin | `printer-sdk-ref` and `studio-sdk-ref`, both packages, the CLI at its two-pin commit | E2-10, E2-17, E2-18, E2-23 |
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
| P11 | The editor print path is one plan call (3.3 maps `renderProtocolPlanWithOptions` to `renderPage` then `plan`). | The batch call differs from the single one: Brother only, one roll width, dpi and mode, at most 255 labels, and no 62 x 29 mm inference (`lib.rs:826-887`), and the editor calls it with a single document too (`output/print/direct.ts:171`). `plan` needs a `batch` flag (E2-08, E2-09). |
| P12 | `PrinterPage` mono pages carry width, height, dpi and pixels (3.2 and `engine.ts:383`). | The continuous length check reads the document's height in micrometres (`lib.rs:979`), which rows at a dpi do not reproduce exactly. Until E3 a page also carries `lengthUm` (E2-08). |
| P13 | The render package is large because of fonts, hayro and resvg (3.2). | S3 measured hayro at 59 % of the render module after brotli and the printers at 0.16 MB; the plan text still has the old sentence. E2-38 splits hayro off. |
| P14 | Each repository has its own versions (3.2). | `VERSIONING.md` puts the printer crates and the npm package in one lockstep version, and the CLI's release gate requires its printer path dependencies to carry the CLI's own version (`scripts/check_release_version.sh:42-47`), which a 0.2.0 printer SDK breaks. E2-23 changes that rule. |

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

Each question has a recommended answer. The stories that read an answer can
start from the recommendation.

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
3. **Does mb-studio-sdk publish to crates.io or npm (E2-15, E2-24)?**
   Recommended: not in E2. Its crates stay `publish = false`, and each
   release attaches the npm tarball and the crate archives to the GitHub
   release. Every consumer pins a commit, so no registry is needed until a
   third party wants the package; this also spares the owner new tokens and
   npm scope settings now.
4. **What are the pin files called (E2-17, E2-20)?** Recommended: rename
   `.github/sdk-ref` to `.github/printer-sdk-ref` and add
   `.github/studio-sdk-ref`, in mb-studio and in the CLI. Each file then
   names its repository (`mb-<name>`), and mb-studio's service release loop
   reads `printer-sdk`, `studio-sdk` and `ui` the same way.
5. **How does mb-studio-sdk pin `mb-printer-core` for its end-to-end tests
   (E2-13)?** Recommended: a git revision of mb-printer-sdk `main`
   (`git = "https://github.com/MakersBrain/mb-printer-sdk", rev = "<sha>"`)
   as a dev-dependency only. It works before any release and keeps the
   "pin on `main`" rule; a crates.io version would need E2-24 first.
6. **Does mb-studio-sdk's history check allow PDF files (E2-14)?**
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
   them. This is the only text users could see change in E2, and only when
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
12. **Does E2 build the document-free v6 engine methods (E2-40)?** Plan 8
    lists the packages, the store and the worker host for phase 2, not the
    v6 methods. Recommended: yes. E3 needs `putResource`, `evaluate` and v6
    `validate` on day one, they take no document, and building them in E2
    lets E3 start from a tested engine instead of a contract.
