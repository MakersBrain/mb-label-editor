<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S4: PDF backend, krilla or pdf-writer

Decision record for spike S4 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s4-pdf-backend` of `mb-printer-sdk`, commit `dcb23dc`, folder
`spikes/s4/` (a standalone cargo workspace from the SDK pin `b7a5d36`), with
logs in `spikes/s4/evidence/`. The PDFs are not committed, because the SDK
forbids PDFs in its history; `tools/run-native.sh` writes them again. Run on
2026-12-21, revised the same day after a review.

## Question

PDF backend: krilla or pdf-writer. Check font subsetting, spot colours, embedded
files (the Studio package), PDF/X readiness and WASM size.

## Answer

Use **krilla** (0.8.2, MIT OR Apache-2.0) for the vector PDF backend in E4,
**with a small overprint patch carried on a fork** from E4's first story. From
the same scene krilla produced a PDF equivalent to the hand-written pdf-writer
one (same font subset, same renders in poppler) in a third of the code, and it
already handles what E4 needs next and pdf-writer leaves to us: stop and colour
alpha, masks, every gradient kind, CFF and colour fonts, outlined text for X5,
PDF/A-3b with the package attached (veraPDF passes), and placing PDF pages (its
`pdf` feature).

Unpatched, krilla 0.8.2 cannot overprint, so every spot channel the plan ships
in 1.0 (`CutContour`, white ink, varnish) knocks out the artwork under it: a
silent defect at a print shop's RIP. The spike's patch, 28 added lines (an
overprint field in krilla's crate-private `ExtGState` and a public
`Surface::push_overprint`) fixes it: the patched build's separations match
pdf-writer's. Offer the patch upstream at the same time. If the fork cannot be
kept by the end of E4, 1.0 must restrict special channels and warn on export
instead (see Consequences). PDF/X (no custom OutputIntent or identification,
krilla issue #407) is not needed before E9.

The cost is size, and it is paid by the full render module. The PDF backend is
part of `mb-studio-render`'s default features (3.2), so every load of that
module carries krilla: about 1.44 MB after wasm-opt and 410 KB brotli over a
no-backend baseline, against 0.34 MB and 125 KB for a pdf-writer stack (a gap of
1.10 MB and 285 KB brotli). A `pdf` feature only helps builds that leave the
backend out, so the way to avoid the cost is a separate PDF-export WASM module,
loaded on the first export: the scene is an intermediate representation and can
be handed over. Little of the cost is shared today: krilla 0.8.2 uses skrifa
0.42, while Parley 0.14 uses read-fonts 0.47 and cosmic-text 0.19 uses skrifa
0.40, which are semver-incompatible copies. Only hayro 0.7 shares skrifa 0.42
(hayro 0.10 has moved to skrifa 0.50).

## Evidence

One small program (`common/`) builds the scene: two A5 pages with 3 mm bleed, a
three-stop linear gradient into the bleed, text in DejaVu Sans (Studio's bundled
182,600-byte face, 1,724 glyphs, fsType 0) broken into positioned glyphs, a JPEG
photo, a PNG with alpha, `CutContour` cut lines around both images, over the
photo and over the gradient, and the 21,936-byte `.mbs` package built from the
v6 leaflet fixture. `with-krilla/` and `with-pdf-writer/` draw that same scene.
`krilla-op/` builds the krilla backend against krilla 0.8.2 plus
`patches/krilla-0.8.2-overprint.diff`. Native and `wasm32-unknown-unknown`
builds (run in Node 22) give byte-identical PDFs, and repeated runs are
deterministic.

### Output

Checked with poppler 26.06, MuPDF 1.27.2, qpdf 12.3.2, Ghostscript 10.08,
veraPDF 1.28 and PDFium 148 (pypdfium2 5.7).

| Check | krilla 0.8.2 | pdf-writer 0.16.0 |
| --- | --- | --- |
| File size | 99,551 B (PDF 1.7) | 102,134 B (PDF 1.6, adds an ICC OutputIntent and an uncompressed ToUnicode) |
| `qpdf --check` | no errors | no errors |
| Boxes (`pdfinfo -box`) | Media = Bleed 436.54 x 612.28 pt, Trim 8.50 8.50 428.03 603.78 | same |
| Font (`pdffonts`) | CID TrueType, Identity-H, embedded, subset, ToUnicode | same |
| Font program | 25,880 B, 79 glyphs, 13,762 B deflated | byte-identical (both use subsetter 0.2.6) |
| Text extraction (`pdftotext`, PDFium) | accents, `€`, `«»`, `→` round-trip | same |
| Images (`pdfimages`) | JPEG passed through (43.4 KB), PNG as Flate + SMask | same |
| Renders, poppler (RMSE krilla vs pdf-writer) | page 1: 0.00008, page 2: 0 | |
| Renders, MuPDF | page 1: 0.010, page 2: 0.015 (anti-aliasing and the interpolate flag) | |
| Spot (`gs -sDEVICE=tiffsep`) | `CutContour` plate, 1,870 and 345 px | `CutContour` plate, 1,870 and 343 px |
| Process ink under the cut lines, page 1 (C, M, Y, K of 255) | 0, 0, 0, 0: **knocked out** | 51, 60, 78, 13: **overprints** |
| Attachment (`pdfdetach`, PDFium) | `spring-workshop.mbs`, byte-identical | same, plus `/AF` and `AFRelationship /Source` |
| PDF/A-3b (veraPDF) | passes with `Archival::A3_B` (sRGB `GTS_PDFA1` OutputIntent added by krilla) | not attempted |
| PDF/X-4 | not possible: no OutputIntent API, no `GTS_PDFXVersion`, no `Trapped` in 0.8.2 | structure only: `GTS_PDFX` OutputIntent, `pdfxid:GTS_PDFXVersion`, `Trapped /False`, TrimBox, ID (see Limits) |
| Generate, WASM in Node 22 (median of 9, load 6.1) | 6.1 ms (6.0 to 27.9), instantiate 3.4 ms | 5.7 ms (5.4 to 18.6), instantiate 1.1 ms |

Overprint, the same measurement on two more builds: krilla 0.8.2 with the
overprint patch gives 51, 60, 78, 13 under the page 1 cut lines, like
pdf-writer, and renders the same as unpatched krilla in poppler (RMSE 0). A
pdf-writer cut layer with `/OP true` placed by krilla's `draw_pdf_page` still
gives 0, 0, 0, 0: krilla wraps the placed page in an isolated transparency group
(`/I true`) and Ghostscript knocks out.

Restricted font (fsType 2, patched copy): both backends outline the text (krilla
through `draw_glyphs(..., outlined: true)`, pdf-writer through 50 lines of our
own outline code). `pdffonts` lists no font, the pages render the same, and the
files grow to 233,043 and 234,202 bytes.

### WASM size

Each crate is built on its own as a `cdylib` (`cargo rustc --crate-type
cdylib`), so cargo does not unify features across them and LTO applies;
`wasm32-unknown-unknown`, one codegen unit, `panic = "abort"`, wasm-opt 129
(`-Os` or `-Oz`). The baseline has the same scene, layout and C ABI with no PDF
backend. "krilla + pdf" adds krilla's `pdf` feature with a `draw_pdf_page` call.

| Build | raw | wasm-opt | gzip -9 | brotli -q 11 |
| --- | --- | --- | --- | --- |
| baseline, opt-level s | 68,401 | 61,475 | 36,710 | 31,991 |
| krilla, opt-level s | 1,717,048 | 1,497,035 | 574,883 | 441,558 |
| krilla + pdf, opt-level s | 2,012,170 | 1,765,592 | 671,897 | 510,524 |
| pdf-writer, opt-level s | 447,516 | 401,395 | 184,106 | 156,736 |
| baseline, opt-level z | 70,462 | 62,681 | 37,114 | 32,472 |
| krilla, opt-level z | 1,511,218 | 1,277,762 | 518,029 | 405,831 |
| krilla + pdf, opt-level z | 1,720,660 | 1,461,545 | 595,277 | 462,774 |
| pdf-writer, opt-level z | 391,687 | 349,112 | 173,418 | 150,072 |

Backend only (minus baseline), opt-level s after wasm-opt: krilla 1,435,560 B
(409,567 B brotli), pdf-writer 339,920 B (124,745 B brotli). Placing PDF pages
adds 268,557 B (68,966 B brotli), mostly hayro-syntax. twiggy on the krilla
module (code and data before wasm-opt): krilla 20 %, skrifa 17 %, read-fonts 16
%, write-fonts 3 %, subsetter 3 %, png 3 %, zune-jpeg 2 %, pdf-writer 2 %.
krilla always pulls skrifa, and subsetter's default `variable-fonts` feature
(which krilla turns on) pulls write-fonts; the pdf-writer build turns that
feature off.

The first version of this record measured `rlib` + `cdylib` crates, for which
cargo passes no `-C lto`, and overstated both backends.

### Compile time

No compile cache (`cargo reapi --backend local`), 24 threads, five runs each,
median and range, with the 1-minute load during each set (logs in
`evidence/compile-times.txt` and `evidence/incremental-times.txt`).

| Build | krilla | pdf-writer | baseline |
| --- | --- | --- | --- |
| Clean, dev, native | 19.2 s (18.4 to 26.6), load 3.3 to 13.8 | 3.2 s (3.1 to 4.0), load 11.6 to 15.9 | 1.9 s (1.7 to 2.5), load 13.5 to 16.8 |
| Clean, release wasm32, LTO | 23.7 s (23.0 to 24.3), load 4.3 to 6.9 | 4.8 s (4.3 to 5.6), load 7.6 to 9.9 | 1.7 s (1.7 to 1.7), load 8.6 to 9.1 |
| After an edit, release wasm32 | 8.5 s (8.5 to 8.6), load 5.4 to 6.3 | 2.4 s (2.3 to 2.4), load 5.1 to 5.4 | |
| After an edit, dev native | 0.8 s (0.78 to 0.80) | 0.8 s (0.77 to 0.80) | |

The LTO link reruns on every release WASM build, which is where krilla's 8.5 s
after an edit goes. One clean dev build of krilla with `--timings` (17.5 s wall,
load 5.3): write-fonts 7.6 s, read-fonts 4.2 s, skrifa 3.3 s, krilla 3.3 s.
These are dependencies, so the cargo-reapi cache serves them after the first
build.

### API effort, licence, maintenance

| | krilla | pdf-writer |
| --- | --- | --- |
| Spike code for the backend | 170 lines | 527 lines, plus subsetter, miniz_oxide, png and xmp-writer |
| What we write ourselves | glyph positions, fsType check | CID font (widths, ToUnicode, descriptor, subset tag), shadings and stitching functions, image decoding and SMask, compression, OutputIntent, XMP, glyph outlines |
| Licence | MIT OR Apache-2.0 | MIT OR Apache-2.0 (subsetter, xmp-writer too) |
| Releases | 0.8.2 on 2026-06-04, none since (6.5 months); `main` active (commits to 2026-12-18), with custom XMP (#486) and `Trapped` (#478) merged but unreleased (#523 asks for a release) | 0.16.0 on 2026-12-14 |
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
  confirmed the first point: `krilla-x5` embeds a font patched to fsType 2
  without a word, and the same call with `Archival::A3_B` fails with
  `RestrictedLicense`.
- The engine therefore checks fsType itself before drawing (ttf-parser's
  `permissions()`, `is_subsetting_allowed()`, `is_outline_embedding_allowed()`,
  or skrifa's `os2().fs_type()`, already in krilla's graph) and passes
  `outlined: true` for value 2 (restricted), bit 9 (bitmap only) and bit 8 (no
  subsetting), and the export reports it. The spike's krilla backend does this.
- With pdf-writer the same check is ours, and so are the outlines and the
  whole-font path, which the spike's pdf-writer backend has.
- ttf-parser ignores bits 8 and 9 in an OS/2 table older than version 2, as the
  OpenType spec says. DejaVu Sans has a version 1 table, so the spike could only
  test value 2.

### Commands

From `spikes/s4/` on the spike branch; its README lists the full set.

```sh
DS="path:$HOME/projects-caddy/nix-dev-shells"
nix develop --no-write-lock-file "$DS/default" -c tools/run-native.sh
nix shell nixpkgs#poppler-utils nixpkgs#mupdf nixpkgs#qpdf nixpkgs#ghostscript \
  nixpkgs#imagemagick -c tools/check.sh
