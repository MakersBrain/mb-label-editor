<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S2: text layout

Decision record for spike S2 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s2-text-layout` of `mb-printer-sdk`, commits `44d8a91` and `e02f794`
(after review), folder `spikes/s2/` (a standalone cargo workspace from the SDK
pin `b7a5d36`). The demo PDFs are not committed, because the SDK forbids PDFs
in its history; the demo commands write them again. Run on 2026-12-21.

## Question

Can the canvas use the engine's line breaks for every text element at editing
speed? Parley, cosmic-text, or rustybuzz with our own line breaker?

## Answer

Yes on a desktop Chromium throttled to stand in for a mid-range phone; not yet
shown on a phone. Use **parley** (0.14.0, Apache-2.0 OR MIT) as the one layout
engine in `mb-studio-render`'s `layout/`, and let the canvas draw the engine's
lines for every outline-face text frame, as the PDF and thermal backends do,
once two gates are passed before E4 starts: a run of the same harness on a real
mid-range phone, and a soft-hyphen fix in parley (below). At 4x throttling with
200 frames, a keystroke relays out and repaints its frame in 5.5 ms (p95 6.0 to 9.6;
budget 16 ms), and the frames in view paint in 4.8 ms. Laying out all 200 frames
takes 81 ms (p95 100 to 111 ms; budget 100 ms), and laying out and painting
them all takes about 200 ms, four times today's CSS canvas: open a page and
switch records with the frames in view first and the rest after. Parley breaks
exactly like our own UAX #14 breaker, and like Chromium except where Chromium
measures about 0.1 % narrower; it is the fastest of the three and actively
released. Three things the canvas does not do yet follow from this choice:
typing happens in a browser `contenteditable` that breaks lines its own way
(E4 needs an engine-driven editor or accepts a jump on entering and leaving
edit); thermal output of outline text cannot stay byte-identical (a product
decision); and the module grows by about 450 KB gzip.

## Evidence

Inputs (`web/corpus.mjs`): the 7 text frames of the four v6 draft fixtures, 13
stress frames (long words, hyphens, soft hyphens, French with no-break spaces
and `œ`, `fi`/`ffl` ligatures, a style change mid-word, a URL, runs of spaces,
letter spacing, justify, empty paragraphs, per-paragraph alignment), a
200-frame document (32,161 characters; 120 wrapping frames: 60 subtitles and 60
body frames of 40 to 90 words with 3 to 6 runs of bold, italic, size and
letter spacing; 80 labels with shrink-to-fit or no-wrap) and 30 keystroke
states of one 661-character justified body frame. All text in DejaVu Sans
400/700 from `packages/studio-editor/assets/fonts`, laid out in micrometres.

**Line breaks.** Wrapping frames whose lines start at the same characters
(`web/compare-lines.mjs wrapping`; no-wrap and shrink-to-fit frames agree
trivially and are left out). `chrome` is today's canvas rebuilt from
`text-fit.ts` in Chromium 156; `sdk5` replays the SDK's v5 runs breaker
(`render/runs.rs`) in integer dots:

| wrapping frames | parley vs rb | vs cosmic | vs chrome | vs sdk5 203 dpi | sdk5 203 vs 300 dpi |
| --- | --- | --- | --- | --- | --- |
| fixtures (2) | 2 | 2 | 2 | 1 | 2 |
| stress (13) | 13 | 12 | 11 | 6 | 13 |
| 200-frame set (120) | 119 | 116 | 112 | 76 | 81 |
| keystroke (30) | 30 | 30 | n/a | 0 | 0 |

The engine-to-Chromium differences are width ties: Chromium measures DejaVu
about 0.09 % narrower (44,961 µm against 44,998 µm for one French line in a
45,000 µm box), so it fits one more word on 8 of 120 frames; and Chromium does
not break after `/` in a URL. Cosmic-text moves the spaces of a wrap to the
start of the next line instead of hanging them. The SDK breaks only at
whitespace, treats U+00A0 and U+202F as whitespace (it splits `12 345,67 €`),
never breaks after a hyphen or a soft hyphen, and rounds sizes to whole dots,
so a frame wraps differently at 203 and 300 dpi.

The canvas runs the WASM build and the PDF and thermal backends the native
build of the same code. Both give identical lines, widths and shrink factors on
all 250 frames of the four sets for all three engines (`web/wasm-vs-native.mjs`,
`data/wasm-vs-native.txt`), so the three outputs break every frame alike.

**Timings in Chromium** (`web/run.mjs bench`; parley release build, opt-level
"z", unless o3; one SVG per frame drawn in piece mode, below). Each value is
the median over five runs of the per-run median, with the per-run p95 range;
each run takes 20 samples of a fresh-instance cold page, 20 record switches and
60 keystrokes. "To paint" runs from the start of the work, right after an
animation frame callback, to a message that runs after that frame's style,
layout and paint. The keystroke frame is on screen; the keystroke time covers
layout and repaint of that one frame, not an editor's own work.

| CPU | what | parley | parley o3 | rb | cosmic | html today |
| --- | --- | --- | --- | --- | --- | --- |
| 1x | keystroke to paint | 1.7 (1.6 to 3.8) | | | | 1.3 (0.9 to 2.3) |
| 1x | layout of 200 | 20.7 (24.9 to 26.6) | | | | |
| 1x | 200 frames to paint | 48 (55 to 65) | | | | 11 (16 to 18) |
| 4x | keystroke layout | 1.5 (1.8 to 2.3) | 1.0 | 1.8 | 1.9 | |
| 4x | keystroke to paint | 5.5 (6.0 to 9.6) | 4.9 | 5.5 | 5.6 | 3.0 (3.7 to 4.7) |
| 4x | layout of 200 | 81.3 (99.9 to 110.9) | 53.8 (70 to 74) | 101.5 | 94.3 | |
| 4x | 200 frames to paint | 197 (220 to 232) | 169 | 217 | 208 | 46 (54 to 60) |
| 4x | record switch, 200 to paint | 187 (197 to 213) | 160 | 204 | 194 | |
| 4x | 8 frames in view to paint | 4.8 (8.9 to 9.4) | 4.6 | 4.8 | 5.1 | |
| 6x | keystroke to paint | 8.3 (8.6 to 25.6) | 7.8 | | | 5.0 (5.8 to 9.4) |
| 6x | layout of 200 | 123.9 (152 to 162) | 81.0 | | | |
| 6x | 200 frames to paint | 299 (327 to 364) | 253 | | | 73 (77 to 85) |

One 6x run had a slow phase (warm layout 163 ms, keystroke p95 25.6 ms); the
other four stayed under 11 ms. Load average 1.2 to 6.0 on a 24-thread
i7-13700K (`data/bench-run3.log`, `bench-run3-summary.txt`). Before review,
two runs with a forced `getBBox` per frame and the keystroke frame off screen
gave layout-of-200 p95 values of 99.9 to 205 ms (`bench-run1.log`,
`bench-run2.log`); drawing every character at its own x took 11.3 ms per
keystroke and 567 ms per page, a 2D canvas per frame 615 ms per page. Natively
the 200 frames lay out in 12.9 ms with parley, 15.9 with cosmic-text, 16.8
with rb.

**Drawing.** Piece mode puts one SVG `<text>` per line piece (one run on one
line) at the engine's x and lets Chromium space the characters; on a line the
engine justified, `word-spacing` adds the engine's extra space, taken per
paragraph. Over every character of every piece, justified frames included
(`data/drift.json`), Chromium lands within 0.88 px of the engine at 100 % zoom
and 0.84 device px at 400 %; the mean of each piece's worst character is
0.19 px, and no piece is off by more than 1 px.
With every character at the engine's x the error is under 0.0002 px.

**Three outputs from one layout** (`web/three-outputs.mjs`, piece mode): the
stress set (13 frames) and the leaflet's body page, drawn as SVG in Chromium at
203 dpi, as a PDF by krilla 0.8.2 (embedded DejaVu subsets, real text) rendered
by mutool 1.27.2, and as a 1-bit raster at 203 dpi (fontdue, as the SDK).
"Near" is within one pixel:

| page | PDF ink near thermal | canvas ink near PDF | PDF ink near canvas | PDF text lines equal to engine lines |
| --- | --- | --- | --- | --- |
| stress (63 lines) | 100 % | 99.85 % | 99.88 % | 53; pdftotext splits `five      six` and the next 10 shift by one |
| leaflet body (3 lines) | 100 % | 96.91 % | 100 % | 3 |

The canvas's extra ink is what the spike's PDF and raster code leave out: the
underline and the synthetic italic (`out/*-piece-overlay.png`).

**Size, build, licence, maintenance** (wasm32, cdylib-only so fat LTO applies,
opt-level "z", wasm-opt -Oz, gzip -9; the baseline is the same module with JSON
parsing and the ABI but no engine; `build-wasm.sh`):

| | raw | after wasm-opt | gzip | gzip added | opt-level 3 gzip | crates | release build |
| --- | --- | --- | --- | --- | --- | --- | --- |
| baseline | 84 KB | 73 KB | 32 KB | | | | 3 s |
| rb (rustybuzz 0.20.1 + unicode-linebreak 0.1.5) | 671 KB | 613 KB | 253 KB | 220 KB | 310 KB | 17 | 7 s |
| parley 0.14.0 | 1,287 KB | 1,144 KB | 484 KB | 451 KB | 607 KB | 43 | 19 s |
| cosmic-text 0.19.0 | 917 KB | 828 KB | 329 KB | 297 KB | 408 KB | 29 | 10 s |

Build times are first builds through `cargo reapi`. Licences: parley
Apache-2.0 OR MIT, plus ICU4X data under Unicode-3.0; cosmic-text MIT OR
Apache-2.0 (`self_cell` is Apache-2.0 OR GPL-2.0-only, taken as Apache-2.0);
rustybuzz MIT, unicode-linebreak Apache-2.0. All fit AGPL-3.0-or-later.
Release history as noted during the spike, not checked against crates.io
offline: parley 0.11 to 0.14 between 2026-06 and 2026-12, each breaking;
harfrust 0.16.2 (HarfBuzz organisation, parley's shaper) 2026-11; cosmic-text
0.19.0 2026-04; rustybuzz 0.20.1 2024-11, superseded by harfrust;
unicode-linebreak 0.1.5 2023-07.

**Sharing font code with krilla.** None today. Parley 0.14 uses harfrust 0.16.2
and read-fonts 0.47; krilla 0.8.2 uses skrifa 0.42.1 and read-fonts 0.39.2
(and rustybuzz 0.20.1 for its optional `simple-text`); cosmic-text 0.19 uses
harfrust 0.5.2, skrifa 0.40 and read-fonts 0.37. A module with parley and
krilla holds two read-fonts until krilla moves to read-fonts 0.47 or later. Our
own breaker on rustybuzz would share rustybuzz and ttf-parser only with
krilla's `simple-text`, which a backend given positioned glyphs does not need.

**Soft hyphens.** Parley breaks after U+00AD but draws no hyphen, and CSS
(`hyphens: manual`, today's canvas) does. The spike adds one in about 45 lines
of wrapper code (`textlayout/src/parley_impl.rs`), and it is wrong: the
breaker does not count the hyphen's width, so over box widths of 28 to 42 mm
the hyphen overruns the box at 9 of 39 left or justified line ends and at all
39 right-aligned ones; centred and right-aligned lines are not re-aligned; on
a justified line the hyphen sits at the line's natural end (x 18,478 µm in a
33,000 µm box); and a face without U+2010 gets glyph 0. The fix belongs in
parley's breaker, which already measures text added at a line end
(`Reshaper::measure_end`) but passes `None` for it (`layout/line_break.rs`,
line 2244 in 0.14.0).

**Commands** (inside the `default` and `web` profiles; see `spikes/s2/README.md`):
`./build-wasm.sh`; `cargo reapi -- build --release -p s2-outputs`;
`node corpus.mjs <fixtures> ../data`; `node run.mjs lines`;
`node compare-lines.mjs wrapping`; `node wasm-vs-native.mjs parley 200`;
`node run.mjs drift`; `node run.mjs bench 1 4 6` with `S2_ENGINES`, five
times; `node bench-summary.mjs bench-r3-`;
`s2-outputs pdf|thermal|lines parley data/demo-stress.json`;
`mutool draw -r 203 -c gray`; `pdftotext -bbox-layout`;
`node three-outputs.mjs canvas|compare parley stress piece`.

## Options rejected

- **Our own breaker on rustybuzz.** Same breaks as parley and half its size,
  but rustybuzz has had no release since 2024 and unicode-linebreak since
  2023, and we would own bidi, font fallback, justification, emergency breaks,
  caret hit-testing and threading. Keep it as the fallback if S3 needs a small
  inline module, rebuilt on harfrust.
- **cosmic-text.** It has bidi, font fallback and an editor too, but its wrap
  moves spaces to the next line, unlike CSS; we found no inline boxes and no
  line-by-line breaking for threaded frames in 0.19; its `Buffer` is built
  around one editor widget; and it is slower than parley.
- **Keep the browser's breaks on the canvas.** Chromium and the engine
  disagree on 8 of 120 wrapping frames, so a PDF or a label would not match
  the screen.
- **Every character at its own x, or a 2D canvas per frame.** Both are exact
  but took 2.5 to 3 times longer to paint a page than pieces in the earlier
  runs. Keep the exact mode for proof views.

## Consequences for the plan

- **2.1 and 3.2.** The one engine is not only for flow mode: the canvas uses it
  for every outline-face text frame from E4, if the phone run passes.
  `layout/` is parley, pinned, one parley layout per paragraph (parley aligns
  a whole layout; v6 aligns per paragraph). The scene's glyph runs (face, size,
  glyph ids, positions in µm, cluster to text) feed the canvas, the PDF
  (krilla `draw_glyphs`) and the raster backend.
- **3.2, thermal byte-identical: a decision for the product owner.** The rule
  cannot hold for outline text. Breaks change on 44 of the 120 wrapping frames
  (37 %) against the SDK's runs breaker. Text without runs takes another SDK
  path, `embedded_wrap` (`render.rs`, splits on whitespace, collapses spaces),
  which the spike did not replay; that is 60 of the 120 wrapping frames and 12
  of the 13 stress frames. Even unwrapped text moves: the SDK rounds font sizes
  to whole dots (`micrometres_to_dots(..).max(8)`; 4.0 mm at 203 dpi is 31.97
  dots, drawn at 32) and the engine works in micrometres. So likely every
  raster fixture with outline text changes. Snapping sizes to dots for thermal
  would bring dpi-dependent breaks back. Choose between accepting one
  re-baseline in E4 or keeping the SDK path for thermal and giving up
  canvas-equals-print there. Barcodes, images and the `bitmap-8x8` face keep
  byte identity; that face cannot be a parley face and its advance is a
  multiple of 8 dots, so it keeps a small layout path that depends on dpi.
- **3.3.** `measureText(element, page): TextMetrics` is too little. The inline
  host needs `layoutText(frame, story)` returning lines and glyph runs, cached
  per frame by story, width and fonts, so a keystroke lays out one frame. The
  inline module then contains parley: about 450 KB gzip, an input for S3.
- **Paint cost.** Laying out and painting a 200-frame page costs about 200 ms
  at 4x against 46 ms today, and a record switch in a template 187 ms. So E4
  lays out and draws the frames in view first (4.8 ms at 4x for 8 frames),
  the rest in idle time or a worker, keeps a per-frame layout and drawing
  cache, and builds the layout module at opt-level 3 if S3 can afford 120 KB
  gzip more (layout of 200: 54 ms).
- **Text editing (E4).** On `main` typing happens in a `contenteditable`
  overlay (`ui/components/RichTextEditor.svelte`, `pre-wrap`,
  `overflow-wrap: anywhere`), and the canvas frame is hidden while editing
  (`ElementLayer.svelte`, `visibility: hidden`). With engine lines on the
  canvas, lines jump when editing starts and ends wherever Chromium breaks
  differently (8 of 120 wrapping frames), and the overlay's own cost is not in the
  keystroke time above. E4 either builds an engine-driven editor on the canvas
  (caret, selection, IME composition, from parley's editing model) or accepts
  the jump. Size the editor work before E4 starts.
- **8 and 10.** S2 unblocks E4 and E10 only after the phone run and the parley
  hyphen fix. Add to X2, all as p95 on the reference phone: a keystroke
  relayout and repaint of its frame within 16 ms; the frames in view painted
  within 100 ms of opening a page or switching a record; all 200 frames laid
  out and drawn within 1 s.
- **Today's code, found while reading it.** Three breakers disagree already:
  the canvas uses CSS, the SDK its own two, and `formats/svg-export.ts` does
  not wrap at all (`runLines` splits only at line feeds). The canvas's scoped
  rule `.element span { display: flex; width: 100%; justify-content: center }`
  (`ElementLayer.svelte`, since `73596d9`) also matches the run spans, so in
  the app each styled run starts its own line and is centred whatever the
  frame's alignment (confirmed in the app by review); rebuilt in the harness
  it changes 60 of the 120 wrapping frames. Fix it on `main`.

## Limits of the evidence

- No phone. "Mid-range phone" is desktop Chromium 156, headless, with CDP CPU
  throttling at 4x and 6x on an i7-13700K. Throttling slows JavaScript and
  WASM but not the GPU, memory bandwidth or thermal limits of a phone, and
  `performance.now()` is coarsened to 0.1 ms. "To paint" is main-thread time;
  raster and compositing on other threads are not counted, and frames off
  screen are not rastered.
- The editor was not measured: the keystroke time is layout and repaint of the
  frame only, without the `contenteditable` overlay or an engine-driven editor.
- One font family. The fixtures' `bitmap-8x8` frame was laid out in DejaVu.
  No bidi, CJK, emoji or font fallback was tested.
- The pixel check covers two pages (14 frames plus the leaflet body); the 200
  frames are covered by WASM-equals-native line output, not by pixels.
- The PDF and raster code is spike code: no underline, no synthetic italic, no
  colour. Shrink-to-fit scales once by a continuous factor from an unwrapped
  layout; the SDK steps down one dot at a time.
- The SDK comparison replays its v5 runs breaker, not `embedded_wrap`, and does
  not call the SDK; the canvas comparison rebuilds `text-fit.ts`.
- The corpus is generated. The piece-mode `word-spacing` relies on the engine
  reporting a line's natural width, as parley and rb do.

## Follow-ups

1. Fix the soft hyphen in parley, counting the hyphen's width in the breaker,
   before E4; until then the spike's wrapper is a known defect, not a patch.
2. Run the harness on a real mid-range Android phone before E4 starts.
3. Product owner: decide on thermal byte identity for outline text (above).
4. Size an engine-driven text editor for E4, or accept the line jump.
5. Fix the run-span `display: flex` rule on `main`.
6. S3: size the inline module with parley, and with parley plus krilla,
   against our own breaker on harfrust.
