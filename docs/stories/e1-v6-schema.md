<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E1 stories: v6 schema and contracts

Epic E1 is phase 1 of the [universal editor plan](../universal-editor-plan.md).
It agrees and lands the contracts that the later epics build on: the v6
document schema with Rust and TypeScript types generated from it, the `.mbs`
package, `OutputProfile` and `OutputBinding`, `FormatAdapter`, the `Engine`
API, and the one-time v5 to v6 converter. The editor keeps reading and writing
v5. E3 switches it to v6 and runs the converter. Nothing changes for users.

E1 is a technical epic. Each story is written for the developer who does the
work (Studio has one developer, plan 3.4), and names the maker workflow it
serves (decision D1): A to D, or "labels unchanged" when its purpose is that
today's labels survive the switch. The maker persona (decision D2) is the
user those workflows are for. Stories are in English (decision D7). No E1
story adds UI text.

Every claim about the code was checked on 2026-12-21 against mb-studio at
`9f75dc7` (E0 finished), mb-printer-sdk at `b7a5d36` (the commit
`.github/sdk-ref` pins; `origin/main` is the merge `fc43cf6` with the same
tree), mb-printer-cli at `45e9cd9` and mb-print-cloud at `17d874a`. Where the
plan or the draft schema disagreed with the code, the stories follow the code
and Appendix D records the difference.

## Shared acceptance criteria

These apply to every E1 story, in addition to its own criteria:

1. No behaviour change. The editor opens, saves and prints v5 as today, and
   the SDK's v4 and v5 fixtures, `fixtures/wasm/render-goldens.json` and the
   protocol fixtures are unchanged.
2. mb-printer-sdk CI passes as it runs today (`.github/workflows/ci.yml`:
   `cargo fmt --check`, `generate_schema_projection.py --check`,
   `cargo test --workspace --all-features --locked`, clippy with
   `-D warnings`, `cargo doc`, the wasm32 build, `cargo package`, the mirror
   `diff -qr` checks, the dependency inventory and `npm run test:schema`).
   mb-studio CI passes as in E0: `npm test`, `npm run check`, lint with the
   warning cap not raised (`--max-warnings 85`), `npm run test:package`, the
   browser suite and the visual baselines.
3. A story that changes both repositories has one issue in each, linked to
   each other (plan 10.7). The SDK change merges first. mb-studio then runs
   `npm run sdk:pin`, which refuses a commit that is not on the SDK's `main`
   (`scripts/pin-sdk.mjs:29-34`).
4. Every new crate or tool in mb-printer-sdk has `publish = false` until
   phase 2 moves it to `mb-studio-sdk`, so the lockstep release of
   `VERSIONING.md` and the publish order in `release.yml` stay as they are.
5. Every new dependency has its licence recorded: the SDK regenerates
   `THIRD_PARTY_LICENSES.md` with `scripts/generate_dependency_inventory.py`,
   and mb-studio passes `npm run check:licenses`.
6. The plan gets one dated handoff line. The user guide is not touched,
   because nothing changes for users; the handoff line says so.

## Sizes and test levels

| Size | Effort for one developer               |
| ---- | -------------------------------------- |
| S    | up to 1 day                            |
| M    | 1 to 2 days                            |
| L    | 2 to 3 days. Anything bigger is split. |

| Test level | Meaning                                                                                        |
| ---------- | ---------------------------------------------------------------------------------------------- |
| unit       | `cargo test` in mb-printer-sdk, or Vitest in `packages/studio-editor/tests`                    |
| schema     | valid fixtures accepted and invalid ones rejected, by `jsonschema` 0.33 and `check-jsonschema` |
| contract   | fixtures that both repositories run, such as the package and converter fixtures                |
| package    | `npm run test:package` against the packed tarball                                              |
| browser    | Playwright suite and visual baselines, unchanged                                               |

## Where each contract lives

| Contract                            | Home during E1                                                             | Phase 2                            | Stories             |
| ----------------------------------- | -------------------------------------------------------------------------- | ---------------------------------- | ------------------- |
| v6 schema and fixtures              | mb-printer-sdk `schema/studio-v6.schema.json`, `fixtures/v6/`              | moves to `mb-studio-sdk`           | E1-01, E1-03        |
| Rust types, validation, limits      | new crate `crates/mb-studio-render`, feature `model`, in mb-printer-sdk    | moves to `mb-studio-sdk`           | E1-02, E1-04, E1-05 |
| TypeScript types                    | mb-studio `packages/studio-editor/src/model/generated.ts`                  | stays                              | E1-06               |
| `.mbs` package                      | mb-printer-sdk `schema/studio-package.md`, `fixtures/package/`             | moves                              | E1-07               |
| `OutputProfile` and `OutputBinding` | profile in the schema; binding in mb-studio `src/output/output-binding.ts` | profile moves, binding stays       | E1-08               |
| `Engine` and `PrinterClient`        | mb-studio `src/engine/engine.ts`, mb-printer-sdk `docs/engine-api.md`      | the document moves                 | E1-09               |
| `FormatAdapter`                     | mb-studio `src/formats/format-adapter.ts`                                  | stays                              | E1-10               |
| v5 to v6 converter                  | mb-printer-sdk `tools/convert-v5`                                          | moves, deleted after E3 has run it | E1-11 to E1-16      |
| C1 crate names                      | E1-02 names the render crate, because E1 creates it                        | E2 creates the repository and pins | E1-02               |
| C3 Sheets templates in v6           | E1-17                                                                      |                                    | E1-17               |
| C4 package MIME type                | E1-18                                                                      |                                    | E1-18               |

C2 (cloud print job v2) and C5 (hardware matrix cells) belong to E6b and are
not started here. Appendix D, finding P11, explains why C2 may have to move
earlier.

## Choosing the type generators

Plan 3.2 says the Rust types come "from the generator behind today's
`schema_types_generated.rs`". That generator,
`scripts/generate_schema_projection.py` (144 lines), does not generate a
document model. It writes a projection of property names, a TypeScript alias
for each `$def`, and Rust DTOs for eight fixed definitions plus an element
enum (lines 120-126), falling back to `serde_json::Value` for every `oneOf`
or `anyOf` it cannot express (lines 90-110). The SDK's real v5 model is the
hand-written `document.rs` (997 lines), and the DTOs only back a conformance
test (`crates/mb-printer-core/tests/schema_projection.rs`). The v6 draft is
mostly `oneOf` unions, so that script cannot generate it.

Trials on the draft schema, run on 2026-12-21 in a scratch directory:

| Tool                                     | Result on the draft                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cargo-typify` 0.6.2 (Apache-2.0)        | Panics on the `if`/`then` rules of `outputProfile`. Without them: 18,084 lines, with untagged `Element` and `Paint` enums and `type_: serde_json::Value` fields.                                                                                                                                                                                                                                                                                                                                                                                           |
| typify after a normalisation step        | `allOf` merged into flat objects with `additionalProperties: false`, `if`/`then` removed, linear and radial gradients split, element variants inlined, titles added: internally tagged `Element` (`tag = "type"`), `Paint` and `PathGenerator` (`tag = "kind"`), 21,373 lines. It compiles with `serde`, `serde_json`, `regress` and `chrono`, parses the four valid fixtures, and rejects 9 of the 14 invalid ones. The other five pass serde because typify maps `const` to `serde_json::Value` and ignores `minItems`, `propertyNames` and `if`/`then`. |
| `jsonschema` 0.33 (MIT)                  | Already a dev-dependency of mb-printer-core (`Cargo.toml:43`). Accepts the four valid fixtures and rejects all 14 invalid ones, the same result as `check-jsonschema` 0.37.2.                                                                                                                                                                                                                                                                                                                                                                              |
| `json-schema-to-typescript` 15.0.4 (MIT) | 1,015 lines. With `additionalProperties: false` as the default, only `OutputProfile` keeps a `[k: string]: unknown` index signature, which comes from the `if`/`then` rules.                                                                                                                                                                                                                                                                                                                                                                               |

Decision, carried by E1-04 and E1-06:

- **Rust:** typify, used as a library from a small generator in
  `tools/generate-types` and pinned in `Cargo.lock`, so CI needs no global
  install and no Python. The generator normalises the schema first (the
  steps above, plus `const` turned into a one-value `enum` so that serde
  enforces `format` and `version`, and `format: date-time` left as a string
  so that `chrono` is not needed). Extending the Python script instead would
  mean writing tagged enums, defaults and pattern checks by hand, which is
  what typify already does.
- **Validation before types:** the `model` feature validates with
  `jsonschema` first, then deserialises into the generated types, then runs
  the rules that JSON Schema cannot express (E1-05). Serde alone accepts
  five of the invalid fixtures.
- **TypeScript:** json-schema-to-typescript, run by mb-studio on the pinned
  SDK checkout and written to `src/model/generated.ts`, the path plan 3.2
  names. The editor is the only TypeScript consumer of v6, and E0-16 removed
  `@makersbrain/printer-sdk` from the package's dependencies, so the types
  are not published from the SDK's npm package.

## Order

```text
Track A, schema and types (SDK)   E1-01 + E1-02 -> E1-03 -> E1-04 -> E1-05
Track B, contracts                after E1-03: E1-06 (mb-studio), E1-07
                                  after E1-06: E1-08, E1-09 -> E1-10
                                  after E1-07: E1-18      after E1-16: E1-17
