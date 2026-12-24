<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# E2-41: what `measureText` costs on a whole document

Decision record for story E2-41 of the [E2 stories](../stories/e2-sdk-split.md#e2-41-measure-what-measuretext-costs-before-e4).
It answers the question that plan 3.3 left open for `measureText`: can the
inline host take the whole document on each keystroke, or must the call be
narrowed? Measured on 2026-12-24 against mb-studio `88342d1` (`origin/main`
with E2-39 and E2-40), mb-studio-sdk `7ceecd4` and mb-printer-sdk `da80272`
(the editor's pins), both packages built as CI builds them (wasm-bindgen
0.2.127, `wasm-opt -Oz` from binaryen 129): a Studio module of 3,230,525
bytes (898,638 brotli). The harness and every raw result are on the kept
branch `spike/e2-41-harness`, commit `f2f0a67` ([Harness](#harness)).

## Question

`Engine.measureText(document, frame)` (`engine/engine.ts:355`) runs
synchronously on the page, in the inline host, for the canvas while the user
types. As written it sends the whole document as JSON on each call. On a
200-page v6 document at 4x CPU throttling, what does a call cost before any
layout: `JSON.stringify` on the page, then the module reading the document?
If the p95 per call is over 8 ms, half the 16 ms keystroke budget, the call
is narrowed to the story, the frame and their styles.

## Answer

**Narrow it.** A call on the whole document costs 168.6 ms (median) and
228.4 ms at the p95 at 4x, 28 times the 8 ms threshold. Almost all of it is
the module (159.3 ms, p95 213.3), but the page alone is already too slow:
`JSON.stringify` takes 5.0 ms (p95 8.5) and `TextEncoder` 3.6 ms (p95 5.0).
Written into the module as a `&str`, as `measure_text(document_json: &str)`
would take it, the text costs 5.9 ms with a p95 of 8.8 ms before the module
parses a byte. So no parser, however fast, brings the whole-document call
under the threshold. A one-page document with only the frame and what it
needs costs 0.4 ms (p95 1.0) for the same steps, `validate` included. E4
builds `measureText(request: TextFrameRequest): TextMetrics`
([Decision](#decision)).

## Evidence

Machine: i7-13700K, 24 threads, shared with other agents; each set of runs
gives the range of the one-minute load average before and after its runs.
Browser: Chrome for Testing headless shell 147.0.7727.15 (Playwright 1.62.1,
the `web` dev shell). The app is the editor's dev server in test mode, as the
browser suite runs it. "4x" is CDP `Emulation.setCPUThrottlingRate` 4 on the
page. Each figure is the median over the runs of each run's median or p95
(nearest rank) of 200 calls, with the range over the runs in brackets.

**The document.** mb-studio-sdk's `fixtures/v6/valid/leaflet-a5.json`, its
two pages copied 100 times: 200 pages (the `max_pages` limit), 1,000
elements, 300 text frames and 300 stories, each copy with its own page,
element, zone and story ids. It is measured as a package's `document.json`
(392,708 bytes, SHA-256
`efefb366ba428343b2ecb20a2ea8e9e4a572aaf6f4549c178d6d99f55438b070`),
without the font's `dataBase64`, because `measureText` reads fonts from the
inline store. The module's `validate` accepts it, as a package and as a flat
file with the font (419,212 bytes).

**The call.** In the app's own inline host instance (E2-39), each call in its
own task, after a keystroke that adds a character to one story:
`JSON.stringify` of the whole document object, `TextEncoder.encode`, then
the steps of the wasm-bindgen glue's `validate` timed apart. `validate`
(E2-40) stands in for the module's read of the document as its upper bound:
it parses the JSON, checks the schema, deserialises the model types, checks
the rules and writes the document back as JSON (471 KB), which a
`measureText` would not.

| 200 calls a run | 4x, 7 runs (load 4.9 to 14.6): median | 4x: p95 | 1x, 5 runs (load 4.3 to 6.3): median | 1x: p95 |
| --- | --- | --- | --- | --- |
| `JSON.stringify` on the page | 5.0 ms (4.6 to 7.1) | 8.5 ms (6.4 to 13.7) | 1.1 ms | 1.7 ms |
| `TextEncoder.encode` | 3.6 ms (3.5 to 4.3) | 5.0 ms (4.1 to 7.9) | 0.9 ms | 1.1 ms |
| copy into the module's memory (`passArray8ToWasm0`) | 0.1 ms (0 to 0.1) | 0.7 ms (0.5 to 0.8) | 0 ms | 0.1 ms |
| the module's `validate` | 159.3 ms (157.4 to 212.6) | 213.3 ms (165.1 to 313.0) | 38.9 ms | 41.3 ms |
| decode of the result (`getStringFromWasm0`) | 0.7 ms (0.6 to 0.9) | 1.5 ms (1.2 to 2.9) | 0.2 ms | 0.3 ms |
| **the call** | **168.6 ms (166.4 to 227.2)** | **228.4 ms (173.6 to 334.8)** | 41.1 ms | 43.7 ms |
| the glue's own `validate`, the same calls | 168.5 ms (166.7 to 172.1) | 233.8 ms (174.2 to 319.9) | 40.7 ms | 44.0 ms |
| `JSON.stringify` and the `&str` write (`passStringToWasm0`) | 5.9 ms (5.7 to 11.1) | 8.8 ms (7.8 to 17.1) | 1.5 ms | 2.1 ms |
| narrowed: one page with the frame, its story and fonts | 0.4 ms (0.2 to 2.3) | 1.0 ms (0.8 to 3.7) | 0.2 ms | 0.3 ms |

The frees take under 0.1 ms. The glue's own `validate` gives the same call
time as the steps timed apart, so the split adds nothing. The first call of
a run takes 273.4 ms (263.2 to 438.0) at 4x: the worker's warm-up (E2-29,
E2-39) calls `evaluate`, not `validate`, so the page compiles `validate` on
its first call. Throttling scales the module by 4.1 and the page's steps by
4 to 5. The `&str` write is the glue's ASCII loop and `encodeInto`, 1.9 ms
(p95 3.0) at 4x; with `JSON.stringify` it is the whole page-side cost of a
`&str` argument, and its p95 alone is over 8 ms.

The narrowed row is the same `validate` on a document of one page that holds
only the frame, with its story, the fonts, swatches, resource and outputs:
about 1.6 KB. It stands for the request below, which is smaller still.

## Decision

The p95 is over 8 ms, so `measureText` takes the frame, the story it shows
and the fonts that story names, not the document. Spike S2 asked for the
same shape (`layoutText(frame, story)`, cached per frame by story, width and
fonts). Its keystroke layout and paint took 5.5 ms at 4x (p95 6.0 to 9.6):
that leaves room in 16 ms for the narrowed call (p95 1.0 ms here) and none
for the whole document's. The call's cost then grows with the story being
typed, not with the document around it.

What the request holds, and why:

- **The frame**, the `TextFrame` element as the document holds it: its
  width, `inset`, `overflow` and `verticalAlign` set the layout.
- **The story** that `frame.story` names: its text, runs, paragraphs and
  their character and paragraph settings. v6.0 has no named styles
  (`schema/studio-v6.md`, "Not in v6.0"), so "their styles" are the inline
  `defaults`, `runs` and `paragraphs`, which travel with the story, and the
  fonts they name.
- **The fonts** that the story's `defaults` and `runs` name, each once, as
  `Font` records. Their bytes are in the inline store by `source.resource`
  (`putResource`); a `builtin` face needs none.
- **The path element**, only when `frame.path` sets the text along a path of
  the same page.
- Not swatches: colour does not change the layout, and `TextMetrics` carries
  no colour. Not the page, its zones or groups: the frame's own transform
  gives its width.

### The signature E4 builds

```ts
/**
 * What `measureText` lays out (story E2-41): one text frame, the story it shows and the fonts that story names,
 * never the whole document, so a keystroke sends the story it changes and not the pages around it.
 */
export interface TextFrameRequest {
  /** The frame as the document holds it: its width, inset, overflow and vertical alignment set the layout. */
  frame: TextFrame;
  /** The story `frame.story` names. */
  story: Story;
  /**
   * Each font that the story's defaults and runs name, once. The inline store holds their bytes by
   * `source.resource` (`putResource`); a `builtin` face needs none.
   */
  fonts: Font[];
  /** The path element `frame.path.element` names, from the frame's page; only for text set along a path. */
  path?: Path;
}

  /**
   * Lays out one text frame, with the fonts already in the inline store. It takes the frame, its story and their
   * fonts, not the document: sending a 200-page document costs more than the keystroke budget (E2-41).
   */
  measureText(request: TextFrameRequest): TextMetrics;
```

`TextMetrics`, `InlineMethod` and the routing do not change.

### The change to `engine.ts`

In `packages/studio-editor/src/engine/engine.ts`:

- The model import (lines 31 to 44) gains `Path` and `TextFrame`.
- `TextFrameRequest`, as above, goes after `TextMetrics` (line 217).
- The `measureText` member (lines 354 and 355) becomes the commented member
  above, in place of
  `` /** Lays out one text frame of `document`, with the fonts already in the inline store. */ ``
  and `measureText(document: StudioDocument, frame: Id): TextMetrics;`.
- `packages/studio-editor/tests/engine-contract.test.ts` gains
  `expectTypeOf<Parameters<Engine['measureText']>>().toEqualTypeOf<[TextFrameRequest]>();`
  beside its `measureText` line (line 166).

Plan 3.3's `Engine` block and its "Open for E2 and E4" note change the same
way. Nothing calls `measureText` before E4, so no call site changes. The
change should land before E3 builds the `Engine` object, so that E3 does not
implement the old signature.

### The change to mb-studio-sdk's `docs/engine-api.md`

Described here; a docs-only PR in mb-studio-sdk makes it:

- The method table's `Engine.measureText` row (line 65): the Rust export
  becomes `measure_text(request_json: &str) -> Result<String, JsValue>`,
  `request_json` being the JSON of `TextFrameRequest`. "Wraps" stays
  `layout::layout_frame` (new: parley, spike S2).
- "Synchronous calls on the inline host" (from line 271) gains a paragraph:
  `measureText` takes the frame, its story and the fonts the story names,
  and the path element for text on a path, never the document, because
  mb-studio's E2-41 measured 228 ms per call (p95, 4x) for a 200-page
  document and 1.0 ms for a page holding only the frame. The module checks
  the request as it checks those parts of a document: each against its
  schema definition (`textFrame`, `story`, `font`, `path`), rule 4 on the
  story and, of rule 8, that its `{{...}}` expressions parse, and the
  references inside the request (`frame.story` is `story.id`; every font
  the story names is in `fonts`; `frame.path.element` is `path.id`). A
  request that fails a check rejects with `request.invalid_json`, an
  existing code, as `retain_resources` will (E2-47); one over the input
  limit with `request.too_large`; a font whose bytes the inline store lacks
  with `resource.missing` and its field. `fixtures/engine-errors.json`
  gains a case for each when the export lands.
- "Open for E2 and E4", the bullet "`measureText` per keystroke" (lines 424
  to 427), is settled: it goes, or becomes a line pointing to the
  synchronous calls above.

## Limits of the evidence

- `validate` is an upper bound of what `measureText` would do with the
  document: it also checks the schema and rules and writes the whole
  document back. The module's share of a whole-document `measureText` would
  be smaller, but the page's share alone is over the threshold at the p95,
  so the decision does not rest on the module's share.
- A desktop i7-13700K at 4x stands in for a mid-range phone, as in S2, S3
  and E2-42. The throttling slows the page only, which is where the inline
  host runs.
- The machine was shared: the one-minute load ran from 4.9 to 14.6 during
  the 4x runs. Five of the seven runs had a median call of 166 to 170 ms,
  the other two 188 and 227 ms; the p95 moved more (173.6 to 334.8 ms). The
  fastest run's p95, 173.6 ms, is still 22 times the threshold.
- The app ran from the dev server in test mode, not a production build. The
  time is in `JSON.stringify`, `TextEncoder` and WebAssembly, which the build
  does not change.
- Chromium only. Firefox and WebKit were not measured.
- The page's timer counts in 0.1 ms, so the narrowed row's small steps are
  at its resolution.
- The narrowed row measures a one-page document, not `TextFrameRequest`,
  which no export takes yet; it bounds the request from above. A story of
  many thousands of characters costs more in both forms; it is what the user
  types into, and the layout grows with it too.

## Harness

The harness is on the branch `spike/e2-41-harness` of mb-studio, commit
`f2f0a67`, folder `spikes/e2-41/`, kept and never merged, as E2-42's is. Its
`README.md` has the setup and the commands; `results/` holds both run sets
this record cites (`whole-4x.jsonl`, `whole-1x.jsonl`).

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
- `tools/build-sdks.sh` is E2-42's, building both packages from each SDK's
  own build script with `cargo reapi --`.
