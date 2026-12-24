<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# v5 corpus for the v6 converter

Story E1-11 of [the E1 stories](../../docs/stories/e1-v6-schema.md). This
development script builds the corpus of v5 files that the one-time v5 to v6
converter in mb-studio-sdk (`tools/convert-v5`) is tested on, with today's
editor code. mb-studio keeps only the script; the files are committed in the
SDK, at `tools/convert-v5/fixtures/v5/`, where the SDK records the thermal
output of each.

```sh
# Write the corpus into an SDK checkout, then commit it there:
npm run generate:v5-corpus -- --out ../mb-studio-sdk/tools/convert-v5/fixtures/v5
# Fail if the SDK's copy at .github/studio-sdk-ref is stale (CI runs this):
npm run check:v5-corpus
# The same check against another SDK commit or clone:
MB_STUDIO_SDK_DIR=<clone> npm run check:v5-corpus -- --sdk-ref <commit>
```

## What it writes

For each corpus file `<name>`:

- `<name>.mbs.json`, the v5 file. Fourteen synthetic documents, one per theme
  of Appendix B, are built from the editor's model types and geometry helpers
  in `corpus.ts` and saved with `serializeDocument`. The four known files of
  Appendix A are copied as they are, each named `<name>.mbs.json`.
- `<name>.editor.json`, the document `parseDocument` reads back, which E1-13
  compares its decoder with. A file without editor state gets an id and
  times from the editor's clock (`completeEditorMetadata`); they are left out
  here, as E1-13 leaves them out.
- `<name>.thermal-input.json`, `toThermalDocument` of that document: what
  the editor sends to the SDK to print, preview, export or measure it. For a
  file without editor state the invented id and times are replaced by
  `editor-invented-id` and `1970-01-01T00:00:00.000Z`; they only reach the
  editor state extension, which the SDK does not read.

Every id, time and byte is fixed (resource images are PNGs with stored
deflate blocks, the font is the SDK's synthetic test font), so every run
writes the same bytes. A fit-content continuous label is resolved before it
is saved, as the editor does, with the elements' own boxes as the
measurement.

## What it checks

Both modes refuse to write or pass when:

- a file does not open and save back unchanged (`documentsEqual`), or a
  synthetic file changes its bytes on a second save. `product-label` is the
  one exception: the editor gives its contain-fit image an `aspect`
  constraint and an `auto` dither on the first save, because the file was not
  written by the editor; the script allows exactly those two fields and
  checks that the second save changes nothing.
- a field of `mb-label-v5.schema.json` (read at `.github/studio-sdk-ref`), of
  `EditorMetadata` (read from its TypeScript declaration with the compiler)
  or of the two `makersbrain.render:*` extensions appears in no corpus file.
  Element kinds are checked one by one, so a common field such as
  `opacityPermille` must appear on each kind. Every enum value and every
  literal of a union must appear, and so must each JSON type of a field that
  allows more than one, such as `string` or `null`, and both `true` and
  `false` of every boolean. Values the editor never writes are exempt, each
  with its reason in `build.ts`: `version` 4, text `fontStyle: normal` and
  `underline: false`, an SVG's `preserveAspect: false`, and `false` for the
  editor state's `fitToBox` and the image rendering's `invert`.
- a line of Appendix B that no type can express holds in no file
  (`checklist.ts`), such as a name longer than 256 characters, two resources
  with the same bytes or an id the v6 id pattern refuses.

The check mode then compares every file with the SDK's copy at
`.github/studio-sdk-ref`, byte for byte, and fails on a stale, missing or extra
file. A change to the editor's save path therefore shows up here: regenerate
the corpus, commit it in the SDK with its thermal records, and pin the SDK
(`npm run sdk:pin -- studio`).

## Lifetime

This tool lives only as long as the converter. It is deleted with
`tools/convert-v5` once E3 has converted the team's files (D6), together with
the `generate:v5-corpus` and `check:v5-corpus` scripts, the CI step that runs
the check, and the root `vite-node` and `typescript` devDependencies this
tool added (the editor package keeps its own `typescript`). The check
describes the v5 editor: once E3 changes `serializeDocument` to write v6, it
fails, and that is the moment to delete it, not to regenerate the corpus.