Track C, converter (SDK)          E1-11 (any time) -> E1-12 -> E1-13, E1-14, E1-15 -> E1-16
                                  E1-12 also needs E1-04, E1-13 needs E1-05
```

- E1-01 waits for the answers to questions 2 to 4, because they change the
  schema.
- E1-02 waits for question 1 (the crate name).
- E1-11 needs only v5 and can start on day one, in parallel with track A.
- With one developer, "parallel" means that the stories can be done in any
  order or interleaved.

## Stories

### E1-01 Settle the review changes in the draft schema

As the Studio developer, I want the draft schema to hold everything today's
files and printers depend on, so that the converter can map every v5 file and
E3 and E4 build on a schema that does not change again.

- **Repository:** mb-studio (`docs/v6-schema/`).
- **Serves:** labels unchanged, and workflows A to D.
- **Tasks:**
  1. Apply the schema changes S1 to S7 of Appendix C, once questions 2 to 4
     are answered.
  2. Take "draft" out of the title and the `$comment`. Keep the `$id`.
  3. Add a valid fixture field for each change (the thermal label gets a
     `raster` setting, the sticker a dip-pen path generator) and one invalid
     fixture for each new constraint.
  4. In the README: add the missing rows to the mapping table (the
     document dither, `lineHeight` left out, the generator units), and
     replace the evidence paths, which still name
     `packages/studio-editor/src/lib/` and `mb-label-editor`
     (`README.md:119-122`), with the post-E0 layer paths in `mb-studio`.
- **Acceptance criteria:**
  - `check-jsonschema` 0.37.2 and `jsonschema` 0.33 agree: the schema passes
    the 2020-12 metaschema, the four valid fixtures validate, and every
    invalid fixture is rejected.
  - The mapping table has a row for every field of
    `mb-label-v5.schema.json` and of `EditorMetadata`
    (`engine/editor-metadata.ts:38-85`), each with its v6 target, or
    "dropped" and the reason.
  - No path under `src/lib/` remains in the README.
- **Test level:** schema.
- **Size:** S.
- **Depends on:** answers to questions 2, 3 and 4.

### E1-02 Name the render crate and create it (C1, first part)

As the SDK developer, I want the crate that will hold the v6 model created in
mb-printer-sdk under its final name, so that the generated types, validation
and converter have a home that phase 2 moves without renaming.

- **Repository:** mb-printer-sdk.
- **Serves:** workflows A to D.
- **Tasks:**
  1. Record the names in `docs/studio-sdk-names.md`: the repository, the
     render crate, the WASM crate and its npm package (question 1).
  2. Add `crates/mb-studio-render` (or the agreed name) to the workspace,
     with `publish = false`, the workspace lints, an AGPL header, a README
     saying that it moves to `mb-studio-sdk` in phase 2, and one feature,
     `model`, on by default. It depends on no other crate of the workspace
     (plan 3.2: neither SDK depends on the other).
  3. Add a CI step `cargo check -p mb-studio-render --target
wasm32-unknown-unknown`, because E2 runs the model in the inline host.
- **Acceptance criteria:**
  - The crate builds natively and for wasm32, with and without default
    features.
  - `release.yml` is unchanged and does not publish the crate.
  - The rest of C1 (the `mb-studio-sdk` repository, the second pin in the
    editor and the CLI) is left to E2, and `docs/studio-sdk-names.md` says
    so.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** answer to question 1.

### E1-03 Land the schema and fixtures in mb-printer-sdk, validated by CI

As the SDK developer, I want the v6 schema and its fixtures in the SDK, checked
on every push, so that the schema is one file with one owner and a broken
fixture fails the build.

- **Repository:** both (one issue each).
- **Serves:** workflows A to D.
- **Tasks:**
  1. Copy `studio-v6.schema.json` to `schema/`, the README to
     `schema/studio-v6.md`, and the fixtures to `fixtures/v6/valid/` and
     `fixtures/v6/invalid/`. Name the mb-studio commit in the SDK commit
     message, because history cannot follow a copy between repositories.
  2. Mirror them into the crate that tests them, as CI already does for
     mb-printer-core: `ci.yml:34` runs `diff -qr schema
crates/mb-printer-core/schema`, which a new file in `schema/` would
     break. Split that check, so `schema/mb-label-*` mirrors into
     mb-printer-core and `schema/studio-v6*` and `fixtures/v6` mirror into
     `crates/mb-studio-render/`.
  3. Add `crates/mb-studio-render/tests/schema.rs`, which checks the schema
     against the metaschema and every fixture with `jsonschema` 0.33, as
     `crates/mb-printer-core/tests/schema.rs:4-11` does for v4.
  4. Add a CHANGELOG entry, and a line in `VERSIONING.md` saying that the
     v6 schema is a contract that no Studio release uses yet, so it may
     change in a minor version until E3 ships.
  5. In mb-studio, replace `docs/v6-schema/` with a README that points to
     the SDK files at the pinned commit, and update the links in plan 10.3
     (S1) and in this file.
- **Acceptance criteria:**
  - A valid fixture that stops validating, or an invalid one that starts
    validating, fails `cargo test`.
  - The mirror check fails when the copies differ.
  - mb-studio's `.github/sdk-ref` names an SDK commit that has the schema.
- **Test level:** schema, unit.
- **Size:** M.
- **Depends on:** E1-01, E1-02.

### E1-04 Generate the Rust types from the schema

As the SDK developer, I want the Rust document types generated from the schema
and checked in CI, so that the Rust model can never drift from the one
definition (plan 3, rule 1).

- **Repository:** mb-printer-sdk.
- **Serves:** workflows A to D.
- **Tasks:**
  1. Add `tools/generate-types` (workspace member, `publish = false`), which
     reads `schema/studio-v6.schema.json`, normalises it (see "Choosing the
     type generators"), runs typify as a library and writes
     `crates/mb-studio-render/src/model/generated.rs` through rustfmt. The
     root type is `StudioDocument`.
  2. Give it a `--check` mode and run it in CI next to
     `generate_schema_projection.py --check` (`ci.yml:21`).
  3. Add a test that parses every valid fixture, writes it back and parses
     it again to an equal value. Serde fills defaults, so the bytes may
     differ; the values may not.
- **Acceptance criteria:**
  - Running the generator twice changes nothing.
  - A schema change without regeneration, or a hand edit of the generated
    file, fails CI.
  - `Element` is internally tagged by `type`, so an unknown element type is
    reported by its tag. No field is `serde_json::Value` except the values of
    `extensions`.
  - The generated file builds for wasm32.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E1-03.

### E1-05 Validate a v6 document: schema, rules and limits

As the SDK developer, I want one function that accepts or rejects a v6
document with typed errors, so that the converter, the package reader and
later the engine refuse the same documents for the same reasons.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged, and workflows A to D.
- **Tasks:**
  1. Add `model::validate(json, &DocumentLimits) -> Result<StudioDocument,
