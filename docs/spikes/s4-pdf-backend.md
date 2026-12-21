<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S4: PDF backend, krilla or pdf-writer

Decision record for spike S4 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s4-pdf-backend` of `mb-printer-sdk`, commit `2ad01b0`, folder
`spikes/s4/` (a standalone cargo workspace from the SDK pin `b7a5d36`). Run on
2026-12-21.

## Question

PDF backend: krilla or pdf-writer. Check font subsetting, spot colours, embedded
files (the Studio package), PDF/X readiness and WASM size.

## Answer

Use **krilla** (0.8.2, MIT OR Apache-2.0) for the vector PDF backend in E4,
behind a cargo feature of `mb-studio-render` so a build without PDF export
leaves it out. From the same scene it produced a PDF equivalent to the
hand-written pdf-writer one (same font subset, same separations, poppler renders
identical) in a third of the code, and it already handles what Studio needs next
and pdf-writer leaves to us: stop and colour alpha, masks, every gradient kind,
CFF and colour fonts, outlined text for X5, PDF/A-3b with the package attached
(veraPDF passes), and placing PDF pages (its `pdf` feature). Two gaps matter for
print and must be closed before E6b and E9, not before 1.0: krilla 0.8.2 cannot
overprint, so a `CutContour` line knocks out the artwork under it, and it cannot
write a PDF/X OutputIntent or identification (krilla issue #407, open). Close
them upstream, with a `[patch]` on a fork only if a release does not land in
time. The cost is WASM size: krilla adds about 1.6 MB (440 KB brotli) to the
render module, against 0.35 MB (130 KB brotli) for a pdf-writer stack; that only
counts if S3 needs the PDF backend in the inline module, and part of it (skrifa
and read-fonts, 36 % of krilla's code) may be shared if S2's layout engine is
built on the same font crates.

## Evidence

One small program (`common/`) builds the scene: two A5 pages with 3 mm bleed, a
three-stop linear gradient into the bleed, text in DejaVu Sans (Studio's bundled
182,600-byte face, 1,724 glyphs, fsType 0) broken into positioned glyphs, a JPEG
photo, a PNG with alpha, `CutContour` cut lines around both images, and the
21,936-byte `.mbs` package built from the v6 leaflet fixture. `with-krilla/` and
`with-pdf-writer/` draw that same scene. Native and `wasm32-unknown-unknown`
builds (run in Node 22) give byte-identical PDFs, and repeated runs are
deterministic.

### Output

Checked with poppler 26.06, MuPDF 1.27.2, qpdf 12.3.2, Ghostscript 10.08 and
veraPDF 1.28.

| Check | krilla 0.8.2 | pdf-writer 0.16.0 |
| --- | --- | --- |
| File size | 99,355 B (PDF 1.7) | 101,932 B (PDF 1.6, adds an ICC OutputIntent and an uncompressed ToUnicode) |
| `qpdf --check` | no errors | no errors |
| Boxes (`pdfinfo -box`) | Media = Bleed 436.54 x 612.28 pt, Trim 8.50 8.50 428.03 603.78 | same |
| Font (`pdffonts`) | CID TrueType, Identity-H, embedded, subset, ToUnicode | same |
| Font program | 25,880 B, 79 glyphs, 13,762 B deflated | byte-identical (both use subsetter 0.2.6) |
| Text extraction (`pdftotext`) | accents, `€`, `«»`, `→` round-trip | same |
| Images (`pdfimages`) | JPEG passed through (43.4 KB), PNG as Flate + SMask | same |
| Renders, poppler (RMSE krilla vs pdf-writer) | page 1: 0.00008, page 2: 0 | |
| Renders, MuPDF | page 1: 0.0097, page 2: 0.015 (anti-aliasing and the interpolate flag) | |
| Spot (`gs -sDEVICE=tiffsep`) | `CutContour` plate, 1,058 and 345 px | `CutContour` plate, 1,058 and 343 px |
| Under the cut line (Yellow plate) | 0/255: **knocked out** | 9/255, same as the paper: **overprints** |
| Attachment (`pdfdetach`) | `spring-workshop.mbs`, byte-identical | same, plus `/AF` and `AFRelationship /Source` |
| PDF/A-3b (veraPDF) | passes with `Archival::A3_B` (sRGB `GTS_PDFA1` OutputIntent added by krilla) | not attempted |
| PDF/X-4 | not possible: no OutputIntent API, no `GTS_PDFXVersion`, no `Trapped` in 0.8.2 | `GTS_PDFX` OutputIntent with ICC profile, `pdfxid:GTS_PDFXVersion` in XMP and Info, `Trapped /False`, TrimBox, ID; no validator run |
| Generate, WASM in Node 22 (median of 9, load 9.8) | 6.3 ms (6.1 to 27.0), instantiate 3.8 ms | 5.7 ms (5.6 to 16.2), instantiate 1.2 ms |

Restricted font (fsType 2, patched copy): both backends outline the text (krilla
through `draw_glyphs(..., outlined: true)`, pdf-writer through 50 lines of our
own outline code). `pdffonts` lists no font, the pages render the same, and the
files grow to 232,857 and 234,000 bytes.

### WASM size

`wasm32-unknown-unknown`, LTO, one codegen unit, `panic = "abort"`, wasm-opt
129.

Each crate built on its own so cargo does not unify features. The baseline has
the same scene, layout and C ABI with no PDF backend.

| Build | raw | wasm-opt | gzip -9 | brotli -q 11 |
| --- | --- | --- | --- | --- |
| baseline, opt-level s | 67,916 | 61,014 | 36,575 | 31,920 |
| krilla, opt-level s | 2,015,478 | 1,687,546 | 622,164 | 470,984 |
| pdf-writer, opt-level s | 475,768 | 415,238 | 190,770 | 162,637 |
| baseline, opt-level z | 70,155 | 62,408 | 36,998 | 32,364 |
| krilla, opt-level z | 1,894,593 | 1,524,741 | 574,650 | 441,870 |
| pdf-writer, opt-level z | 446,240 | 378,873 | 184,965 | 159,777 |

Backend only (minus baseline), opt-level s after wasm-opt: krilla 1,626,532 B
(439,064 B brotli), pdf-writer 354,224 B (130,717 B brotli). twiggy on the
krilla build: read-fonts 20 %, skrifa 16 %, krilla 12 %, pdf-writer 4 %, png and
zune-jpeg 3 % each. krilla always pulls skrifa, and subsetter's default
`variable-fonts` feature pulls skrifa and write-fonts too; the pdf-writer build
turns that feature off.

### Compile time

Clean builds of each crate with its dependencies, no compile cache (`cargo reapi
--backend local`), 24 threads, five runs each, median and range. Another spike
was running: the 1-minute load is given for each set (full log in
`evidence/compile-times.txt`).

| Crate | dev, native | release, wasm32 | 1-min load |
| --- | --- | --- | --- |
| krilla | 19.2 s (18.4 to 26.6) | 20.3 s (18.9 to 23.2) | 3.3 to 13.8 |
| pdf-writer | 3.2 s (3.1 to 4.0) | 3.2 s (2.9 to 3.7) | 11.6 to 15.9 |
| baseline | 1.9 s (1.7 to 2.5) | 1.8 s (1.7 to 1.8) | 13.5 to 16.8 |

One dev build of krilla with `--timings` (17.5 s wall, load 5.3): write-fonts
7.6 s (pulled in by subsetter's `variable-fonts` feature, which krilla turns
on), read-fonts 4.2 s, skrifa 3.3 s, krilla 3.3 s. These are dependencies, so
the cargo-reapi cache serves them after the first build.

### API effort, licence, maintenance

| | krilla | pdf-writer |
| --- | --- | --- |
| Spike code for the backend | 170 lines | 527 lines, plus subsetter, miniz_oxide, png and xmp-writer |
| What we write ourselves | glyph positions, fsType check | CID font (widths, ToUnicode, descriptor, subset tag), shadings and stitching functions, image decoding and SMask, compression, OutputIntent, XMP, glyph outlines |
| Licence | MIT OR Apache-2.0 | MIT OR Apache-2.0 (subsetter, xmp-writer too) |
| Releases | 0.8.2 on 2026-06-04; `main` active (commits to 2026-12-18), with custom XMP (#486) and `Trapped` (#478) merged but unreleased (#523 asks for a release) | 0.16.0 on 2026-12-14 |
| Users | Typst's PDF export; 5.8 M downloads | Typst, krilla; 12 M downloads |
| MSRV | 1.92 | 1.88 |

Two problems hit while writing the pdf-writer version show the cost of the
low-level route: a gradient fill written without `/Pattern cs` rendered black
(our mistake, which krilla would not let happen), and
`Separation::alternate_device` cannot be called because pdf-writer 0.16 does not
export `DeviceColorSpace`.

### X5: font embedding permissions

- krilla reads OS/2 `fsType` only to report `ValidationError::RestrictedLicense`
  when a PDF/A or PDF/UA validator is set; without a validator it embeds a
  restricted font silently. It has no public fsType accessor and always subsets,
  so a font that forbids subsetting (bit 8) cannot be embedded whole. The spike
  confirmed both: `krilla-x5` embeds a font patched to fsType 2 without a word,
  and the same call with `Archival::A3_B` fails with `RestrictedLicense`.
- The engine therefore checks fsType itself before drawing (ttf-parser's
  `permissions()`, `is_subsetting_allowed()`, `is_outline_embedding_allowed()`,
  or skrifa's `os2().fs_type()`, already in krilla's graph) and passes
  `outlined: true` for value 2 (restricted), bit 9 (bitmap only) and bit 8 (no
  subsetting), and the export reports it.
- With pdf-writer the same check is ours, and so are the outlines and the
  whole-font path.
- ttf-parser ignores bits 8 and 9 in an OS/2 table older than version 2, as the
  OpenType spec says. DejaVu Sans has a version 1 table, so the spike could only
  test value 2.

### Commands

From `spikes/s4/` on the spike branch (see its README): `tools/run-native.sh
release`, `tools/check.sh`, `tools/overprint.sh krilla pdf-writer`,
`tools/wasm-build.sh`, `tools/wasm-sizes.sh`, `tools/compile-times.sh`, and
`node tools/run-wasm.mjs out/wasm/<crate>.release.wasm <inputs...> <out.pdf> 9`.
Rust 1.99.1 from the `default` dev shell (the SDK pins 1.98.0, which the nix
shell does not apply).

## Options rejected

- **pdf-writer directly.** Smaller WASM and full control (overprint and PDF/X
  work today), but three times the code for this scene alone, and E4 still needs
  alpha gradients, soft masks, radial gradients, dashes, CFF and colour fonts,
  PDF/A and placed PDF pages, each of which krilla already has and Typst already
  tests. Keep it as the fallback if the krilla gaps are not closed: krilla is
  built on pdf-writer, so a move costs the backend module, not the scene.
- **krilla plus a pdf-writer post-pass** for overprint and PDF/X. krilla exposes
  no hook for graphics states or catalog entries, so this means rewriting its
  output; upstream fixes are cheaper.

## Consequences for the plan

- 3.2 asks the PDF backend for "output intents". krilla 0.8.2 writes one only
  for PDF/A (sRGB, `GTS_PDFA1`), so that line needs the upstream work below or
  waits for E9. The "two WASM packages" item should list krilla (about 1.6 MB
  before compression) next to fonts, hayro and resvg.
- 3.2: name krilla as the PDF backend, behind a `pdf` feature of
  `mb-studio-render`, with `default-features = false` and `raster-images` only
  (no `simple-text`: layout shapes). Text reaches the backend as positioned
  glyphs from `layout/`, which suits S2's choice whatever it is. Note that spot
  colours carry an 8-bit tint in krilla and that a CMYK fallback needs a CMYK
  ICC profile for PDF/A.
- 3.3: the export is a worker-host call; whether the inline host needs a build
  without krilla is S3's question, with the sizes above as input.
- 4.3 says special channels become Separation colour spaces. They must also
  overprint, or a cut, white or varnish line knocks out the artwork under it.
- 4.3 and 8 (phase 4): spot channels work in 1.0. Overprint of special channels
  and PDF/X-4 are upstream work in krilla before E6b (print-and-cut, 1.1) and E9
  respectively.
- 10.6 X5: the engine checks fsType before calling the backend; krilla's own
  check is not enough.
- 10.3: S4 is answered; E4's stories can be written once S2 is done.

## Limits of the evidence

- PDF/X-4 was not validated: no free PDF/X preflight was available (veraPDF
  covers PDF/A and PDF/UA only). The pdf-writer file has the structure, not a
  certificate.
- The OutputIntent uses sRGB as a stand-in for a print condition such as
  FOGRA39.
- No print or cut was made; overprint was read from Ghostscript's separations.
- Timings are on a 24-thread desktop shared with other work (load noted), not a
  phone; generation in Node is a stand-in for a browser worker.
- Glyph positions come from `cmap` and `hmtx` without shaping or kerning.

## Follow-ups

- Open or join krilla issues: overprint for strokes and fills (graphics state),
  a custom OutputIntent and PDF/X identification (#407), and ask for the release
  in #523.
- Before E6b: check with the S10 cutter software whether a knocked-out
  `CutContour` hairline is visible in print.
- subsetter keeps the whole `name` table (10,126 B, 39 % of the subset); worth a
  small upstream change.
- Repeat the size measurement inside the real render module once S2 and S3 have
  chosen.
