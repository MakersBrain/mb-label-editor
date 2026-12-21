# MakersBrain font library

Open `dist/concepts/font-catalog/index.html` in Chromium. The page works
offline. Search names, collection names, catalog IDs, subsets, or review tags.
Select **More filters** to see failed loads or browse Google's original tags.
The Google filter sorts by the highest matching score across variations.
Select a font to see each score and its axes separately.

## Single Inspector prototype

After building the inspector, open `dist/concepts/single-inspector.html` in
Chromium. It opens on the proposed **Home**. Choose what you are making
(label, label sheet, page, card, poster or custom size), a template or a
data-first design from there. Choose **Templates** to open
one of nine example designs. The editor shows one inspector at a time.
The label name opens the document menu. On a phone, use the MakersBrain
mark instead. Press `?` in the editor for keyboard shortcuts.

Append a fragment to the URL to open an individual view.

| Fragment | What to try |
| --- | --- |
| `#home`, `#blank` | Start from Home, or open an empty 148 × 105 mm design without label settings. |
| `#home-new`, `#new-page`, `#new-sheet`, `#new-card`, `#new-poster`, `#new-custom` | U1: choose a type on Home, then a size. Each type sets the page size and a default output. |
| `#pages`, `#pages-size` | U2: the Pages panel of a three-page leaflet. Reorder by drag, by the grip on touch, or with Alt and an arrow key. |
| `#swatches`, `#swatch-pick`, `#spot` | U3: document swatches and spot channels, the fill picker, and a CutContour spot. |
| `#output`, `#output-new`, `#output-thermal`, `#output-sheet`, `#output-converted` | U4: output profiles, a new profile, thermal and label sheet settings, and a converted label's thermal profile with no printer model. |
| `#export-dialog`, `#review-print`, `#review-sheet` | U5: one export dialog for every format, and print targets in Review. |
| `#proof`, `#proof-thermal`, `#proof-sheet`, `#proof-cut`, `#import-pdf`, `#import-svg`, `#import-pptx` | U6: proofs per output, and what stays editable before a file is opened. |
| `#rows`, `#review`, `#datafirst` | Choose rows in **Data**, preview them in **Review**, or start with rows and pick a template afterwards. |
| `#assets`, `#asset-fonts`, `#asset-templates`, `#drive` | Open the Assets chooser from Design on Graphics, Fonts or Templates. `#drive` connects the sample Drive account and searches for “logo”. |
| `#new`, `#templates`, `#documents` | Start a label, browse examples, or open a saved design. |
| `#edit`, `#layers` | Select an object to edit it. Use Layers to rename, reorder, lock, or group objects. |
| `#media` | Choose stock or enter dimensions and bleed per edge. Toggle **Bleed** in the editor to hide the guide without changing the saved setting. |
| `#printers`, `#preview` | Switch printers and inspect the resulting dots. Artwork stays in millimeters. The printer sets the resolution for preview and printing. |
| `#print`, `#sheets`, `#history` | Try a simulated printer, download a sheet PDF, or review simulated jobs. |
| `#data`, `#batch` | Use **Records** to link CSV columns to objects and inspect one row. Review a batch. |
| `#import`, `#mbs-assets` | Import a file locally or browse the sample catalog. The optional server connection is read-only. |
| `#shortcuts` | Review keyboard commands. |

### Studio Home, Data and Assets

These screens are a proposal for MakersBrain Studio. Everything runs in
the page. No account, Drive or catalog request is made.

- **Home** asks what you are making: a label, label sheet, page, card,
  poster or custom size. It also offers a template, **Start with data** and
  **Open a file**. Each type sets the page size and a default output. Pages,
  cards and posters show no printer or label stock and export instead of
  printing. **Label setup** keeps the existing label stock flow.
- The document bar switches between **Design**, **Data** and **Review**.
  Data chooses rows with search and checkboxes. Review previews only the
  checked rows. Moving between the three keeps the document, the checked
  rows, the selection and the zoom. The Design panel for one row is
  **Records**.
- **Start with data** opens a 12-row inventory with no design yet. Check
  rows, then choose a template. Matching column names map automatically
  and the checked rows carry into Review.
- Open **Assets** from Home, from **All sources** in the graphics or font
  panel, or from **Add a logo** on an empty design. The **Template** card
  on Home opens it on Templates. Tabs switch between **Graphics**,
  **Fonts** and **Templates**. Fonts apply to the selected text or add a
  text box. A template opens as an independent copy. External fonts open
  the full font catalog. Sources are **This browser**,
  **My Drive**, **MakersBrain library** (built-in artwork and the sample
  `mbs-assets` catalog) and **External sources**. **Team assets** appears
  only after **Team configured** is checked.