Vec<ModelError>>` to the `model` feature. It bounds the input size
     before parsing (16 MiB for a flat file, as `WireLimits` does today,
     `limits.rs:14`), validates against the schema with `jsonschema`
     (formats checked), deserialises into the generated types, then checks
     rules 1 to 9 of `schema/studio-v6.md`. Rule 10 stays with
     mb-printer-core at job time (D4).
  2. `DocumentLimits` holds the X3 numbers that are per document: 200 pages
     (also in the schema), 1,000 resources (`limits.rs:43`), 50 MB per
     resource (also in the schema), and 10,000 elements per document, as
     today (`limits.rs:42`). Saved records are not capped (W13). The
     renderer's pixel and output limits stay in `ProcessingLimits` and E4
     raises them.
  3. Errors follow the wire error of the
     [architecture plan, 8.2](../label-printing-editor-architecture-plan.md#82-errors):
     a code such as `document.reference` or `document.group_cycle`, a
     message, and details limited to the page index and the schema field.
  4. Add `fixtures/v6/invalid-semantic/`, one schema-valid document per rule
     that the rules reject, tested as v4 does
     (`crates/mb-printer-core/tests/schema.rs:16-56`).
- **Acceptance criteria:**
  - Every rule and every limit has at least one fixture, and the test
    asserts both that the fixture is schema-valid and that it fails with the
    expected code.
  - The five invalid fixtures that serde accepts (see "Choosing the type
    generators") are rejected.
  - No error message or detail contains a user-supplied id, text, field
    value or resource byte (8.2).
  - The feature builds for wasm32.
- **Test level:** unit, schema.
- **Size:** L.
- **Depends on:** E1-04, answer to question 10.

### E1-06 Generate the TypeScript types in mb-studio

As the Studio developer, I want the v6 TypeScript types generated from the
pinned SDK schema and checked in CI, so that E3 switches the editor to types
that match the Rust model exactly.

- **Repository:** mb-studio.
- **Serves:** workflows A to D.
- **Tasks:**
  1. Add `json-schema-to-typescript` at exactly 15.0.4 as a root dev
     dependency, and `scripts/generate-model-types.mjs`, which reads
     `../mb-printer-sdk/schema/studio-v6.schema.json` (the sibling checkout
     CI already makes at the pinned commit, `ci.yml:30-35`), drops the
     `if`/`then` rules (they only validate), names the root type
     `StudioDocument`, and writes
     `packages/studio-editor/src/model/generated.ts`, formatted by Prettier,
     with the schema `$id` and the SDK commit in its header.
  2. Add `npm run check:model-types` to CI after the SDK checkout.
  3. Do not export the types from any entry point until E3. The root export
     test and `tests/layer-entry-points.test.ts` then stay unchanged.
- **Acceptance criteria:**
  - Regenerating changes nothing, and CI fails on a stale file.
  - The generated file has no `[k: string]: unknown` index signature, and it
    declares `StudioDocument`, `Page`, `Element`, `Story`, `Font`,
    `Resource`, `Swatch` and `OutputProfile`.
  - The file passes the `model` layer lint (it imports nothing) and loads in
    the `pure` Vitest project.
  - `npm run check:licenses` passes with the new dependency.
- **Test level:** unit, package.
- **Size:** S.
- **Depends on:** E1-03.

### E1-07 Write the `.mbs` package contract with fixtures

As the SDK developer, I want the `.mbs` zip layout and its limits written down
with fixtures that every reader must pass, so that E3's reader, a future
Drive thumbnail service and the renderer accept and refuse the same files.

- **Repository:** mb-printer-sdk, plus a link from plan 5.1 in mb-studio.
- **Serves:** workflows A and B (and every later save).
- **Tasks:**
  1. Write `schema/studio-package.md`, from plan 5.1 and the answers to
     question 8:
     - `mimetype` is the first entry, stored, without an extra field, and
       holds exactly `application/vnd.makersbrain.studio+zip` (as in EPUB
       and ODF, so the type can be read at a fixed offset).
     - `document.json` is a v6 document without `dataBase64`, at most
       16 MiB uncompressed.
     - `resources/<sha256>`: one entry for each document resource, named by
       its lowercase hash with no extension, whose bytes hash to the name
       and whose length is the resource's `byteLength`. Already-compressed
       types (PNG, JPEG, WebP, AVIF, GIF, WOFF, WOFF2) are stored; other
       types may be deflated. Readers accept only stored and deflate.
     - `meta.json`: the writer's name and version and the schema version.
       The times stay in `document.json` only.
     - `thumbnail.png` is optional: PNG, at most 1,024 px on its long side
       and 512 KiB.
     - Limits (X3, X6): at most 500 MB per package, 1,004 entries (1,000
       resources and four fixed entries), 50 MB per resource, 500 MB
       uncompressed in total, and a compression ratio of at most 100 for
       each entry, checked from the central directory before inflating and
       again while inflating, because declared sizes can lie.
     - Refused: encryption, several disks, symbolic links, names that are
       absolute, contain `..` or `\`, or appear twice, a local header whose
       name differs from the central directory, unknown entries, and
       `dataBase64` inside `document.json`. A `resources/` entry that the
       document does not name is ignored and dropped by the next save.
     - Reading order: the central directory, then `document.json`, then the
       resources when they are needed. S7 picks the library and checks
       range reads from Drive.
     - Error codes `package.*`, in the 8.2 wire error.
  2. Add `fixtures/package/valid/` (the thermal label and the A5 leaflet as
     packages) and `fixtures/package/invalid/`, one file per refusal, made
     by a committed script with fixed timestamps so the bytes are
     reproducible. The entry-count and size cases are generated by the test
     instead of being committed.
  3. Add `crates/mb-studio-render/tests/package_contract.rs`, a reference
     check that uses the `zip` crate as a dev-dependency, applies every rule
     and expects each invalid fixture's code. It is the oracle that E3's
     TypeScript reader must agree with.
- **Acceptance criteria:**
  - Every rule of the contract has an invalid fixture and an error code.
  - The `document.json` of each valid fixture passes E1-05's validation.
  - The committed fixtures total under 200 KiB.
- **Test level:** contract, unit.
- **Size:** M.
- **Depends on:** E1-03 (E1-05 for the validation step), answer to question 8.

### E1-08 Agree the `OutputProfile` and `OutputBinding` contracts

As the Studio developer, I want the profile's printer fields and the device
binding defined against today's printers and preferences, so that a shared
file never names a device (D4) and E6a can bind profiles to printers.

- **Repository:** both (one issue each).
- **Serves:** labels unchanged, workflows A and B, and later C and D.
- **Tasks:**
  1. In the SDK, write `schema/output-profile.md`: for each profile field,
     who checks it (the schema, the model rules, or mb-printer-core when a
     job is prepared, plan 3.2 and D4), and the allowed values of the
     printer fields: `printer.model` is an id from
     `crates/mb-printer-core/data/printers.json` (21 models today, such as
     `m110` and `ql-1110nwb`), and `media.preset` a preset id from
     `media.rs`. Add a test in `mb-studio-render` with a dev-dependency on
     mb-printer-core (plan 3.2 allows this for tests) that every model and
     preset in the fixtures and in the converter's output is known to the
     catalogue.
  2. In mb-studio, add `src/output/output-binding.ts` with the types only:
     `OutputBinding { documentId; profileId; route; printerId? }`, where
     `route` takes today's route ids (`web-<kind>`, `direct.ts:48`;
     `local-api`, `local-api.ts:157`; `cloud-api`,
     `cloud-print.svelte.ts:20`; plus `browser-print` and `download`), and a
     binding is keyed by the document and the profile (question 6).
  3. In the same file's comment and in plan section 6, record where today's
     settings go: `defaultPrinterId` and `defaultRoute` (`preferences.ts:15-16`)
     become the first binding of a thermal profile; `continuousPrint` (per
     printer) stays a job option; `sheet` preferences become the defaults
     Home offers for a `label-sheet` profile (E7); `media.dpi`,
     `printableBounds` and `continuousSettings` move to the profile; the
     round trim and the bleed stay on the page (W1).
- **Acceptance criteria:**
  - No preference is added or changed in E1: a unit test reads stored
    preferences exactly as before.
  - The catalogue test passes, and fails for an unknown model id.
  - Plan section 6 uses the route ids above, and its `OutputBinding` names
    the document.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E1-03, E1-06, answer to question 6.

### E1-09 Write the `Engine` and `PrinterClient` contracts

As the Studio developer, I want the engine and printer client interfaces
written against the generated types, with every current WebAssembly function
accounted for, so that E2 implements one agreed API and no current use is
lost.

- **Repository:** both (one issue each).
- **Serves:** workflows A to D.
- **Tasks:**
  1. In mb-studio, add `src/engine/engine.ts`, types only: `Engine`,
     `PrinterClient`, `EngineHost` (`inline` or `worker`), the request and
     result types (`RenderOptions`, `ExportRequest`, `ImportedContent`,
     `PdfImportOptions`), the worker message envelope, and `EngineError`,
     the 8.2 wire error with its type guard.
  2. Extend plan 3.3's API with what the editor calls today and the plan
     leaves out: `validate` (`validateDocument`), `measure`
     (`measureDocument`, which fit-content continuous labels use,
     `sdk-types.ts:230-232`), zone batches (`planZoneBatch`,
     `materializeZoneBatch`), sheet planning for previews (`planSheet`),
     La Poste import (`extractLaPostePdf`), and `buildInfo` on both
     clients; `PrinterClient` also gets `matchMedia`.
  3. In the SDK, write `docs/engine-api.md`: the Rust function E2 exports
     for each method, the resource store (`putResource` is idempotent,
     checks the hash, and each host keeps its own store), which calls are
     synchronous on the inline host (`evaluate`, `measureText`), and what
     crosses as a transferable `Uint8Array` instead of JSON (8.3).
  4. Map all 31 functions of today's `pkg/web/mb_printer_wasm.d.ts` (30 in
     `src/lib.rs` and `executePlan` in `src/wasm/bindings.rs:365`) to a
     method, or mark them dropped with a reason. The editor uses 21 of them
     through `PrinterSdkWasm` (`printer-sdk-adapter.ts:43`); the other ten
     (`decodeIpp`, `encodeIpp`, `evaluateTemplate`,
     `evaluateTemplateContext`, `extractLaPoste`, `importV3`,
     `protocolPlan`, `renderPacked`, `renderPdf`, `renderProtocolPlan`) are
     used by other hosts or not at all, and `importV3` goes (D6).
- **Acceptance criteria:**
  - Every one of the 31 functions appears once in the mapping.
  - The types compile in the `engine` layer, import only `model` and
    `core`, and are not exported from the root entry until E2.
  - The worker host works in every X1 browser: a module worker with
    transferable buffers, and nothing that only Chromium offers.
- **Test level:** unit.
- **Size:** M.
- **Depends on:** E1-06.

### E1-10 Write the `FormatAdapter` contract

As the Studio developer, I want the format adapter and registry interfaces
written against the v6 types, with today's open, import and export paths
mapped to adapters, so that E5 moves them one at a time.

- **Repository:** mb-studio.
- **Serves:** workflows A to D.
- **Tasks:**
  1. Add `src/formats/format-adapter.ts`, types only: `FormatAdapter`,
     `FormatContext` (the engine, an abort signal), `FormatRegistry`,
     `Fidelity` and the results. `open` returns the document structure and
     its resources as blobs by hash, as plan 3.7 describes, not the
     document alone as plan 5.2 writes it.
  2. In the file's comment and plan 5.2, map today's paths to adapters:
     `parseDocument` and `serializeDocument` (`formats/files.ts:15-31`) to
     `mbs-json`, plus the new `mbs`; `importAsset` and `importFont`
     (`formats/imports.ts:78`, `:330`) to the image, SVG and font adapters;
     `exportSvg` (`formats/svg-export.ts:17`) to `svg`; the PNG and PDF
     exports in `App.svelte:391-402` and batch PDF to `png` and `pdf`;
     `importFirstPdfPage` to `pdf`; La Poste to `laposte`. Data files stay
     in the `data` layer and are not adapters.
- **Acceptance criteria:**
  - A type test declares a fake adapter of each fidelity and compiles.
  - Every path listed above names its adapter id.
  - No root export changes.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** E1-09.

### E1-11 Build the v5 corpus and record today's thermal output

As the SDK developer, I want a corpus of v5 files that covers every feature
the editor can write, with today's thermal output for each, so that the
converter is tested on real files and E4 can check that converted labels print
the same dots.

- **Repository:** both (one issue each).
- **Serves:** labels unchanged.
- **Tasks:**
  1. In mb-studio, add `tools/convert-v5-corpus/`, a development script that
     builds editor documents covering the checklist in Appendix B, saves
     each with the editor's own `serializeDocument`, and also writes
     `<name>.editor.json`, the document `parseDocument` reads back, which
     E1-12 uses to check its decoder.
  2. Add the four known v5 files of Appendix A to the corpus as they are.
  3. In the SDK, commit the corpus to `tools/convert-v5/fixtures/v5/` and add
     a test that renders each file with today's renderer
     (`render::options_for_document`, then `render`) and records its width,
     height and SHA-256 of the packed raster in `expected/<name>.thermal.json`.
     List in each record the elements that printed through an editor SVG
     drawing (`thermal-svg.ts:13-23`), because E4 draws them natively.
- **Acceptance criteria:**
  - A coverage check fails when a field of `mb-label-v5.schema.json` or of
    `EditorMetadata` appears in no corpus file.
  - Every corpus file opens in today's editor and saves back unchanged
    (`documentsEqual`).
  - The thermal records come from the SDK at the pinned commit and are
    reproducible.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** nothing.

### E1-12 Read v5 files and the editor state in the converter

As the SDK developer, I want the converter to read a v5 file the way Studio
reads it today, editor state included, so that converted documents keep what
users see, not only what the printer saw.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:**
  1. Add `tools/convert-v5` (library and binary, `publish = false`):
     `convert-v5 <input.mbs.json> -o <output.mbs.json> --report
