<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S2: text layout

Decision record for spike S2 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s2-text-layout` of `mb-printer-sdk`, commit `38129ea`, folder
`spikes/s2/` (a standalone cargo workspace from the SDK pin `b7a5d36`). Run on
2026-12-21.

## Question

Can the canvas use the engine's line breaks for every text element at editing
speed? Parley, cosmic-text, or rustybuzz with our own line breaker?

## Answer

Yes. Use **parley** (0.14.0, Apache-2.0 OR MIT) as the one layout engine in
`mb-studio-render`'s `layout/`, and from E4 let the canvas draw the engine's
lines for every text frame in an outline face, as the PDF and thermal backends
do. With 200 frames on a 4x-throttled Chromium, typing into one frame costs
1.6 ms of layout and 5.5 ms from the keystroke to the painted frame (budget
16 ms). Laying out all 200 frames takes 79 to 89 ms (median of five runs;
budget 100 ms), or 51 ms with an opt-level 3 build. One layout drove the
canvas, a krilla PDF and a 203 dpi 1-bit raster, and the three agree to the
pixel. Parley breaks lines exactly like our own UAX #14 breaker on rustybuzz,
and like Chromium except where Chromium measures about 0.1 % narrower. It is
the fastest of the three and the only one that brings bidi, font fallback, inline
boxes, line-by-line breaking for threaded frames and an editing model, which
flow mode (E10) needs. The costs: about 450 KB gzip in the WASM module (our own
breaker: 220 KB), a breaking release every month, and two gaps that the spike
patched in about 40 lines: no hyphen is drawn where a line breaks at a soft
hyphen, and alignment is per layout, so each paragraph is its own layout. Draw
each line piece (one run on one line) as SVG text placed at the engine's x. If
that is too slow on a real phone, fall back as described under Consequences.

## Evidence

Inputs (`web/corpus.mjs`): the 7 text frames of the four v6 draft fixtures, 13
stress frames (long words, hyphens, soft hyphens, French with no-break spaces
and `œ`, `fi`/`ffl` ligatures, a style change mid-word, a URL, runs of spaces,
letter spacing, justify, empty paragraphs, per-paragraph alignment), a
200-frame document (32,161 characters: 80 labels with shrink-to-fit or no-wrap,
60 subtitles, 60 body frames of 40 to 90 words with 3 to 6 runs of bold,
italic, size and letter spacing) and 30 keystroke states of one 661-character
justified body frame. All text in DejaVu Sans 400/700 from
`packages/studio-editor/assets/fonts`, laid out in micrometres.

**Line breaks.** Frames whose wrapped lines start at the same characters
(`web/compare-lines.mjs`; `chrome` is today's canvas rebuilt from
`text-fit.ts`, Chromium 156; `sdk5` replays the SDK's v5 runs breaker,
`render/runs.rs`, in integer dots):

| | parley vs rb | parley vs cosmic | parley vs chrome | parley vs sdk5 203 dpi | sdk5 203 vs 300 dpi |
| --- | --- | --- | --- | --- | --- |
| fixtures (7) | 7 | 7 | 7 | 6 | 7 |
| stress (13) | 13 | 12 | 11 | 6 | 13 |
| 200 frames | 199 | 196 | 192 | 156 | 161 |
| keystroke (30) | 30 | 30 | n/a | 0 | 0 |

The engine-to-Chromium differences are width ties: Chromium measures DejaVu
about 0.09 % narrower (44,961 µm against 44,998 µm for one French line in a
45,000 µm box), so it fits one more word on 8 of 200 frames; and Chromium does
not break after `/` in a URL where UAX #14 allows it. Cosmic-text moves the
spaces of a wrap to the start of the next line instead of hanging them, as CSS
does. The SDK breaks only at whitespace, treats U+00A0 and U+202F as
whitespace (it splits `12 345,67 €` and `« Ça … »`), never breaks after a
hyphen or a soft hyphen, and rounds sizes to whole dots, so the same frame
wraps differently at 203 and 300 dpi (161 of 200 agree; 0 of 30 keystroke
states).

**Timings in Chromium** (`web/run.mjs bench`, ms, median / p95; 20 cold
samples on fresh instances, 60 keystrokes; release builds with opt-level "z"
unless o3). "To paint" runs from the start of the work, right after an
animation frame callback, to a message that runs after that frame's style,
layout and paint. Draw modes: *piece* is one SVG `<text>` per line piece at the
engine's x, *exact* gives every character the engine's x, *canvas* is one 2D
canvas per frame with one `fillText` per cluster, *html* is today's CSS path.

| CPU | engine, draw | layout 200 | keystroke layout | keystroke to paint | 200 frames to paint |
| --- | --- | --- | --- | --- | --- |
| 1x | parley, piece | 19.9 / 24.7 | 0.4 / 0.5 | 1.4 / 1.8 | 52 / 64 |
| 1x | html today | | | 0.9 / 1.3 | 11.5 / 13.2 |
| 4x | parley, piece | 79.3 / 100.6 | 1.6 / 2.1 | 5.5 / 6.5 | 225 / 252 |
| 4x | parley o3, piece | 50.8 / 69.1 | 0.9 / 1.2 | 4.0 / 5.0 | 194 / 227 |
| 4x | rb, piece | 100.8 / 122.0 | 2.1 / 2.6 | 6.0 / 7.1 | 250 / 272 |
| 4x | cosmic, piece | 93.9 / 117.8 | 1.8 / 2.2 | 4.9 / 6.3 | 234 / 269 |
| 4x | parley, exact | 78.9 / 109.7 | 1.6 / 2.0 | 11.3 / 13.2 | 567 / 643 |
| 4x | parley, canvas | 81.0 / 99.9 | 1.6 / 2.2 | 5.3 / 6.6 | 615 / 661 |
| 4x | html today | | | 3.3 / 5.3 | 47 / 54 |
| 6x | parley, piece | 118.0 / 151.1 | 2.1 / 2.6 | 6.8 / 9.1 | 329 / 381 |
| 6x | parley, exact | 118.6 / 144.1 | 2.3 / 2.8 | 15.0 / 16.3 | 878 / 988 |
| 6x | html today | | | 5.4 / 8.7 | 77 / 96 |

Parley's 4x layout of 200 over five runs: 87.0, 88.7, 79.3, 78.9 and 81.0 ms;
its keystroke layout 1.7, 1.7, 1.6, 1.6 and 1.6 ms. Load average during the
runs was 2.6 to 9.1 on a 24-thread i7-13700K, with other spikes and an
mb-studio browser run on the machine; each row's load is in
`data/bench-run1.log` and `bench-run2.log`. Natively (opt-level "z") the 200
frames take 12.9 ms with parley, 15.9 with cosmic-text, 16.8 with rb.

**Drawing fidelity.** With every character at the engine's x, Chromium puts
glyphs within 0.00004 px of the engine. Positioning only each piece and letting
Chromium space it drifts 0.17 px on average and 0.88 px at most at 100 % zoom
over the 200 frames (`data/drift.json`), and never changes a line break.

**Three outputs from one layout** (`web/three-outputs.mjs`): the stress set and
the leaflet's body page, laid out once by parley, drawn as SVG in Chromium at
203 dpi, as a PDF by krilla 0.8.2 (embedded DejaVu subsets, real text) rendered
by mutool 1.27.2, and as a 1-bit raster at 203 dpi (fontdue, as the SDK):

| page | PDF ink near thermal ink | canvas ink near PDF ink | PDF ink near canvas ink | PDF text lines equal to engine lines |
| --- | --- | --- | --- | --- |
| stress (63 lines) | 100 % | 99.79 % | 99.80 % | 53; pdftotext splits `five      six` in two and the next 10 shift by one |
| leaflet body (3 lines) | 100 % | 96.94 % | 100 % | 3 |

"Near" is within one pixel. The canvas's extra ink is what the spike's PDF and
raster code leave out: the underline and the synthetic italic.

**Size, build, licence, maintenance** (wasm32, cdylib with fat LTO, opt-level
"z", wasm-opt -Oz, gzip -9; the baseline is the same module with JSON parsing
and the ABI but no engine; `build-wasm.sh`):

| | raw | after wasm-opt | gzip | gzip added | opt-level 3 gzip | crates | release build |
| --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 84 KB | 73 KB | 32 KB | | | | 3 s |
| rb (rustybuzz 0.20.1 + unicode-linebreak 0.1.5) | 671 KB | 613 KB | 253 KB | 220 KB | 310 KB | 17 | 7 s |
| parley 0.14.0 | 1,287 KB | 1,144 KB | 484 KB | 451 KB | 607 KB | 43 | 19 s |
| cosmic-text 0.19.0 | 917 KB | 828 KB | 329 KB | 297 KB | 408 KB | 29 | 10 s |

Build times are first builds through `cargo reapi` with dependencies already
built once for another crate type. Licences: parley Apache-2.0 OR MIT, plus
ICU4X data under Unicode-3.0; cosmic-text MIT OR Apache-2.0 (`self_cell` is
Apache-2.0 OR GPL-2.0-only, taken as Apache-2.0); rustybuzz MIT, unicode-linebreak
Apache-2.0. All fit AGPL-3.0-or-later. Releases on crates.io: parley 0.11 to
0.14 between 2026-06 and 2026-12, each breaking; harfrust (its shaper, HarfBuzz
organisation) 0.16.2 on 2026-11-27; cosmic-text 0.19.0 on 2026-04-22;
rustybuzz 0.20.1 on 2024-11-12, superseded by harfrust; unicode-linebreak
0.1.5 on 2023-07-25 (Unicode 15).

**Sharing font code with krilla.** None today. Parley 0.14 uses harfrust 0.16.2
and read-fonts 0.47; krilla 0.8.2 uses skrifa 0.42.1 and read-fonts 0.39.2
(and rustybuzz 0.20.1 for its optional `simple-text`); cosmic-text 0.19 uses
harfrust 0.5.2, skrifa 0.40 and read-fonts 0.37. A module with parley and
krilla therefore holds two read-fonts. Both follow the fontations releases, so
a krilla release on read-fonts 0.47 or later would share it. Our own breaker
on rustybuzz would share rustybuzz and ttf-parser only with krilla's
`simple-text`, which a backend that receives positioned glyphs does not need.

**Commands** (inside the `default` and `web` profiles; see `spikes/s2/README.md`):
`./build-wasm.sh`; `cargo reapi -- build --release -p s2-outputs`;
`node corpus.mjs <fixtures> ../data`; `node run.mjs lines`;
`node compare-lines.mjs`; `node run.mjs drift`; `node run.mjs bench 1 4 6`
with `S2_ENGINES`; `s2-outputs pdf|thermal|lines parley data/demo-stress.json`;
`mutool draw -r 203 -c gray`; `pdftotext -bbox-layout`;
`node three-outputs.mjs canvas|compare parley stress`.

## Options rejected

- **Our own breaker on rustybuzz.** Same breaks as parley and half its size,
  but rustybuzz has had no release since 2024-11 and unicode-linebreak since
  2023, and we would own bidi, font fallback, justification, emergency breaks,
  caret hit-testing and threading. Keep it as the fallback if S3 needs a small
  inline module, rebuilt on harfrust.
- **cosmic-text.** Its wrap moves spaces to the next line, unlike CSS; letter
  spacing is in ems; its `Buffer` is built around one editor widget; and its
  last release is eight months old. It is neither the smallest nor the fastest.
- **Keep the browser's breaks on the canvas.** Chromium and the engine
  disagree on 8 of 200 frames, so a PDF or a label would not match the screen.
- **Exact per-character SVG, or a 2D canvas per frame.** Both are correct but
  slower: 11.3 and 5.3 ms per keystroke at 4x, and 567 and 615 ms to paint 200
  frames, against 225 ms for pieces. Keep the exact mode for high zoom or proof.

## Consequences for the plan

- **2.1 and 3.2.** The one engine is not only for flow mode: the canvas uses it
  for every outline-face text frame from E4. `layout/` is parley, pinned, with
  the soft-hyphen and per-paragraph alignment code from the spike. The scene's
  glyph runs (face, size, glyph ids, positions in µm, cluster to text) feed the
  canvas, PDF (krilla `draw_glyphs`) and raster backends alike.
- **3.2, thermal byte-identical.** This cannot hold for wrapped outline-face
  text: replacing the SDK's whitespace breaker, which works in whole dots, with
  UAX #14 in micrometres changes breaks on 44 of the 200 frames and on one of
  the seven fixture frames. Re-baseline those raster fixtures once, in E4, and
  keep byte identity for the `bitmap-8x8` face, barcodes and images. The
  bitmap face cannot be a parley face, and its advance is a multiple of 8 dots,
  so its layout depends on the profile's dpi: keep a small layout path for it
  and give the canvas the profile's dpi for converted labels.
- **3.3.** `measureText(element, page): TextMetrics` is too little. The inline
  host needs `layoutText(frame, story)` returning lines and glyph runs, cached
  per frame by story, width and fonts, so a keystroke lays out one frame. The
  inline module then contains parley: about 450 KB gzip, an input for S3.
- **8 and 10.** S2 unblocks E4 and E10. Add to X2: a keystroke in a 200-frame
  page paints within 16 ms, and the page lays out within 100 ms, on the
  reference phone.
- **Today's code, found while reading it.** Three breakers disagree already:
  the canvas uses CSS, the SDK its own breaker, and `formats/svg-export.ts`
  does not wrap at all (`runLines` only splits at line feeds). The canvas's
  scoped rule `.element span { display: flex; width: 100% }`
  (`ElementLayer.svelte`, compiled into the PWA's CSS) also matches the run
  spans, so each styled run starts its own line; rebuilt in the harness, this
  changes 61 of the 200 frames. Check it in the app and fix it on `main`.

## Limits of the evidence

- No phone. "Mid-range phone" is desktop Chromium 156, headless, with CDP CPU
  throttling at 4x and 6x on an i7-13700K. Throttling slows JavaScript and
  WASM but not the GPU, memory bandwidth or thermal limits of a phone, and
  `performance.now()` is coarsened to 0.1 ms.
- "To paint" is main-thread time to the end of the frame's paint; raster and
  compositing on other threads are not counted.
- One font family. The fixtures' `bitmap-8x8` frame was laid out in DejaVu.
  No bidi, CJK, emoji or font fallback was tested.
- The PDF and raster code is spike code: no underline, no synthetic italic, no
  colour. Shrink-to-fit shrinks once from an unwrapped layout, as the SDK does.
- The timings ran on the build before two fixes to how glyphs map to
  characters (`38129ea` has them); the fixes do not touch the layout work.
- The SDK comparison replays its v5 breaker rather than calling it; the
  canvas comparison rebuilds `text-fit.ts`, not the running editor.

## Follow-ups

1. Report the missing soft-hyphen glyph to parley, or carry the spike's patch.
2. Check the run-span `display: flex` rule in the app and fix it on `main`.
3. S3: size the inline module with parley, and with parley plus krilla, against
   our own breaker on harfrust.
4. Repeat the keystroke and 200-frame measurements on a real mid-range Android
   phone before E4 closes.
5. E4: list the raster fixtures that change with the new breaks and re-baseline
   them in one reviewed commit.
