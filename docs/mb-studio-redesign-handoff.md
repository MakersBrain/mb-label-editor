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