nix develop --no-write-lock-file "$DS/media" -c tools/overprint.sh \
  krilla pdf-writer krilla-op krilla-placed-cut
nix shell nixpkgs#verapdf -c verapdf --flavour 3b --format text \
  out/krilla-pdfa3.pdf
nix develop --no-write-lock-file "$DS/default" -c bash -c \
  'tools/wasm-build.sh && tools/wasm-sizes.sh'
nix develop --no-write-lock-file "$DS/default" -c tools/compile-times.sh
nix develop --no-write-lock-file "$DS/default" -c tools/incremental-times.sh
nix develop --no-write-lock-file "$DS/default" -c node tools/run-wasm.mjs \
  out/wasm/s4_krilla.release.wasm <font> <jpeg> <png> <mbs> <icc> out/k.pdf 9
```

Poppler and MuPDF come from `nix shell`, not from the media shell. Rust 1.99.1
from the `default` dev shell (the SDK pins 1.98.0, which the nix shell does not
apply).

## Options rejected

- **pdf-writer directly.** Smaller WASM and full control (overprint and PDF/X
  work today), but three times the code for this scene alone, and E4 would have
  to write every feature listed in the Answer, not just these 527 lines: alpha
  gradients, soft masks, radial and sweep gradients, dashes, CFF and colour
  fonts, PDF/A and placed PDF pages, each of which krilla already has and Typst
  already tests. It stays the fallback, at that cost. Note that krilla 0.8.2
  depends on pdf-writer 0.15.0 while the spike used 0.16.0, so mixing the two
  links two copies.
- **krilla plus a pdf-writer cut layer placed with `draw_pdf_page`.** Tried:
  krilla puts the placed page in an isolated group and the cut line still knocks
  out (Ghostscript, all process plates 0 under it).
- **krilla plus a post-pass** that rewrites its output to add overprint. krilla
  exposes no hook for graphics states, and the patch adds 28 lines.

## Consequences for the plan

- 3.2 asks the PDF backend for "output intents". krilla 0.8.2 writes one only
  for PDF/A (sRGB, `GTS_PDFA1`), so that line waits for E9 and upstream work.
  The "two WASM packages" item should list krilla (about 1.44 MB, 410 KB brotli)
  next to fonts, hayro and resvg, and the plan should decide whether PDF export
  is its own WASM module, loaded on first export, so the render module used for
  previews and printing does not carry it.
- 3.2: name krilla 0.8.2 plus the overprint patch, from a fork pinned by commit,
  with `default-features = false` and `raster-images` only (no `simple-text`:
  layout shapes; `pdf` when E8 places PDF pages, +69 KB brotli). Text reaches
  the backend as positioned glyphs from `layout/`. Spot colours carry an 8-bit
  tint in krilla, and a CMYK fallback needs a CMYK ICC profile for PDF/A.
- 3.3: the export is a worker-host call. S3 should size the inline host without
  the PDF backend.
- 4.3 says special channels become Separation colour spaces. They must also
  overprint, or a cut, white or varnish line knocks out the artwork under it.
  Add that, and the rule for 1.0: special channels ship only with the patched
  krilla; if it is not in place, Export restricts special channels to separate
  cut-only pages or files and warns that the PDF would knock out.
- 8 (phase 4) and E4: the first E4 story sets up the fork and the patch, with a
  test that reads the separations (tiffsep, as in the spike) and an upstream
  pull request. Timebox: if upstream has not taken it by the end of E4, keep the
  fork and rebase it on each krilla release; review at E6b (print-and-cut, 1.1),
  which depends on it. PDF/X-4 stays with E9.
- 10.6 X5: the engine checks fsType before calling the backend; krilla's own
  check is not enough, and with krilla a font that forbids subsetting is
  outlined.
- 10.3: S4 is answered; E4's stories can be written once S2 is done.

## Limits of the evidence

- PDF/X-4 was not validated: no free PDF/X preflight was available (veraPDF
  covers PDF/A and PDF/UA only). The pdf-writer file has the structure but would
  not pass as is: its OutputIntent is sRGB, a display profile, and the
  `CutContour` alternate is DeviceCMYK under an RGB OutputIntent.
- Readers: poppler, MuPDF, Ghostscript and PDFium. The PDFs were not opened in
  Acrobat, pdf.js (Firefox) or Preview (Safari), which X1 lists.
- No print or cut was made; overprint was read from Ghostscript's separations.
- Timings are on a 24-thread desktop shared with other work (load noted), not a
  phone; generation in Node is a stand-in for a browser worker.
- Glyph positions come from `cmap` and `hmtx` without shaping or kerning.
- The overprint patch was checked on this scene only (strokes in a Separation
  colour space), not on fills, text or nested groups.

## Follow-ups

- Fork krilla, apply `patches/krilla-0.8.2-overprint.diff`, and offer it
  upstream; join issue #407 for a custom OutputIntent and PDF/X identification,
  and #523 for a release. Before offering the patch: register a validation
  error for overprint with `OPM 1` under an ICCBased CMYK colour space, which
  PDF/A-2 and PDF/A-3 forbid (clause 6.2.4.2); give the pop its own
  `PushInstruction` instead of reusing `BlendMode`; and say that overprint
  inside an isolated group (opacity, masks) still knocks out.
- Before E6b: check with the S10 cutter software how it reads an overprinting
  `CutContour`.
- subsetter 0.2.6 keeps the Unicode `name` records 0 to 9 and 11 to 14 on
  purpose (copyright and licence strings): 10,126 B, 39 % of this subset. That
  is intended, so no upstream change is planned.
- Measure the size again inside the real render module once S2 and S3 have
  chosen, and with the PDF export as its own module if the plan takes that
  route.
