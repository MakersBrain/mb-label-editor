<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E2-41 measurement harness

The harness behind `docs/spikes/e2-41-measure-text.md`. It lives on the
branch `spike/e2-41-harness` of mb-studio, which is kept and never merged,
as `spike/e2-42-harness` is: mb-studio has no folder for perf scripts, and
the E2 test level "perf" keeps timings out of the required browser suite.

It measures what `measureText(document, frame)` would cost if it sent the
whole document on each keystroke: `JSON.stringify` of a 200-page v6
document on the page, then the Studio module's `validate` in the page's own
instance of the module, the inline host's (E2-39), as the upper bound of the
module's parse. Each step is timed apart.

## Setup

mb-studio with mb-printer-sdk, mb-studio-sdk and mb-ui checked out beside it
at the editor's pins (`.github/*-ref`), as CI lays them out.

1. Build both SDK packages (`tools/build-sdks.sh`, in the `makersbrain` dev
   shell, with Rust 1.98.0 first on `PATH`; it needs `WASM_BINDGEN` and
   `BINARYEN`). It is E2-42's script, with the `cargo rustc` line matched
   when it is indented.
2. In the `web` dev shell: `npm ci && npm run build` in mb-studio.
3. Build the document, in the `web` dev shell:
   `node build-document.mjs ../../../mb-studio-sdk out`. It writes
   `out/leaflet-200.flat.json` and `out/leaflet-200.package.json`, checks
   both with the module's `validate` (Node build), and prints their sizes
   and SHA-256. The output is deterministic.
4. Start the dev server in test mode on a free port, in the `web` dev shell:
   `npm run dev --workspace @makersbrain/studio-pwa -- --host 127.0.0.1 --port 4351 --strictPort --mode test`.

## The document

`build-document.mjs` copies the two pages of mb-studio-sdk's
`fixtures/v6/valid/leaflet-a5.json` 100 times: 200 pages (the limit of
`DocumentLimits::max_pages`), 1,000 elements, 300 text frames and 300
stories. Each copy renames its page, element, zone and story ids and the
references to them; fonts, swatches, the resource and the outputs stay
shared. A story without runs gets its copy's number. The package form drops
the font's `dataBase64` (the font sits in the inline store, as
`measureText` would read it) and is validated as a package's
`document.json`.

## Runs

`run.sh` runs `bench.mjs` in the `web` dev shell with Playwright's pinned
headless shell; `ORIGIN` and `MB_STUDIO` override the dev server and the
checkout. Each run opens the app in a new browser context, waits for the
footer's build label and 1.5 s more, finds the app's inline host
(`inlineHost()` of `/src/app/printer-sdk.ts`) and the Studio glue at the URL
the app loaded it from, so that its `init()` returns the page's instance,
then throttles the page with CDP `Emulation.setCPUThrottlingRate`. It makes
the calls of four phases, each call in its own task after one keystroke (a
character added to the first story without runs), and prints one JSON line
per run with the load average before and after it, then a summary line: the
median, minimum and maximum over the runs of each run's median, p95 (nearest
rank) and first call.

| Command | Measures |
| --- | --- |
| `./run.sh out/leaflet-200.package.json 7 4 200 package` | the record's runs: 7 runs of 200 calls of each phase at 4x |
| `./run.sh out/leaflet-200.package.json 5 1 200 package` | the same at 1x |

| Phase | Each call |
| --- | --- |
| `whole` | `JSON.stringify` of the whole document, `TextEncoder.encode`, then the glue's `validate` step by step: the copy into the module's memory (`passArray8ToWasm0`), the module's `validate`, the decode of its result (`getStringFromWasm0`) and the frees |
| `glue` | `JSON.stringify`, `TextEncoder.encode` and the glue's own `validate`, which checks that `whole` adds up |
| `str` | `JSON.stringify`, then the text written into the module's memory as wasm-bindgen writes a `&str` argument (`passStringToWasm0`), what `measure_text(document_json: &str)` pays before the module runs |
| `narrow` | the steps of `whole` on a document of one page that holds only the frame, with its story, the fonts, swatches, resource and outputs |

## The parse probe

The review's probe (`probe/`) builds `mb-studio-render` with its `model`
feature for wasm32, without wasm-bindgen, and exports each read of a v6
document as a raw function over bytes in its memory: `value` (serde_json to
a JSON value), `ijson` (`parse_document_json`, the read `validate` starts
with), `typed` (`serde_json::from_slice::<StudioDocument>`, the fastest
whole-document read), `checked` (`validate`) and `full` (`validate` and the
write-back, as the export does).

1. Build it, in the `makersbrain` dev shell with Rust 1.98.0 first on
   `PATH`: `sh tools/build-probe.sh`.
2. Time it in a blank page, in the `web` dev shell with `CHROMIUM_PATH` set
   as `run.sh` sets it:
   `node probe-chromium.mjs <mb-studio> probe/target/wasm32-unknown-unknown/release/e241_probe.wasm out/leaflet-200.package.json 7 4 200`.
   It times `typed`, `ijson` and `full`, 200 calls each, each call in its
   own task, and prints one JSON line per run with the load average.
3. `node probe.mjs <probe.wasm> <document.json> [iterations]` times all five
   in Node, unthrottled.

## Results

`results/` holds the runs the record cites: `whole-4x.jsonl` and
`whole-1x.jsonl` (`run.sh`), `probe-4x.jsonl` (`probe-chromium.mjs`), and
the review's `review-rerun-4x.jsonl` (`run.sh`, 7 runs at 4x) and
`review-probe-4x.jsonl` (`probe-chromium.mjs`, 5 runs at 4x).
