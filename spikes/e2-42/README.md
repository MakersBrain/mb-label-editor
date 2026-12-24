<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E2-42 measurement harness

The harness behind `docs/spikes/e2-42-plan-and-store.md`. It lives on the
branch `spike/e2-42-harness` of mb-studio, which is kept and never merged:
mb-studio has no folder for perf scripts, and the E2 test level "perf" keeps
timings out of the required browser suite.

## Setup

mb-studio with mb-printer-sdk, mb-studio-sdk and mb-ui checked out beside it
at the editor's pins (`.github/*-ref`), as CI lays them out.

1. Build both SDK packages (`tools/build-sdks.sh`, in the `makersbrain` dev
   shell, with Rust 1.98.0 first on `PATH`; it needs `WASM_BINDGEN` and
   `BINARYEN`).
2. In the `web` dev shell: `npm ci && npm run build` in mb-studio.
3. Start the dev server in test mode on a free port, in the `web` dev shell:
   `npm run dev --workspace @makersbrain/studio-pwa -- --host 127.0.0.1 --port 4342 --strictPort --mode test`.

## Runs

`run.sh` runs `bench.mjs` (or `SCRIPT=calls.mjs`) in the `web` dev shell with
Playwright's pinned headless shell; `ORIGIN` and `MB_STUDIO` override the dev
server and the checkout. `all.sh` makes every run of the record into
`results/`. Each run prints one JSON line with the load average before and
after it; time runs end with a summary line.

| Command | Measures |
| --- | --- |
| `./run.sh plan 7 4` | the page's `planPages` on 1,000 pages of 62 x 29 mm at 300 dpi, jobs of 255, 255, 255 and 235, at 4x |
| `./run.sh e2e 5 4` | the app's `planBatch` on the same jobs of distinct documents |
| `./run.sh exec 5 4` | execute's start on one 255-label plan up to the first transport write, with the editor's plan JSON |
| `EXEC_INPUT=object ./run.sh exec 5 4` | the same with the plan object passed to the module's `executePlan` |
| `SCRIPT=calls.mjs ./run.sh 5` | the small printer calls at 4x |
| `./sw.sh 7 results/startwin-<label>.jsonl` | story E2-45a's page-start window (Appendix D.1 P18) at 4x: each main-thread task from navigation until the SDK is ready, classed as the printer module's or the inline host's, and when the page receives the worker's `printer-module` and `ready` messages and the SDK is ready. It serves the checkout's production build (`npm run build`) itself, needs no dev server, and `DIST` names another build |
| `./run.sh store 3 <order>` | the worker's WebAssembly memory for 50 MB put directly; `VIA=app` puts it through the app's `validate` |
| `node store-node.mjs <pkg/web> <label>` | the same store orders in Node, against any build of the Studio glue |

The store orders are `equal`, `mixed`, `ascending`, `descending`, `single`
and `twoDocuments`. `tools/build-variant-a.sh` builds the Studio module with
`tools/d2-variant-a.patch` (one allocation per put) for `store-node.mjs`, or
with `tools/retain-variant.patch` (one allocation per put and a working
`retainResources`, the review's) for the eviction runs:

| Command | Measures |
| --- | --- |
| `node retain-node.mjs <pkg/web>` | two documents, the keep-list sent before or after the second's puts (the review's) |
| `node retain-churn.mjs <pkg/web>` | twenty documents in a row, each closed by the keep-list before the next is put |

`results/` holds the runs the record cites, `review-*` those of its review, and
`startwin-*` the start-window runs of mb-studio PR #93 (E2-45a).
