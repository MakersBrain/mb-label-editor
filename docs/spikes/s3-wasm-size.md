<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S3: render WASM size and start-up

Decision record for spike S3 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s3-wasm-size` of `mb-printer-sdk`, commits `e88adb6` and `1574790`,
folder `spikes/s3/` plus spike-only cargo features on `crates/mb-printer-wasm`
(from the SDK pin `b7a5d36`). Run on 2026-12-21.

## Question

Render WASM size and start-up. Can the inline host be the full module, or does
it need a small build (templates and text metrics only)? Done when: size, cold
and warm start time, offline cache behaviour.

## Answer

**One module, two hosts, compiled once in the worker.** The inline host can be
the full module, as 3.3 says, on one condition: the main thread never compiles
it. The worker compiles the module with `compileStreaming`, posts the compiled
`WebAssembly.Module` to the page, and the page only instantiates it. Compiled
on the page, the full module blocks the main thread for 60 to 170 ms at 4x CPU
throttling; compiled in a worker, the page's longest stall is 2.5 ms and the
inline host is ready in 107 ms (about 0.27 s if the worker were throttled
too), well inside X2's 3 s. A call costs the same in the full and in a small
module, because V8 compiles each function lazily on its first call. A small
inline build (templates plus parley: 0.41 MB brotli against 2.53 MB) only pays
off on a first visit or after an update over a slow network, so keep it as a
measured fallback with a trigger (below), not as a second artifact now. Three
size changes matter more than the split: build the module with real LTO and
`wasm-opt -Oz` (raw size down 38 %, brotli 14 %, compile time 25 %); move the
PDF import (hayro, 59 % of the render module after brotli) into a module of its
own that the worker loads only when the user imports a PDF; and keep
jsonschema out of WASM (+0.38 MB brotli). Chromium wrote no WASM code cache in
any run, so a warm start saves the download, not the compile.

## Evidence

Built as the editor consumes it: `cargo build --release` of `mb-printer-wasm`
for `wasm32-unknown-unknown`, then `wasm-bindgen 0.2.127 --target web`, no
wasm-opt (the SDK's `scripts/build_wasm_packages.sh`, which mb-studio's CI
runs). Rust 1.99.1 from the `default` dev shell (the SDK pins 1.98.0, which
the shell does not apply): 9,647,669 bytes, against 9,566,117 for the module in
the current PWA build. The spike gates each `#[wasm_bindgen]` export behind a
cargo feature and lets the linker drop what the kept exports do not reach.

### Size

Bytes. "Shipped" is the build above; "LTO + Oz" is the cdylib alone (`cargo
rustc --crate-type cdylib`, because cargo passes no `-C lto` to a crate that is
also an rlib), `lto = true`, one codegen unit, `opt-level = "s"`, then
`wasm-opt -Oz`.

