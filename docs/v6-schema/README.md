<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Studio document v6: draft for the schema workshop

This is the input to spike S1 of the [universal editor plan](../universal-editor-plan.md#103-spikes).
It is a proposal, not a contract. After the workshop it moves to
`mb-printer-sdk/schema/` (phase 1), then to `mb-studio-sdk` (phase 2). Rust
and TypeScript types are then generated from it.

- [studio-v6.schema.json](studio-v6.schema.json): JSON Schema 2020-12.
- [fixtures/](fixtures/): a thermal label, a two-page A5 leaflet, a price-tag
  batch with an A4 sheet profile, and a print-and-cut sticker. These are flat
  `.mbs.json` files. In a `.mbs` package the same JSON is `document.json`,
  without `dataBase64`. The thermal label uses the built-in bitmap face. The
  other three embed DejaVu Sans as a resource (W7). To keep them small, that
  resource is a printable-ASCII subset of Studio's bundled face (19,864
  bytes), with the font's copyright and licence strings kept. Studio embeds
  the whole face. The leaflet has saved guides (W12), and the price-tag
  batch keeps an extension written by another program (W14).
- [fixtures/invalid/](fixtures/invalid/): documents the schema must reject.
  Each one is a valid fixture with one change.

Checked on 2026-12-20 with `check-jsonschema` 0.37.2: the schema passes the
2020-12 metaschema, the four fixtures validate, and all 14 invalid
documents are rejected.

```sh
nix shell nixpkgs#check-jsonschema -c check-jsonschema --schemafile studio-v6.schema.json fixtures/*.json
```

## Principles

- **One definition.** The editor edits this document directly. Nothing is
  hidden in `extensions`: everything that `makersbrain.editor:state` carries
  today becomes an ordinary field.
- **Integers, as in v5.** Lengths are micrometres, including font sizes.
  Angles are millidegrees, ratios are permille. Path coordinates are the
  only exception (W5).
- **Intent only (D4).** Output profiles name a kind of output and optionally
  a printer model. Devices, routes and tokens never appear in a document.
- **Resources by hash.** Elements refer to a resource by its SHA-256. The
  bytes are in `resources/<sha256>` in a package, or in `dataBase64` in a flat
  file.
- **Prepared for flow mode.** Text lives in stories, and a text frame shows a
  story. `story.frames` is reserved for threading. Master pages and named
  styles are additive later.

## From today's model to v6

| Today (editor v4, SDK v5) | v6 |
| --- | --- |
| `media.width`, `media.height` (editor in mm, SDK in µm) | `pages[].size` in µm |
| `media.dpi`, `media.printableBounds` | `outputs[].dpi`, `outputs[].media.printableBounds` |
| `media.shape: rectangle / round` | `pages[].trim.shape` (W1) |
| `media.shape: continuous`, `continuousSettings` | `outputs[].media.continuous` |
| `media.bleedMm`, `safeArea`, `zones`, `background`, `paperColor` | the same fields on each page |
| `media.registrationMarks` | `outputs[].marks.registration` |
| `media.showCutLine` | editor view state, no longer in the document |
| `view.manualGuides`, never saved today | `pages[].guides` in µm (W12) |
| `media.orientation`, `coordinateSystem` | dropped: implied by the size and fixed by the schema |
| `elements` with `zIndex` / `zOrder` and `groupId` | `pages[].elements` in paint order, groups own `children` (W2) |
| `TextElement` text, runs and character settings | a `story` (W3). The frame keeps the box, overflow, vertical alignment and text path. |
| `horizontalAlign`, `lineHeight` on the box | story `defaults`, overridable per paragraph |
| `fontFamily` + `fontWeight` + `fontResourceId` | `fonts[]` and a font id |
| text with no embedded face (SDK `fontResource: null`) | a font with `builtin: bitmap-8x8`, the SDK's 8x8 face (W7) |
| `filled`, `fillColor`, `fillGradient`, `fillPattern` | `fill`: one paint (solid, linear, radial, pattern) |
| gradient stop `opacity` | the alpha of the stop's colour (`#RRGGBBAA`, W4) |
| `strokeWidth`, `strokeColor`, `strokeDash`, `strokeCap`, `strokeJoin` | `stroke` |
| shapes the SDK cannot draw, printed through `thermal-svg.ts` | ordinary elements, drawn natively by the renderer |
| `sourceText`, `sourceFontResourceId` on paths | `outlinedText` |
| path `generator` in mm | `generator` in µm and thousandths |
| image `dither`, `invert` | `rasterHint` |
| barcode `value`, `showText`, `upca` | `data`, `humanReadable`, `upc-a` (W9) |
| `qr` element with `value` | `qr-code` with `data` (W9) |
| `resources[]` with an id and base64 data | keyed by `sha256` (W6), with `byteLength` and `origin` |
| `template` (fields, labels, derived, quantity, records, current record) | `data` with `previewRecord` |
| constraint kinds `aspect`, `zone`, `min-size`, `inside-media` | `preserveAspect`, `zone`. `min-size` and `inside-media` are dropped (W8). |
| `extensions` `makersbrain.editor:state`, `makersbrain.render:dither`, `makersbrain.render:images` | ordinary fields. Dither and invert become `rasterHint`. The `makersbrain` namespace is reserved (W14). |