<report.json>`, and a mode that converts a folder. It runs offline.
  2. Read the canonical part with `mb_printer_core::Document::from_json`
     and `validate`.
  3. Port the decoding of `extensions["makersbrain.editor:state"]`, which
     no SDK code reads today: `decodeEditorMetadata` and its helpers
     (`engine/editor-metadata.ts:267-480`), and the read rules of
     `fromSdkDocument` (`engine/sdk-document.ts:414-608`): the saved value
     wins while it still encodes to the SDK field (`lossless`, `:392-397`),
     visibility and locking are the intrinsic values, a shape printed as an
     SVG drawing is restored from its `fallback`, and the
     `makersbrain.render:dither` and `makersbrain.render:images`
     extensions are read. The result is an `EditorView` struct, the Rust
     counterpart of `LabelDocument` v4.
  4. Define the report: a list of notices with a code, an element index and
     a message, for every value that is dropped, remapped or interpreted.
- **Acceptance criteria:**
  - For every corpus file, the `EditorView` equals the `<name>.editor.json`
    of E1-11, with lengths compared to 1e-9 mm.
  - A file that is not v5 is refused with a message that names the version
    it found.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E1-04, E1-11, answer to question 5.

### E1-13 Map pages, elements, paints, groups and resources

As the SDK developer, I want every v5 page, element, paint and resource
feature mapped to v6, so that a converted label looks and prints as before.

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:** implement rows M1 to M18 of Appendix C. In short:
  - One page from `media`, with the round trim on the page (W1); bleed, safe
    area, background, paper colour and zones on the page.
  - Elements in paint order: a stable sort by `zIndex`, as both renderers do
    (`render.rs:152`, `ElementLayer.svelte:149`). Groups keep their
    children; empty groups are dropped and group boxes are recomputed from
    the children, as `commands.ts:73-93` does, because v5 writes group
    positions as 0 (`sdk-document.ts:90`).
  - Millimetres to micrometres with the editor's rounding
    (`sdk-document.ts:67`), degrees to millidegrees, opacity to permille.
  - Paints from `filled`, `fillColor`, `fillGradient`, `fillPattern` and the
    stroke fields; CSS colours to `#RRGGBB` or `#RRGGBBAA` with a port of
    `sdkColour` (`core/colour.ts:38-53`) that keeps the alpha (W4);
    gradient stop opacity into the stop's alpha.
  - Resources keyed by hash, merged when two ids hold the same bytes (W6);
    an origin whose source is outside the schema's list is dropped.
  - Ids that do not match the v6 pattern are replaced, with every reference
    updated.