- Search covers only connected sources and says which it skipped. Drive
  connects to a sample account when you press **Connect My Drive**. **Work
  offline** hides remote items except those saved offline. Actions follow
  the source. For example, team items are read-only and only local items
  can be removed.
- Each item has a key made of its source, account and item ID. The local
  and Drive logos share the item ID `logo` but stay distinct. An inserted
  graphic shows its source in the inspector. Escape or close returns to
  the same panel, zoom and focus.

### Rulers, guides and distances

Press **S** or select the magnet in the toolbar to open **Layout tools**.
The following examples use the Kitchen garden label.

- `#rulers` shows millimeters from the top left of the label. Shift+R toggles
  the rulers. They follow the label when you pan or zoom.
- `#guidelines` starts with two guides. Drag from the top ruler for a
  horizontal guide or from the left ruler for a vertical one. On touch
  screens you can also use **Vertical** or **Horizontal** and enter a
  position. Choose a guide to move, lock or delete it. Hidden guides do
  not attract objects. Guides are saved with labels and templates and
  scale with **Scale artwork to fit**.
- `#measure` opens **Measure**. Press M to reach it from the editor.
  Choose **Label edges** to see all four margins, or choose another layer
  to compare gaps and center distance. Measurements use the outer bounds
  of rotated objects and groups. Bleed is excluded. Layout aids never
  appear in print or export.

### Selection and object editing

The Garment care sample uses four laundry symbols to demonstrate selection
and layout. Shift-click objects, use **Select multiple**, or check layers
in **Layers** to make your own selection.

- `#reference` selects all four symbols and marks **Wash at 30°** as the
  reference. Choose an object in **Align to** or click a selected symbol
  with the Select tool. Try **Align middle**. The marked object stays put.
  **Selection** uses the outer bounds of the selection. **Label** moves the
  selection as a unit, preserving its layout.
- `#distribute` starts with a 2.5 mm gap. Choose Horizontal or Vertical to
  apply it. Three or more objects also support equal gaps or equal center
  distances. A group counts as one object. If a reference is set, spacing
  keeps it in place. The editor rejects changes that would leave the label.
- `#clipboard` opens the object menu. Use Ctrl+X, Ctrl+C and Ctrl+V
  (Command on macOS) to cut, copy and paste objects between labels in the
  same tab. Ctrl+Shift+V pastes in place. Right-click a blank spot on the
  label to paste there. **Fit and paste** scales oversized artwork only
  when requested. Editable fields still use the system clipboard.

The object clipboard clears on reload. Linked fields stay linked when
pasted back into the same label with the same data source. On another
label, the pasted objects use the values visible when copied.

The Basil seeds sample opens in three views. Switching between these views
keeps your edits to the sample.

- `#transform` opens **Transform** for the sprig. Drag the round handle to
  rotate, drag a corner to resize, or enter measurements in the inspector.
  Hold Shift for 15° rotation steps or a proportional resize. The chain
  button links the dimensions. X and Y measure from the label edges to the
  outer bounds of the rotated object. Width and height follow its own axes.
  QR codes stay square. Codes rotate in quarter turns to preserve the dot grid.
- `#canvas` centers the sprig at 200% with the hand tool active. Press H
  to toggle the hand, hold Space while dragging, or drag with the middle
  mouse button. The wheel zooms around the pointer. The percentages are
  relative to the fitted view. Click the percentage or press 0 to recenter.
  Panning and zooming leave the label size and thermal output unchanged.
- `#context` opens the selection menu. Right-click a layer or the empty
  canvas, press Shift+F10, or use **More actions** in Properties. On small
  screens the menu opens below the canvas. Escape closes it.

Three views share the Sierra Azul sample. Switch between them in the same
tab to keep your edits.

- `#text` opens **Text layout**. Bend the roaster name into an arc or switch
  to straight text to adjust wrapping and line spacing.
- `#path` opens **Edit path**. Drag the mountain peaks or use the coordinate
  fields to place points in millimeters.
- `#guides` opens **Snap** in **Layout tools**.
  Hold Alt while dragging to bypass snapping. Alignment guides and the
  grid stay off the printed label.

The Pine Ridge sample has four more entry points.

