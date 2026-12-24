<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E2-42: page-side planning and the store's memory

Decision record for story E2-42 of the [E2 stories](../stories/e2-sdk-split.md#e2-42-measure-page-side-planning-and-the-stores-memory).
It answers the two questions that plan 3.3 left open: where the printer
module plans a large job, and how the Studio module's resource store evicts.
Measured on 2026-12-24 against mb-studio `25c9051` (`origin/main`, with E2-34,
E2-35, E2-37 and E2-39), mb-printer-sdk `da80272` and mb-studio-sdk `cb17c00`
(the editor's pins), both packages built as CI builds them (wasm-bindgen
0.2.127, `wasm-opt -Oz` from binaryen 129): a printer module of 472,466 bytes
and a Studio module of 5,655,420 bytes.

## Question

1. Planning. Since E2-34 the engine worker renders a print's mono pages and the
   page plans them with the printers-only printer module (`planPages`,
   `packages/studio-editor/src/engine/printer-sdk-adapter.ts:525`). How long
   does the page's main thread block when it plans 1,000 mono pages of a
   62 x 29 mm label at 300 dpi, in jobs of at most 255 labels, at 4x CPU
   throttling? Over the drag budget of `tests/browser/perf.spec.ts:12` (50 ms),
   the printer module moves to the worker.
2. Store. How much does the worker's WebAssembly memory grow for 50 MB of
   images put into the Studio module's store (X2: a 20-page document with
   50 MB of images)? Over 1.2 times the bytes held, which copies cause it and
   what fixes it? And which eviction rule does the store get: a list of hashes
   to keep, from the open documents, or a size cap?

## Answer

