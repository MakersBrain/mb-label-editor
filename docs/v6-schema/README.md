<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Studio document v6

The v6 document schema and its fixtures now live in
[mb-studio-sdk](https://github.com/MakersBrain/mb-studio-sdk), which is
their one owner. Story E1-03 of the [E1 stories](../stories/e1-v6-schema.md)
moved them from this folder to mb-printer-sdk at mb-studio commit `67a986b`:
the fixtures unchanged, the schema with only its `$comment` naming its new
README, and the README fitted to the SDK. Story E2-13 of the
[E2 stories](../stories/e2-sdk-split.md) moved them on to mb-studio-sdk with
their history. Do not copy them back: change them in mb-studio-sdk, then pin
the new commit here with `npm run sdk:pin -- studio`.

| What | In mb-studio-sdk |
| --- | --- |
| The schema, JSON Schema 2020-12 | [`schema/studio-v6.schema.json`](https://github.com/MakersBrain/mb-studio-sdk/blob/main/schema/studio-v6.schema.json) |
| The description that was this README: the fixtures, the mapping from today's model, the rules beyond JSON Schema, and the workshop questions W1 to W14 with their decisions and evidence | [`schema/studio-v6.md`](https://github.com/MakersBrain/mb-studio-sdk/blob/main/schema/studio-v6.md) |
| Documents the schema accepts | [`fixtures/v6/valid/`](https://github.com/MakersBrain/mb-studio-sdk/tree/main/fixtures/v6/valid) |
| Documents the schema rejects, each a valid one with one change | [`fixtures/v6/invalid/`](https://github.com/MakersBrain/mb-studio-sdk/tree/main/fixtures/v6/invalid) |

The links show the SDK's `main`. This repository builds against the Studio SDK
commit in `.github/studio-sdk-ref`, and the files at that commit are the ones
that count. With mb-studio-sdk checked out beside this repository, as CI does:

```sh
git -C ../mb-studio-sdk show "$(cat .github/studio-sdk-ref)":schema/studio-v6.schema.json
git -C ../mb-studio-sdk ls-tree -r --name-only "$(cat .github/studio-sdk-ref)" fixtures/v6
```

The SDK's CI checks the schema against the 2020-12 metaschema and every
fixture against the schema, in `crates/mb-studio-render/tests/schema.rs`.

The four known v5 labels, converted to v6 by story E1-18, are in
[`fixtures/v6/converted/`](https://github.com/MakersBrain/mb-studio-sdk/tree/main/fixtures/v6/converted),
each with the converter's report and the thermal record of what it printed
in v5, which E4 checks printing against. They stay after the converter is
deleted.

## Converting v5 files: the runbook

Decision D6 of the [universal editor plan](../universal-editor-plan.md)
converts every known v5 file once, with a converter that is then deleted;
Studio v6 does not open v5 files. Epic E3 follows this runbook when it
switches the editor to v6. Before that, the team makes the dry run below on
its own files. Nothing here replaces a file before E3.

### What is converted, and what is not

- The four known files of Appendix A of the
  [E1 stories](../stories/e1-v6-schema.md#appendix-a-v5-documents-and-writers):

  | File | Corpus name |
  | --- | --- |
  | `integrations/google-sheets/atelier-products.mbs.json` | `atelier-products` |
  | `integrations/google-sheets/example-label.json` | `example-label` |
  | `tests/fixtures/product-label.mbs.json` | `product-label` |
  | `packages/studio-editor/tests/fixtures/sdk-v5-text.mbs.json` | `sdk-v5-text` |

- The team's own v5 files in Google Drive, found as described below.
- Not converted: the v5 documents written inline in the unit and browser
  tests, which E3 rewrites as v6 tests; the SDK's own v4 and v5 fixtures,
  which test the v5 renderer that printing uses until C2; and the Drive
  files of users outside the team (D6), whose saved Sheets references fail
  in Review until they convert or replace the file.
- Not migrated: anything stored in the browser. The product owner decided on
  2026-12-21 that the library, the autosaves, the recent list and the
  `makersbrain.sheets.layout` key are not migrated, converted or exported.
  Studio v6 clears that storage, since it does not open v5 content, and
  users choose their Sheets library templates again: mappings saved against
  `library` templates stop working (see the
  [Sheets template contract](../../integrations/google-sheets/README.md#template-contract-for-v6-c3)).

### The converter

The converter is `tools/convert-v5` in mb-studio-sdk, at the commit that
`.github/studio-sdk-ref` pins, which includes story E1-18 (it has
`fixtures/v6/converted/`). Its README, `tools/convert-v5/README.md`, gives
every rule. Build it from a worktree of that commit, so the run uses exactly
the reviewed converter. Cargo runs inside the worktree, so that rustup
applies the toolchain the SDK's `rust-toolchain.toml` pins (Rust 1.98.0); in
a Nix shell, use one that provides that toolchain:

```sh
SDK_REF="$(cat .github/studio-sdk-ref)"
git -C ../mb-studio-sdk fetch origin
git -C ../mb-studio-sdk worktree add --detach ../convert-v5-sdk "$SDK_REF"
(cd ../convert-v5-sdk && cargo build --release --locked -p convert-v5)
CONVERTER="$PWD/../convert-v5-sdk/target/release/convert-v5"
```

It runs offline, never reads the clock and writes the same bytes on every
run:

```sh
"$CONVERTER" <input.mbs.json> -o <output.mbs.json> --report <report.json> --converted-at <time>
"$CONVERTER" <input-folder> -o <output-folder> --converted-at <time>
```

A folder run converts every `*.mbs.json` file directly in the folder and
writes `<name>.mbs.json` and `<name>.report.json` into the output folder.
The exit status is 0 when every file converted and 1 when one was refused
or could not be read or written; a refused file is named on stderr, and
nothing is written for it.

`--converted-at` is the time written for `createdAt` and `modifiedAt` when
the file has no valid time in its editor state (row H3), which happens only
to files that no Studio version saved. Without it such a file is refused,
and the message says so.

### The known files

1. Check that each file is still the one the converter was reviewed on: its
   bytes equal the corpus copy at the pinned commit,
   `../convert-v5-sdk/tools/convert-v5/fixtures/v5/<corpus name>.mbs.json`
   (`cmp`). On 2026-12-22 all four were identical at mb-studio `aa77697`.
2. Convert each one on its own, since a folder run skips
   `example-label.json`, which does not end in `.mbs.json`, with
   `--converted-at 2026-12-21T12:00:00Z`, the time of the reviewed outputs:

   ```sh
   mkdir -p ../converted
   "$CONVERTER" integrations/google-sheets/example-label.json \
       -o ../converted/example-label.mbs.json --report ../converted/example-label.report.json \
       --converted-at 2026-12-21T12:00:00Z
   ```

   Only `product-label` and `sdk-v5-text`, which have no editor state, use
   the time; the fixed one keeps them identical to the reviewed outputs.
3. Check that each document and report is byte-identical (`cmp`) to
   `../convert-v5-sdk/fixtures/v6/converted/<corpus name>.mbs.json` and
   `<corpus name>.report.json`. If one differs, stop: the file or the
   converter is not the one that was reviewed.
4. E3 then writes the converted documents over the four files, with the
   changes that the
   [Sheets README](../../integrations/google-sheets/README.md#template-files-that-e3-replaces)
   lists for the two templates.

### Reading the report

The report is a JSON object with one array, `notices`. Each notice has a
stable `code`, an English `message`, and, for a notice about one element,
`element`, its index in the v5 file's `elements` array, and `page`, the v6
page (always 0). A file with nothing to report has `{"notices": []}`. A
message may quote a short value that the conversion changed, such as an id
or a time, but never text, names, field values or resource bytes. The
converter sends the report nowhere.

Each code belongs to a row of Appendix C of the E1 stories, which says what
the converter did and why. The ones to look at closely:

| Code | What to check |
| --- | --- |
| `font.bitmap` | Text the editor showed in another family prints in the built-in bitmap face, which v6 then shows too. Expected in the two Sheets templates. |
| `document.id_derived` | The file had no usable editor id. A Sheets `library` reference to it must be chosen again. |
| `document.time_assumed` | The time is the `--converted-at` time. |
| `editor_state.field_invalid` | A field of the editor state that the editor ignored or clamped. On a fallback (the path ends in `.fallback` or names a field inside one), an element the editor showed as an editable shape converts as its SVG drawing: report it to the developer. |
| `colour.unparsed`, `image.crop_output_changes`, `text_path.dropped` | The label may look or print differently from what the editor showed. Open it after E3 and check. |
| any other | A value dropped, cut, merged or remapped, as Appendix C says. |

The known files report exactly this: one `font.bitmap` for each text of
the two Sheets templates (elements 1 to 3 of `atelier-products`, 1 to 4 of
`example-label`), and for `product-label` and `sdk-v5-text`, which have no
editor state, `document.id_derived` and two `document.time_assumed`.

A refused file gets a message on stderr instead of a report, and no output:

- `the file is not JSON: ...` or `the file is not a JSON object`: it is not
  a Studio file, or it is damaged. Leave it out of the list.
- `convert-v5 reads version 5 files only ...`: the file is not v5. A v4
  file opens in today's Studio, which saves it as v5; convert that.
- `the file says version 5 but is not a v5 document: ...` or `the file is a
  v5 document that the SDK refuses: ...`: today's Studio could not open it
  either. If it opens and saves after all, convert the saved file;
  otherwise record it as not converted.
- `the file has no RFC 3339 ...`: give `--converted-at`.
- `the file cannot be converted without changing what it prints: ...`: v6
  cannot hold a value of the file, and the reason names which one, by index
  or length, never by its value. Among them: a data field key, derived
  column name or quantity field longer than 128 characters (until schema
  change S13 raises the limit to 1,024), a DPI outside 72 to 2,400, a
  continuous label whose preferred minimum length is above its maximum or
  whose fixed length is 0 in fixed mode, a size beyond 100 m, a gradient of
  more than 32 stops, or QR data over 4,096 characters.
- `the converted document is not a valid v6 document ...`: the result failed
  v6 validation, and the message names each error's code, v6 field and v5
  element. In practice that is a template expression v6 refuses, an
  unclosed `{{` or an unknown transform such as `{{price | bogus}}`, in a
  text, a barcode or QR code's data or a derived column: today's Studio
  prints such text as typed without records, but cannot print any record
  of it. Or it is a document larger than the 16 MiB a flat `.mbs.json` may
  be (`document.too_large`), which only large images or fonts make; the
  message then lists the document's other errors too.

Fix a refused file in today's Studio (shorten the key, close or remove the
braces, correct the media), save it and convert it again, or record it as
not converted, with the reason. Record a file over 16 MiB as "needs a
package (E3)": the converter writes flat files only, and E3 writes such a
document as a `.mbs` package. Or make it smaller first, by replacing its
largest images in today's Studio with smaller ones.

### Before E3: the dry run

Before E3 starts, the team runs the converter over its real files, without
changing any of them, and reports what it finds while the converter can
still be fixed:

1. Find, list and download the files as in steps 1 to 3 of the next
   section.
2. Convert the download folder with any `--converted-at`.
3. Look for refusals, above all keys over 128 characters (until S13), DPIs
   outside 72 to 2,400 and preferred minimum lengths above the maximum, and
   for `editor_state.field_invalid` notices on fallbacks, which files saved
   by older Studio versions may carry. Read every other notice too.
4. Send the developer the codes, element indices and refusal messages; the
   files' content only when their owner agrees.

### The team's Drive files

E3 converts the team's files in Drive in place: it updates each file's
content and keeps its Drive file id, so everything that names the file by
its id keeps working: Sheets template references (`source: drive`),
resource origins from Drive, links, shortcuts and sharing. Never upload a
converted file as a new file, and never delete and recreate one: a new file
has a new id, and every reference to the old one breaks.

1. **Find the files.** Each team member searches the folders and shared
   drives they use, and the owner names any others, as decision D6 says.
   Studio saves its files as `<title>.mbs.json` with the type
   `application/json` (`packages/studio-editor/src/formats/files.ts`); older
   files and exports may end in plain `.json`, and files uploaded by other
   tools may have the type `text/plain` or `application/octet-stream`, which
   Studio's Drive picker also lists. With the Drive API, list the files with
   `files.list` and the query
   `trashed = false and mimeType = 'application/json'` (and the two other
   types), with `corpora=allDrives`, `includeItemsFromAllDrives=true` and
   `supportsAllDrives=true` so shared drives are searched too, and keep
   those whose name ends in `.json`. A file is a v5 Studio
   file when it is a JSON object with `"version": 5` and a
   `coordinateSystem` member; a v6 file has `"format": "makersbrain.studio"`.
2. **List them.** For each file record its Drive file id, name, folder,
   owner, `version`, `modifiedTime`, `sha256Checksum` and `headRevisionId`
   (`files.get` with
   `fields=id,name,parents,owners,driveId,version,modifiedTime,sha256Checksum,headRevisionId`
   and `supportsAllDrives=true`, which every call on a shared drive needs).
   A file on a shared drive has no `owners`: record its drive (`driveId`)
   instead.
3. **Download them.** Save each file's content (`files.get` with
   `alt=media`) into one folder as `<drive file id>.mbs.json`: names may
   repeat across folders, ids do not, and the folder run then writes each
   output under the id it belongs to. Keep this folder: it is the backup of
   the v5 content.
4. **Convert them.** Run the converter over the folder with one
   `--converted-at` for the whole run: the time the run starts, in UTC, in
   whole seconds, such as `2027-01-15T09:00:00Z`. Record it in the list.
5. **Review.** Read every report as above. Fix each refused file in today's
   Studio, then download and convert it again, or mark it as not converted.
6. **Update in place, at E3's switch only.** Today's Studio cannot open a
   converted file, and Studio v6 does not open a v5 file, so the update runs
   in one announced window, while nobody edits Studio files:
   1. deploy Studio v6 and the Sheets add-on version that E3 ships with it;
   2. right after, update every converted file as below. Until a file is
      updated, Studio v6 says it uses an old format;
   3. end the window when every file is updated or recorded as not
      converted.

   For each converted file:
   - check that it has not changed since it was downloaded: the same
     `version` and `sha256Checksum`. This is a check before the update,
     not a compare-and-swap, which `files.update` does not offer, so it
     holds only because nobody edits during the window. If the file
     changed, download and convert it again;
   - keep its v5 content: Drive deletes a file's earlier revisions 30 days
     after newer content is uploaded unless they are kept, so first read
     its `headRevisionId` (`files.get` with `fields=headRevisionId`) and
     mark that revision `keepForever: true` (`revisions.update`);
   - upload the converted bytes as the file's new content (`files.update`):
     `PATCH https://www.googleapis.com/upload/drive/v3/files/<id>?uploadType=media&supportsAllDrives=true`
     with `Content-Type: application/json`. The id, name, folder, sharing and
     app properties stay as they are. The converted file is a flat v6
     `.mbs.json` document, as the Sheets template contract requires, so the
     name and type stay right;
   - download it again, compare its SHA-256 with the converted file's, and
     open it in Studio v6.
7. **Roll back if needed.** If E3's switch is undone, a file goes back by
   uploading its v5 content the same way, `files.update` with
   `uploadType=media`: the backup from step 3, or the kept revision
   (`revisions.get` with `alt=media`). This keeps its id too. Roll the files
   back together with today's Studio, which cannot open the converted ones.
8. **Keep the record.** The list, with each file's outcome, the
   `--converted-at` time and the SDK commit, goes with E3's pull request.

E3 chooses the tool that makes these Drive calls, run with the account of
someone who may edit each file. Studio's own grant, `drive.file`, sees only
the files Studio opened, so it cannot find the others.