## Rules beyond JSON Schema

The model feature of `mb-studio-render` checks these after the schema:

1. Element ids are unique across all pages. Page, story, font, swatch,
   profile and zone ids are unique within their kind. Resource hashes are
   unique within `resources` (W6).
2. Every reference resolves: a frame's `story`, a run's `font`, a colour's
   `swatch`, an image's `resource`, a font's `source.resource`, a group's
   `children` (on the same page), a frame's `path.element` (a path on the
   same page), `constraints.zone` (a zone of the same page),
   `defaultOutput`, a profile's `pages`, and `story.frames`.
3. An element belongs to at most one group, and groups do not form cycles.
4. A story's runs join to exactly its `text`, as in v5. `paragraphs` has no
   more entries than the text has paragraphs.
5. Until flow mode, a story is shown by exactly one frame and `frames` is
   rejected.
6. Gradient stop offsets do not decrease. When `lengthMode` is `fixed`,
   `fixedLength` is present. `minLength` is at most `maxLength`.
7. In a flat file every resource has `dataBase64`. In a package none does,
   and `resources/<sha256>` exists. Hashes and `byteLength` match the bytes.
8. Field keys are unique, derived names do not repeat a field, and
   `quantityField` names a field or a derived column. Every `{{...}}`
   expression parses.
9. Spot names are unique.
10. Printer models and media presets are checked by `mb-printer-core` when a
    job is prepared, not here (D4).

## Workshop questions

W1 to W5 and W11 were settled with the product owner on 2026-12-20. At the
product owner's request, an agent review decided W6 to W10 and W12 to W14
the same day from the code, not from the proposals. W7, W8 and W13 change
the proposal, and W14 keeps it with one addition. The product owner then
confirmed the four follow-ups from that review: DejaVu Sans for new text
and no font without its file (W7), a thermal profile for every converted
document (W10), and the reserved namespace (W14). The schema and fixtures
follow every decision.

In the evidence below, a bare file name is in
`packages/studio-editor/src/lib/`, `pwa/` is `apps/pwa/src/`, and `core/` is
`crates/mb-printer-core/src/` in the sibling `mb-printer-sdk` repository.
Other paths start at the root of `mb-label-editor`.

