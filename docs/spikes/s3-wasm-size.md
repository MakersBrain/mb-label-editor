<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Spike S3: render WASM size and start-up

Decision record for spike S3 of the [universal editor
plan](../universal-editor-plan.md#103-spikes). Spike code: branch
`spike/s3-wasm-size` of `mb-printer-sdk`, commits `e88adb6`, `1574790` and
`98a05b8` (the review fixes), folder `spikes/s3/` plus spike-only cargo
features on `crates/mb-printer-wasm` (from the SDK pin `b7a5d36`). Run on
2026-12-21.

## Question

Render WASM size and start-up. Can the inline host be the full module, or does
it need a small build (templates and text metrics only)? Done when: size, cold
and warm start time, offline cache behaviour.

## Answer

**One module, two hosts, compiled and warmed up once in the worker.** The
inline host can be the full module, as 3.3 says, on two conditions. The main
thread never compiles it: the worker compiles it with `compileStreaming`. And
the worker instantiates it and makes the inline calls once before it posts the
compiled `WebAssembly.Module` to the page, because V8 compiles each function
lazily on its first call and keeps that code in the module, so the page
receives a module whose inline functions are already compiled. The page then
only instantiates it. Measured at 4x CPU throttling with the E4-sized module
(today's functions plus parley and krilla): compiled on the page, the main
thread stalls 85 to 171 ms; compiled in a worker without the warm-up, the
page's first inline call still stalls it 44 ms (68 ms with the LTO + Oz build);
with the warm-up the longest stall through the first call is 6.5 ms and the
inline host is ready in 88 ms (75 ms with LTO + Oz), against 41 ms for a small
inline build. That is inside X2's 3 s and a 16 ms frame. A small inline build
(templates plus parley: 0.41 MB brotli against 2.53 MB) pays off only on a
first visit or a slow refetch, so keep it as a measured fallback with a trigger,
not a second artifact now. The sizes matter more than the split: build with
LTO, one codegen unit, `opt-level = "s"` and `wasm-opt -Oz` (raw 38 % and
brotli 14 % smaller, compile 36 % faster, the first and steady render calls 8
to 10 % slower), with `opt-level = 3` for parley's layout crates (+46 KB
brotli); move the PDF import (hayro, 59 % of the render module after brotli)
into a module that only the worker loads when the user imports a PDF; keep the
PDF export (krilla, about 0.28 MB brotli once hayro is out) in the render
module, because most 1.0 sessions (workflows A and B) export a PDF; and keep jsonschema out
of WASM. Chromium wrote no WASM code cache in any run, so a warm start saves the
download, not the compile.

## Evidence

Built as the editor consumes it: `cargo build --release` of `mb-printer-wasm`
for `wasm32-unknown-unknown`, then `wasm-bindgen 0.2.127 --target web`, no
wasm-opt (the SDK's `scripts/build_wasm_packages.sh`, which mb-studio's CI
runs). Rust 1.99.1 from the `default` dev shell (the SDK pins 1.98.0, which
the shell does not apply): 9,647,669 bytes, against 9,566,117 for the module in
the current PWA build. The spike gates each `#[wasm_bindgen]` export behind a
cargo feature and lets the linker drop what the kept exports do not reach.

### Size

Bytes. **Shipped** is cargo's default release profile, as above: `opt-level =
3`, 16 codegen units, no cross-crate LTO, no wasm-opt. **LTO + Oz** is the
cdylib alone (`cargo rustc --lib --crate-type cdylib`, because cargo passes no
`-C lto` to a crate that is also an rlib) with `lto = true`, `codegen-units =
1`, `opt-level = "s"`, then `wasm-opt -Oz` (binaryen 129).

| Build | raw | gzip -9 | brotli -q 11 | LTO + Oz raw | LTO + Oz brotli |
| --- | --- | --- | --- | --- | --- |
| full (today, 31 exports) | 9,647,669 | 3,221,302 | 2,312,891 | 6,027,952 | 1,992,542 |
| (a) render: no printers, transports or discovery | 8,970,806 | 3,048,979 | 2,209,112 | 5,658,562 | 1,907,987 |
| (a2) render without PDF import (hayro) | 4,294,815 | 1,379,545 | 960,108 | 2,645,590 | 779,518 |
| (b) templates + today's `measureDocument` | 3,611,973 | 1,231,574 | 868,690 | 2,431,261 | 712,883 |
| (b1) templates + shaped text metrics (rustybuzz) | 1,233,563 | 445,763 | 324,146 | 865,873 | 273,145 |
| (b2) templates + parley 0.14 (S2) | 2,093,399 | 664,980 | 498,596 | 1,231,620 | 410,181 |
| (b2) with parley's layout crates at `opt-level = 3` | | | | 1,438,229 | 449,961 |
| templates only | 172,484 | 69,863 | 59,141 | 88,968 | 34,925 |
| printers only (3.2's `mb-printer-wasm`) | 839,480 | 209,685 | 161,487 | 418,161 | 108,847 |
| full + parley + krilla (the E4 module) | 13,280,419 | 4,300,078 | 2,986,754 | 7,995,776 | 2,528,190 |
| the E4 module, parley's layout crates at `opt-level = 3` | | | | 8,222,751 | 2,574,528 |
| (a2) + parley + krilla | 8,742,527 | 2,641,413 | 1,776,720 | 4,967,377 | 1,429,655 |

"Parley's layout crates" are `parley`, `parley_engine`, `harfrust`,
`read-fonts` and `icu_segmenter`, each given `[profile.release.package.<name>]
opt-level = 3` on top of the LTO + Oz profile.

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

krilla costs half its standalone size (S4: +409 KB brotli) only because it
shares skrifa 0.42 and read-fonts 0.39 with hayro 0.7. Without hayro in the
module it costs about +280 KB brotli ((a2) + parley + krilla minus (a2) minus
parley), and the review of this record reports that hayro 0.10 moves to
skrifa 0.50, so the sharing would end anyway.
jsonschema brings regex-automata, regex-syntax, fancy-regex, idna, num-bigint
and 0.63 MB of `.rodata`, and only compiles for `wasm32-unknown-unknown` once
getrandom 0.3's `wasm_js` feature is turned on (ahash's default
`runtime-rng`).

### Start-up

Headless Chromium (Playwright headless shell 147.0.7727.15) on an i7-13700K
(24 threads), a local static server sending the WASM uncompressed with
`Cache-Control: immutable`. Each cold start is a fresh profile; each warm start
relaunches the browser on the same profile after the cold session lingered.
`WebAssembly.compileStreaming(fetch(...))`, then the wasm-bindgen init with the
compiled module, then the first call: the template `Hello {{name}}` plus, for
render builds, `renderPng` of a 50 x 30 mm 203 dpi label (two DejaVu Sans text
frames, a QR code, a barcode, a frame), for (b) `measureDocument` of that
label, for (b1) one paragraph's shaped metrics, for (b2) and the E4 module one
paragraph through parley. Median (min to max) of 5 runs, ms. "4x" is CDP
`Emulation.setCPUThrottlingRate` 4, which slows the page's main thread only.

| Build, cold start | compile 1x | first call 1x | compile 4x | instantiate 4x | first call 4x | ready 4x | steady call 4x |
| --- | --- | --- | --- | --- | --- | --- | --- |
| full (shipped) | 34.1 (32.3-35.5) | 34.8 | 134.6 (125.1-137.8) | 5.2 | 138.5 | 278.0 (267.6-287.1) | 59.1 |
| (a) render | 32.6 | 35.0 | 122.7 | 4.2 | 139.6 | 267.4 | 58.3 |
| (a2) render, no import | 17.2 | 34.5 | 59.6 | 2.6 | 140.3 | 200.7 | 60.8 |
| (b) templates + `measureDocument` | 13.9 | 34.5 | 48.8 | 2.4 | 129.7 | 181.0 | 55.1 |
| (b1) templates + text metrics | 5.6 | 4.7 | 20.2 (18.0-23.8) | 2.5 | 19.6 | 42.5 (39.5-47.8) | 1.4 |
| templates only | 2.1 | 1.4 | 6.3 | 1.2 | 5.6 | 13.5 | 0.1 |
| printers only | 4.4 | 3.6 | 14.5 | 1.5 | 14.5 | 30.2 | 1.2 |

Load 0.8 to 8.6. Warm starts (HTTP cache) gave the same compile and first-call
times within the spread (full at 4x: compile 129.3, ready 278.0). A reload in
the same browser process halves the first call (V8 reuses the module in
memory), which a real relaunch never sees.

**Build profile and speed** (full module, page compile, load 1.9 to 2.7):

| 4x, cold | compile | first call | ready | steady render |
| --- | --- | --- | --- | --- |
| shipped (`opt-level = 3`) | 124.0 (120.2-127.8) | 136.0 | 264.5 | 57.9 |
| LTO, `opt-level = "s"`, no wasm-opt | 96.0 (93.7-97.2) | 132.1 | 232.6 | 62.5 |
| LTO + Oz | 79.6 (77.6-81.5) | 146.6 | 230.8 | 63.5 |

LTO + Oz compiles 36 % faster and is ready 13 % sooner; the first render call
is 8 % slower and later ones 10 % slower. For parley, 200 one-paragraph layouts
(each also registers the face) took 61.1 ms (59.0-79.5) in (b2) LTO + Oz and
52.6 ms (52.1-71.8) with the layout crates at `opt-level = 3`, at 4x: 14 %
faster for 40 KB brotli. S2 measured `opt-level = 3` for the whole crate on its
200-frame page (54 against 81 ms, +120 KB gzip); the per-package setting
recovers part of that.

**Where the inline host compiles, and the warm-up.** Same label, inline call =
template plus one paragraph through parley. "Worker" means a worker compiles
with `compileStreaming` and posts the module; the page instantiates it.
"Warm-up" means the worker also instantiates the module and makes the inline
call once before posting it (its time is inside "compile"). "Stall" is the
longest the page's event loop was blocked from the start of compile through the
first call: a `MessageChannel` ticker during compile and instantiate, and the
first call's own duration, since it is synchronous. Load 0.9 to 3.2.

| E4 module, 4x, cold | compile | first call | inline ready | stall through first call |
| --- | --- | --- | --- | --- |
| compiled on the page (shipped) | 168.9 | 42.6 | 217.4 (213.8-222.7) | 162.5 (85.3-171.2) |
| worker, no warm-up (shipped) | 55.1 | 43.7 | 106.5 (104.1-107.4) | 43.7 (42.4-43.8) |
| worker, no warm-up (LTO + Oz) | 36.9 | 67.5 | 110.6 (107.5-122.5) | 67.5 (67.2-68.1) |
| worker + warm-up (shipped) | 79.3 | 2.5 | 88.4 (83.9-89.0) | 6.5 (6.2-21.2) |
| worker + warm-up (LTO + Oz) | 66.4 | 2.1 | 75.4 (71.6-82.3) | 5.8 (5.5-6.7) |
| (b2) small inline, worker + warm-up | 37.5 | 2.1 | 41.0 (40.6-45.3) | 2.3 (2.0-2.6) |

The warm-up took 21 to 29 ms in the (unthrottled) worker. With the warm-up the
remaining stall is the page's instantiate (about 6 ms). Later parley calls cost
0.8 to 1.1 ms. The worker host instantiates the posted module in 1 ms and makes
its first render call in 16 to 18 ms (unthrottled).

**Code cache.** No run wrote a WASM code cache. Methods: (1) `cache-probe.mjs`
relaunched one profile up to four times, each session making 400 renders
(5.6 s) and lingering 8 s, through the HTTP cache and through Cache Storage,
and with Last-Modified and ETag headers (`VALIDATORS=1`); `Code Cache/wasm`
stayed at its 72-byte index while `Code Cache/js` grew to 21 KB. (2) The same
in full Chromium 156.0.8078.47 from the `web` shell, headless
(`CHROMIUM_PATH=$(command -v chromium)`). (3) The S3 review traced Blink's
`v8.wasm` events in Chrome for Testing 147 (new headless, field trials on and
off, where Chrome writes to `Code Cache/pc/*.db` instead): no
`v8.wasm.compiledModule` or `v8.wasm.cachedModule` event though 154 functions
tiered up, for the full, (b1) and templates-only builds; and a launch without
Playwright or CDP left the code cache under 45 KB. So it is not specific to the
headless shell or to CDP; the cause is unknown. Every start compiles again; the
lazy compile is why that stays fast.

**Download** (computed, brotli, not measured): at 10 Mbit/s the shipped full
module takes 1.85 s, the E4 module with LTO + Oz 2.0 s, the render module
without hayro plus parley and krilla 1.1 s, the small inline module 0.33 s; at
1.6 Mbit/s (Lighthouse's slow 4G) 11.6 s for today's module. These assume the
host compresses: `deploy/nginx.conf` and `deploy/public-editor.conf` set no
gzip or brotli, so compression depends on the CDN in front; uncompressed,
today's module is 9.6 MB.

### Offline

mb-studio's `apps/pwa/public/sw.js` precaches only the shell (root, manifest,
icon). Every other same-origin GET is cache-first and cached on its first
fetch, so the WASM, its JS glue and a worker's requests are cached the first
time they are used. A spike copy of that strategy (`bench/sw.js`) served the
page, the module and the worker host with the server down, and the worker's
fetches went through the page's service worker (`deliveryType`
`cache-storage`). Compile from Cache Storage takes as long as from the HTTP
cache (full, 4x: 123.6 to 129.1 ms). Two gaps:

- The engine is not in Cache Storage until a document has been opened once
  online. Precaching it needs the list of hashed asset names, which the build
  does not produce today (`build.manifest` is not set and no PWA plugin is
  used).
- Each release changes `CACHE`, so `activate` deletes the cached module even
  when its hashed name did not change. Both nginx configs serve hashed assets
  and `.wasm` with `max-age=31536000, immutable`, so the refetch usually comes
  from the HTTP cache, and is a network download only if the browser evicted
  it.

### Commands

From the spike worktree (`spikes/s3/README.md` has the details), Rust in the
`default` shell:

    nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/default" -c sh spikes/s3/build-variants.sh full v-render v-text ...
    nix develop ... -c env PROFILES=lto SUFFIX=-parley-o3 EXTRA_CONFIG="--config profile.release.package.parley.opt-level=3 ..." sh spikes/s3/build-variants.sh v-eval,add-parley
    nix develop ... -c sh -c 'cd spikes/s3 && sh sizes.sh'
    nix shell nixpkgs#twiggy -c twiggy top -n 100000 -f csv <wasm> > top.csv; python3 -I spikes/s3/tools/by-crate.py top.csv 25

The bench in `spikes/s3/bench`, in the `web` shell, with
`CHROMIUM_PATH=$PLAYWRIGHT_BROWSERS_PATH/chromium_headless_shell-1217/chrome-headless-shell-linux64/chrome-headless-shell`
and `BENCH_TMP` set to a scratch folder for the profiles:

    node server.mjs 4317 &                     # VALIDATORS=1 adds Last-Modified and ETag
    LINGER_MS=5000 node run.mjs 4317 5 1,4 <builds> <service worker builds>
    PAGE_QUERY='&compile=worker&warm=1' LINGER_MS=1000 node run.mjs 4317 5 1,4 full-parley-shipped,inline-parley-shipped
    HEAT=200 node run.mjs 4317 5 4 inline-parley-lto-oz,inline-parley-o3-lto-oz
    node cache-probe.mjs 4317 full-shipped 4 400 [sw]
    CHROMIUM_PATH=$(command -v chromium) node cache-probe.mjs 4317 full-shipped 3 400
    FIELDS=compileMs,firstCallMs,longestStallThroughFirstCallMs node summarize.mjs results.jsonl

Raw results are in `spikes/s3/results/`.

## Options rejected

- **A small inline build now.** With the warm-up it saves 34 to 47 ms of start
  at 4x once the module is cached, and nothing per call. It costs a second
  artifact, a second cache entry and version, and parley and the templates
  twice (0.41 MB brotli) in a first download. Its one real win, editing before
  the large module arrives on a first visit, is not in X2. Keep (b2) as the
  fallback below.
- **The full module compiled on the main thread**, as `printer-sdk.ts` loads
  today's: an 85 to 171 ms stall at 4x on every start, because nothing caches
  the compiled code. Compiling in a worker without the warm-up still leaves a
  44 to 68 ms stall on the first inline call.
- **PDF export (krilla) in its own module.** It would save about 0.28 MB brotli
  from the module that opens a document, but workflow A exports a PDF for every
  user, so it would be fetched in nearly every session; split it only if the
  size trigger below fires.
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
  module before compression; krilla adds about 0.28 MB brotli once hayro is
  out, and parley 0.32 to 0.38 MB; the printer package is 0.11 to 0.16 MB
  brotli. Put `import-pdf` (hayro) behind its own feature of `mb-studio-render`
  and ship it as a separate, lazily loaded WASM that only the worker
  instantiates (X6 already keeps PDF import in the worker); that holds while
  placed PDF pages are rasterised at import, as `normalizePdf` does today. Keep
  the PDF export (krilla) in the render module. Build every package with
  `lto = true`, `codegen-units = 1`, `opt-level = "s"`, `opt-level = 3` for
  `parley`, `parley_engine`, `harfrust`, `read-fonts` and `icu_segmenter`,
  then `wasm-opt -Oz`, as a cdylib-only build (in `build_wasm_packages.sh`;
  this also strips the 1.3 MB name section). No jsonschema dependency in the
  WASM crates.
- **3.3.** Keep "Two hosts, one module", and add: the worker compiles the
  module, instantiates it, makes each inline call once, then posts the
  `WebAssembly.Module` to the page, which only instantiates it; each host keeps
  its own instance and resource store. The inline text call is a layout call
  (S2's `layoutText`), never a raster measure.
- **3.6 (PWA).** The service worker precaches the engine module and its glue at
  install, which needs a list of hashed assets from the build (`build.manifest:
  true` or a plugin), and moves unchanged hashed entries to the new cache on
  each release. `printer-sdk.ts` moves its compile into the worker when the
  worker host lands. Check that the CDN compresses `.wasm`.
- **8 and 10.** S3 unblocks E2 (C1's two packages, the engine API) with no new
  crate for the inline host. Add to X2: on the reference phone, with the module
  cached, the inline host is ready within 300 ms of start, and no main-thread
  stall from the start of compile through the first inline call exceeds 16 ms.
  Measure X2 on the installed app; give a first visit its own budget (for
  example the editor usable within 5 s at 10 Mbit/s).
- **Trigger for the small inline build.** Build (b2) as a second module if any
  of these holds: the module needed to open a document exceeds 2 MB brotli
  after LTO and wasm-opt (today 1.43 MB once hayro is split off, 2.53 MB with
  it); the inline host is not ready within 300 ms on the reference phone; or the
  product wants editing before the full engine has downloaded on a first visit.

## Limits of the evidence

- No phone and no network shaping. "Mid-range phone" is a desktop i7 with CDP
  CPU throttling at 4x, which slows only the page's main thread: workers and
  V8's background threads ran at full speed, so worker compile and warm-up times
  are 1x numbers. Downloads are computed from sizes.
- Chromium only (X1). Posting a compiled module to a dedicated worker's page is
  standard (both are in one agent cluster), but that the lazily compiled code
  travels with it is V8 behaviour. Firefox and WebKit could not be run: the
  `web` shell's firefox-1511 and webkit-2272 do not speak playwright-core
  1.62.1's protocol.
- The code cache result is from desktop Chromium 147 and 156; headed Chrome and
  Chrome on Android were not checked, and why no cache is written is unknown.
- The variants rely on the linker dropping unreachable code from one crate. A
  real feature split also stops compiling the dropped crates and could differ
  slightly. The text-metrics and parley calls are spike functions (one face,
  one paragraph, the face registered on every call), and the render call is
  today's v4 raster path, not the E4 scene pipeline. (b1) shapes with
  rustybuzz 0.20, not harfrust, so it is not the harfrust-based breaker S2
  asked about.
- The parley speed comparison is a proxy (200 one-paragraph calls), not S2's
  200-frame page.
- Rust 1.99.1 instead of the pinned 1.98.0 (+0.85 % on the shipped module).
- Other spikes and a test run shared the machine; the load is given with each
  set.

## Follow-ups

1. Check the WASM code cache in headed Chrome and on a real Android phone, and
   repeat the start-up and warm-up tables there.
2. X1: check in Firefox and Safari that a module posted from a worker
   instantiates on the page and that the warm-up still removes the first-call
   stall; until then the inline host falls back to compiling on its own.
3. Add the profile above (cdylib-only LTO, `opt-level = "s"`, `opt-level = 3`
   for parley's crates, `wasm-opt -Oz`) to the SDK's WASM build, with the
   browser equivalence tests, before E2, and confirm the parley setting on S2's
   200-frame page.
4. S2's harfrust question: size a breaker on harfrust in the same module, if
   parley is ever dropped.
5. Decide the hayro split with S5: if PdfCraft replaces hayro for import, size
   it the same way.
6. Fix the service worker's two gaps (precache the engine, keep hashed assets
   across releases) on `main`; both hold for today's module.