- **Acceptance criteria:**
  - Every row M1 to M18 has a corpus file and an assertion.
  - Every output passes E1-05's validation.
  - Every lossy step appears in the report.
- **Test level:** unit, contract.
- **Size:** L.
- **Depends on:** E1-05, E1-12, answer to question 4.

### E1-14 Map text, fonts and the bitmap face

As the SDK developer, I want every text element converted to a frame and a
story with the face it printed in, so that converted labels print
byte-identical and new text never uses the bitmap face (W7).

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:** implement rows T1 to T9 of Appendix C. In short:
  - Each text element becomes a `text` frame and a story with one frame.
    Runs keep their pieces; the element's settings become the story
    defaults.
  - Face rules: text or a run whose `fontResource` is `null` prints in the
    SDK's 8x8 bitmap face (`render/runs.rs:187`), so it gets a font with
    `builtin: bitmap-8x8`, whatever family the editor showed. A face with a
    resource becomes a font with that resource, and its family, weight and
    style come from the editor state, or else from the font's name table.
    The converter never adds DejaVu Sans: that is for new text in E3.
  - `lineHeightPermille` becomes `lineHeight`. When it is absent, the story
    leaves `lineHeight` out, which means the v4 stacked layout (question 3).
  - A text path becomes the frame's `path` when its target is a path on the
    same page; the offset goes from a percentage to permille.
- **Acceptance criteria:**
  - All four known v5 files come out with bitmap-face stories and no
    DejaVu Sans resource.
  - Every row T1 to T9 has a corpus file and an assertion.
- **Test level:** unit, contract.
- **Size:** M.
- **Depends on:** E1-12, answer to question 3.

### E1-15 Give converted documents a thermal profile and their data

As the SDK developer, I want each converted document to get a thermal profile
built from its own settings, and its data fields and records, so that it opens
ready to print exactly as before (W10, confirmed).