- `#image` opens **Adjust image**. Fit or fill the frame, zoom, then drag
  inside it to pan. Compare the original with thresholding or dithering.
- `#barcode` and `#qr` open the two code layers. The prototype uses the
  editor's Code 128, Code 39, EAN-13, UPC-A and QR encoders. Invalid values
  and codes that cannot fit at the selected resolution block output.
- `#export` opens **Export label**. Reach it from the document menu,
  thermal preview or Shift+E. The standalone prototype downloads the current
  record at 203, 300 or 600 dpi without changing the printer. PNG includes
  pixel density, PDF has one label-sized page, and SVG traces the thermal
  dots as paths. All three are flattened black and white copies.

## Printer settings and reusable designs

- `#calibration` opens **Printer calibration**. Select **Test pattern** or
  **My label**, then move the output one printer dot at a time. **Apply
  offsets** stores the adjustment for the selected printer model. It
  affects thermal preview and simulated print jobs, including batches.
  The design and exported files keep their original coordinates.
- `#templates` opens **Templates**. Search by name, collection or size,
  star a design, or save the current label in a named collection. Choose
  **Mine** to edit a template's name or collection. Templates open as
  independent copies. Linked fields keep the column names and use
  placeholders until a matching file is imported.
- `#recovery` opens **Draft recovery**. Autosave keeps up to five recent
  designs in this browser. Changes are saved after a short pause and when
  the page is hidden. Drafts with imported data or temporary assets last
  only in the current tab. **Restore a copy** leaves the saved label intact.
  Turning off autosave preserves existing drafts. When there are no drafts,
  the screen offers an example label.

**My labels** saves a copy of the design and its records in browser storage
for this origin. Labels that use session-only imports stay in the tab.
Batch printing checks the selected rows and simulates the output locally.
The shared upload preview never sends a file to the catalog.

## Print, sheets and history

Open **Print** to switch between the three output views.

- `#connection` demonstrates an offline printer. Select another connection
  or use **Simulate a printer state** to try an empty roll, unavailable
  service, missing browser permission or expired cloud session. Retrying
  simulates a successful connection and keeps the selected records and
  copy count. Nothing goes to a device.
- `#sheets` opens a six-record Kitchen garden example. Choose A6, A5, A4
  or Letter and set the orientation, minimum margin and gap. The grid
  centers the labels without resizing them. Select the first unused slot
  on page one to skip peeled labels. The standalone prototype downloads
  a multipage PDF at 300 dpi. Print at 100% scale. Printer offsets only
  apply to thermal jobs.
- `#history` lists the last ten simulated thermal jobs in the current tab.
  Reprint all selected rows or just the displayed row with a new copy
  count. Each job keeps a snapshot of its artwork, records, printer,
  connection and calibration. Clearing history or reloading removes the
  snapshots. Sheet downloads stay separate from the printer history.

## Local asset catalog

To browse a running asset catalog on `127.0.0.1:8766`, run
`node integrations/asset-catalog/serve-inspector.mjs` from the repository
root in the web dev shell. Open `http://127.0.0.1:4396/#mbs-assets` and
select **Server** to connect. The optional preview server proxies only
catalog reads. An access token stays in memory until disconnect or reload.

## Single Inspector font picker

Open `dist/concepts/single-inspector.html`, select a text object, then open
**Font**. Both the quick picker and **Browse library** use the reviewed
catalog. The same search logic also runs in the specimen gallery. It ignores
spacing, punctuation and accents and recognizes initials such as `RHD`.
When literal matches run out it checks for missing, extra, swapped and
mistyped letters. The style filter still applies. For example, Red Hat
Display is a sans serif. Choose **Search all styles** if the current filter
hides the family.

The local prototype keeps its original 18 bundled previews and loads
additional faces from the adjacent `font-catalog/faces` directory as needed.
Only browser-compatible entries appear. The four rejected files remain in
the specimen gallery. The generated stylesheets include the actual font
binaries, including private PrintMaster fonts. Keep the prototype directory
private. Do not deploy it or include it in a public release.

On first use of the font picker, the standalone prototype reads the last
Google family list from IndexedDB. If missing or at least 24 hours old, it
checks the [Fontsource Google Fonts list][list] without credentials. A
visible session checks for expiry hourly and when returning to the tab.
Offline and incomplete responses keep the last good list. After a failed
request, the picker retries when connectivity returns or at the next hourly
check. No background job runs while the prototype is closed.

