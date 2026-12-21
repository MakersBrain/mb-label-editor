<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# MakersBrain Studio redesign handoff

**19 December 2026 · Prototype stage.** The user chose the first proposal,
**Single Inspector**, because the original editor showed too many controls
at once. Keep the canvas prominent and reveal tools as the task changes.
The user wants an interactive prototype first, reviewed in groups of three
areas. **Studio Home, Design and Assets** are now in the prototype and
await review. See [Review status](#review-status).

Read the [Studio roadmap](mb-studio-plan.md) for product scope and milestones.
The code uses the Studio name. The GitHub repository becomes `mb-studio`;
local checkouts may keep the old directory name until then. The user wants a general-purpose, Canva-style creation experience.
Labels are the first supported workflow. Keep label-specific capabilities
available within that workflow.

## What exists today

The [Single Inspector source](../integrations/asset-catalog/single-inspector.html)
is a standalone HTML prototype. The production Svelte editor still has its own
UI. The prototype opens on the proposed Studio Home. Label flows still use
label-specific names, Preview and Print. Blank designs use design names and
Export. The production app already has [Data and Review](data-view-plan.md).

Open [the local prototype](http://127.0.0.1:4396/#edit) with the preview
server running. Change the URL fragment to inspect a sample. The
[prototype guide](../integrations/asset-catalog/README.md#single-inspector-prototype)
describes the controls and sample data.

| Area | Open these views | What works in the prototype |
| --- | --- | --- |
| Studio proposal | `#home`, `#blank`, `#rows`, `#review`, `#datafirst`, `#assets`, `#asset-fonts`, `#asset-templates`, `#drive` | Home, neutral blank designs, Design/Data/Review switching, data-first start and one Assets chooser for graphics, fonts and templates. |
| Starting and saving | `#new`, `#templates`, `#documents`, `#recovery` | Nine examples, independent template copies, local saves and draft recovery. |
| Editing | `#edit`, `#layers`, `#text`, `#image`, `#path` | Contextual properties, groups and locks, curved text, image adjustment and path nodes. |
| Assets | `#import`, `#mbs-assets` | Local import, font picker, searchable library, sample catalog and optional read-only server. |
| Size and layout | `#media`, `#guides`, `#rulers`, `#guidelines`, `#measure` | Stock and custom dimensions, per-edge bleed, snapping, guides and distances. |
| Objects and canvas | `#transform`, `#canvas`, `#context`, `#clipboard`, `#reference`, `#distribute` | Rotate and resize, pan and zoom, object menus, same-tab clipboard, reference alignment and spacing. |
| Variable content | `#data`, `#batch`, `#barcode`, `#qr` | CSV mapping, record selection, batch preview and code validation. |
| Output | `#printers`, `#preview`, `#print`, `#export`, `#sheets` | Printer-specific preview, flattened thermal PNG, SVG and PDF downloads, and multipage sheet PDFs. |
| Printer operation | `#calibration`, `#connection`, `#history` | Offset controls, failure and retry states, simulated jobs and reprints. |
| U1 New by type | `#home-new`, `#new-page`, `#new-sheet`, `#new-card`, `#new-poster`, `#new-custom` | Home asks what you are making. Each type offers sizes and sets the page size and a default output. Custom size takes a unit, pages and bleed. |
| U2 Pages | `#pages`, `#pages-size` | Thumbnails at one scale, add, duplicate, delete, a size per page, reorder by mouse, touch grip or Alt and an arrow key, and paste in place on another page. |
| U3 Swatches and spots | `#swatches`, `#swatch-pick`, `#spot` | Global swatches used by fills and strokes, spot channels with a role, CutContour for print and cut, and how each swatch prints on a chosen output. |
| U4 Output profiles | `#output`, `#output-new`, `#output-thermal`, `#output-sheet`, `#output-converted` | Choose, create and set the default output. Settings follow the kind, a label sheet prints one page and a converted label names no printer model. The printer or route is kept on the device. |
| U5 Export and print | `#export-dialog`, `#review-print`, `#review-sheet` | One export dialog for every format with a live preview. Review prints to the system dialog, a thermal printer or a label sheet. |
| U6 Proof and import | `#proof`, `#proof-thermal`, `#proof-sheet`, `#proof-cut`, `#import-pdf`, `#import-svg`, `#import-pptx` | A read-only proof per output, and a notice of what stays editable, changes or is left out before a file opens. |

Physical printing and shared uploads are simulated. The optional
`mbs-assets` adapter reads the local catalog on port 8766. Local imports
and some drafts can be tab-only. Do not promise durable storage, team
publishing or full-color Studio export based on this demo.

### Git checkpoint

- The last commit touching the prototype was `88c8ac1` (templates, recovery,
  calibration, connection failures, sheets and print history). Earlier
  checkpoints include `9586202`, `b59da4c` and `3632d63`.
- At handoff, nine additions are **in the working tree**. These are transforms,
  canvas navigation, context menus, clipboard, distribution, reference
  alignment, rulers, draggable guides and measurement. Preserve the changes
  in `integrations/asset-catalog/` in `single-inspector.html`,
  `inspector-tools.mjs`, `test-inspector.mjs` and `README.md`.
- The Studio screens were added later, also uncommitted. They touch
  `single-inspector.html`, `README.md` and `test-picker.mjs`, and add
  `test-studio.mjs`. The picker test now opens `#new` because Home is the
  default landing page.
- Check the working tree before editing. Concurrent work includes Drive,
  `.mbs.json`, deployment and the roadmap itself. Keep unrelated changes
  out of prototype commits. Both this handoff and the roadmap were new
  files at the time of writing.

## Design rules to carry forward

1. **Give the artwork the most space.** Use a short document bar, a narrow
   creation rail, a neutral work surface and one contextual inspector.
   Properties and Layers share that inspector. Choosing a tool replaces its
   contents. Give deeper tasks a clear way back. Avoid stacking permanent
   asset, layer, printer and property columns.
2. **Make the common action obvious.** Give the current task one primary
   action. Put the most useful controls for the selected object first.
   Keep advanced settings in named sections. Pair direct manipulation with
   precise fields. For example, dragging a corner and entering a width
   should operate on the same selection.
3. **Preserve context.** Returning from a picker or preview should restore
   the working design, selection, zoom, pan and keyboard focus. Preserve
   unsaved edits, row choices and mappings across Design, Data and Review.
   Keep the direct Sheets-to-Review path and **Edit labels**.
4. **Separate document size from output.** For labels, edit in millimeters.
   Show size in the document bar and offer presets or custom dimensions.
   Make scaling artwork an explicit choice. Printer choice sets thermal
   preview and print DPI. Export can choose its own resolution. Changing
   either must leave the design's physical dimensions and positions intact.
   Apply calibration only to the selected printer's preview and job.
5. **Keep aids optional.** Edit bleed amounts per edge in size settings.
   The editor's **Bleed** switch only changes guide visibility. Hiding it
   must preserve the amounts. Rulers, guides, grid, measurements, selection
   outlines and handles stay out of output. Keep precision tools easy to
   find without covering the artwork by default.
6. **Support mouse, keyboard and touch.** Label icon buttons, show focus,
   provide a visible alternative to right-click and dragging, and let
   Escape dismiss temporary UI. Keep native text editing shortcuts intact.
   The prototype exposes shortcuts with `?` and object actions with Shift+F10.

### Visual baseline

Reuse the `.mbx` CSS variables in the prototype. These are the current
values to start from when designing the next screens.

| Detail | Current treatment |
| --- | --- |
| Surfaces | Warm neutral panels on a slightly darker desk. Light panel and desk use `#fffefd` and `#efefed`. Dark uses `#211e1c` and `#302d2b`. |
| Emphasis | Copper primary action and focus color `#ab4925` in light mode, `#f19770` in dark. Use the soft highlight for active tools and `#dc6235` for canvas selection. |
| Type and icons | Inter with system fallbacks, 13 px base, 12 px secondary text. Georgia wordmark. Simple 17 px outline icons with 1.75 px strokes. |
| Spacing | 7 px control radius, fine dividers, restrained elevation. Desktop bar 60 px high, rail 57 px wide, inspector `clamp(265px, 28cqi, 320px)`. |
| Small screens | At a container width of 700 px or less, move tools into a horizontal row and the inspector below the canvas. Keep the document menu on the brand mark. |
| Input | Base controls use a 34 px target. Coarse pointers use 44 px targets and 16 px field text. Check the actual hit areas in narrow layouts. |

## Next design review

These screens are built in the prototype. **S1, one library across
existing sources, is the first implementation milestone** in the roadmap.

1. **Studio Home.** Offer a blank design, a template, recent work and a
   data-first entry. Use design-level language for shared actions. Put
   stock, printer models and thermal settings inside the relevant flows.
2. **Design workspace.** Reuse Single Inspector. Try a neutral blank
   canvas alongside a label template to expose assumptions about labels.
   Make Design, Data and Review easy to reach. Use **Data** to choose rows
   and **Records** in Design to inspect a row. Check that opening Review
   and going back preserves the document and selected rows.
3. **Assets.** Open the same chooser from Home and Design. Distinguish
   **This browser**, **My Drive**, **MakersBrain library** (including the
   existing `mbs-assets` catalog) and **External sources**. Show **Team
   assets** only when configured. Offer actions supported by the source.
   Keep local assets usable offline. Connect Drive on explicit request
   and skip searches against disconnected sources.

Start S1 by tracing one local logo through [AssetPanel](../packages/studio-editor/src/ui/components/AssetPanel.svelte)
and [asset placement](../packages/studio-editor/src/sources/asset-placement.ts),
then one Drive logo through [DriveBrowser](../apps/pwa/src/integrations/google-drive/DriveBrowser.svelte)
and [placeAsset](../apps/pwa/src/integrations/google-drive/assets.ts). Reuse the
[provider contract](../packages/studio-editor/src/sources/external-resources/types.ts)
and [library state](../packages/studio-editor/src/ui/assets/asset-library.svelte.ts).
Test both logos in the same chooser with a synthetic account, including
identical item IDs from different sources. Disconnect Drive and verify
local insertion still works. S1 requires no S3 setup.

### Review status

Built on 19 December 2026 and awaiting the user's review.

- **Home** has four starting points, recent work and an Assets entry.
  Blank designs offer postcard, square and custom sizes. Label stock and
  printers stay in the Label flow and Review.
- **Design** shows a Design, Data and Review switch in the document bar.
  On phones it moves to its own row under the bar. The Design panel is
  named **Records**, matching production. A blank design hides the printer,
  the thermal Preview and Print, says **Page** instead of **Label** and
  exports instead.
- **Data** is a full view with search, checkboxes, **Show selected** and a
  row preview. Its primary action reads **Review N labels**, or **Choose
  template** before a design exists. Review and Design keep the checked rows.
- **Assets** is one chooser for Home and Design. It searches only
  connected sources and names the skipped ones. Drive connects to a
  synthetic account on request. Prototype switches simulate offline use
  and a configured team. Keys are `source:account:itemId`, and inserted
  graphics record their key and show their source.

Decided on 19 December 2026:

- Home replaces New label as the landing page in production too.
- The Assets chooser covers **Graphics**, **Fonts** and **Templates** with
  the same sources. This is now in the prototype. The Home **Template**
  card opens the Templates tab. The template manager stays available for
  saving, starring and folders. External fonts open the full font catalog.
- The Drive and `.mbs.json` work is being deployed to Google Cloud
  separately. Roadmap step 1 in the production editor is assigned to
  another contributor. Leave both alone here.

Open questions, with proposals from 20 December 2026. The first awaits the
user's decision; the second and third are accepted and implemented:

1. Should Review for a design without data open Export directly, or a
   general preview first? Export still produces the thermal PNG, SVG and PDF.
   **Proposal: open Export directly, as the prototype does.** Show the
   page preview inside Export, so a separate preview step adds nothing.
   A label without data keeps the printer preview, because Print needs it.
2. Should **Save offline** copy a Drive item into This browser as a new
   item, or stay a cached copy of the Drive item as it is now?
   **Accepted and implemented: keep the cached copy.** The key stays
   `drive:account:itemId`, so the item is not duplicated and Drive stays the
   source of truth. A newer Drive revision replaces the copy when Drive is
   connected. Designs already embed the artwork they use, so they open
   offline either way. Keep cached copies when Drive disconnects. Remove
   them when the user removes the account. Add **Copy to This browser**
   later only if someone needs an independent copy.
3. Retire the older full Library once the chooser can search the whole
   font catalog? It still serves `#mbs-assets` and the full font list.
   **Accepted and implemented: yes, and do not port it.** Before removing it from the
   prototype, the chooser needs three things. It must search the full font
   catalog in place, instead of opening the Library. It must list
   `mbs-assets` under MakersBrain library. Server settings must move to
   **Storage and sync**. Production then gets only the chooser, in stage 4
   of the [UI port plan](mb-studio-ui-port-plan.md). All three are done,
   and stage 4 is complete.

### U1 to U6 review status

Built on 21 December 2026 for section 10.4 of the
[universal editor plan](universal-editor-plan.md). Reviewed on the same day:
the product owner accepted the prototype and the recommended answer to each
of the 14 open questions below, which are now decisions.
Only the prototype changed. The profile fields follow the
[E1 stories](stories/e1-v6-schema.md): printer models and media presets are
catalogue ids (E1-08), a binding to a printer is kept on the device per
design and output (E1 question 6, decided), and every output carries
`raster: { dither, threshold }` (S1, decided in E1 question 2).

The leaflet sample has a front, a back and a 60 mm sticker with a
CutContour circle. Its outputs are home print, a print shop PDF, a sticker
sheet and a thermal roll, plus print and cut, which only shows with the
release 1.1 prototype switch. The Fasteners sample keeps its 12 records for
Review. Take the two groups in order. Each screen names the pro tool it
follows.

#### Group 1: U1 to U3, creating and editing

- **U1 New by type** (`#home-new`, then `#new-*`). Follows Canva's "What
  will you design?" row and InDesign's New Document presets. Home shows six
  types. Choosing one opens its sizes in place and names the output it
  will get. **More options** opens setup with name, size, unit, pages,
  bleed and output kind. Bleed follows the chosen unit. A label sheet
  design has one page, the size of the sheet's slots (D5). Setup says so
  and will not create a size that does not fit. Label opens thermal sizes.
  **Label setup** keeps the existing stock and printer flow. Look at the
  type and size copy, and at whether one click on a size is enough to
  start.
- **U2 Pages** (`#pages`, `#pages-size`). Follows the InDesign and Affinity
  Publisher Pages panel on desktop and Canva's page strip on phones. The
  panel is a third tab beside Properties and Layers. On phones it becomes
  a horizontal strip. Touch drags a page only from its grip, so a swipe on
  a thumbnail still scrolls the strip or the page. Each thumbnail is named
  "Page 2 of 3, Back, 105 × 148 mm", and moves are announced. **Move page
  earlier** and **Move page later** keep focus, so Enter moves again. The
  canvas footer has previous and next page buttons.
- **U3 Swatches and spots** (`#swatches`, `#swatch-pick`, `#spot`).
  Follows the Illustrator and InDesign Swatches panel and Swatch Options,
  with Canva's document colours at the top of the fill picker. A fill or
  stroke stores the swatch, so editing a swatch changes every use. Spot
  channels carry a role (ink, cut, white, varnish, foil, score,
  perforation, engrave). Cut, score and perforation draw dashed. **Show how
  they print on** previews each swatch on an output: on a thermal output a
  colour becomes dots with its grey level, and spot channels are not
  printed. Escape closes the swatch editor from any field and returns to
  the swatch.

Decisions for group 1 (each was the recommended answer):

1. W10 settles the kind of a new design's output: PDF for a blank design,
   thermal for a label. Should Card and Poster also start with 3 mm bleed
   and crop marks, as "Print shop PDF", while Page starts with none?
   **Decided: yes.**
2. A new label sheet gets a `label-sheet` output. This extends W10 and the
   schema's `outputs` description, which name only PDF and thermal.
   **Decided: accept it, and say so in the schema's `outputs` description
   (S10 in E1 Appendix C.3).**
   **Label setup** stays only in the prototype. **Decided: E7 replaces
   it with the Label sizes**, which create a design with a thermal output
   and choose the printer in Review (D4).
3. Where does the unit from setup apply? The prototype stores
   `display.unit`, but the editor still shows millimetres.
   **Decided: every length field uses the document unit from E3.**
4. What size is an added page? **Decided: the size of the current
   page**, as in InDesign. Change it afterwards with the size button.
5. Is undo per page or per document? Plan section 7 says "History,
   selection and clipboard work per page". **Decided: one history per
   document, and amend section 7.** Undoing a change on another page goes
   to that page. Selection stays per page. The clipboard is shared, so
   objects paste across pages.
6. What does paste do on another page? **Decided: paste in place at
   the same position**, as the prototype does. A page too small for the
   object offers to fit it, as for labels today.
7. What happens to objects when their swatch is deleted? **Decided:
   they keep the colour as a plain colour.** The prototype deletes at once
   and says so. Undo brings the swatch and its uses back.
8. How do spot channels print when an output sets spots to **process**?
   **Decided: ink spots print as their fallback colour, and special
   roles (cut, white, varnish, foil, score, perforation, engrave) are left
   out.** This changes the schema's `colour.spots` description, which says
   process prints every spot with its process colour. The schema change
   is S9 in E1 Appendix C.3.

#### Group 2: U4 to U6, output

- **U4 Output profiles** (`#output`, `#output-new`, `#output-thermal`,
  `#output-sheet`, `#output-converted`). Follows InDesign print and PDF
  presets, with the printer kept on the device as an operating system
  print dialog does. The meta bar shows the active output, and the page
  panel shows only settings for its kind.
  - Thermal outputs have a printer model, resolution, label size,
    continuous length and density. **No model** is allowed, as a converted
    label has (E1-17). Its resolution is then entered, and density stays
    with the printer.
  - Every black and white output has dithering and a threshold, the page
    default for that output.
  - Print, PDF and cut outputs have bleed, crop marks and spot channels.
  - A label sheet prints exactly one page, chosen from the pages the size
    of its slots (D5). Other pages are disabled. If no page fits, the output
    cannot be saved until another sheet is chosen.
  - **On this device** sets the route for this design and output, and the
    document never stores it (D4).
- **U5 Export and print** (`#export-dialog`, `#review-print`,
  `#review-sheet`). The export dialog follows Affinity's export dialog and
  Canva's Download. Formats come from one registry. Options change with the
  format. Pages, records and copies stay the same across formats, and every
  record produces every page (D5). The total names the files. The `.mbs`
  formats hide pages and records. Focus moves into the dialog when it
  opens. Close, Cancel, the backdrop and Escape all return focus to the
  button that opened it. Review's print panel follows the InDesign Print
  dialog. It lists the document's outputs as targets: system print, thermal
  printer and label sheet. Choose a target and a page range with the arrow
  keys. For sheets, choose the first slot by clicking the sheet or with the
  stepper. **Export** beside **Print** opens the same export dialog.
- **U6 Proof and import** (`#proof`, `#proof-thermal`, `#proof-sheet`,
  `#proof-cut`, `#import-pdf`, `#import-svg`, `#import-pptx`). The proof
  follows InDesign Separations Preview and Illustrator Proof Colors. It is
  read only and lists what changes on the chosen output. Thermal is black
  and white at printer resolution with a magnified print detail. Sheets
  show every slot of the output's page with crop marks. Print and cut
  shows the magenta cut path and registration marks. The import notice
  follows the Affinity and Illustrator PDF import options. It lists what
  stays editable, what changes and what is left out, per format. From Home
  a file opens as a new design. In the editor, SVG, AI and images can also
  be placed on the page.

Release 1.1 outputs (cutters) are hidden everywhere in 1.0: the output
list, new outputs, swatch previews, the proof menu and Review. One
prototype switch, in Output and in Review, shows them marked 1.1 (D3).
`#spot` and `#proof-cut` open with that switch on, because they show the
print-and-cut sample; there the cutter output appears without its 1.1 badge.

Decisions for group 2 (each was the recommended answer):

1. Dithering is decided in E1 question 2: `raster: { dither, threshold }`
   on every output, and an image's `rasterHint` overrides it. The open
   point is where the editor shows it. Plan section 7 lists dithering only
   for thermal profiles, but a label sheet, print, PDF or image output set
   to black and white needs it too. **Decided: show it for every black
   and white output, as the prototype does, and amend section 7.**
2. Should changing an option in the export dialog change the output it
   came from? **Decided: no.** The settings become "Custom" for this
   export. Saving them as a new output can come later.
3. Should **Export** in Review open the same dialog as the Export button?
   **Decided: yes, one dialog**, with the records already chosen in
   Review.
4. Should cutter outputs show in 1.0 as disabled, or be hidden?
   **Decided: hidden everywhere (D3).** Cutter outputs in a 1.1 file
   still load and are kept.
5. Should the proof be its own view or shown on the canvas? Plan 4.3 says
   "Soft proof on the canvas by showing the output profile's result".
   **Decided: its own read-only view**, opened from **Proof** in the
   meta bar, so an edit never lands on a proof. If accepted, amend 4.3.
   Label documents still call the thermal view **Preview**. **Decided:
   call it Proof everywhere** once labels open as v6 designs.
6. Can PDF and PowerPoint files be placed on a page, not only opened?
   **Decided: not in 1.0.** They open as new designs, and SVG, AI and
   images can be placed.

Checks on 21 December 2026: `test-u1-u6.mjs` opens the 26 views at
1440 × 900, 1024 × 768, 768 × 1024 and 390 × 844. It checks for errors,
unnamed controls, controls that run off the screen and text clipped in its
button. It checks 44 px touch targets with a coarse pointer on the phone
and on touch tablets in both orientations. It also covers the key
interactions, focus into and out of dialogs and panels, and a vertical
swipe over the phone page strip.

`test-u1-u6.mjs`, `test-picker.mjs` and `test-inspector.mjs` pass, along
with Prettier and `git diff --check`. `test-studio.mjs` passed on this
branch too. It can time out at the chooser click, line 133, under machine
load, and does so on `70455a4` as well.

Still open:

- Only the light theme was reviewed in screenshots.
- On phones the Review bar hides the design name, as the existing Review
  does.
- Canvas object hit areas and the pan and zoom buttons are under 44 px on
  phones. They belong to the existing editor.

## Reproduce and verify

Edit the tracked template and modules in `integrations/asset-catalog/`.
Keep generated previews in `dist/concepts/` private. They can contain
private font binaries. Never commit or deploy them. The commands below
assume project dependencies and the local [font catalog and picker](../integrations/asset-catalog/README.md#rebuild-the-combined-library)
are present. Run from the repository root.

```sh
profile="path:$HOME/projects-caddy/nix-dev-shells/web"
dir=integrations/asset-catalog
nix develop --no-write-lock-file "$profile" -c node "$dir/build-inspector.mjs" handoff-check.html
nix develop --no-write-lock-file "$profile" -c node "$dir/test-inspector.mjs" handoff-check.html
nix develop --no-write-lock-file "$profile" -c node "$dir/test-picker.mjs" handoff-check.html
nix develop --no-write-lock-file "$profile" -c node "$dir/test-studio.mjs" handoff-check.html
nix develop --no-write-lock-file "$profile" -c node "$dir/test-u1-u6.mjs" handoff-check.html
```

The separate filename protects the existing local preview. Open
`dist/concepts/handoff-check.html` in Chromium to see the new build.
The optional server always serves `dist/concepts/single-inspector.html`.
To refresh that file, run the builder without a filename after preserving
any local-only edits. Start the server only if port 4396 is free.

```sh
nix develop --no-write-lock-file "$profile" -c node "$dir/serve-inspector.mjs"
```

**Verification on 19 December 2026.** A fresh build passed both browser
scripts, scoped ESLint and Prettier checks, and `git diff --check` for the
prototype directory. Earlier layout checks covered 320, 736, 1024 and
1440 px. Repeat those checks in both themes with keyboard and touch for
the next three screens. Production release checks, a live Drive account
and physical printer output are outside this prototype verification.

The Studio screens passed all three browser scripts, Prettier and
`git diff --check` on 19 December 2026. Screenshots covered 390, 736, 1024
and 1440 px in light and dark themes. A coarse-pointer pass at 390 px found
44 px targets, except the chooser close button, which matches the library.
