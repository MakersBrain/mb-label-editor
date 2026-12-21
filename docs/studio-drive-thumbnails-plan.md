<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# MakersBrain Studio thumbnails in Google Drive

**Status** — Proposed for dev1. Start with a copy of the Atelier template.

A maker browsing Drive in grid view should be able to recognize a label by
its design. Saving a change in Studio should refresh the image on the same
`.mbs.json` file. Keep the existing file ID, Sheets mappings and **Open with**
workflow. Drive controls the full-screen viewer, which may still show JSON.

## 1. Check what Drive actually displays

The [Atelier Products template][template] is a 30 × 20 mm label with a QR
code, reference, description and price. On 19 December 2026, Drive reported
`application/json` and `hasThumbnail: false` for the existing file.

- [ ] Create a private test copy in dev1 using the existing `drive.file` grant.
      Leave the original and the spreadsheet mapping untouched.
- [ ] Render the label with synthetic values such as `DEMO-001`, `Tasse`
      and `30 €`. Attach the PNG to the copy as `contentHints.thumbnail`.
- [ ] Refresh Drive in grid view. Check the artwork visually alongside
      `hasThumbnail` and `thumbnailVersion`. A successful API response alone
      cannot tell us which image Drive displays.
- [ ] Move the price to the opposite side and save the copy again. Verify
      that the image changes, the file ID stays the same and Drive still opens
      the edited layout through **Open with → MakersBrain Studio**.

**Decision.** Continue only if both images appear in the grid. [Google
Drive can prefer its own thumbnail][hints]. If it does, record the result
and keep the existing PNG export as the fallback. Avoid creating a second
file on every save.

## 2. Render one safe image per explicit save

- [ ] In [the save session][session], take the same prepared snapshot used
      to serialize the file. Render a separate copy through the existing
      [SDK PNG exporter][sdk]. Keep the saved JSON and working draft intact.
- [ ] For templates and batches, strip records and cached row values before
      resolving fields. Use synthetic values for bound text and codes.
      Keep authored artwork and static text. If a safe sample cannot be
      rendered, skip the thumbnail. Never fetch linked data for a preview.
- [ ] Preserve the aspect ratio and add white padding so Drive can show the
      whole label. Aim for 1,600 pixels wide and keep the PNG at least
      220 pixels wide and under 2 MB. Encode the bytes as URL-safe Base64
      with MIME type `image/png`, without a data URL prefix.
- [ ] Generate once per confirmed Drive save. Skip rendering on local
      autosave, browse, open, print and cancellation. Discard the result
      if the user disconnects or changes account while it renders.

## 3. Attach the image to the document upload

Drive invalidates thumbnails when the file content changes. Pass the
optional thumbnail with each [content upload][uploads] so a second write
cannot change the version Studio just saved.

| Save path | Planned change |
| --- | --- |
| [New file or copy][files] | Add the hint to the multipart create metadata. Preserve the chosen name and parent. |
| [Linked file][files] | Send metadata and JSON in the same `PATCH`. Preserve the edit and version checks, resource key and returned version. |
| [Library labels and templates][library] | Pass the hint through `saveLabel` into [storage][storage]. Include it in multipart metadata or the initial resumable request. Keep existing library properties. |

- [ ] Share the metadata builder across these paths. Keep existing size
      limits and use resumable uploads for large payloads. Leave unrelated
      assets, settings backups, Drive permissions and the file format alone.
- [ ] If rendering fails locally, save the document without the hint.
      If Drive rejects the hint explicitly before writing, retry once
      without it. On an uncertain outcome, keep the current recovery flow
      so a retry cannot silently create a duplicate. Preserve unsaved edits.
- [ ] After a confirmed save without a preview, show a nonblocking message
      in the user's language. Use “Saved without a thumbnail” or
      “Enregistré sans miniature”.

## 4. Verify and release

- [ ] Extend the [Drive tests][tests] and [library tests][library-tests]
      with the shared [mock][mock]. Decode the PNG, check its dimensions
      and confirm that changing only a private row leaves the image identical.
- [ ] Cover create, copy, update, clean template, resumable upload, render
      failure, invalid hint, lost response, conflict, read-only access and
      cancellation. Verify that save status and subsequent edits stay correct.
- [ ] Repeat the grid check on dev1 in English and French. Confirm the
      Sheets add-on can still print a synthetic row from the saved copy.
      Update the [user guide][guide] with the observed Drive behavior.
- [ ] Roll out on subsequent saves only. To roll back, omit the hint and
      restore the existing upload paths. Existing documents need no migration.

## Studio packages (`.mbs`)

Epic E3 adds the zip package `.mbs`, with the media type
`application/vnd.makersbrain.studio+zip`
([plan 5.1][package], decided in story E1-20). The package may carry its
own `thumbnail.png` for file managers and a future thumbnail service
([package contract][contract], P18). Google documents no thumbnail made
from a zip's contents, and Drive uses an app's hint whenever it cannot make
its own: "If Drive can generate a thumbnail from the file, it uses the
automatically generated one and ignores any you might have uploaded. If it
can't generate a thumbnail, it uses the one you provide"
([upload thumbnails][hints]). So a package is handled the same way as a flat
file, and the grid check below confirms it before E3:

- Each explicit Drive save of a package attaches the PNG as
  `contentHints.thumbnail` in the same upload, as in section 3, and keeps
  the file ID. A large package takes the resumable path of section 3,
  where the hint goes in the initial request.
- The hint and the `thumbnail.png` entry are separate outputs. The hint
  follows section 2 (about 1,600 pixels wide, under 2 MB); the entry is at
  most 1,024 pixels on its long side and 512 KiB. E3 can render once from
  the safe snapshot of section 2 and scale the image down for the entry.
- Drive may show the zip's contents or no preview in its full-screen
  viewer, as it may show JSON for a flat file.
- Repeat the grid check of section 1 with a package copy before the E3
  release.

[template]: ../integrations/google-sheets/atelier-products.mbs.json
[hints]: https://developers.google.com/workspace/drive/api/guides/file-metadata#upload-thumbnails
[uploads]: https://developers.google.com/workspace/drive/api/guides/manage-uploads
[session]: ../apps/pwa/src/integrations/google-drive/session.svelte.ts
[sdk]: ../packages/studio-editor/src/engine/printer-sdk-adapter.ts
[files]: ../apps/pwa/src/integrations/google-drive/index.ts
[library]: ../apps/pwa/src/integrations/google-drive/library.svelte.ts
[storage]: ../apps/pwa/src/integrations/google-drive/storage.ts
[tests]: ../tests/browser/google-drive.spec.ts
[library-tests]: ../tests/browser/google-drive-library.spec.ts
[mock]: ../tests/browser/mock-drive.ts
[guide]: user-guide.md
[package]: universal-editor-plan.md#51-native-file-a-zip-package
[contract]: https://github.com/MakersBrain/mb-printer-sdk/blob/main/schema/studio-package.md
