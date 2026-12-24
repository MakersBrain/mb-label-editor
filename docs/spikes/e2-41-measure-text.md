<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E2-41: what `measureText` costs on a whole document

Decision record for story E2-41 of the
[E2 stories](../stories/e2-sdk-split.md#e2-41-measure-what-measuretext-costs-before-e4).
It answers the question that plan 3.3 left open for `measureText`: can the
inline host take the whole document on each keystroke, or must the call be
narrowed? Measured on 2026-12-24 against mb-studio `88342d1` (`origin/main`
with E2-39 and E2-40), mb-studio-sdk `7ceecd4` and mb-printer-sdk `da80272`
(the editor's pins), both packages built as CI builds them (wasm-bindgen
0.2.127, `wasm-opt -Oz` from binaryen 129): a Studio module of 3,230,525
bytes (898,638 brotli). The review of this record reproduced the whole-call
numbers and measured how fast the module can read the document at best; its
probe is in the harness too. The harness and every raw result are on the
kept branch `spike/e2-41-harness`, commit `5da2d98`
([Harness](#harness)).

## Question

`Engine.measureText(document, frame)` ran synchronously on the page, in the
inline host, for the canvas while the user types, and sent the whole
document as JSON on each call. On a 200-page v6 document at 4x CPU
throttling, what does a call cost before any layout: `JSON.stringify` on the
page, then the module reading the document? If the p95 per call is over
8 ms, half the 16 ms keystroke budget, the call is narrowed to the story,
the frame and their styles.

## Answer

**Narrow it.** A call through the module's `validate` costs 168.6 ms
(median) and 228.4 ms at the p95 at 4x; the review measured 168.0 and
204.0 ms. `validate` checks the schema and the rules and writes the
document back, so it is the upper bound. The floor is what decides: the
fastest read of the whole document, straight into the model types
(`serde_json::from_slice::<StudioDocument>`, no JSON value, no schema, no
rules), takes 12.2 ms with a p95 of 13.7 ms at 4x on its own (the review:
12.5 and 15.3 ms). That is close to the whole 16 ms budget before any
layout, which spike S2 measured at 5.5 ms for a keystroke's layout and
paint, and before the page hands the text over.

The page's side does not decide it alone. `JSON.stringify` takes 4.1 ms
(p95 5.8) and writing the text into the module as a `&str` 1.9 ms (p95
3.0); together their p95 is 8.8 ms in this record's runs and 7.3 ms in the
review's, with 1 and 4 of their 7 runs under 8 ms. A serialization cached
between keystrokes would pay only the write. But no cache changes the read:
adding the write's p95 to the read's, even the cheapest whole-document call
costs about 16 to 18 ms before layout. A one-page document with only the
frame and what it needs costs 0.4 ms (p95 1.0) for the same steps,
`validate` included.

So `measureText` takes one frame's request, `TextFrameRequest`, which this
PR puts into `engine.ts` ([Decision](#decision)).

## Evidence

Machine: i7-13700K, 24 threads, shared with other agents; each set of runs
gives the range of the one-minute load average before and after its runs.
Browser: Chrome for Testing headless shell 147.0.7727.15 (Playwright 1.62.1,
the `web` dev shell). "4x" is CDP `Emulation.setCPUThrottlingRate` 4 on the
page. Each figure is the median over the runs of each run's median or p95
(nearest rank) of 200 calls, with the range over the runs in brackets. The
page's timer counts in 0.1 ms.

**The document.** mb-studio-sdk's `fixtures/v6/valid/leaflet-a5.json`, its
two pages copied 100 times: 200 pages (the `max_pages` limit), 1,000
elements, 300 text frames and 300 stories, each copy with its own page,
element, zone and story ids. It is measured as a package's `document.json`
(392,708 bytes, SHA-256
`efefb366ba428343b2ecb20a2ea8e9e4a572aaf6f4549c178d6d99f55438b070`),
without the font's `dataBase64`, because the inline store holds the fonts.
The module's `validate` accepts it, as a package and as a flat file with the
font (419,212 bytes).

### The page's side

`bench.mjs`, phase `str`, in the editor's dev server in test mode: each call
in its own task, after a keystroke that adds a character to one story,
`JSON.stringify` of the whole document object, then the text written into
the module's memory as wasm-bindgen writes a `&str` argument
(`passStringToWasm0`: an ASCII loop, then `encodeInto`), what
`measure_text(document_json: &str)` would pay before the module runs.

| 200 calls a run | 4x, 7 runs (load 4.9 to 14.6): median | p95 | 4x, the review's 7 runs (load 4.1 to 19.4): median | p95 | 1x, 5 runs (load 4.3 to 6.3): median | p95 |
| --- | --- | --- | --- | --- | --- | --- |
| `JSON.stringify` | 4.1 ms (3.9 to 8.4) | 5.8 ms (5.3 to 12.3) | 3.9 ms | 4.8 ms | 1.1 ms | 1.4 ms |
| the `&str` write | 1.9 ms (1.9 to 3.1) | 3.0 ms (2.5 to 5.9) | 1.9 ms | 2.5 ms | 0.5 ms | 0.7 ms |
| both, per call | 5.9 ms (5.7 to 11.1) | 8.8 ms (7.8 to 17.1) | 5.8 ms | 7.3 ms (6.6 to 10.4) | 1.5 ms | 2.1 ms |

Phase `whole` also times `JSON.stringify`, at 5.0 ms (p95 8.5): there it
follows each `validate`, whose 471 KB result leaves garbage, so it lands
collection pauses. This record cites the `str` phase for it.

### The module's side

Two measurements. `bench.mjs`, phase `whole`, times the steps of the glue's
`validate` (E2-40) in the app's own inline host instance (E2-39), after
`TextEncoder.encode`, since `validate` takes bytes. `probe-chromium.mjs`, the
review's probe, times the module's own reads of the same bytes in a raw
wasm32 build of `mb-studio-render` with its `model` feature
(`probe/src/lib.rs`, `opt-level = "s"`, LTO, no wasm-bindgen and no
`wasm-opt`), in a blank page at 4x, each call in its own task.

| 4x, 200 calls a run | median | p95 |
| --- | --- | --- |
| `TextEncoder.encode` (7 runs, load 4.9 to 14.6) | 3.6 ms (3.5 to 4.3) | 5.0 ms (4.1 to 7.9) |
| copy into the module's memory (`passArray8ToWasm0`) | 0.1 ms (0 to 0.1) | 0.7 ms (0.5 to 0.8) |
| the module's `validate` | 159.3 ms (157.4 to 212.6) | 213.3 ms (165.1 to 313.0) |
| decode of the result (`getStringFromWasm0`) | 0.7 ms (0.6 to 0.9) | 1.5 ms (1.2 to 2.9) |
| **the call, with `JSON.stringify`** | **168.6 ms (166.4 to 227.2)** | **228.4 ms (173.6 to 334.8)** |
| the glue's own `validate`, the same calls | 168.5 ms (166.7 to 172.1) | 233.8 ms (174.2 to 319.9) |
| probe: `from_slice::<StudioDocument>` (7 runs, load 2.1 to 4.0) | 12.2 ms (12.2 to 12.4) | 13.7 ms (13.3 to 14.5) |
| probe: the same, the review's 5 runs (load 4.5 to 8.0) | 12.5 ms (12.3 to 12.8) | 15.3 ms (14.1 to 16.1) |
| probe: `parse_document_json`, the I-JSON read `validate` starts with | 11.9 ms (11.8 to 12.3) | 12.7 ms (12.2 to 13.5) |
| probe: `validate` and the write-back, as the export does | 159.2 ms (157.6 to 160.4) | 164.7 ms (159.9 to 227.9) |

The frees take under 0.1 ms. The glue's own `validate` gives the same call
time as the steps timed apart, and the probe's `validate` the same as the
shipped module's, so the probe's reads stand for the module's. At 1x the
call is 41.1 ms (p95 43.7) and the module's `validate` 38.9 ms: throttling
scales the module by 4.1 and the page's steps by 4 to 5. The first call of a
run takes 273.4 ms (263.2 to 438.0) at 4x: the worker's warm-up (E2-29,
E2-39) calls `evaluate`, not `validate`, so the page compiles `validate` on
its first call.

**Narrowed.** Phase `narrow` runs the steps of `whole` on a document of one
page that holds only the frame, with its story, the fonts, swatches,
resource and outputs: about 1.6 KB. It costs 0.4 ms (0.2 to 2.3), p95
1.0 ms (0.8 to 3.7) at 4x, and 0.2 ms (p95 0.3) at 1x. It stands for the
request below, which is smaller still.

## Decision

The p95 is over 8 ms whichever way the document is sent, so `measureText`
takes the frame, the story it shows, the fonts that story names, the dpi of
the profile and the record's values, not the document. Spike S2 asked for
the same inputs (`layoutText(frame, story)`, cached per frame by story,
width and fonts; it also asked for glyph runs, which `TextMetrics` does not
carry yet). With its 5.5 ms keystroke layout and paint at 4x (p95 6.0 to
9.6), the 16 ms budget has room for the narrowed call (p95 1.0 ms here) and
none for a whole-document read. The call's cost then grows with the story
being typed, not with the document around it.

What the request holds, and why:

- **The frame**, the `TextFrame` element as the document holds it: its
  width, `inset`, `overflow` and `verticalAlign` set the layout.
- **The story** that `frame.story` names, with its `defaults`, `runs` and
  `paragraphs`. v6.0 has no named styles (`schema/studio-v6.md`, "Not in
  v6.0"), so these inline settings and the fonts they name are "their
  styles".
- **The fonts** that the story's `defaults` and `runs` name, each once, as
  `Font` records. Their bytes are in the inline store by `source.resource`
  (`putResource`); a `builtin` face needs none.
- **The path element**, only when `frame.path` sets the text along a path of
  the same page.
- **The dpi** of the output profile the canvas shows, required when a font
  is `builtin`. `bitmap-8x8` lays out in whole dots, so its line breaks
  depend on the dpi (plan 3.2, "Rendering rules"; spike S2), and every
  converted v5 label whose text had no font uses that face. Outline faces
  ignore it.
- **The record's values.** The canvas shows the selected record's values in
  place of each `{{field}}` and fits them, not the expressions
  (`ui/canvas/text-fit.ts:41-50`, `:66-70`). So the request carries the
  `record`, the document's `derived` columns, and the `locale` and
  `currentDate` of `EvaluationContext` (`en` and `1970-01-01` when absent,
  as `evaluate` takes them). With a record, the module evaluates the story's
  text and runs as `materialize` evaluates a record (the record's fields,
  then the derived columns in order, each run keeping its style) and lays
  out the result. Without one, it lays out the story as written, each
  `{{...}}` unsubstituted, as a design printed without a record. The
  offsets of `TextMetrics` count UTF-16 code units of the text laid out:
  the evaluated text where a record is given.
- Not swatches: colour does not change the layout, and `TextMetrics` carries
  no colour. Not the page, its zones or groups: the frame's own transform
  gives its width.

### The change to `engine.ts`

This PR makes it, since `engine.ts` is public API from E2-40 on and no other
story owns the change. In `packages/studio-editor/src/engine/engine.ts`:

```ts
/**
 * What `measureText` lays out (story E2-41): one text frame, the story it shows, the fonts that story names and the
 * values its `{{field}}` expressions show, never the whole document. Reading a 200-page document alone costs about
 * the 16 ms budget of a keystroke at 4x CPU throttling (`docs/spikes/e2-41-measure-text.md`).
 */
export interface TextFrameRequest {
  /** The frame as the document holds it: its width, inset, overflow and vertical alignment set the layout. */
  frame: TextFrame;
  /** The story `frame.story` names. */
  story: Story;
  /**
   * Each font that the story's defaults and runs name, once. The inline store holds their bytes by `source.resource`
   * (`putResource`); a `builtin` face needs none.
   */
  fonts: Font[];
  /** The path element `frame.path.element` names, from the frame's page; only for text set along a path. */
  path?: Path;
  /**
   * The dpi of the output profile the canvas shows. Required when a font in `fonts` is `builtin`: `bitmap-8x8` lays
   * out in whole dots, so its line breaks depend on the dpi (plan 3.2). Ignored for outline faces.
   */
  dpi?: number;
  /**
   * The selected record whose values the canvas shows. The story's `{{field}}` expressions are evaluated as
   * `materialize` evaluates them: the record's fields, then `derived` in order, each run keeping its style. Absent:
   * the story is laid out as written, each `{{...}}` unsubstituted, as a design printed without a record.
   */
  record?: DataRecord;
  /** The document's `data.derived`, evaluated after the record's fields. Read only with `record`. */
  derived?: NonNullable<Data['derived']>;
  /** As `EvaluationContext.locale`: the locale of the number and date transforms, `en` when absent. */
  locale?: string;
  /** As `EvaluationContext.currentDate`: the `{{@date}}` value, `YYYY-MM-DD`, `1970-01-01` when absent. */
  currentDate?: string;
}

  /**
   * Lays out one text frame, with the fonts already in the inline store. It takes the frame, its story, their fonts
   * and the record's values, not the document (story E2-41).
   */
  measureText(request: TextFrameRequest): TextMetrics;
```

- The model import gains `Data`, `Path` and `TextFrame`.
- `TextFrameRequest` follows `TextMetrics`, which closed at line 216.
- `TextLine`'s comment says which text its offsets count: the story's
  `text` with the record's values in place where a record is given.
- `measureText(document: StudioDocument, frame: Id)` becomes
  `measureText(request: TextFrameRequest)`. `TextMetrics`, `InlineMethod`
  and the routing do not change, and nothing calls `measureText` before E4.
- `packages/studio-editor/tests/engine-contract.test.ts` checks
  `Parameters<Engine['measureText']>` against
  `[request: TextFrameRequest]`.

Plan 3.3 changes the same way: its `Engine` block, the "What the editor
calls today" bullet and the "Open for E2 and E4" note.

### The change to mb-studio-sdk's `docs/engine-api.md`

A docs-only draft PR in mb-studio-sdk makes it, MakersBrain/mb-studio-sdk#11
(branch `docs/e2-41-measure-text`):

- The method table's `Engine.measureText` row: the Rust export becomes
  `measure_text(request_json: &str) -> Result<String, JsValue>`,
  `request_json` the JSON of `TextFrameRequest`. It wraps
  `layout::layout_frame` (new: parley, spike S2), after `materialize`'s
  evaluation of the story where the request gives a record.
- "Synchronous calls on the inline host" gains the request, what each part
  is for, and its errors:
  - `request.invalid_json` for text that does not parse or has another key
    at the top, `request.too_large` over the input limit;
  - `document.invalid`, with `details.field` a JSON pointer into the
    request (`/story/runs`, `/dpi`), for a part that fails its schema
    definition, rule 4 on the story, or a reference inside the request that
    does not resolve: `frame.story` against `story.id`, the fonts the story
    names against `fonts`, `frame.path` against `path`, and a `builtin` font
    without `dpi`. `document.invalid` is already the code of a document an
    export refuses; `request.invalid_json` stays for text that is not the
    request's JSON;
  - the `template.*` codes for the story's `{{...}}`: `template.unclosed`
    for an unclosed `{{`, and with a record what `evaluate` gives for the
    same text (`template.unknown_field`, ...). The canvas then lays out the
    story as written, as it falls back today;
  - `resource.missing` for a font the inline store lacks, with
    `details.field` `/fonts/<i>/source/resource`: a `Font` record has no
    `dataBase64`, so the page's definition of the field (the resource store
    section) and the codes table widen to the field that stands for the
    bytes, the empty data or the hash that names them.
- "Open for E2 and E4": the bullet "`measureText` per keystroke" is settled
  and points to the synchronous calls.

## Limits of the evidence

- `validate` is an upper bound of what a whole-document `measureText` would
  do. The decision rests instead on the probe's fastest read, which a real
  `measure_text` would also need, and on the page's write, which a cached
  serialization would still pay.
- The probe's build is not the shipped module: `opt-level = "s"` with LTO
  but no `wasm-opt -Oz`. Its `validate` takes the shipped module's time, so
  its reads are a fair floor.
- A desktop i7-13700K at 4x stands in for a mid-range phone, as in S2, S3
  and E2-42. The throttling slows the page only, where the inline host runs.
- The machine was shared: the one-minute load ran from 4.9 to 14.6 during
  this record's bench runs (2.1 to 4.0 during its probe runs). Five of the
  seven bench runs had a median call of 166 to 170 ms, the other two 188 and
  227 ms; the p95 moved more. The page's side, near the threshold, moved
  most: its p95 per run ran from 7.8 to 17.1 ms here and 6.6 to 10.4 ms in
  the review.
- The app ran from the dev server in test mode, not a production build. The
  time is in `JSON.stringify`, `TextEncoder` and WebAssembly, which the build
  does not change.
- Chromium only. Firefox and WebKit were not measured.
- The narrowed row measures a one-page document, not `TextFrameRequest`,
  which no export takes yet; it bounds the request from above. A story of
  many thousands of characters costs more in both forms; it is what the user
  types into, and the layout grows with it too.
- Threaded frames are refused in v6.0 (`document.story_threading`,
  mb-studio-sdk `crates/mb-studio-render/src/model/rules.rs:608-612`), so a
  story has one frame. Flow mode will need the thread's frames in the
  request.
- There is no font fallback: a story's runs use the fonts they name, and an
  italic is a synthetic slant, so the named fonts suffice.

## Harness

The harness is on the branch `spike/e2-41-harness` of mb-studio, commit
`5da2d98`, folder `spikes/e2-41/`, kept and never merged, as E2-42's is.
Its `README.md` has the setup and the commands; `results/` holds every run
this record cites: `whole-4x.jsonl` and `whole-1x.jsonl` (the bench),
`probe-4x.jsonl` (the probe), and the review's `review-rerun-4x.jsonl` and
`review-probe-4x.jsonl`.

- `build-document.mjs` builds the 200-page document from the fixture,
  checks it with the module's `validate` in Node, as a flat file and as a
  package, and prints its sizes and SHA-256.
- `bench.mjs` drives the dev server from Node with Playwright's `chromium`,
  one new context per run, and waits for the footer's `sdk-` label and 1.5 s
  more. It takes the app's `inlineHost()` from `/src/app/printer-sdk.ts`
  and imports the Studio glue from the URL the app loaded it from, so that
  its `init()` returns the page's instance. It throttles the page and makes
  200 calls of each of four phases: the steps timed apart (`whole`), the
  glue's own `validate` (`glue`), the `&str` write (`str`) and the narrowed
  document (`narrow`).
- `probe/` is the review's crate: raw wasm32 exports of each read of
  `mb-studio-render` (`typed`, `ijson`, `checked`, `full`).
  `tools/build-probe.sh` builds it with `cargo reapi --`;
  `probe-chromium.mjs` times `typed`, `ijson` and `full` in a blank page at
  a throttling rate, and `probe.mjs` all five in Node.
- `tools/build-sdks.sh` is E2-42's, building both packages from each SDK's
  own build script with `cargo reapi --`.