- **Repository:** mb-printer-sdk.
- **Serves:** labels unchanged.
- **Tasks:** implement rows O1 to O6 and D1 to D4 of Appendix C. In short:
  - One profile, `kind: thermal`, `colour.space: mono`, with the document's
    DPI, its printable bounds when they differ from the page, its
    continuous settings when the shape was `continuous`, and its raster
    default from `makersbrain.render:dither`, or `auto` with threshold 128
    when that is absent (`sdk-document.ts:635-638`). The v5 file names no
    printer model or density (they live in the device's preferences), so
    the profile names none: nothing is guessed.
  - Registration marks go on the profile as `generic`; thermal output draws
    no marks, as today, where only SVG export drew them
    (`svg-export.ts:29`).
  - The profile's name is `Thermal <width> × <height> mm, <dpi> dpi`, for
    example "Thermal 50 × 30 mm, 203 dpi".
  - Data: fields and labels from `fields` and the editor's template,
    derived columns, the quantity field, the records and
    `currentRecord` as `previewRecord`.
- **Acceptance criteria:**
  - Every converted corpus file has exactly one thermal profile, and its
    DPI equals the v5 `media.dpi`.
  - Rows O1 to O6 and D1 to D4 each have an assertion.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** E1-12, answer to question 2.

### E1-16 Convert the known files as golden fixtures

As the SDK developer, I want the converter's output for every corpus file
committed and checked, so that E3 runs a converter whose results were reviewed
and E4 has v6 labels with known thermal output.

- **Repository:** both (one issue each).
- **Serves:** labels unchanged.
- **Tasks:**
  1. Commit `tools/convert-v5/fixtures/expected/<name>.mbs.json` and
     `<name>.report.json` for every corpus file, and a test that converts
     each input and compares the result with the golden file.
  2. Copy the four known files' outputs and their thermal records to
     `fixtures/v6/converted/` with a README, so they stay after the
     converter is deleted and E4 can check byte-identical printing against
     them.
  3. In mb-studio, write the conversion runbook in
     `docs/v6-schema/README.md`: what E3 runs, on which files (Appendix A),
     and how the team finds and converts its own Drive files (D6). Do not
     replace any file yet: E3 does that.
- **Acceptance criteria:**
  - Every golden output passes E1-05's validation and is stable when the
    converter runs twice.
  - The report of each known file lists every lossy step, and the reports
    of the two Sheets templates are empty apart from the dropped editor
    view state.
- **Test level:** contract.
- **Size:** M.
- **Depends on:** E1-13, E1-14, E1-15.

### E1-17 Agree the Sheets template contract in v6 (C3)

As the Studio developer, I want the Sheets integration's use of templates
written down for v6, so that E3 can switch the templates without breaking the
add-on.

- **Repository:** mb-studio.
- **Serves:** labels unchanged (data batches from Google Sheets).
- **Tasks:**
  1. Record in `integrations/google-sheets/README.md` what the code does:
     the Apps Script add-on never reads a template file. It stores a
     reference with a source, an id, a title and up to 64 field names
     (`addon/Addon.gs:110-136`). The PWA's Review reads the file
     (`apps/pwa/src/integrations/google-sheets/templates.ts:8-16`, at most
     8 MiB, `preview.ts:21`) and checks the fields against the reference
     (`templates.ts:36-49`).
  2. State the v6 contract: templates are flat `.mbs.json` v6 files; the
     reference's `fields` are the template's `data.fields` keys plus the
     derived columns it uses; the add-on's field rule
     (`^[^@{}|][^{}|]{0,127}$`, `Addon.gs:129`) is stricter than the schema
     and stays an add-on rule; the reference format does not change, so
     saved mappings keep working.
  3. Name the two template files that E3 replaces with E1-16's outputs, and
     the references to them (`DEPLOYMENT.md:106`, the OAuth plan's
     `[label]` link, `addon/README.md:128`).
- **Acceptance criteria:**
  - A unit test feeds a v6 golden template's `data.fields` through the
    add-on's validation (`validMapping_`) and it passes.
  - The add-on's stored reference format is unchanged.
- **Test level:** unit.
- **Size:** S.
- **Depends on:** E1-16 (for the test fixture); the writing can start after
  E1-03.

### E1-18 Settle the `.mbs` MIME type and Drive registration (C4)

As the Studio developer, I want the package's media type, extension and Drive
registration decided and documented, so that E3 can register them and the
OAuth review is not surprised.

- **Repository:** mb-studio.
- **Serves:** workflows A and B (Drive **Open with** and thumbnails).
- **Tasks:**
  1. Write the decision (question 9): media type
     `application/vnd.makersbrain.studio+zip`, extension `mbs`, the flat
     file keeps `mbs.json` and `application/json`.
  2. Update `DEPLOYMENT.md:104-109`, which registers only `mbs.json` with
     plain `application/json` today: Drive's UI integration lists both
     extensions and the new media type.
  3. Check against the
     [OAuth verification plan](../studio-google-oauth-verification.md)
     that opening the new file type through **Open with** needs no scope
     beyond `drive.file` and `drive.install`, and how a Drive grid thumbnail
     is set for a file Studio writes (the package's `thumbnail.png` is
     inside the zip, where Drive does not look). Record both answers.
  4. List the Google Cloud Console change as a manual step for the project
     owner, to make in E3 when the editor can open packages.
- **Acceptance criteria:**
  - `DEPLOYMENT.md` and the OAuth plan describe the new type, and the
    console change is listed with who makes it and when.
  - No console setting is changed in E1.
- **Test level:** none (documentation).
- **Size:** S.
- **Depends on:** E1-07, answer to question 9.

## Summary

| Story | Title                                             | Repository     | Size |
| ----- | ------------------------------------------------- | -------------- | ---- |
| E1-01 | Settle the review changes in the draft schema     | mb-studio      | S    |
| E1-02 | Name the render crate and create it (C1)          | mb-printer-sdk | S    |
| E1-03 | Land the schema and fixtures in mb-printer-sdk    | both           | M    |
| E1-04 | Generate the Rust types                           | mb-printer-sdk | M    |
| E1-05 | Validate a v6 document: schema, rules and limits  | mb-printer-sdk | L    |
| E1-06 | Generate the TypeScript types in mb-studio        | mb-studio      | S    |
| E1-07 | Write the `.mbs` package contract with fixtures   | mb-printer-sdk | M    |
| E1-08 | Agree `OutputProfile` and `OutputBinding`         | both           | M    |
| E1-09 | Write the `Engine` and `PrinterClient` contracts  | both           | M    |
| E1-10 | Write the `FormatAdapter` contract                | mb-studio      | S    |
| E1-11 | Build the v5 corpus and record thermal output     | both           | M    |
| E1-12 | Read v5 files and the editor state                | mb-printer-sdk | L    |
| E1-13 | Map pages, elements, paints, groups and resources | mb-printer-sdk | L    |
| E1-14 | Map text, fonts and the bitmap face               | mb-printer-sdk | M    |
| E1-15 | Thermal profile and data for converted documents  | mb-printer-sdk | S    |
| E1-16 | Convert the known files as golden fixtures        | both           | M    |
| E1-17 | Sheets template contract in v6 (C3)               | mb-studio      | S    |
| E1-18 | `.mbs` MIME type and Drive registration (C4)      | mb-studio      | S    |

| Size | Stories                                                | Count |
| ---- | ------------------------------------------------------ | ----- |
| S    | E1-01, E1-02, E1-06, E1-10, E1-15, E1-17, E1-18        | 7     |
| M    | E1-03, E1-04, E1-07, E1-08, E1-09, E1-11, E1-14, E1-16 | 8     |
| L    | E1-05, E1-12, E1-13                                    | 3     |

That is 18 stories, about 21 to 32 developer days, counted as in E0 (S as one
day, M as one to two, L as two to three). Five stories change both
repositories and need two linked issues (E1-03, E1-08, E1-09, E1-11 and
E1-16). The longest chain of dependencies is E1-01, E1-03, E1-04,
E1-12, E1-13 and E1-16 (about 8 to 14 days), with E1-05 needed before
E1-13; E1-11 and the contract stories can be done beside it.

## Appendix A: v5 documents and writers

Found with `git ls-files | xargs grep -l '"coordinateSystem"'` in each
repository.

Files the converter converts in E3 (D6):

| File (mb-studio)                                             | What it is                                                                                                               |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `integrations/google-sheets/atelier-products.mbs.json`       | Sheets template (C3): three text elements and a QR code, bitmap face, `lineHeightPermille` 1200, editor state            |
| `integrations/google-sheets/example-label.json`              | Sheets example: four text elements and a QR code, bitmap face, `lineHeightPermille` 1200, editor state                   |
| `tests/fixtures/product-label.mbs.json`                      | Browser-suite fixture: four text elements, an image and a QR code, bitmap face, no `lineHeightPermille`, no editor state |
| `packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json` | Unit fixture: one text element, no `lineHeightPermille`, another program's extension (`fixture:source`, kept by W14)     |
| The team's own v5 files in Drive                             | Not countable from the code. E3 asks the owner for the folders (D6).                                                     |

None of the four files uses an image crop, a text path or a shape that
prints through an SVG drawing, so all four can print byte-identical after
conversion.

Not converted, rewritten by E3 as v6 tests: the v5 documents written inline
in `schema-compat.test.ts`, `asset-sources.test.ts`,
`continuous-media.test.ts` and `empty-layout.test.ts` in
`packages/studio-editor/tests/`, and in `editor.spec.ts`,
`google-drive.spec.ts` and `google-sheets.spec.ts` in `tests/browser/`.

Not converted, kept until C2: the SDK's own v4 and v5 fixtures
(`fixtures/v4`, `fixtures/v5`, `fixtures/wasm`), which test the v5 renderer
that printing still uses, and mb-printer-cli's
`tests/fixtures/canonical-document.json` and `editor-job.json`, which test
the local API wire.

Code that writes v5, which E3 has to handle:

- `toSdkDocument` (`engine/sdk-document.ts:113`), used by `serializeDocument`
  (`formats/files.ts:26`) and by printing.
- The local agent and cloud routes send v5, or v4 after
  `downgradeSdkDocument` (`output/print/local-api.ts:329-350`,
  `output/print/cloud.ts:142`, `:186`); mb-print-cloud accepts only version
  4 (`src/api.rs:582-584`). See finding P11.
- `tools/pptx-to-label`: `pptx_to_label.py:487` writes an editor v4 model,
  and `save.mts` saves it with `serializeDocument`. E3 either points it at
  v6 or retires it until the E5 port.

## Appendix B: corpus checklist (E1-11)

Each line is at least one corpus file. Fields come from
`mb-label-v5.schema.json`, `model/model.ts` and `EditorMetadata`.

- Every element type: text, image, svg, line, rectangle, ellipse, triangle,
  polygon, star, path, barcode (`code128`, `ean13`, `upca`, `code39`), QR
  code, group, nested group, empty group.
- Shapes that print as SVG drawings (`thermal-svg.ts:13-23`): gradient fill,
  pattern fill, dashed and dotted strokes, rounded rectangle, round and
  square line caps, polygon, star with randomness, path with each generator
  (spiral, box3d, dipPen) and with `sourceText`.
- Text: runs with faces, sizes, colours, italic, underline and letter
  spacing; the bitmap face for the element and for one run; an embedded
  face; each alignment and overflow mode; `lineHeight` absent and set; a
  text path; a text path whose target is not a path.
- Common: rotation, opacity, hidden and locked elements inside groups,
  constraints `aspect`, `zone`, `min-size` and `inside-media`.
- Media: rectangle, round, continuous with fixed and fit-content settings;
  bleed, safe area, paper colour, background, registration marks,
  `showCutLine`, zones with `cloneOf`, printable bounds smaller than the
  page.
- Images: `fit` contain, cover and stretch; crop; per-image dither; invert;
  the document dither extension.
- Template: fields with labels, derived columns, quantity field, records,
  current record.
- Resources: origins of every source kind and an unknown one, two ids with
  the same bytes, a font used by two runs.
- Colours: named, `rgb()`, `rgba()`, short hex, hex with alpha, `transparent`,
  an unparseable value.
- Ids: one that the v6 id pattern refuses.
- Another program's extension.

## Appendix C: schema changes and conversion rules

### C.1 Schema changes for E1-01

| #   | Change                                                                                                                                                                                    | Evidence                                                                                                                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | Add `raster: { dither, threshold }` to `outputProfile`, the page default used when a monochrome output prepares its pages. An image's `rasterHint` overrides it.                          | v5 dithers the whole page with one setting from `makersbrain.render:dither` (`render.rs:69-91`, written at `sdk-document.ts:223-229`). Plan section 2 lists dithering defaults among the profile fields, but the draft has none. Question 2.                                                                                  |
| S2  | Define a `lineHeight` left out of a story as the v4 layout: lines stacked one font size apart, with the baseline one font size below the top.                                             | Without the field the SDK keeps the v4 layout (`render.rs:1455-1460`, `:1518-1528`, CHANGELOG); with it, CSS line boxes. Two of the four known files have no `lineHeightPermille`. Studio writes 1200 for new text (`sdk-document.ts:82-83`). Question 3.                                                                     |
| S3  | Keep `crop` in permille of the source image, and say so in its description and in the README's mapping table.                                                                             | The editor stores fractions of the source ("Crop (source-relative)", `ImageSection.svelte:26-43`), v5 writes them times 1000 (`sdk-document.ts:263`), and the SDK crops that many source pixels (`render.rs:1278-1293`). Question 4.                                                                                          |
| S4  | Path generator units: `box3d.vanishing` in thousandths of the element box (it may lie outside it), `dipPen.mass` in thousandths without the 1,000 cap, `dipPen.fixation` in millidegrees. | The draft has vanishing points in micrometres and mass and fixation in permille from 0 to 1,000. The editor stores vanishing points as box fractions from -1 to 2 (`canvas-geometry.ts:28-42`, defaults `insert.ts:126-127`), mass 2 and fixation -90 by default (`insert.ts:134-135`, used at `canvas-geometry.ts:112-113`). |
| S5  | State that a thermal output draws no marks.                                                                                                                                               | Registration marks are drawn only by SVG export (`svg-export.ts:29`); thermal printing never drew them.                                                                                                                                                                                                                       |
| S6  | Take "draft" out of the title and `$comment`.                                                                                                                                             | The schema becomes the contract.                                                                                                                                                                                                                                                                                              |
| S7  | README: evidence paths and repository name after E0.                                                                                                                                      | `README.md:119-122` still names `packages/studio-editor/src/lib/` (gone since E0-03) and `mb-label-editor`.                                                                                                                                                                                                                   |

Kept as drafted, with a converter rule instead: `humanReadable` defaults to
true in the draft and to false in v5 (`document.rs:225-226`), while the
editor creates barcodes with the text shown (`insert.ts:237`), so the
converter always writes the value (M14).

### C.2 Conversion rules (E1-13 to E1-15)

Lengths go from millimetres to micrometres with the editor's rounding, half
away from zero (`sdk-document.ts:67`). "Editor" means the editor state when
the file has it, and otherwise the canonical field.

| #   | v5 and editor state                                                                                            | v6                                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| M1  | `media.width`, `height`                                                                                        | `pages[0].size`                                                                                                                            |
| M2  | `media.shape` `round` / `rectangle` / `continuous`                                                             | `trim.shape` round or left out; continuous: rectangle, and the profile gets `media.continuous` (O3)                                        |
| M3  | `bleedMm`, `safeArea`, `paperColor`, `media.background`                                                        | page `bleed`, `safeArea`, `paperColor` (opaque hex), `background` as a solid paint                                                         |
| M4  | `media.zones` with `cloneOf`                                                                                   | page `zones`; the name is left out (v5 zones have none)                                                                                    |
| M5  | `orientation`, `coordinateSystem`, `showCutLine`                                                               | dropped (`showCutLine` is view state; reported)                                                                                            |
| M6  | elements and `zIndex` / `zOrder`                                                                               | `pages[0].elements`, stable sort by `zIndex`                                                                                               |
| M7  | `groupId`, `childIds`                                                                                          | group `children`; empty groups dropped; group box recomputed from the children                                                             |
| M8  | `transform` in mm and degrees                                                                                  | micrometres and millidegrees                                                                                                               |
| M9  | `opacity` 0 to 1                                                                                               | `opacity` in permille                                                                                                                      |
| M10 | constraints `aspect`, `zone`, `min-size`, `inside-media`                                                       | `preserveAspect`, `zone`; the other two dropped (W8, reported)                                                                             |
| M11 | `filled`, `fillColor`, `fillGradient`, `fillPattern`                                                           | `fill`: solid, linear, radial or pattern; stop offsets 0 to 1 to permille; stop opacity into the colour's alpha; pattern scale to permille |
| M12 | `strokeWidth`, `strokeColor`, `strokeDash`, `strokeCap`, `strokeJoin`                                          | `stroke`; a zero width with no colour means no stroke                                                                                      |
| M13 | polygon and star `sides`, `innerRadius`, `rounded`, random; path commands, `fillRule`, `sourceText`, generator | the same fields (star `sides` becomes `points`); fractions to permille; commands unchanged (W5); `outlinedText`; generator units as S4     |
| M14 | barcode `value`, `symbology` `upca`, `showText`                                                                | `data`, `upc-a`, `humanReadable` always written                                                                                            |
| M15 | `qr` `value`, `quietZone`, `fitToBox`                                                                          | `qr-code` `data`, `quietZone`, `fitToBox`                                                                                                  |
| M16 | image `resourceId`, `fit`, `crop`, `dither`, `invert`; svg `resourceId`                                        | `resource` by hash, `fit`, `crop` in permille (question 4), `rasterHint`                                                                   |
| M17 | `resources[]` and font resources with ids                                                                      | `resources` keyed by SHA-256, merged by bytes (W6), name and origin of the first; unknown origin sources dropped                           |
| M18 | ids, other programs' `extensions`, `makersbrain.*` extensions                                                  | ids outside the v6 pattern replaced with every reference; other extensions kept; `makersbrain.*` dropped after mapping (W14)               |
| T1  | text element                                                                                                   | `text` frame plus a story with one frame                                                                                                   |
| T2  | `text`, `runs`                                                                                                 | story `text` and `runs`; runs normalised as `normalizeRuns` does                                                                           |
| T3  | `fontFamily`, `fontWeight`, `fontStyle`, `fontResourceId`                                                      | a document font and the story's default `font`                                                                                             |
| T4  | `fontResource: null` on the element or a run                                                                   | a font with `builtin: bitmap-8x8`                                                                                                          |
| T5  | `fontSize`, `color`, `italic`, `underline`, `letterSpacing`                                                    | story defaults or run fields, in micrometres and hex                                                                                       |
| T6  | `horizontalAlign`, `lineHeight` / `lineHeightPermille`                                                         | story defaults `align`, `lineHeight` in permille, or left out (S2)                                                                         |
| T7  | `verticalAlign`, `overflow`                                                                                    | frame fields                                                                                                                               |
| T8  | `textPathId`, `textPathOffset` (percent)                                                                       | frame `path.element` when it names a path, `path.offset` in permille; otherwise dropped and reported                                       |
| T9  | a run's face that differs from the element's                                                                   | the run's `font`                                                                                                                           |
| O1  | (every document)                                                                                               | one `thermal` profile, `colour.space: mono`, `defaultOutput` left out                                                                      |
| O2  | `media.dpi`, `printableBounds`                                                                                 | profile `dpi`; `media.printableBounds` when it differs from the page                                                                       |
| O3  | `continuousSettings`                                                                                           | `media.continuous`, lengths in micrometres                                                                                                 |
| O4  | `makersbrain.render:dither`                                                                                    | profile `raster` (S1); `auto` and 128 when absent                                                                                          |
| O5  | `registrationMarks`                                                                                            | profile `marks.registration: generic` (S5)                                                                                                 |
| O6  | printer model, density                                                                                         | left out: the file does not hold them                                                                                                      |
| D1  | `fields` and `template.fields`, `fieldLabels`                                                                  | `data.fields` with `label`                                                                                                                 |
| D2  | `template.derived`                                                                                             | `data.derived`; derived columns that v5 flattened into the fields are removed again, as `restoreTemplate` does                             |
| D3  | `quantityField`, `records`                                                                                     | `data.quantityField`, `data.records`                                                                                                       |
| D4  | `currentRecord`                                                                                                | `data.previewRecord`                                                                                                                       |

## Appendix D: where the plan and the draft were wrong about the code

### D.1 The plan

| #   | The plan says                                                                                     | The code                                                                                                                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1  | Rust types come from the generator behind `schema_types_generated.rs` (3.2).                      | That script writes a conformance projection, not the model, and cannot express `oneOf` (see "Choosing the type generators"). The v5 model is hand-written. E1-04 uses typify.                                                                                                                                                                         |
| P2  | C1, crate names, blocks E2 (10.5).                                                                | E1 creates the crate that holds the generated types and the validation, so the render crate's name is needed in E1 (E1-02).                                                                                                                                                                                                                           |
| P3  | The converter goes in mb-printer-sdk because it needs the v5 types (phase 1, handoff 2026-12-20). | The SDK has the v5 canonical types, but most of what users see is in the editor state extension, which only TypeScript reads (`editor-metadata.ts`, `sdk-document.ts:414-608`): paths, polygons, stars, gradients, patterns, dashes, corner radii, names, runs with families, text paths, intrinsic visibility. E1-12 ports that decoder. Question 5. |
| P4  | Dithering defaults move into `OutputProfile` (section 2).                                         | The draft profile has none, and v5 dithers the whole page with one document setting (`render.rs:69-91`). Schema change S1.                                                                                                                                                                                                                            |
| P5  | `editor-metadata.ts` has 593 lines (section 1, 3.1).                                              | 480 lines: E0-05 moved its helpers to `core`. `sdk-document.ts` still has 645, `thermal-svg.ts` 192 and `thermal-qr.ts` 40.                                                                                                                                                                                                                           |
| P6  | `meta.json` holds the created and modified times (5.1).                                           | The schema already requires `createdAt` and `modifiedAt` in `document.json`. Two copies could disagree, so the package contract keeps the times in the document only (question 8).                                                                                                                                                                    |
| P7  | `FormatAdapter.open` returns a `StudioDocument` (5.2).                                            | Plan 3.7 has the open step return the structure and the blobs, which the blob store needs. E1-10 follows 3.7.                                                                                                                                                                                                                                         |
| P8  | The `Engine` API has seven methods (3.3).                                                         | The editor calls 21 of the 31 WebAssembly functions (`printer-sdk-adapter.ts:43`), including validation, document measurement for fit-content continuous labels, zone batches, sheet planning, La Poste import and build information, none of which the plan's API has. E1-09 adds them.                                                              |
| P9  | `OutputBinding` is kept by profile id (section 6).                                                | Profile ids are unique only within a document (schema rule 1), and every converted document would share the same one. E1-08 keys bindings by document and profile. Question 6.                                                                                                                                                                        |
| P10 | `OutputBinding.route` is `bluetooth`, `usb`, `serial`, `agent`, `ipp`, `cloud`, ... (section 6).  | Stored preferences use other ids: `web-<kind>` (`direct.ts:48`), `local-api` (`local-api.ts:157`) and `cloud-api` (`cloud-print.svelte.ts:20`), in one global `defaultRoute` (`preferences.ts:16`). E1-08 keeps today's ids.                                                                                                                          |
| P11 | Phase 3 deletes `sdk-document.ts`; C2, the cloud job v2, comes with E6b in release 1.1.           | Printing through the local agent and the cloud sends v5 documents, or v4 ones after `downgradeSdkDocument` (`local-api.ts:329-350`, `cloud.ts:142`, `:186`), and mb-print-cloud accepts only version 4 (`src/api.rs:582-584`). E3 needs a v6 to v5 print projection until C2, or C2 moves into 1.0. Question 7.                                       |
| P12 | C3: the Sheets add-on only ever reads and writes flat `.mbs.json` templates (10.5).               | The Apps Script add-on never reads a template. It stores a reference with up to 64 field names (`Addon.gs:110-136`). The PWA's Review reads the file (`templates.ts:8-16`). E1-17.                                                                                                                                                                    |
| P13 | X3: 200 pages and 50 MB per resource; 1,000 records per job "as today" (10.6).                    | The 1,000 per job matches `maxBatchLabels` (`quantities.ts:3`) and `WireLimits` (`limits.rs:15`). Pages and resource sizes are not as today: `ProcessingLimits` allows 100 pages and 8 MiB per resource (`limits.rs:44`, `:49`). E1-05 sets the document limits; E4 raises the rendering limits. Question 10.                                         |
| P14 | Thermal output stays byte-identical (3.2, 10.7).                                                  | v5 prints some shapes from editor SVG drawings through resvg (`thermal-svg.ts:13-23`), never prints text paths (`sdk-document.ts:250`) and reads crops as source pixels (`render.rs:1278-1293`). Where v6 draws the editor's intent, output can change. E1-11 records which corpus elements are affected; the four known files have none of them.     |
| P15 | C4: register the package MIME type (10.5).                                                        | Today Drive registers the extension `mbs.json` with plain `application/json` (`DEPLOYMENT.md:104-109`); there is no Studio media type yet. E1-18.                                                                                                                                                                                                     |

### D.2 The draft schema and its README

| #   | The draft says                                                                                   | The code                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | Raster settings are per image only (`rasterHint`).                                               | v5 has one page dither per document (P4). S1.                                                                                                                                                         |
| R2  | `lineHeight` left out falls back to the defaults, which are not defined.                         | Left out, v5 uses the v4 layout, which no `lineHeight` value reproduces: the baseline sits one font size down instead of being centred (`render.rs:1518-1528`). S2.                                   |
| R3  | `crop` is in permille of the source image, mapped from v5 `crop`.                                | v5 `crop` holds editor fractions times 1000, and the SDK reads them as pixels (S3). The mapping holds for files the editor wrote, not for files whose crops were written in pixels by other programs. |
| R4  | `box3d.vanishing` in micrometres; `dipPen.mass` and `fixation` in permille from 0 to 1,000.      | Box fractions from -1 to 2; mass 2 and fixation -90 by default, so neither fits the draft's range (S4).                                                                                               |
| R5  | `humanReadable` defaults to true.                                                                | v5 defaults to false (`document.rs:225-226`). The converter writes it (M14).                                                                                                                          |
| R6  | Groups have at least one child and a positive size.                                              | The editor keeps empty groups with a zero size (`commands.ts:82-84`), and v5 writes group positions as 0 (`sdk-document.ts:90`). The converter drops and recomputes them (M7).                        |
| R7  | Ids match `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`.                                                 | v5 accepts any non-empty id (`mb-label-v5.schema.json`, `common.id`). The converter replaces the others (M18).                                                                                        |
| R8  | Resource origins have a source from a fixed list.                                                | The editor stores any string (`model.ts:66-69`). The converter drops unknown sources (M17).                                                                                                           |
| R9  | Registration marks map to `outputs[].marks.registration`.                                        | They were only ever drawn in SVG export (`svg-export.ts:29`). S5.                                                                                                                                     |
| R10 | Evidence paths start at `packages/studio-editor/src/lib/` in `mb-label-editor` (README 119-122). | E0 moved every file into layer folders and the repository is `mb-studio`. S7.                                                                                                                         |
| R11 | `if`/`then` rules on `outputProfile`.                                                            | Valid JSON Schema, but both type generators fail or degrade on them (see "Choosing the type generators"). They stay in the schema and the generators drop them.                                       |

## Open questions for the product owner

Each question has a recommended answer. Questions 1 to 4 block the first
stories.

1. **Crate and package names (C1, first part, blocks E1-02).** Recommended:
   the names of plan 3.2: repository `mb-studio-sdk`, crate
   `mb-studio-render` with the `model` feature, WASM crate
   `mb-studio-wasm`, npm package `@makersbrain/studio-sdk`.
2. **A page raster default on the profile (blocks E1-01, E1-15).**
   Recommended: yes, `raster: { dither, threshold }` on every profile,
   used by monochrome outputs, with an image's `rasterHint` taking
   precedence for that image. Converted labels get the v5 document setting,
   so they print the same dots.
3. **`lineHeight` left out (blocks E1-01, E1-14).** Recommended: it means
   the v4 layout, so converted labels without it print the same; Studio
   always writes `lineHeight` for new text (1200, as today).
4. **What `crop` means (blocks E1-01, E1-13).** Recommended: permille of
   the source, as the editor shows it. Printing then follows the editor,
   which changes the dots for cropped images larger than 1,000 pixels; no
   known file has a crop.
5. **Converter language.** The editor state is defined only in TypeScript
   (P3). Recommended: keep the settled decision, Rust in mb-printer-sdk,
   with the corpus and the editor's decoded view from E1-11 as the parity
   check. The alternative, a TypeScript converter in mb-studio reusing
   `fromSdkDocument`, saves about one story but puts the converter outside
   the repository that validates v6.
6. **Binding key (E1-08).** Recommended: a binding belongs to a document and
   a profile. When a document has none, Studio proposes the last printer
   used for the same profile kind and printer model, then asks once, as
   section 6 says.
7. **Printing between E3 and C2 (P11).** Recommended: E3 keeps a v6 to v5
   print projection in Rust for the agent and the cloud, which C2 deletes.
   Moving C2 into 1.0 would also change mb-print-cloud, mb-printer-cli and
   the agent before 1.0.
8. **Package details (E1-07).** Recommended: unknown entries are refused;
   unused resource entries are ignored; `meta.json` holds no times; the
   thumbnail is optional, at most 1,024 px and 512 KiB.
9. **Media type and extension (E1-18).** Recommended:
   `application/vnd.makersbrain.studio+zip` and `.mbs`, registered with
   Drive only. Registering the type with IANA can wait until other
   programs open Studio files.
10. **Document limits (E1-05).** Recommended: keep X3 for documents and
    packages (200 pages, 50 MB per resource, 500 MB per package) and keep
    10,000 elements per document as today. The renderer's limits follow in
    E4, measured against X2 on a mid-range phone.