**Plan prints in the engine worker; keep only `execute` and the calls around
it on the page.** One job of 255 pages blocks the main thread for 1,717 ms
(median of 7 runs, 1,705 to 2,305) at 4x, 34 times the 50 ms budget; the
1,000 pages take 6.6 s in four such tasks. The time is the printer module's
`plan` itself (1,650 ms for one job; the editor's adapter adds 4 ms), about
6.5 ms a page at 4x, so any batch of more than about 7 labels breaks the budget
on the page. A single label plans in 7.3 ms, and the calls a print makes while
it talks to the printer (`statusPlan`, `parseStatus`) and the catalogue calls
take under 1 ms each. Proposed as follow-up F1.

**The store's growth is 1.03 to 2.03 times the bytes held, depending on the
order of the sizes put: over 1.2, so it gets one allocation per put
(follow-up F2).** For 20 images of mixed sizes put in a random order, 50 MB
held grows the memory by 1.15 times through the app (1.20 put directly); the
same images in ascending order, or one image of 50 MB, grow it by 2.0 times.
Each put copies the bytes into WebAssembly memory twice: wasm-bindgen's copy
of the `&[u8]` argument, and `Arc::from(bytes)` in the store
(`crates/mb-studio-render/src/store.rs:177`). The argument is freed when the
put returns, but its block is reused only by a later argument that fits in it.

**Eviction: a list of hashes to keep, which the page sends.** The page knows
which documents are open; the module does not. A new `retainResources(keep)`
drops every resource whose hash is not in `keep`, in both hosts. No size cap
in the module. WebAssembly memory never shrinks, so eviction only lets later
puts reuse the space; without it, a second 50 MB document added 53.6 to
55.4 MB on top of the first, and nothing ever leaves.

## Evidence

Machine: i7-13700K, 24 threads, shared with other agents; each run set gives
the range of the one-minute load average before and after its runs. Browser: Chrome for
Testing headless shell 147.0.7727.15 (Playwright 1.62.1, the `web` dev
shell). The app is the editor's dev server in test mode, as the browser suite
runs it. "4x" is CDP `Emulation.setCPUThrottlingRate` 4, which slows the
page's main thread only; the engine worker runs unthrottled. Times are the
median of the runs, with the range in brackets. The harness is described in
[Harness](#harness).

### Planning

The pages: the product label (`tests/fixtures/product-label.mbs.json`) scaled
to 62 x 29 mm at 300 dpi, 20 records with different texts and QR codes,
rendered by the Studio module's `renderMonoPage` (732 x 343 dots, 31,556 bytes
packed each) and copied to 1,000 pages, in jobs of 255, 255, 255 and 235. The
printer: `ql-1110nwb`, the first 300 dpi Brother model whose `plan` takes the
page. Each job is the page's own call, `planPages(printer, pages,
{ copies: 1, streaming: true }, true)` on the app's instance of the printer
module, then a yield to the event loop, as a print executes one job before it
plans the next. The longest task is the longest
`ThreadControllerImpl::RunTask` on the page's main thread in a Chromium trace,
between two `console.timeStamp` marks around the four jobs; a `longtask`
observer saw the same durations.

| Page, 1,000 pages in 4 jobs | 4x (7 runs, load 4.4 to 6.0) | 1x (5 runs, load 4.4 to 6.0) |
| --- | --- | --- |
| longest main-thread task | 1,716.9 ms (1,704.6 to 2,304.6) | 424.5 ms (422.0 to 427.1) |
| total, four jobs | 6,597 ms (6,565 to 7,486) | 1,628 ms (1,620 to 1,632) |
| each job (255, 255, 255, 235 pages) | 1,714, 1,679, 1,662, 1,527 ms | 424, 411, 410, 378 ms |
| the module's `plan` alone, one job of 255 | 1,650 ms (1,644 to 1,902) | 408 ms (406 to 413) |
| the adapter's copy of that plan's writes | 4.1 ms (3.7 to 6.4) | 1.4 ms (1.0 to 1.8) |
| `plan` of one page, as a single print | 7.3 ms (6.7 to 7.7) | 1.9 ms (1.8 to 2.2) |

A job of 255 labels writes about 1.96 MB in 1,540 actions. The first job is
2 % slower than the second: after the app's printer warm-up (E2-34), little
of `plan` is left to compile.

**End to end** (5 runs, 4x, load 5.8 to 8.4): the same 1,000 labels as
distinct documents through the app's `planBatch`, one call per job, so the
worker renders each job's pages and moves their pixels to the page, which
plans them. The longest task is the same 1,712.7 ms (1,694.1 to 1,861.9): the
page plans in the task that receives the pages. Each job also has a page task
of 54 to 101 ms before the worker renders, which converts the 255 documents,
shares their resources (E2-31) and posts them; it stays after the move unless
F1 changes it too. Total 72.2 s (69.7 to 75.9), of which rendering in the
worker is about 16 s a job (about 64 ms a label, unthrottled). Planning is 9 %
of that time only because the page is throttled and the worker is not; at one
speed it would be under 3 %. Its place matters, not its share.

**The small calls** the page would keep, at 4x (5 runs, load 2.9): the
catalogue (`printerCapabilities`), `mediaPresets`, `statusPlan` and
`parseStatus` each took 1.0 ms or less (the page's timer counts in 0.1 ms).

The Brother cap the jobs follow is `1..=u8::MAX` labels in `plan_batch`
(mb-printer-sdk `crates/mb-printer-core/src/page.rs:450` at `da80272`; the
story's `lib.rs:850` was before E2-08 moved it) and `MAX_JOB_LABELS = 255` in
the editor's `engine/batch-jobs.ts`. Today the editor refuses a uniform batch
of more than 255 labels on a Brother printer before it renders anything
(`refusesBatch`, E2-10): `batchJobs` splits a batch only by its packed bytes.
So the measured shape is four prints of 255, or one batch once the editor
splits by labels too. A single job of 255 already blocks the page for 1.7 s.

### Store

Memory is `memory.buffer.byteLength` of the Studio module's instance in the
engine worker, read in the worker, before and after the puts. The worker
starts at 2,686,976 bytes. Each scenario runs in a fresh page and worker, 3
runs each; every run gave the same bytes, so the table gives one value.
"Direct" calls the module's `putResource` in the worker with random bytes and
their SHA-256. "App" sends the product label with the images added as base64
resources through the app's `validate`: the page shares each resource
(E2-31), and the worker decodes it and puts it into the module (E2-35) before
the call runs.

| 50,000,000 bytes held, put in this order | direct: growth | ratio | app: growth | ratio |
| --- | --- | --- | --- | --- |
| 20 images of 2.5 MB | 53,673,984 | 1.073 | 54,067,200 | 1.081 |
| 20 mixed sizes, 0.57 to 4.19 MB, random order | 59,899,904 | 1.198 | 57,671,680 | 1.153 |
| the same sizes, largest first | 51,642,368 | 1.033 | 52,035,584 | 1.041 |
| the same sizes, smallest first | 101,187,584 | 2.024 | 101,580,800 | 2.032 |
| one image of 50 MB | 100,007,936 | 2.000 | 100,401,152 | 2.008 |

Two documents, without eviction (mixed sizes, then the same sizes reversed
with other bytes, then the first again):

| Step | direct: memory growth | app: memory growth |
| --- | --- | --- |
| first document, 50 MB | 59,899,904 | 57,671,680 |
| second document, 50 MB more | +53,608,448 (113,508,352 in all) | +55,377,920 (113,049,600 in all) |
| the first document again | +3,932,160 | +0 |

The copies, for each put of `n` bytes:

1. The wasm-bindgen glue's `passArray8ToWasm0` allocates `n` bytes in the
   module's memory and copies the `Uint8Array` there, because `put_resource`
   takes `bytes: &[u8]` (mb-studio-sdk
   `crates/mb-studio-wasm/src/wasm/bindings.rs:89`). The block is freed when
   `putResource` returns.
2. `ResourceStore::put` keeps `StoredBytes(Arc::from(bytes))`
   (`crates/mb-studio-render/src/store.rs:177`), a second block of `n` bytes
   plus Arc's counts, and copies again.

So each put peaks at twice its size, and the peak stays, because WebAssembly
memory never shrinks. The freed argument block is reused only by a later
argument no larger than it: largest first, each argument fits the last hole
(1.03); smallest first, none fits and every hole stays (2.0); one large
image has no later put to fill its hole (2.0). Putting a held resource again
copies it in for the comparison and frees it (the 3.9 MB above, one argument
larger than any hole). The worker's base64 decode and the page's copy of the
text are JavaScript memory, outside WebAssembly, and are not counted here.

## Decisions

### D1. The printer module plans in the engine worker

The longest task, 1,717 ms at 4x, is over the 50 ms budget, so the printer
module moves to the worker for planning and the page keeps `execute`. Every
method that takes pages runs in the worker: `plan` and `prepare`. The page
keeps `execute`, which needs the transports (Web Bluetooth, WebUSB, Web Serial,
the local agent), and the calls a print makes while it talks to the printer
(`statusPlan`, `parseStatus`), with the catalogue (`definitions`,
`mediaPresets`, `matchMedia`): each took under 1 ms at 4x, and the page holds
the printer module for `execute` anyway.

- The engine worker loads the printer module beside the Studio module,
  compiles it and posts it in `ready`, as it does the Studio module (E2-29);
  the page only instantiates it, for `execute` and the small calls. The
  printers-only module is 127 KB brotli.
- A print becomes one worker call: the worker renders the pages and plans
  them in the same task, so the pixels never cross to the page (today 8 MB of
  pages a job). The page receives the plan, whose writes come back as
  transferred buffers (about 2 MB for 255 labels). The 397 plan records and
  12 page plans of E2-02 stay byte for byte, since the module and its inputs
  do not change.
- The page task that converts and posts a job's documents (54 to 101 ms at 4x)
  is over the budget too. F1 either posts the documents in parts small enough
  for the budget (255 took 54 to 101 ms, so about 64 a part) or sends the batch
  to the worker as the template and its records, which the worker already
  materializes one by one and sends to the page and back.

Contract change (F1):

- `engine.ts`, `PrinterClient`: `plan` and `prepare` take an optional last
  `call?: EngineCall`, like the worker methods of `Engine`, so a queued plan can
  be cancelled; their pages cross to the worker and are detached by the call.
  A type names the hosts: `PrinterWorkerMethod = 'plan' | 'prepare'` and
  `PrinterPageMethod`, every other method. The worker message envelope
  (`IsStructuredClone`, `EngineArgs`) covers the two worker methods.
- mb-studio-sdk `docs/engine-api.md:34` and mb-printer-sdk
  `docs/printer-client-api.md:32` say `PrinterClient` runs "on the page, where
  `execute` reaches the transports". That row becomes: `plan` and `prepare` in
  the engine worker, `execute` and the other methods on the page. The printer
  module's exports do not change.

### D2. One allocation per put

The growth is over 1.2 times the bytes held in two of five orders, and reaches
1.20 in a random order, so the copies are named above and F2 removes one:

- `put_resource` takes `bytes: Vec<u8>`. wasm-bindgen then hands the module
  the block it copied the argument into, instead of freeing it after the call.
- `StoredBytes` holds that block without copying it: `Arc<Vec<u8>>` (or
  `Arc<Box<[u8]>>`) in place of `Arc<[u8]>`, because `Arc<[u8]>::from` of a
  vector copies the bytes again.
- A put of a hash the store holds still compares and frees its argument.

Expected: growth about 1.0 times the bytes held in every order, and a put peaks
at its size. F2 measures it with this record's store scenarios.

### D3. Eviction by a keep-list from the page

The store keeps only the resources of the documents the editor holds open:
the page sends the SHA-256 of every resource and embedded font of the open
documents, and of the documents of any job still running (a batch print or
export of a document closed meanwhile), and each host drops the rest. The page
sends it whenever that set loses a document: a document closed, or replaced by
another opened, created or imported. A size cap is rejected:

- Only the page knows which documents are open. A cap evicts by recency and
  cannot tell a closed document's image from an open one's.
- A cap below the open document's resources makes every call miss: the worker
  answers `resource.missing` and the page sends and puts the call's resources
  again (E2-31's retry), 66.7 million characters of base64 a call for X2. A cap at or above it
  frees nothing until several documents have passed, and the memory has grown
  to the cap times the ratio by then.
- A keep-list needs no constant to tune and frees at once. Memory still never
  shrinks; the next document's puts reuse the freed space, which D2's single
  block makes easy to reuse.

E2-31's page budget (`RESOURCE_STORE_BUDGET`, 128 MiB of base64 text) stays:
X2's 50 MB is 63.6 MiB of base64. The worker's own cache of byte arguments and
refused data keeps its cap; it is JavaScript memory.

Contract change (F3):

- `engine.ts`, `Engine`: a new method,

  ```ts
  /**
   * Keeps in each host's store only the resources whose SHA-256 is in `keep`, and drops the others. The editor sends
   * the hashes of every resource and embedded font of the documents it holds open and of any running job, whenever
   * that set loses a document. WebAssembly memory never shrinks: dropping frees space for later puts. A later call
   * that names a dropped resource puts it again.
   */
  retainResources(keep: readonly Sha256[], call?: EngineCall): Promise<void>;
  ```

  `putResource`'s comment says the store keeps the bytes until a
  `retainResources` call leaves their hash out. `WorkerMethod` gains the
  method through its type; the inline host runs it on its own store too.
- The editor's hosts: the worker's `createResourceStore` forgets the keys it
  believes the module holds (`held`, `resource-store.ts:438`) whose hash is not
  kept, so a later call writes their data back instead of leaving it to the
  store; the page's sender forgets the same keys, so the next call puts them.
- mb-studio-sdk `docs/engine-api.md`: the method table gains
  `Engine.retainResources` | both | `retain_resources(keep_json: &str) ->
  Result<(), JsValue>` (JSON text, as the module's other exports take their
  requests; the host writes `keep` as a JSON array) |
  `store::ResourceStore::retain`; the `Engine.putResource` row (line 63) reads
  `bytes: Vec<u8>` (D2); and the bullet "The stores live as long as the engine
  and evict nothing" (line 210) becomes the rule: the store keeps a resource
  until `retainResources` leaves its hash out; text that is not a JSON array of
  strings rejects with `request.invalid_json`, an existing code; a string that
  is not 64 lower-case hex digits keeps nothing; and calls run one at a time in
  a host, so `retainResources` never drops bytes that a running call reads.
  `fixtures/engine-errors.json` gains a triggering request for that code.

## Follow-up stories

- **F1. Plan prints in the engine worker** (mb-studio; M). D1: the worker
  loads and posts the printer module, renders and plans a print in one call,
  and returns the plan's writes as transferred buffers; the page keeps
  `execute`, `statusPlan`, `parseStatus` and the catalogue; the page posts a
  job's documents within the budget. Acceptance: in this record's end-to-end
  run (1,000 labels, four jobs, 4x), no main-thread task over 50 ms, median of
  at least 5 runs; the 397 plan records and 12 page plans of E2-02 unchanged; the
  engine-worker tests in Chromium, Firefox and WebKit. Contract changes in
  `engine.ts` and in both SDKs' API documents as in D1.
- **F2. One allocation per put** (mb-studio-sdk; S). D2, with a test that a
  put does not copy the stored bytes (the store's block is the argument's)
  and this record's five store orders measured again: growth at most 1.05
  times the bytes held in each.
- **F3. Retain only the open documents' resources** (mb-studio-sdk and
  mb-studio; M). D3: `ResourceStore::retain`, the `retainResources` export and
  its error case, both hosts' bookkeeping, the editor's calls on closing or
  replacing a document and at the end of a job, and a browser test that a
  second document of 50 MB after the first does not grow the worker's memory
  by more than 5 % once the first is closed.

## Harness

No folder of mb-studio holds measurement scripts: `scripts/` has the checks
and release tools that npm and CI run, there is no `tests/perf`, and
`tests/browser/perf.spec.ts` is a required browser test, which the E2 test
level "perf" rules out for timings. So the harness stayed in the scratch
folder of the story, and this section describes it.

It drives the dev server (`npm run dev --workspace @makersbrain/studio-pwa --
--host 127.0.0.1 --port <free port> --mode test`) from a Node script with
Playwright's `chromium`, one new context per run (editor view, service
workers blocked), and waits for the footer's `sdk-` label and 1.5 s more.

- **Planning.** In `page.evaluate`, it imports the app's
  `/src/app/printer-sdk.ts`, the built `packages/studio-editor/dist/engine`,
  and the two glue modules at the paths the dev server serves them from, the
  ones the app imports, so their `init()` returns the app's own instances. It
  renders the 20 records with `createStudioMethods(studio).renderMonoPages`,
  copies them to 1,000 pages, picks the printer, then throttles the page,
  starts a trace (`devtools.timeline`, `toplevel`,
  `disabled-by-default-devtools.timeline`) and plans the four jobs with
  `createPrinterMethods(printers).planPages`, each followed by
  `setTimeout(0)`, between `console.timeStamp('e2-42-begin')` and
  `'e2-42-end'`. From the trace it takes the longest
  `ThreadControllerImpl::RunTask` on the thread of the marks. After the window
  it times the module's `plan` on one job alone, `Uint8Array.from` on each of
  its writes (what `adaptSdkProtocolPlan` does), and one single-page plan.
- **End to end.** The same window around `loadPrinterSdk()`'s `planBatch` on
  each job of 1,000 distinct documents, after one warm-up `planBatch` of two.
  Each long task is reported with its largest trace children, which tell the
  task that receives the pages (`HandlePostMessage`) from the one that posts
  the documents (`TimerFire`).
- **Store.** `page.workers()` gives the engine worker; `worker.evaluate`
  imports the Studio glue from the same path and calls its `init()`,
  which returns the worker's instance, and reads `memory.buffer.byteLength`.
  Direct puts call its `putResource` with xorshift bytes, seeded per document
  and image, and their `crypto.subtle` SHA-256. App puts add the same bytes as
  base64 resources to the product label and call `validate`; that the memory
  read through the glue grows with them shows it is the instance the worker
  uses. The mixed sizes are 20 weights from a fixed linear congruential
  sequence, scaled to 50,000,000 bytes.
- **Small calls.** At 4x, `performance.now()` around each of
  `printerCapabilities`, `mediaPresets`, `statusPlan` and `parseStatus` (a
  32-byte Brother status frame) on the app's printer instance.