| Build | raw | gzip -9 | brotli -q 11 | LTO + Oz raw | LTO + Oz brotli |
| --- | --- | --- | --- | --- | --- |
| full (today, 31 exports) | 9,647,669 | 3,221,302 | 2,312,891 | 6,027,952 | 1,992,542 |
| (a) render: no printers, transports or discovery | 8,970,806 | 3,048,979 | 2,209,112 | 5,658,562 | 1,907,987 |
| (a2) render without PDF import (hayro) | 4,294,815 | 1,379,545 | 960,108 | 2,645,590 | 779,518 |
| (b) templates + today's `measureDocument` | 3,611,973 | 1,231,574 | 868,690 | 2,431,261 | 712,883 |
| (b1) templates + shaped text metrics (rustybuzz) | 1,233,563 | 445,763 | 324,146 | 865,873 | 273,145 |
| (b2) templates + parley 0.14 (S2) | 2,093,399 | 664,980 | 498,596 | 1,231,620 | 410,181 |
| templates only | 172,484 | 69,863 | 59,141 | 88,968 | 34,925 |
| printers only (3.2's `mb-printer-wasm`) | 839,480 | 209,685 | 161,487 | 418,161 | 108,847 |
| full + parley + krilla (the E4 module) | 13,280,419 | 4,300,078 | 2,986,754 | 7,995,776 | 2,528,190 |
| (a2) + parley + krilla | 8,742,527 | 2,641,413 | 1,776,720 | 4,967,377 | 1,429,655 |

What the full module holds (twiggy, shipped build; std, core and alloc include
code monomorphised for the other crates): `.rodata` 1.77 MB (18 %: hayro's
embedded CMaps and standard fonts, Unicode tables, printer JSON), the name
section 1.30 MB (13 %, shipped to users for nothing; wasm-opt drops it), hayro
1.20 MB (12 %), std/core/alloc 0.93 MB (10 %), font parsing (skrifa and
read-fonts through hayro, ttf-parser) 0.88 MB (9 %), resvg/usvg/tiny-skia
0.71 MB (7 %), image codecs 0.64 MB (7 %), serde 0.55 MB (6 %),
`mb_printer_core` 0.36 MB (4 %), vello/kurbo for hayro 0.27 MB, rustybuzz
0.23 MB, moxcms 0.19 MB. Sections: code 6.56 MB, data 1.77 MB, names 1.30 MB.

Added to the render module (a), measured inside it:

| Add-on | shipped raw | shipped brotli | LTO + Oz raw | LTO + Oz brotli |
| --- | --- | --- | --- | --- |
| krilla 0.8.2 (S4's scene) | +1,893,853 | +282,577 | +886,846 | +211,347 |
| pdf-writer 0.16 stack (S4's scene) | +254,531 | +70,417 | +190,040 | +58,651 |
| jsonschema 0.33, no default features | +2,834,613 | +504,428 | +1,616,022 | +384,541 |

krilla costs half its standalone size (S4: +409 KB brotli) because it shares
skrifa 0.42 and read-fonts 0.39 with hayro; without hayro it costs about
+280 KB brotli. jsonschema brings regex-automata, regex-syntax, fancy-regex,
idna, num-bigint and 0.63 MB of `.rodata`, and only compiles for
`wasm32-unknown-unknown` once getrandom 0.3's `wasm_js` feature is turned on
(ahash's default `runtime-rng`).

### Start-up

Headless Chromium (Playwright headless shell 147.0.7727.15) on an i7-13700K
(24 threads), a local static server sending the WASM uncompressed with
`Cache-Control: immutable`. Each cold start is a fresh profile; each warm start
relaunches the browser on the same profile after the cold session lingered
5 s. `WebAssembly.compileStreaming(fetch(...))`, then the wasm-bindgen init
with the compiled module, then the first call: the template
`Hello {{name}}` plus, for render builds, `renderPng` of a 50 x 30 mm 203 dpi
label (two DejaVu Sans text frames, a QR code, a barcode, a frame), for (b)
`measureDocument` of that label, for (b1) and (b2) one paragraph's metrics.
Median (min to max) of 5 runs, ms. "4x" is CDP `Emulation.setCPUThrottlingRate`
4 on the page. 1-minute load during these runs: 0.8 to 8.6.

| Build, cold start | compile 1x | first call 1x | compile 4x | instantiate 4x | first call 4x | ready 4x | steady call 4x |
| --- | --- | --- | --- | --- | --- | --- | --- |
| full (shipped) | 34.1 (32.3-35.5) | 34.8 | 134.6 (125.1-137.8) | 5.2 | 138.5 | 278.0 (267.6-287.1) | 59.1 |
| full (LTO, no wasm-opt) | 26.2 (25.4-27.1) | 37.1 | 95.7 (91.9-116.7) | 4.6 | 132.3 | 231.6 | 62.8 |
| (a) render | 32.6 | 35.0 | 122.7 | 4.2 | 139.6 | 267.4 | 58.3 |
| (a2) render, no import | 17.2 | 34.5 | 59.6 | 2.6 | 140.3 | 200.7 | 60.8 |
| (b) templates + `measureDocument` | 13.9 | 34.5 | 48.8 | 2.4 | 129.7 | 181.0 | 55.1 |
| (b1) templates + text metrics | 5.6 | 4.7 | 20.2 (18.0-23.8) | 2.5 | 19.6 | 42.5 (39.5-47.8) | 1.4 |
| templates only | 2.1 | 1.4 | 6.3 | 1.2 | 5.6 | 13.5 | 0.1 |
| printers only | 4.4 | 3.6 | 14.5 | 1.5 | 14.5 | 30.2 | 1.2 |

Warm starts (HTTP cache) gave the same compile and first-call times within the
spread (full at 4x: compile 129.3, ready 278.0). A reload in the same browser
process halves the first call (V8 reuses the module in memory), which a real
relaunch never sees.

**Where the inline host compiles.** Same label, inline call = template plus one
paragraph laid out. The worker compiles with `compileStreaming` and posts the
module; the page instantiates it. "Gap" is the longest stall of the page's event
loop during compile, from a `MessageChannel` ticker. Load 0.9 to 1.8.

| 4x, cold | compile | instantiate | first call | inline ready | main-thread gap |
| --- | --- | --- | --- | --- | --- |
| E4 module (full + parley + krilla), compiled on the page | 168.9 | 5.5 | 42.6 | 217.4 (213.8-222.7) | 162.5 (85.3-171.2) |
| E4 module, compiled in a worker | 55.4 | 8.0 | 43.4 | 106.8 (104.1-112.3) | 2.5 (2.1-2.7) |
| (b2) templates + parley, on the page | 29.7 | 1.7 | 43.1 | 74.9 (71.3-75.9) | 26.6 (23.3-27.6) |
| (b2) templates + parley, in a worker | 16.9 | 2.1 | 42.9 | 62.2 (59.4-63.9) | 2.0 (1.5-2.4) |

The first parley call costs 43 ms at 4x in either module, and later calls
0.8 to 1.1 ms. With the shipped module and the text-metrics call (load 5.5 to
15) the picture is the same: 161 ms ready and a 72 ms gap compiled on the
page, 76 ms ready and a 4.6 ms gap compiled in a worker, against 44 and 40 ms
for (b1). The worker host instantiates the posted module in 1 ms and makes its
first render call in 16 to 18 ms (unthrottled).

**Code cache.** No run wrote a WASM code cache: `Code Cache/wasm` stayed at its
72-byte index after up to four relaunches of one profile, after 400 renders
(5.6 s) and an 8 s linger, through the HTTP cache and through Cache Storage,
with Last-Modified and ETag headers, with `--wasm-caching-threshold=1000`, and
in Chromium 156 as well. The JS code cache was written (21 KB). So every start
compiles again; the compile is lazy, which is why it stays fast.

**Download** (computed, brotli, not measured): at 10 Mbit/s the shipped full
module takes 1.85 s, the E4 module with LTO + Oz 2.0 s, the render module
without hayro plus parley and krilla 1.1 s, the small inline module 0.33 s; at
1.6 Mbit/s (Lighthouse's slow 4G) 11.6 s for today's module.

### Offline

mb-studio's `apps/pwa/public/sw.js` precaches only the shell (root, manifest,
icon). Every other same-origin GET is cache-first and cached on its first
fetch, so the WASM, its JS glue and a worker's requests are cached the first
time they are used. A spike copy of that strategy (`bench/sw.js`) served the
page, the module and the worker host with the server down, and the worker's
fetches went through the page's service worker (`deliveryType`
`cache-storage`). Compile from Cache Storage takes as long as from the HTTP
cache (full, 4x: 123.6 to 129.1 ms). Two gaps in today's worker: the engine is
not in Cache Storage until a document has been opened once online, and each
release changes `CACHE`, so `activate` deletes the module and the next start
downloads it again, even when its hashed name did not change.

### Commands

From the spike worktree (README in `spikes/s3/`): `sh
spikes/s3/build-variants.sh [features ...]`, `(cd spikes/s3 && sh sizes.sh)`,
`twiggy top -f csv` with `tools/by-crate.py`; in `spikes/s3/bench` with the
`web` shell: `node server.mjs 4317`, `node run.mjs 4317 5 1,4 <builds> <sw
builds>`, `PAGE_QUERY='&compile=worker' node run.mjs ...`, `node
cache-probe.mjs 4317 full-shipped 4 400 [sw]`, `node summarize.mjs`. Raw results
are in `spikes/s3/results/`.

## Options rejected

- **A small inline build now.** It saves 0.05 s of start at 4x once the
  module is cached (0.16 s if the worker's compile is scaled by 4 too), and
  nothing per call. It costs a second artifact, a second
  cache entry and version, and parley and the templates twice (0.41 MB brotli)
  in a first download. Its one real win, being able to edit before the large
  module arrives on a first visit, is not in X2. Keep the feature set ((b2)
  measures it) as the fallback below.
- **The full module compiled on the main thread**, as `printer-sdk.ts` loads
  today's: a 60 to 170 ms stall at 4x on every start, because nothing caches
  the compiled code.
- **Splitting printers out for size.** They are 85 KB brotli of the full
  module (LTO + Oz). The split in 3.2 is right for the dependency graph, not
  for size.
- **jsonschema in WASM.** +0.38 to 0.50 MB brotli and a getrandom backend for a
  check the model's own validation and the generated types can do.
- **Today's `measureDocument` as the inline text metric.** It rasterises every
  element, pulls resvg and the image codecs (3.6 MB) and costs 55 ms per call
  at 4x.

## Consequences for the plan

- **3.2.** Replace "The render package is large because of fonts, hayro and
  resvg" with the measured split: hayro (PDF import) is 59 % of the render
  module after brotli; resvg and the image codecs are 1.35 MB of the shipped
  module before compression; krilla adds 0.21 MB brotli and parley 0.32 to
  0.38 MB; the printer package is 0.11 to 0.16 MB brotli. Put
  `import-pdf` (hayro) behind its own feature of `mb-studio-render` and ship it
  as a third, lazily loaded WASM that only the worker instantiates, as X6
  already wants PDF import in the worker; that holds while placed PDF pages are
  rasterised at import, as `normalizePdf` does today. Build every package with
  real LTO and `wasm-opt -Oz` (in `build_wasm_packages.sh`; also strips the
  1.3 MB name section). No jsonschema dependency in the WASM crates.
- **3.3.** Keep "Two hosts, one module", and add: the worker compiles the
  module and posts the `WebAssembly.Module` to the page, which only
  instantiates it; each host keeps its own instance and resource store. The
  inline text call is a layout call (S2's `layoutText`), never a raster
  measure.
- **3.6 (PWA).** The service worker precaches the engine module and its glue at
  install, from the Vite manifest, and keeps hashed assets across releases
  (move unchanged hashed entries to the new cache before deleting the old one).
  `printer-sdk.ts` moves its compile into the worker when the worker host
  lands.
- **8 and 10.** S3 unblocks E2 (C1's two packages, the engine API) with no new
  crate for the inline host. Add to X2: on the reference phone, with the module
  cached, the engine is ready for inline calls within 300 ms of start, and no
  main-thread stall during start exceeds 16 ms. Measure X2 on the installed
  app; give a first visit its own budget (for example the editor usable within
  5 s at 10 Mbit/s).
- **Trigger for the small inline build.** Build (b2) as a second module if any
  of these holds: the module needed to open a document exceeds 2 MB brotli
  after LTO and wasm-opt (today 1.43 MB once hayro is split off, 2.53 MB with
  it); the inline host is not ready within 300 ms on the reference phone; or
  the product wants editing before the full engine has downloaded on a first
  visit.

## Limits of the evidence

- No phone and no network shaping. "Mid-range phone" is a desktop i7 with CDP
  CPU throttling at 4x, which slows only the page's main thread: workers and
  V8's background threads ran at full speed, so worker compile times are 1x
  numbers. Downloads are computed from sizes.
- The code cache result is from desktop Chromium 147 (headless shell) and 156;
  Chrome on Android was not checked, and why no cache was written was not
  traced.
- The variants rely on the linker dropping unreachable code from one crate. A
  real feature split also stops compiling the dropped crates and could differ
  slightly. The text-metrics and parley calls are spike functions (one face,
  one paragraph), and the render call is today's v4 raster path, not the E4
  scene pipeline.
- Rust 1.99.1 instead of the pinned 1.98.0 (+0.85 % on the shipped module).
- Other spikes and a test run shared the machine; the load is given with each
  set.

## Follow-ups

1. Check the WASM code cache in Chrome on a real Android phone (and the
   reasons Chromium skips it), and repeat the start-up table there.
2. Add LTO (`cargo rustc --crate-type cdylib`) and `wasm-opt -Oz` to the SDK's
   WASM build, with the browser equivalence tests, before E2.
3. Decide the hayro split with S5: if PdfCraft replaces hayro for import, size
   it the same way.
4. Fix the service worker's two gaps (precache the engine, keep hashed assets
   across releases) on `main`; both hold for today's module.