The refresh adds family metadata alongside the pinned reviews. It leaves
reviewed files and tags intact. Select an **Online** family for a preview
of its default subset from the [Fontsource CDN][cdn]. **Save offline**
stores that download in this browser. Searches and label text stay local.
The standalone gallery and JSON export remain fixed review snapshots.

[list]: https://fontsource.org/docs/api/fonts
[cdn]: https://fontsource.org/docs/getting-started/cdn

## Reviewed collections

| Collection | Entries | Coverage |
| --- | ---: | --- |
| Google Fonts | 1,962 | One face per family, including variable fonts at their defaults |
| Nerd Fonts | 72 | One patched regular face per release archive |
| PrintMaster | 564 | Every font file in the private export |
| CLI bundles | 58 | All TTF files in the local font packages |
| Editor bundle | 26 | All TTF files in the editor font directory |

The 2,682 entries resolve to 2,648 distinct files. Files with identical
SHA-256 hashes share one review and keep all source identifiers. Different
versions of the same family can appear more than once. Chromium loaded 2,644.
Two pictogram families have metadata only. The other 2,646 reviews used
rendered specimens. These cover the visible samples, including native scripts
where available. They do not assess every glyph or every weight.

The agents extended the original PrintMaster vocabulary to 12 styles, 63
traits and 39 uses. The new traits include guidelines, dotted lettering,
typewriter and barcode. The **Christmas** chip, for example, searches the
reviewed uses. The separate Google filter includes all of Google's scores,
even very low ones. Eleven families have no Google tag records.

The source files for this snapshot are as follows.

