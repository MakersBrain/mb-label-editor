<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# MakersBrain Studio roadmap

**One developer builds, deploys and supports Studio.** The first release
needs no new backend or infrastructure. Keep the existing PWA, asset catalog,
GitHub Actions and deployment process. Work in `mb-label-editor` until the
UI redesign is ready.

**Next task** — In the existing Assets panel, insert a local logo and a
Drive logo through the same controls. Use the [library code][library],
[Drive integration][drive] and [browser test][test]. Start with a synthetic
account and two sample logos.

## 1. Ship the library first

| User choice | Where the files live |
| --- | --- |
| This browser | Existing IndexedDB library, drafts and autosaves. No sign-in. |
| My Drive | Optional personal storage in a folder the user chooses. Use Drive's own sharing controls. |
| Shared assets | Existing `../mb-print-asset-catalog` service. Use `mb-asset` as its future name. Keep the current API and deployment. |

- [ ] Reuse the current [provider interface][provider] for browsing,
      searching and inserting assets. Show actions supported by the selected
      source. Keep local work usable when Drive or the catalog is unavailable.
- [ ] Keep saves explicit. Embed permitted artwork in portable designs so
      they still open offline. Never copy a personal folder to shared storage
      automatically. Check the [current file work][changes] before changing
      `.mbs.json`, legacy imports or Drive **Open with**.
- [ ] Test insertion on desktop and touch, reopening from Drive on another
      device, and exporting a local copy offline. Check that [Sheets][sheets]
      still opens Review and **Edit labels** preserves the template and rows.

**Ship here.** Users can already share files through Drive. The next step
is independent of the rename.

## 2. Add S3 only when shared assets need it

When replacing catalog files on the server becomes routine manual work,
use a managed S3-compatible bucket for curated shared assets.

- [ ] Add a private bucket through the existing `../mb-infra` configuration.
      Keep staging and production access separate. Only the publishing
      command can write. The catalog reads objects using server credentials.
- [ ] Publish approved files and a small index together under a versioned
      path. Point the existing catalog at that version. Keep its current
      search and delivery API. Leave personal files and spreadsheet rows out.
- [ ] Rehearse publishing a sample logo and rolling back by selecting the
      previous version. Document both commands in the catalog README.

Defer a separate service, database, upload dashboard, sync workers and
custom team accounts until a specific workflow needs them.

## 3. Rename after the UI redesign

- [ ] Rename the product to **MakersBrain Studio** and the repository to
      `mb-studio`. Keep the npm package and Sheets add-on identifiers stable.
      Check repository references in builds, image signing and deployment.
- [ ] Rehearse on `studio.staging.makersbrain.net` before switching to
      `studio.makersbrain.app`. Update allowed origins for Google, the
      catalog and printers. Test [Drive launch][launch] and Sheets mappings.
- [ ] Keep the old `labels` hosts accessible. Browser drafts stay on the
      original origin. Test exporting and importing documents, templates
      and private collections before redirecting users.
- [ ] Test the old and new Pages paths, installed PWA updates, offline
      reload, PDF size and printing. Use the existing [release process][deploy]
      and required GitHub `verify` check. Roll back by restoring the previous
      release and routing.

## 4. Open and edit PDF and Illustrator files

Build the stages in order. Each one can ship on its own. Work in the
browser and offline, without a conversion service. Start from the current
[file import][imports] and the [pdf-lib output][pdfout]. EPS is out of scope.

Before writing new parsers, evaluate the Rust crates from ArtCraft.
[PdfCraft][pdfcraft] covers PDF objects, editing, page organization, forms,
fonts and export. [VectorCraft][vectorcraft] imports SVG, PDF and `.ai`
files, including legacy version 7 files with their layers. Both are
licensed MIT or Apache-2.0 and build for WebAssembly. Prefer depending on
pinned crates through the `../mb-printer-sdk` WebAssembly build. If code
is copied, keep its license notices and record its origin and revision.
Both projects change daily, so test each pinned revision against our fixtures.

- [ ] **Edit artwork.** Import PDF pages, Illustrator `.ai` files with PDF
      content and Inkscape SVG layers as editable groups of paths, images
      and text. Keep fills, strokes, clipping, layer names and hidden or
      locked layers. Let users ungroup, recolor, move and delete objects.
      **Change picture** replaces an image within the same frame. Imported
      text becomes editable Studio text in the embedded or closest font.
      If an `.ai` file has no PDF content, say so and offer to place a
      preview as one object.
- [ ] **Add pages.** Let a document hold several pages, each with its own
      size. Add, duplicate, delete and reorder pages by dragging, with the
      keyboard and by touch. Agree the page model with `../mb-printer-sdk`
      before changing `.mbs.json`. Keep single-page labels, record batches
      and sheet printing working.
- [ ] **Export and edit PDFs.** Export vector pages at their physical
      size with selectable text and embedded font subsets. Embed the Studio
      document so Studio can reopen the export with full editing. Open other
      PDFs through the artwork import. When saving, keep pages the user did
      not change.
- [ ] **Fill and sign forms.** Fill text, checkbox, radio and choice
      fields, and offer to flatten them. Sign with a visible drawn, typed
      or image signature placed on the page or in a signature field.
      Certificate-based digital signatures are deferred. Do not describe
      a visible signature as a digital signature.

Test with synthetic PDFs, `.ai` files and Inkscape SVGs. Check page sizes
and order, text extraction, form values and signatures in a second PDF
reader. Check that a reopened Studio PDF matches the original design.

## Handoff

Check off completed work here. Leave one dated line with the commit,
what passed and the next task. Keep credentials and user files out of it.

- 2026-12-19 — Planning only. Start by testing local and Drive logos in step 1.
- 2026-12-19 — Added step 4 for PDF, Illustrator and Inkscape editing,
  multipage documents, forms and visible signatures. EPS and certificate
  signatures are excluded. Evaluate PdfCraft and VectorCraft first.

[library]: ../packages/label-editor/src/lib/asset-library.svelte.ts
[drive]: ../apps/pwa/src/google-drive/
[test]: ../tests/browser/google-drive-library.spec.ts
[provider]: ../packages/label-editor/src/lib/external-resources/types.ts
[changes]: ../CHANGELOG.md
[sheets]: ../tests/browser/google-sheets.spec.ts
[launch]: ../DEPLOYMENT.md#open-with-makersbrain-studio-in-drive
[deploy]: ../DEPLOYMENT.md#independent-github-release
[imports]: ../packages/label-editor/src/lib/imports.ts
[pdfout]: ../packages/label-editor/src/lib/print/batch-pdf.ts
[pdfcraft]: https://github.com/storytold/pdfcraft
[vectorcraft]: https://github.com/storytold/vectorcraft
