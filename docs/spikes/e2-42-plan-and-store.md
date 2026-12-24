<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E2-42: page-side planning and the store's memory

Decision record for story E2-42 of the [E2 stories](../stories/e2-sdk-split.md#e2-42-measure-page-side-planning-and-the-stores-memory).
It answers the two questions that plan 3.3 left open: where the printer
module plans and executes a large job, and how the Studio module's resource
store evicts. Measured on 2026-12-24 against mb-studio `25c9051`
(`origin/main`, with E2-34, E2-35, E2-37 and E2-39), mb-printer-sdk `da80272`
and mb-studio-sdk `cb17c00` (the editor's pins), both packages built as CI
builds them (wasm-bindgen 0.2.127, `wasm-opt -Oz` from binaryen 129): a
printer module of 472,466 bytes and a Studio module of 5,655,420 bytes. The
harness and every raw result are on the kept branch `spike/e2-42-harness`,
commit `b263584` ([Harness](#harness)).

## Question

1. Planning. Since E2-34 the engine worker renders a print's mono pages and
   the page plans them with the printers-only printer module (`planPages`,
   `packages/studio-editor/src/engine/printer-sdk-adapter.ts:525`). How long
   does the page's main thread block when it plans 1,000 mono pages of a
   62 x 29 mm label at 300 dpi, in jobs of at most 255 labels, at 4x CPU
   throttling? Over the drag budget of `tests/browser/perf.spec.ts:12`
   (50 ms), the printer module moves to the worker and only `execute` stays
   on the page.
2. Store. How much does the worker's WebAssembly memory grow for 50 MB of
   images put into the Studio module's store (X2: a 20-page document with
   50 MB of images)? Over 1.2 times the bytes held, which copies cause it and
   what fixes it? And which eviction rule does the store get: a list of
   hashes to keep, from the open documents, or a size cap?

## Answer

**Plan prints in the engine worker, and start `execute` without parsing the
plan as JSON.** One job of 255 pages blocks the main thread for 1,717 ms
(median of 7 runs, 1,705 to 2,305) at 4x, 34 times the 50 ms budget; the
1,000 pages take 6.6 s in four such tasks. The time is the printer module's
`plan` itself (1,650 ms for one job; the editor's adapter adds 4 ms), about
6.5 ms a page at 4x, so any batch of more than about 7 labels breaks the
budget on the page. The review of this record found a second stall, in what
stays on the page: `execute` blocks it for 775 ms before its first write to
the printer, 511 ms in the editor's `toSdkPlanJson` and about 230 ms in the
module's `executePlan`, which parses that JSON. Passing the plan object
instead, which E2-37 accepts, still blocks 274 ms, because the module writes
the object out as JSON text and parses it. So the planning moves to the worker
behind one new worker call, `planPrint` (E2-45a), and `executePlan` reads a
plan object without JSON (E2-45b). A single label plans in 7.3 ms, and the
calls a print makes while it talks to the printer (`statusPlan`,
`parseStatus`) and the catalogue calls take under 1 ms each.

**The store's growth is 1.03 to 2.03 times the bytes held, depending on the
order of the sizes put: over 1.2, so it gets one allocation per put
(E2-46).** For 20 images of mixed sizes put in a random order, 50 MB held
grows the memory by 1.15 times through the app (1.20 put directly); the same
images in ascending order, or one image of 50 MB, grow it by 2.0 times. Each
put copies the bytes into WebAssembly memory twice: wasm-bindgen's copy of
the `&[u8]` argument, and `Arc::from(bytes)` in the store
(`crates/mb-studio-render/src/store.rs:177`). The argument is freed when the
put returns, but its block is reused only by a later argument that fits in
it. A build that keeps the argument as the stored block grows 1.000 to 1.022
times in every order.

**Eviction: a list of hashes to keep, which the page sends, under a hard
ceiling (E2-47).** The page knows which documents are open; the module does
not. A new `retainResources(keep)` drops every resource whose hash is not in
`keep`, in both hosts. The page sends it at once when a document is closed or
replaced, before any call for the next document, and debounced for edits
inside an open document. The store refuses a put that would take the bytes
it holds over 256 MiB with `resource.store_full`, so a set of open documents
larger than that degrades to inline data. WebAssembly memory never shrinks,
so eviction only lets later puts reuse the space, and the freed blocks do not
merge into one large enough for a large image: with the keep-list sent first,
a second 50 MB document grows the memory by 0 to 8.4 % over the first, but by
98.8 % when it is one image after many small ones. Without eviction, a second
50 MB document added 53.6 to 55.4 MB on top of the first, and nothing ever
leaves.

## Evidence

Machine: i7-13700K, 24 threads, shared with other agents; each run set gives
the range of the one-minute load average before and after its runs.
Browser: Chrome for Testing headless shell 147.0.7727.15 (Playwright 1.62.1,
the `web` dev shell). The app is the editor's dev server in test mode, as the
browser suite runs it. "4x" is CDP `Emulation.setCPUThrottlingRate` 4, which
slows the page's main thread only; the engine worker runs unthrottled. Times
are the median of the runs, with the range in brackets. What this evidence
cannot show is under [Limits of the evidence](#limits-of-the-evidence).

### Planning

The pages: the product label (`tests/fixtures/product-label.mbs.json`) scaled
to 62 x 29 mm at 300 dpi, 20 records with different texts and QR codes,
rendered by the Studio module's `renderMonoPage` (732 x 343 dots, 31,556
bytes packed each) and copied to 1,000 pages, in jobs of 255, 255, 255 and
235. The printer: `ql-1110nwb`, the first 300 dpi Brother model whose `plan`
takes the page. Each job is the page's own call, `planPages(printer, pages,
{ copies: 1, streaming: true }, true)` on the app's instance of the printer
module, then a yield to the event loop, as a print executes one job before it
plans the next. The longest task is the longest
`ThreadControllerImpl::RunTask` on the page's main thread in a Chromium
trace, between two `console.timeStamp` marks around the four jobs; a
`longtask` observer saw the same durations.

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
page plans in the task that receives the pages. Before the worker renders,
each job also has a page task that converts the 255 documents, shares their
resources (E2-31) and posts them: up to 101 ms, over 50 ms in 2 to 4 of the 4
jobs of a run, and one run had a 65 ms task of garbage collection alone. It
stays after the move unless E2-45a changes it too. Total 72.2 s (69.7 to
75.9), of which rendering in the worker is about 16 s a job (about 64 ms a
label, unthrottled). Planning is 9 % of that time only because the page is
throttled and the worker is not; at one speed it would be under 3 %. Its
place matters, not its share.

**Execute's start** (one 255-label plan, a stub transport whose writes never
finish, the executor warmed on a one-page plan first; the window ends 300 ms
after the call): the first task runs from the call to the first transport
write.

| 4x, 5 runs each | first task | before the module | in the module |
| --- | --- | --- | --- |
| today: `executePlan` of the editor's plan JSON (load 1.3 to 1.4) | 774.5 ms (772.1 to 787.7) | `toSdkPlanJson` 511 ms (510 to 538), 6,169,595 characters | about 230 ms |
| the module's `executePlan` given the plan object (load 1.4 to 1.6) | 274.0 ms (272.9 to 276.5) | none | 274 ms |

The review of this record measured the first row too, at 774.9 ms (772.5 to
780.9, load 3.1 to 3.8). The editor's executor
(`packages/studio-editor/src/engine/sdk-executor.ts`) writes every write's
bytes as an array of numbers. Given an object, the module's `plan_text`
(mb-printer-sdk `crates/mb-printer-wasm/src/wasm/bindings.rs:364`) writes it
out as the same JSON text and `executePlan` parses it with serde (`:709`),
so dropping `toSdkPlanJson` alone saves 500 ms and leaves 274 ms.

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
splits by labels too. A single job of 255 already blocks the page for 1.7 s
to plan and 0.8 s to start printing.

### Store

Memory is `memory.buffer.byteLength` of the Studio module's instance in the
engine worker, read in the worker, before and after the puts. The worker
starts at 2,686,976 bytes. Each scenario runs in a fresh page and worker, 3
runs each; every run gave the same bytes, so the table gives one value.
"Direct" calls the module's `putResource` in the worker with random bytes and
their SHA-256. "App" sends the product label with the images added as base64
resources through the app's `validate`: the page shares each resource
(E2-31), and the worker decodes it and puts it into the module (E2-35) before
the call runs. "One allocation" is the same direct puts in Node
(`store-node.mjs`) against a build with the review's patch for D2
(`tools/d2-variant-a.patch` on the harness branch); in Node the shipped
build gives exactly the direct column.

| 50,000,000 bytes held, put in this order | direct: growth | ratio | app: growth | ratio | one allocation: ratio |
| --- | --- | --- | --- | --- | --- |
| 20 images of 2.5 MB | 53,673,984 | 1.073 | 54,067,200 | 1.081 | 1.022 |
| 20 mixed sizes, 0.57 to 4.19 MB, random order | 59,899,904 | 1.198 | 57,671,680 | 1.153 | 1.012 |
| the same sizes, largest first | 51,642,368 | 1.033 | 52,035,584 | 1.041 | 1.000 |
| the same sizes, smallest first | 101,187,584 | 2.024 | 101,580,800 | 2.032 | 1.012 |
| one image of 50 MB | 100,007,936 | 2.000 | 100,401,152 | 2.008 | 1.000 |

Two documents, without eviction (mixed sizes, then the same sizes reversed
with other bytes, then the first again):

| Step | direct: memory growth | app: memory growth | one allocation |
| --- | --- | --- | --- |
| first document, 50 MB | 59,899,904 | 57,671,680 | 50,593,792 |
| second document, 50 MB more | +53,608,448 (113,508,352 in all) | +55,377,920 (113,049,600 in all) | +50,003,968 |
| the first document again | +3,932,160 | +0 | +6,553,600 |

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
(1.03); smallest first, none fits and every hole stays (2.0); one large image
has no later put to fill its hole (2.0). Putting a held resource again copies
it in for the comparison and frees it: 3.9 MB above, one argument larger than
any hole, and 6.5 MB with one allocation, where no hole is left to reuse. The
worker's base64 decode and the page's copy of the text are JavaScript memory,
outside WebAssembly, and are not counted here.

## Decisions

### D1. Plan in the engine worker; start `execute` without JSON

The longest task, 1,717 ms at 4x, is over the 50 ms budget, so the printer
module plans in the engine worker and the page keeps `execute`. Every method
that takes pages runs in the worker: `plan` and `prepare`. The page keeps
`execute`, which needs the transports (Web Bluetooth, WebUSB, Web Serial, the
local agent), and the calls a print makes while it talks to the printer
(`statusPlan`, `parseStatus`), with the catalogue (`definitions`,
`mediaPresets`, `matchMedia`): each took under 1 ms at 4x, and the page holds
the printer module for `execute` anyway.

**The composite call.** A print becomes one new worker method, `planPrint`,
which renders the pages and plans them in the worker, so the pixels never
cross to the page (today 8 MB of pages a job):

```ts
/** The documents of one print job: each document, or a template and the records that fill it. */
export type PrintSource =
  | { documents: StudioDocument[] }
  | { template: StudioDocument; records: MaterializeRequest['records'] };
/**
 * Renders the pages of one job and plans them on `model`, in the worker, which holds both modules (E2-45a). The
 * pages never leave the worker; the plan's writes are transferred to the page. Rejects with an `EngineError`.
 */
planPrint(source: PrintSource, model: string, options: JobOptions, call?: EngineCall): Promise<ProtocolPlan>;
```

- Host: the worker. It is an `Engine` method that is not inline, so
  `WorkerMethod` and `HostOf` take it with no change.
- Envelope: `IsStructuredClone<EngineArgs<'planPrint'>>` and
  `IsStructuredClone<ProtocolPlan>` are `true`, checked by the type test that
  checks every message. A template and its records cross once, with their
  resources by key (E2-31), instead of 255 materialized documents going to
  the page and back.
- Result: each write's `Uint8Array` is in the transfer list of the answer, so
  the page receives about 2 MB for 255 labels without a copy. The 397 plan
  records and 12 page plans of E2-02 stay byte for byte, since the module and
  its inputs do not change.
- Cancellation and contention: rendering stays chunked, with an abort checked
  between chunks (E2-30); the plan step is one synchronous module call and
  cannot be cancelled once it runs (a cancelled call's plan is dropped). A
  preview asked for during a print waits for the chunk or the plan step in
  progress: up to about 0.4 s for a 255-label plan at desktop speed, 1.7 s at
  4x.
- `executePlan` gets the plan object with its `Uint8Array` writes, which
  E2-37 accepts, so `toSdkPlanJson` goes. The object keeps what
  `toSdkPlanJson` fills in (`sdk-executor.ts:36-41`): `source_commit`
  defaults to `EDITOR_PLAN_SOURCE`, and a plan without `sdkActions` (one the
  editor assembled) gets `toSdkPlanActions(plan)`. The module then reads the
  object's actions into its plan directly, copying each `Uint8Array` once,
  instead of writing them out as JSON text and parsing it (`plan_text`,
  `bindings.rs:364`, and `:709`): an mb-printer-sdk change, E2-45b.

**Start-up and fallback.** The worker compiles the printer module (127 KB
brotli) and posts it in a message of its own as soon as it is compiled, not
in `ready`, which waits for the 5.6 MB Studio module. Before it posts it,
the worker warms it up: it makes the page's printer calls once
(`printerCapabilities`, `mediaPresets`, `statusPlan`, `parseStatus`) and a
one-page `plan` of a synthetic packed page (as the adapter's `blankPage`
builds one), not of a Studio render, which would wait for the Studio
compile. So the posted module carries their compiled code, as E2-29 does for
the Studio module. The page only instantiates it and no
longer compiles or warms the printer module at start (today it does both, in
parallel with the worker's compile, `apps/pwa/src/app/printer-sdk.ts:46-53`,
and its compile and first warm-up call are two of the three 11 to 16 ms tasks
of Appendix D.1 P18).
Where no module arrives (no worker, or a worker that posts none), the page
compiles the printer module itself, as today; the `chromium-module-withheld`
project, whose `withholdEngineModule` drops the Studio module from `ready`,
drops the new printer-module message too, so the fallback is tested. E2-45a
takes over the page-start window that P18 left unowned: the printer module's
start tasks on the page and the inline host's are each bounded at 16 ms at
4x, and the app's first render (11 to 16 ms in P18), which no engine story
changes, is recorded beside them.

**Options considered.** A separate printer worker: rejected, because the
pages would cross from the engine worker to it (8 MB a job), or it would hold
the Studio module too, and a second worker adds a second queue and its
memory. Planning in smaller calls on the page: impossible for a Brother
batch, which is one plan with one cut counter. Keeping the page's own plan
and yielding between jobs: each job alone is 34 times the budget.

Contract change (E2-45a, E2-45b):

- `engine.ts`, `Engine`: `planPrint` and `PrintSource` as above.
- `engine.ts`, `PrinterClient`: `plan` and `prepare` take an optional last
  `call?: EngineCall`; their pages cross to the worker and are detached by the
  call. A type names the hosts: `PrinterWorkerMethod = 'plan' | 'prepare'`
  and `PrinterPageMethod`, every other method. `execute` takes the plan with
  its writes as `Uint8Array`s.
- mb-studio-sdk `docs/engine-api.md` (E2-45a, a docs-only PR there): the
  host row of `PrinterClient` (line 34, "on the page, where `execute` reaches
  the transports") becomes `plan` and `prepare` in the engine worker,
  `execute` and the other methods on the page. The method table gains
  `Engine.planPrint` | worker | no export of its own: the worker composes the
  Studio module's `materialize_record` and `render_mono_page` with the
  printer module's `plan` | none, with a note that its errors are those of
  the three exports.
- mb-printer-sdk `docs/printer-client-api.md` (E2-45b): the same host row
  (line 32) becomes `plan` and `prepare` on the page or in the engine worker,
  `execute` on the page, true before and after E2-45a; the `executePlan` row
  says that it reads a plan object without JSON. Its exports and their
  signatures do not change.

### D2. One allocation per put

The growth is over 1.2 times the bytes held in two of five orders, and
reaches 1.20 in a random order, so the copies are named above and E2-46
removes one:

- `put_resource` takes `bytes: Vec<u8>`. wasm-bindgen then hands the module
  the block it copied the argument into, instead of freeing it after the
  call.
- `StoredBytes` holds that block without copying it: `Arc<Vec<u8>>` in place
  of `Arc<[u8]>`, because `Arc<[u8]>::from` of a vector copies the bytes
  again.
- A put of a hash the store holds still compares and frees its argument. The
  worker can skip that put: it knows the hashes it has put, so it can skip by
  hash rather than by key (a key changes when the page drops it from its
  capped set), which removes the 6.5 MB of the second table without a new
  export such as `hasResource`.

The review's patch is these two lines and the `put` signature; it grows 1.000
to 1.022 times the bytes held in every order, so a put peaks at its size.

Contract change (E2-46): mb-studio-sdk `docs/engine-api.md`'s
`Engine.putResource` row (line 63) reads `bytes: Vec<u8>`. The JavaScript
signature, `putResource(sha256, mediaType, bytes)` with a `Uint8Array`, does
not change, so `engine.ts` does not either.

### D3. Eviction by a keep-list from the page, under a ceiling

The store keeps only the resources that the documents the editor holds open
use, and those of any job still running (a batch print or export of a
document closed meanwhile): the page sends their SHA-256s, and each host drops
the rest. When a document is closed or replaced by another opened, created
or imported, the page sends the list at once, before any call for the next
document; the worker handles messages in order, so the old document's bytes
are freed before the new one's are put. Only edits inside an open document
(an image or font replaced or deleted) are debounced, to one call a second.
The order matters (`retain-node.mjs`, the review's, with one allocation per
put): sent after the second document's puts, the memory ends 98.1 to 101.2 %
above the first document alone, both documents having been held at once;
sent before them, 0 to 8.4 %, except 98.8 % when the second document is one
50 MB image after the first's small ones. Undo history is not in the union:
undoing a deletion after the list went out puts the resource again with the
next call. A size cap alone is rejected:

- Only the page knows which documents are open. A cap evicts by recency and
  cannot tell a closed document's image from an open one's.
- A cap below the open documents' resources makes every call miss: the worker
  answers `resource.missing` and the page sends and puts the call's resources
  again (E2-31's retry), 66.7 million characters of base64 a call for X2. A
  cap at or above it frees nothing until several documents have passed, and
  the memory has grown to the cap times the ratio by then.
- A keep-list needs no constant to tune and frees at once. Memory still never
  shrinks, and the next document's puts reuse the freed space only where they
  fit: the freed blocks do not merge into one large block. With the list sent
  first, a second document grows the memory over the first by 5.2 % (the
  record's mixed sizes, then reversed), 8.4 % (largest first, then smallest
  first), 0 % (smallest first, then largest first, or one 50 MB image, then
  mixed sizes) and 98.8 % (smallest first, then one 50 MB image). Twenty
  documents of 20 images in a row, each closed before the next
  (`retain-churn.mjs`), level off 11.1 % above the first from the third on,
  1.125 times the bytes held; with one image of 50 MB every fifth document,
  110 % above it, 2.125 times.

**Ceiling.** The keep-list does not bound what open documents hold, and a
worker whose memory cannot grow traps and is replaced (E2-32), then traps
again on the same documents. So the store also has a hard ceiling:
`ResourceStore::put` refuses a put that would take the bytes it holds over
256 MiB (`MAX_STORE_BYTES`) with a new code, `resource.store_full`. The
worker already keeps the data of a put the module refuses with a `resource.*`
code and writes it into each call that needs it (E2-35), so those documents
still render, from inline data that the module's 16 MiB input limit bounds
per call; beyond it, a call fails with `request.too_large`, a typed error the
editor shows. The ceiling bounds the bytes held, not the memory: with the
fragmentation above, the memory can reach about twice the bytes held (2.03
times before D2 in the worst orders, 2.125 times under churn with it), so a
worker can still fail to grow before the store holds 256 MiB. 256 MiB is
five X2 documents only without fragmentation; it is a constant to check on a
phone (see the limits below). The message of `resource.store_full` is the
fixture's fixed sentence; the editor shows no text of its own for it, since a
refused put falls back to inline data and the call's outcome does not
change.

E2-31's page budget (`RESOURCE_STORE_BUDGET`, 128 MiB of base64 text) stays:
X2's 50 MB is 63.6 MiB of base64. The worker's own cache of byte arguments
and refused data keeps its cap; it is JavaScript memory.

Contract change (E2-47):

- `engine.ts`, `Engine`: a new method,

  ```ts
  /**
   * Keeps in each host's store only the resources whose SHA-256 is in `keep`, and drops the others. The editor sends
   * the hashes that the documents it holds open and any running job use: at once when a document is closed or
   * replaced, before any call for the next, and debounced for edits inside an open document. WebAssembly memory
   * never shrinks: dropping frees space for later puts. A later call that names a dropped resource puts it again.
   */
  retainResources(keep: readonly Sha256[], call?: EngineCall): Promise<void>;
  ```

  `putResource`'s comment says that the store keeps the bytes until a
  `retainResources` call leaves their hash out, and refuses a put over the
  ceiling with `resource.store_full`. The comment on `WorkerMethod`
  (`engine.ts:382`), "`putResource` also fills the inline store", also names
  `retainResources`, which trims it.
- The editor's hosts: the worker's `createResourceStore` forgets the keys it
  believes the module holds (`held`, `resource-store.ts:438`) whose hash is
  not kept, so a later call writes their data back instead of leaving it to
  the store; the page's sender forgets the same keys, so the next call puts
  them. `receive` skips a key that is in `kept` (`resource-store.ts:458`),
  so a key refused with `resource.store_full` would never be put again: on
  each retain, the worker drops those refusals from `kept`, and the next call
  that names them puts them again.
- mb-studio-sdk `docs/engine-api.md`: the method table gains
  `Engine.retainResources` | both | `retain_resources(keep_json: &str) ->
  Result<(), JsValue>` (JSON text, as the module's other exports take their
  requests; the host writes `keep` as a JSON array) |
  `store::ResourceStore::retain`. The bullet "The stores live as long as the
  engine and evict nothing" (line 210) becomes the rule: the store keeps a
  resource until `retainResources` leaves its hash out; text that is not a
  JSON array of strings, or a string that is not 64 lower-case hex digits,
  rejects with `request.invalid_json`, an existing code, and keeps the store
  as it was; calls run one at a time in a host, so `retainResources` never
  drops bytes that a running call reads; and a put over 256 MiB in all
  rejects with `resource.store_full`. The resource store row of the codes
  table gains `resource.store_full`.
- `fixtures/engine-errors.json` gains `resource.store_full` with its message,
  "The label engine has no room for more images or fonts.", and a case each
  for it and for the two `retain_resources` refusals. As E2-39 did for
  `evaluate`, a new export's case gives as `text` the text its own parser
  gives (serde's, or the export's for a string that is not a hash), since
  there was no earlier text. No request of JSON arguments can carry 256 MiB,
  so a test-build feature, `small-store`, like `hash-count`, lowers
  `MAX_STORE_BYTES` to 1 KiB; the `resource.store_full` case runs natively
  with it, and the Node and Chromium runs, which load the shipped build, skip
  that case.

(The `putResource` row's `bytes: Vec<u8>` is E2-46's change, not E2-47's.)

## Follow-up stories

Written into [the E2 stories](../stories/e2-sdk-split.md), each measured with
the harness at `spike/e2-42-harness` `b263584`:

- **E2-45a Plan prints in the engine worker** (mb-studio, with a docs-only
  PR to mb-studio-sdk, L): D1's
  `planPrint`, the printer module posted early and warmed by the worker, the
  page's fallback, and the page-start window of P18.
- **E2-45b Start execute without parsing the plan** (mb-printer-sdk and
  mb-studio, M): `executePlan` reads a plan object directly; the editor
  passes it and drops `toSdkPlanJson`.
- **E2-46 One allocation per put** (mb-studio-sdk and mb-studio, S): D2.
- **E2-47 Retain only the open documents' resources** (mb-studio-sdk and
  mb-studio, M): D3, with the ceiling.

## Limits of the evidence

- A desktop i7-13700K at 4x stands in for a mid-range phone, as in S3. The
  throttling slows the page only; on a phone the worker is slow too, so the
  time to the first label grows, though the page's tasks do not.
- The app ran from the dev server in test mode, not a production build:
  unminified JavaScript, and the modules served without compression. The
  stalls are in WebAssembly and in `JSON.stringify`, which the build does not
  change much, but the end-to-end page task (document conversion and posting)
  may be shorter in production.
- Chromium only. Firefox and WebKit run the engine worker (E2-33) but were not
  measured here.
- The images were random bytes that no call decoded: the store numbers count
  only what the store holds. A render decodes each image, and its buffers
  raise the memory's high-water mark too; the ceiling's 256 MiB does not
  count them.
- The ceiling counts bytes held, not memory. Fragmentation can take the
  memory to about twice the bytes held (measured up to 2.125 times under
  churn), so the memory a worker needs before the ceiling refuses anything
  may be about 512 MiB, plus decoding.
- The eviction runs (`retain-node.mjs`, `retain-churn.mjs`) ran in Node
  against the review's scratch build of `retainResources`, not in the
  browser; the shipped build in Node gives exactly the browser's direct
  numbers, so the allocator behaves the same.
- One phone-sized question stays open: how much WebAssembly memory a tab can
  reach on a mid-range phone before it is killed. The ceiling is a decision
  to check there, not a measured bound.

## Harness

No folder of mb-studio holds measurement scripts: `scripts/` has the checks
and release tools that npm and CI run, there is no `tests/perf`, and
`tests/browser/perf.spec.ts` is a required browser test, which the E2 test
level "perf" rules out for timings. So the harness is on the branch
`spike/e2-42-harness` of mb-studio, commit `b263584`, folder `spikes/e2-42/`,
kept and never merged, as S3 kept its spike on a branch. Its `README.md` has
the setup and the commands; `results/` holds every run this record cites,
`review-*` those of its review.

It drives the dev server (`npm run dev --workspace @makersbrain/studio-pwa --
--host 127.0.0.1 --port <free port> --mode test`) from a Node script with
Playwright's `chromium`, one new context per run (editor view, service
workers blocked), and waits for the footer's `sdk-` label and 1.5 s more.
`tools/build-sdks.sh` builds both packages from each SDK's own build script,
with `cargo reapi --`.

- **Planning** (`bench.mjs plan`). In `page.evaluate`, it imports the app's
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
  `ThreadControllerImpl::RunTask` on the thread of the marks. After the
  window it times the module's `plan` on one job alone, `Uint8Array.from` on
  each of its writes (what `adaptSdkProtocolPlan` does), and one single-page
  plan.
- **End to end** (`bench.mjs e2e`). The same window around
  `loadPrinterSdk()`'s `planBatch` on each job of 1,000 distinct documents,
  after one warm-up `planBatch` of two. Each long task is reported with its
  largest trace children, which tell the task that receives the pages
  (`HandlePostMessage`) from the one that posts the documents (`TimerFire`).
- **Execute** (`bench.mjs exec`, the review's mode). One 255-label plan made
  unthrottled, the executor warmed on a one-page plan, then at 4x
  `executePlan` with a stub transport whose writes never finish; the first
  task runs to the first write. `EXEC_INPUT=object` calls the module's
  `executePlan` with the plan object instead of the editor's executor.
- **Store** (`bench.mjs store`). `page.workers()` gives the engine worker;
  `worker.evaluate` imports the Studio glue from the same path and calls its
  `init()`, which returns the worker's instance, and reads
  `memory.buffer.byteLength`. Direct puts call its `putResource` with
  xorshift bytes, seeded per document and image, and their `crypto.subtle`
  SHA-256. App puts add the same bytes as base64 resources to the product
  label and call `validate`; that the memory read through the glue grows with
  them shows it is the instance the worker uses. The mixed sizes are 20
  weights from a fixed linear congruential sequence, scaled to 50,000,000
  bytes. `store-node.mjs` (the review's) makes the same puts in Node against
  any build of the glue; `tools/build-variant-a.sh` builds the D2 variant.
- **Eviction** (`retain-node.mjs`, the review's, and `retain-churn.mjs`). In
  Node, against a build with `tools/retain-variant.patch` (one allocation per
  put and a working `retainResources`): two documents with the keep-list
  sent before or after the second's puts, and twenty documents in a row,
  each closed by an empty keep-list before the next is put.
- **Small calls** (`calls.mjs`). At 4x, `performance.now()` around each of
  `printerCapabilities`, `mediaPresets`, `statusPlan` and `parseStatus` (a
  32-byte Brother status frame) on the app's printer instance.
