<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# MakersBrain Studio roadmap

**One developer builds, deploys and supports Studio.** The first release
needs no new backend or infrastructure. Keep the existing PWA, asset catalog,
GitHub Actions and deployment process. Rename to Studio first, as in
step 3, then port the reviewed UI redesign in `mb-studio`.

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

**Progress (20 December 2026).** The sources are in place without UI
changes. [asset-sources](../packages/studio-editor/src/sources/)
holds the contract, the registry with `searchSources`, and adapters for
This browser (IndexedDB library, shipped artwork and fonts, saved designs as
templates) and for each external resource connection: the default catalog
connection is the MakersBrain library, with graphics and the full font
catalog searched in place, and other connections are external sources. The
[Drive adapter](../apps/pwa/src/integrations/google-drive/asset-source.ts) stays in the
PWA; it connects only through `connect()`, and Save offline writes the
verified file to the Drive cache. Inserted resources record `origin`
(`{ key, source }`), saved in `.mbs.json` as the optional `resourceOrigins`
map inside `makersbrain.editor:state` without the account part of the key
(`drive::fileId`), so shared files never name the account; the artwork
stays embedded. Catalog
URL and token load through `loadExternalResourceSettings`, whose
`catalogServer()` and `setCatalogServer()` serve Storage and sync.

**Progress (20 December 2026, later).** The PWA now builds the registry from
these sources and shows the Assets chooser (UI port stage 4) on the Assets
page and from Home. This browser, My Drive (listed but skipped until the user
connects it), the MakersBrain library and the other connections answer one
search. Local inserts keep working while Drive is disconnected or the catalog
is unreachable. Drive **Save offline** uses the adapter's cached copy.
**Storage and sync** holds the catalog server URL and token, the external
connections and the My Drive library setup.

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

## 3. Rename to Studio before the UI port

Nobody uses the `labels` hosts yet. Skip data migration, redirects and
compatibility with older files. Do this before the UI port, so every
service is registered once, under the Studio name.

- [ ] Rename the product to **MakersBrain Studio** and the repository to
      `mb-studio`. Update references in CI, image signing, the Pages base
      path, the web app manifest, documentation and tests. Keep the npm
      package and Sheets add-on identifiers unless they are renamed on purpose.
- [ ] In `../mb-infra`, rename the `labels` service to `studio`: the
      Cloudflare edge and Toxora tunnels, DNS records, guest VMs, Ansible
      service names and the public container. Serve
      `studio.staging.makersbrain.net` and `studio.makersbrain.app`.
      Remove the `labels` hosts instead of redirecting them.
- [x] Register the Studio origins with Google sign-in and the Drive
      [Open with][launch] URL.
- [ ] Allow the Studio origins for the Sheets add-on, the asset catalog
      and printer access. `mb-infra` already lets the catalog accept both
      editors. Remove the `labels` origins everywhere in phase 2.
- [ ] Convert the one existing Studio file to the current format. Remove
      the import paths for older formats and their fixtures.
- [ ] Deploy to staging, then production, with the existing [release
      process][deploy] and the required GitHub `verify` check. Test Drive
      launch, Sheets review, the Pages path, offline reload, PDF size and
      printing.

Then port the reviewed redesign: the editor layout with Design, Data and
Review, Home and blank designs, then the Assets chooser with step 1.

## 4. Open and edit PDF and Illustrator files

Build the stages in order. Each one can ship on its own. Work in the
browser and offline, without a conversion service. Start from the current
[file import][imports] and the [pdf-lib output][pdfout]. EPS is out of scope.
The [universal editor plan](universal-editor-plan.md) now covers **Add pages**
and **Export and edit PDFs**, and builds the other stages as format adapters.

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
- 2026-12-19 — Rewrote step 3: rename to Studio before the UI port, with
  no data migration. The Studio prototype is on branch `studio-prototype`.
- 2026-12-19 — Merged the Drive, Studio host and prototype work into
  `main`. `mb-infra` adds the Studio service next to `labels` (phase 1,
  not applied). Google origins are registered. Next: apply phase 1 in
  staging using `mb-infra/docs/toxora.md`.
- 2026-12-20 — Applied phase 1 to staging with `mb-infra` at `cf89b79`.
  [Studio](https://studio.staging.makersbrain.net) and Labels serve editor
  digest `sha256:5d450b5cb0e4bf236e14d08af9d206215e6e2b9d024ea04c890fa8f30d67106d`.
  Catalog search passed. A simulated Sheets dialog sent two sample rows to
  the hosted editor and exported three 30 × 20 mm PDF pages. A synthetic
  Drive launch opened the regular editor and left the query intact.
  Release a signed Drive-enabled build and repeat that test before using
  real files. See the [thumbnail plan](studio-drive-thumbnails-plan.md)
  for grid previews. Production needs its initial Toxora setup before
  the Studio-only migration can run.

[library]: ../packages/studio-editor/src/ui/assets/asset-library.svelte.ts
[drive]: ../apps/pwa/src/integrations/google-drive/
[test]: ../tests/browser/google-drive-library.spec.ts
[provider]: ../packages/studio-editor/src/sources/external-resources/types.ts
[changes]: ../CHANGELOG.md
[sheets]: ../tests/browser/google-sheets.spec.ts
[launch]: ../DEPLOYMENT.md#open-with-makersbrain-studio-in-drive
[deploy]: ../DEPLOYMENT.md#independent-github-release
[imports]: ../packages/studio-editor/src/formats/imports.ts
[pdfout]: ../packages/studio-editor/src/output/print/batch-pdf.ts
[pdfcraft]: https://github.com/storytold/pdfcraft
[vectorcraft]: https://github.com/storytold/vectorcraft