- `font-sources.csv` records each public or bundled source, the file digest,
  sample text and retrieval location. The snapshot combines the
  [Google directory](https://fonts.google.com/metadata/fonts) with the
  [family tag table][google-tags]. YouTube Marquee appeared only in the
  latter. Files came from the pinned Google Fonts repository or Google Fonts
  CSS. Nerd Fonts uses [release v3.5.1][nerd] and its patched font tree.
- `font-reviews.csv` adds 2,094 unique reviews to the 554 in
  `printmaster-font-tags.csv`. Within each CSV cell, pipes separate tags.
  Update the review once for all sources of a file. New terms in the review
  automatically appear in the filters.
- `dist/concepts/font-catalog/fonts.json` contains the merged records and
  vocabulary. Each record has a `sha256`, review `tags`, search `aliases`,
  source-specific `ids` and an `origin`. Google records keep the complete
  35,230 entries under `sources[].google_tags`, including axes and scores.
  Hosted family IDs follow the MakersBrain asset catalog convention. Check
  the file hash before treating a different face as individually reviewed.

[google-tags]: https://github.com/google/fonts/blob/f8656d9819bfc7754f09a597410c58825a5efcfc/tags/all/families.csv
[nerd]: https://github.com/ryanoasis/nerd-fonts/releases/tag/v3.5.1

## Classify additions

Choose **Import fonts** to compare local TTF, OTF, WOFF or WOFF2 files.
The browser stores previews and metadata in IndexedDB. It does not upload
files or save font binaries. Select a new font to edit and confirm its tags,
or remove the import. A known file keeps its shared review.

For new files, the browser compares the shapes, spacing and ink coverage of
ten Latin characters with up to seven reviewed neighbors. Suggestions use
distance-weighted voting within the same spacing class. Fonts without a
usable comparison sample need manual tags. Suggestions are provisional,
especially for scripts that share similar Latin letters and for seasonal uses.

For a batch of new downloads, run the same classifier on a directory after
building the gallery. The JSON report groups relative paths by SHA-256.
Inspect `suggested` and `pending` results before adding reviews. The command
does not modify the source directory, review tables or live catalog.

```sh
nix develop --no-write-lock-file \
  "path:$HOME/projects-caddy/nix-dev-shells/web" -c \
  node integrations/asset-catalog/measure-fonts.mjs --classify ./incoming
```

## Rebuild the combined library

Run these commands from the editor project root with the private PrintMaster
export and sibling `mb-cli-printer` checkout present. The snapshot includes
two DejaVu Sans editor files from the local bundle. For missing local font
files, place the exact file in the cache using its SHA-256 digest from
`font-sources.csv` as its filename. The cache defaults to
`~/.cache/mbprint/font-review`. Add `--download` to the first Python call on
an empty cache to fetch missing public files. Downloads must match the pinned
digests. Keep the temporary path list private.

```sh
profile="path:$HOME/projects-caddy/nix-dev-shells"
src=../mb-print-asset-catalog/research/printmaster/remote-assets
dir=integrations/asset-catalog
work=$(nix develop --no-write-lock-file "$profile/makersbrain" -c mktemp -d)
nix develop --no-write-lock-file "$profile/makersbrain" -c \
  python3 -B "$dir/build_library.py" "$src" --paths > "$work/paths.json"
nix develop --no-write-lock-file "$profile/web" -c \
  node "$dir/measure-fonts.mjs" < "$work/paths.json" > "$work/browser.json"
nix develop --no-write-lock-file "$profile/makersbrain" -c \
  python3 -B "$dir/build_library.py" "$src" --measurements "$work/browser.json"
nix develop --no-write-lock-file "$profile/web" -c \
  node "$dir/test-library.mjs"
```

To build the private picker and standalone prototype, use the same path
manifest and the project's installed Node dependencies. This adds about
2.55 GiB under `dist/concepts/font-catalog`. The prototype builder writes
`dist/concepts/single-inspector.html`. Pass a different HTML filename to
every Node command to preserve a local prototype. Browser checks use a
stubbed network for repeatable cache and failure tests.

```sh
nix develop --no-write-lock-file "$profile/makersbrain" -c \
  python3 -B "$dir/build_picker.py" "$work/paths.json"
nix develop --no-write-lock-file "$profile/web" -c \
  node "$dir/build-inspector.mjs"
nix develop --no-write-lock-file "$profile/web" -c \
  node "$dir/test-picker.mjs"
nix develop --no-write-lock-file "$profile/web" -c \
  node "$dir/test-inspector.mjs"
nix develop --no-write-lock-file "$profile/web" -c \
  node "$dir/test-studio.mjs"
nix develop --no-write-lock-file "$profile/web" -c \
  node "$dir/test-u1-u6.mjs"
```

`test-u1-u6.mjs` opens every U1 to U6 view at four sizes. Set `SHOTS` to a
directory to save a screenshot of each.

## PrintMaster review

The review covers the PrintMaster font assets in MakersBrain catalog revision
`41a38a392a2b981c`. `printmaster-font-tags.csv` holds one row per distinct
SHA-256 digest and all associated catalog IDs. The source export contained 569
entries, of which five were PNG images. The remaining 564 files represented
554 distinct fonts.

### How to read the tags

Three agents inspected numbered specimens rendered from the actual fonts. One
agent defined the shared vocabulary. Each font received one primary style, a
set of visual traits, and suggested uses. A second pass checked seasonal
matches, symbol fonts and unusual glyphs. The resulting vocabulary contains 12
styles, 51 visual traits and 38 uses. These are editorial judgments for
discovering fonts. They do not measure print quality.

The CSV uses a pipe to separate values within a cell. `weight` and `italic`
come from font metadata. `digit_outlines` records whether all ten ASCII digits
had outlines. Four faces lack numeral outlines. The notes identify those faces
and other observed issues. `chromium` records whether Chromium 156.0.8078.47
could load the embedded face using the editor's import and canvas registration
path. A successful load does not verify every glyph, language or printer.

### Rebuild the PrintMaster results

Run from the editor project root with the matching private PrintMaster export
available.

```sh
nix develop --no-write-lock-file \
  "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c \
  python3 -B integrations/asset-catalog/build_font_catalog.py \
  ../mb-print-asset-catalog/research/printmaster/remote-assets
```

The builder checks IDs and font digests against the review. Changed files need
a new review. The script regenerates the outputs from existing annotations. It
makes no model calls.

The output directory is `dist/concepts/printmaster-fonts/`.

- `index.html` is a self-contained, offline specimen browser. The default view
  shows the 550 distinct faces that loaded in Chromium. Select a specimen for
  its tags, notes and asset IDs.
- `fonts.json` contains all 554 records, tag counts, aliases and the list of
  excluded images.
- `printmaster-font-classifications.json` contains 560 compatible asset
  records keyed by original PrintMaster URL. Ten files duplicate other
  entries, so their IDs share the same visual tags.

### Catalog integration

The classification file is an addition to the PrintMaster export. Merge its
`classifications` entries by URL with the existing graphics classifications
during the private export process. Preserve existing records and regenerate
the export manifest. The catalog reads those entries via its asset index with
provider `printmaster` and category `font`. Search aliases include `xmas` and
`signage`. No live server settings or existing exports are changed by this
builder.

Keep the generated URL mappings and specimen page local. The outputs contain
no font binaries.