| # | Question | Decision |
| --- | --- | --- |
| W1 | Where does the round shape belong? The plan moved `shape` to the profile. | **Decided.** The trim shape stays on the page, because a round sticker is round in a PDF too. Only continuous media moves to the profile. |
| W2 | Paint order and groups | **Decided.** Array order is paint order, and `zOrder` goes. Groups own an ordered `children` list, and elements carry no `groupId`. The index derives parents, as `indexDocument` does today. |
| W3 | Stories for every text box, even on a label? | **Decided.** Always a story. It costs one lookup per text box and avoids a format change for flow mode. |
| W4 | Colour values | **Decided.** A literal `#RRGGBB` or `#RRGGBBAA` (straight alpha), or a swatch reference. Swatches and paper colours stay opaque `#RRGGBB`. Gradient stops lose their separate opacity: transparency comes from the colour's alpha. The v5 converter turns today's free CSS colours into hex. Wide-gamut values can be added later as new value forms. |
| W5 | Path coordinates as fractions of the element box | **Decided.** Keep them, as the editor does today, so resizing a path changes only its transform. They are the only floating-point numbers in the format. |
| W6 | Resources keyed by SHA-256, with no separate id | **Decided (agent review, 2026-12-20).** Yes, as proposed: a resource has no id besides its hash, and the same bytes inserted twice share one entry, with the name and origin of the first insert. No code needs two entries for the same bytes: the only stated reason for separate ids is that references are by id (`commands.ts:999-1001`), which hash references remove; fonts already merge by hash (`commands.ts:1014`), each use keeps its own element name (`asset-placement.ts:36`), and origins are only carried through a save (`editor-metadata.ts:229-235`). |
| W7 | Built-in fonts | **Decided (agent review, 2026-12-20).** Changed: `builtin` names the one face the SDK really has, its 8x8 ASCII bitmap face (`bitmap-8x8`), not DejaVu Sans. DejaVu Sans is embedded as a resource like Studio's other bundled fonts, and every story names its font. The SDK compiles in no outline font, only `font8x8` (`core/render.rs:12`, `core/render/runs.rs:187`), and DejaVu reaches the printer only as an embedded resource (`bundled-fonts.ts:16-17`, `bundled-fonts.ts:124`). Today's text with `fontResource: null`, as in `integrations/google-sheets/example-label.json:60`, prints in the bitmap face, and thermal output must stay byte-identical (plan 3.2), so converted labels need a way to name that face. **Confirmed by the product owner (2026-12-20):** a new text box embeds DejaVu Sans, so the canvas, PDF and print match; only converted v5 labels use `bitmap-8x8`. A font is never named without its file: picking a family Studio cannot load asks for the file or keeps the current font, and `applyFamily` (`fonts.ts:139-142`) goes. |
| W8 | Constraint kinds | **Decided (agent review, 2026-12-20).** Changed: keep `preserveAspect` and `zone`, and drop `minWidth` and `minHeight` as well as `inside-media`. Only aspect and zone have behaviour: the canvas keeps the ratio on resize (`canvas-interaction.svelte.ts:241`) and zones place elements (`zones.ts:39-41`, `components/Inspector.svelte:895-900`), while `min-size`, like `inside-media`, appears only in the type and the decoder's list (`model.ts:85`, `editor-metadata.ts:586`), and the SDK has neither (`core/document.rs:112-117`). |
| W9 | Type and value names | **Decided (agent review, 2026-12-20).** Yes, as proposed: use the v5 names `qr-code`, `upc-a`, `data` and `humanReadable`. The SDK model already uses them (`core/document.rs:220-235`, `core/document.rs:335`), as do the Sheets templates, and the editor's names exist only to be translated (`sdk-document.ts:293-295`, `sdk-document.ts:504-516`); the rename touches about 68 lines in 20 editor and PWA files, in the change that replaces `model.ts` with types generated from the one schema (plan 3.1). |
| W10 | Must a document have an output profile? | **Decided (agent review, 2026-12-20).** Yes, as proposed: at least one. Home creates a `pdf` profile (sRGB, no DPI) for a blank design, and a `thermal` profile (mono, the form's DPI, and the printer model when the size came from a printer's stock) for a label. Blank designs carry no printer settings (`pwa/home/StudioHome.svelte:17`) and export instead of printing (`docs/mb-studio-ui-port-plan.md:45`), which is what `pdf` means; today v4 forces a placeholder DPI on them (`pwa/App.svelte:478`), and a `pdf` profile needs none. **Confirmed by the product owner (2026-12-20):** the v5 converter gives every converted document a thermal profile from its DPI and printer settings, without guessing; a converted blank design can add a `pdf` profile by hand. |
| W11 | Where does the cut path come from (workflow D)? | **Decided.** Both: elements painted with a `cut` spot swatch, as in the sticker fixture, and otherwise the page trim when a cut profile finds no such element. |
| W12 | Guides | **Decided (agent review, 2026-12-20).** Yes, as proposed: manual guides are saved on their page, in micrometres. Snapping guides stay view state. Today manual guides are not saved anywhere: they live in `ViewState.manualGuides` (`store.svelte.ts:40`), the saved preferences keep the grid, rulers and snapping but no guides (`persistence/database.ts:24-34`, `pwa/App.svelte:383`), `mb-studio:view` only remembers Home or the editor (`viewKey` in `apps/pwa/src/app/routes.svelte.ts`), and opening another design keeps the old guides (`store.svelte.ts:149-154`) although their positions belong to the page they were placed on. |
| W13 | Records in the document | **Decided (agent review, 2026-12-20).** Changed: records are saved with the design whenever it holds them, and the schema has no 1,000 cap. Today a design's records go into every save and autosave (`editor-metadata.ts:132`, `pwa/document-session.svelte.ts:25`, `pwa/document-session.svelte.ts:86-93`); only a data working copy asks (`pwa/App.svelte:148-154`) and a Drive library save confirms (`pwa/integrations/google-drive/session.svelte.ts:251-262`), which stay app behaviour. The 1,000 limit counts labels per job, not stored rows (`print/quantities.ts:3`, `pwa/integrations/google-sheets/inventory.ts:88`, plan 10.6 X3). |
| W14 | Extensions | **Decided (agent review, 2026-12-20).** Yes, document level only and namespaced as in v5, and the `makersbrain` namespace is now reserved, so v5 keys cannot ride along. In v6 nothing writes an extension: the editor's three keys (`sdk-document.ts:356-361`) become fields and `rasterHint`, and the SDK's `makersbrain:legacy-v3` (`core/importer.rs:60`) goes with the v3 import (D6). What remains is keeping other programs' keys (`sdk-document.ts:549-555`), and even per-element data such as `makersbrain.render:images` sat at document level (`core/render.rs:477`), so no element-level form is needed. **Confirmed by the product owner (2026-12-20):** the `makersbrain` namespace stays reserved; Studio data is always a schema field. |

Not in v6.0: master pages, named paragraph and character styles, tables,
form fields and signatures (E8), CMYK or ICC-tagged images (images are
treated as sRGB), embedded ICC profiles (bundled names only), duplex (D5)
and wide-gamut colours.

## After the workshop

1. Done on 2026-12-20: an agent review decided W6 to W10 and W12 to W14
   from the code, and the schema and fixtures follow. The product owner
   confirmed the follow-ups the same day. The editor work they imply
   (DejaVu Sans embedded for new text, no font without its file, saved
   guides, Home's profiles) belongs to phase 3 of the plan, and the
   thermal profile for converted documents to the v5 converter.
2. Move the schema into `mb-printer-sdk/schema/` with the fixtures, then
   generate the Rust and TypeScript types (plan 3.2).
3. Write the rule checks above in the model feature, and the one-time v5
   converter (D6).
