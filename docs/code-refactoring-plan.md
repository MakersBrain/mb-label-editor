# Code refactoring plan

Status: implemented; all phases and available integration checks complete. See
[validation and checkpoints](code-refactoring-progress.md).

Date: 2026-09-05.

This plan covers all seven recommendations from the refactoring review of the
current working tree, including the eight preceding correctness fixes. Those
fixes and their regression tests are the starting point for this work.

## Objective and constraints

Reduce duplicated behavior and give asynchronous work and mutable state clear
owners while preserving the editor's public API, file formats, print behavior,
and user interface.

- Keep each extraction independently reviewable and reversible.
- Preserve canonical v4 documents, existing editor metadata, IndexedDB records,
  local-storage keys, and SDK/OpenAPI contracts. No storage migration is planned.
- Keep the reusable package independent of the PWA and optional MB UI theme.
- Keep immutable document commands, history coalescing, and resource sharing.
- Use existing helpers where they already express the required behavior.
- Keep new controllers internal unless a public API is demonstrably necessary.
- Separate any newly discovered bug fix from behavior-preserving extraction,
  with its own reproduction and regression test.
- Avoid a common framework for direct, local, and cloud printers: their transport,
  cancellation, and recovery semantics differ.

## Coverage and order

| Phase | Review recommendation | Main boundary | Risk |
| --- | --- | --- | --- |
| 1 | Consolidate download handling | Existing `downloadBytes` helper | Low |
| 2 | Centralize printer output policy | Pure printer-limit helper | Low |
| 3A | Unify single-label and batch execution | Direct route execution lifecycle | Medium |
| 3B | Unify single-label and batch execution | Cloud submission and recovery transitions | Medium |
| 4 | Move document persistence out of App | PWA document-session controller | Medium |
| 5 | Separate asset queries from placement | Query controller and placement operations | Medium |
| 6 | Create one editor-metadata codec | Metadata encoding, validation, restoration | Medium |
| 7 | Isolate Canvas interaction state | Geometry helpers and interaction controller | High |

Start with phases 1 and 2, then complete 3A and 3B in separate changes. Phase 4
uses the download and output-policy helpers. Phase 5 uses the download helper.
Complete its asset-query correctness checkpoint in a separate change before
starting the Phase 5 extraction; the corrected behavior becomes its baseline.
Phase 6 can proceed independently after the baseline is recorded. Keep phase 7
last because pointer behavior and rendering performance require the widest
validation. Suggested module names below are internal implementation choices.

## Phase 0: establish the baseline

- [x] Preserve the existing correctness fixes and tests in a reviewable checkpoint
      before beginning refactoring; do not mix their diffs into extraction reviews.
- [x] Record the source revision, SDK pin, Node/browser versions, and validation
      results used for comparison.
- [x] Run unit tests, type checks, lint, formatting, build, and package checks.
- [x] Establish editor, external-resource, cloud-print, viewport, and performance
      browser baselines using a fresh server and the same browser configuration.
- [x] Add missing behavior tests immediately before each extraction, so they pass
      against the pre-extraction implementation first. If a test exposes an
      existing bug, reproduce and fix it in a separate correctness change before
      establishing that extraction's baseline.

The preceding fix pass reported 195 unit tests and 78 editor browser tests
passing, along with type, lint, formatting, build, and package checks. These are
historical results, not evidence that this refactoring has been implemented.
Physical printer behavior was tested with mocks rather than hardware.

## Phase 1: consolidate downloads

Sources:

- `packages/studio-editor/src/lib/files.ts`: fallback document download.
- `packages/studio-editor/src/lib/components/DataSheet.svelte`: CSV download.
- `packages/studio-editor/src/lib/components/AssetPanel.svelte`: private collection export.
- `packages/studio-editor/src/lib/components/LaPostePanel.svelte`: PDF download.
- Existing helper: `packages/studio-editor/src/lib/browser-files.ts`.

Work:

- [x] Replace direct anchor/object-URL creation with `downloadBytes`.
- [x] Keep serialization, file-picker selection, existing file-handle writes,
      filenames, and MIME types in their existing callers.
- [x] Remove obsolete download-only helpers and imports after migration.
- [x] Preserve UTF-8 encoding, CSV quoting and trailing newline, JSON formatting,
      and PDF bytes. Let the existing helper own delayed URL cleanup.

Validation: retain `browser-files.test.ts`; verify document download fallback,
CSV export with derived fields and non-ASCII text, private collection JSON, and
La Poste PDF download contents and names. File System Access save tests must
continue to exercise the handle path separately.

Completion: all four callers use the existing helper and contain no competing
object-URL cleanup policy.

## Phase 2: centralize printer output policy

Sources: `apps/pwa/src/App.svelte`, `DirectPrintPanel.svelte`, `BatchPanel.svelte`,
and `MediaPanel.svelte`.

Work:

- [x] Add a pure helper such as `continuousLimitsForPrinter` in the reusable
      package, close to continuous-media validation.
- [x] Preserve minimum/maximum fallback to `printer.media`, the printer model and
      source fields, and generic export limits when no printer is selected.
- [x] Replace the four repeated constructions with this helper.
- [x] Keep printer capability validation and route-specific native-batch checks
      at their current boundaries. A limit helper must not silently enable a
      printer or route capability.
- [x] Reuse `prepareDocumentForOutput`; do not introduce a second preparation
      pipeline or alter selected-record/template-source behavior.

Validation: table-driven tests for qualified continuous printers, definitions
without continuous limits, and generic exports; retain media validation,
variable-length CSV batch, preview, and PNG/PDF dimension tests.

Completion: all four callers derive identical limits for identical inputs.

## Phase 3A: unify direct-print execution

Source: `packages/studio-editor/src/lib/print/direct.ts`.

Work:

- [x] Extract a private execution method shared by single-label and native-batch
      printing. It owns transport acquisition, preflight, transient connection
      cleanup, execution bookkeeping, outcome classification, journal completion,
      and ambiguous-outcome retry prohibition.
- [x] Supply a plan factory, journal details, abort signal, and progress adapter;
      keep request validation and single/batch SDK options in the callers.
- [x] Preserve distinct single-label and batch progress payloads and document/copy
      coordinates.
- [x] Keep exclusivity at public operation entry points. The private helper must
      not enqueue itself and deadlock behind its caller.
- [x] Preserve queued cancellation, persistent connection reuse, and the rule
      that an ambiguous result prevents queued jobs from sending more bytes.
- [x] Keep the BLE subscription and USB pending-read fixes intact.

Validation: `print.test.ts`, `browser-transports.test.ts`, and relevant acceptance
tests. Cover chunk sizes, atomic commands, pacing, rejected first writes,
partial cancellation, no-send cancellation, errors during planning, cleanup,
single/batch/status ordering, and native batch progress.

Completion: one implementation owns the direct print execution lifecycle;
single/batch differences remain explicit and the existing transport tests pass.

## Phase 3B: unify cloud submission transitions

Source: `packages/studio-editor/src/lib/print/cloud.ts`.

Work:

- [x] Extract a private submission/watch helper shared by single and batch jobs.
- [x] Give it ownership of serialized submission persistence, submission,
      persistence of the remote job ID, polling, and terminal/uncertain states.
- [x] Keep single/batch request construction and progress adapters separate.
- [x] Preserve idempotency keys and byte-identical saved submissions. Only remove
      replayable submission bytes at the existing authoritative transition.
- [x] Preserve cancellation polling, offline single-job behavior, batch capability
      gates, and explicit recovery behavior.

Validation: extend `cloud-print.test.ts` with batch uncertainty/recovery cases
before extraction; retain canonical payload, progress, uncertain POST recovery,
and cancellation tests. Run `tests/browser/cloud-print.spec.ts`.

Completion: single and batch submissions use one journal-transition lifecycle
without changing when a job is considered accepted, recoverable, or terminal.

## Phase 4: extract PWA document-session persistence

Sources: `apps/pwa/src/App.svelte`, `store.svelte.ts`, `files.ts`, and
`persistence/database.ts`.

Work:

- [x] Introduce an internal PWA module such as `document-session.svelte.ts` with
      explicit editor, database, file-service, and output-preparation dependencies.
- [x] Move file-handle/session ownership, open/save coordination, autosave startup,
      recent-document recording, saved-state tracking, and disposal into it.
- [x] Keep preference persistence in a small separate module; do not combine
      printer connections, cloud credentials, or resource configuration with the
      document session.
- [x] Preserve restore-before-autosave ordering, debounce timing, and cleanup.
- [x] Capture document/session snapshots before asynchronous preparation or writes.
      Attach a returned handle only to the matching active session, including
      when a browser copy has the same document ID.
- [x] Replace `unknown` handle state and `as never` at this boundary with a narrow
      file-service type; keep browser API details behind that service.
- [x] Leave App responsible for composing services, rendering, menus, and routing
      status messages to the interface.

Validation: retain all three file-ownership browser regressions, browser-library
save/open, autosave recovery, preferences restoration, and offline exports. Add
controller tests for disposal, persistence failures, and edits during a pending
save using controllable asynchronous file/database services.

Completion: App no longer owns file-handle lifecycle or document persistence
timers, and the session can be tested independently of the application shell.

## Phase 5: separate asset queries and placement

Source: `packages/studio-editor/src/lib/components/AssetPanel.svelte`.

Prerequisite: asset-query correctness checkpoint (separate change).

The current component does not fully suppress stale query work: `loadFacets()`
has no request or disposal guard, pending debounce timers survive deactivation,
and search responses read the current `remoteKind` after awaiting. These are
existing bugs to fix before extraction, not behavior already preserved today.

- [x] Add regression tests against the existing component using controllable
      provider responses. Demonstrate failures for out-of-order facets, a kind
      or provider change during a pending search (including the debounce window),
      deactivation with a scheduled search, and responses arriving after disposal.
- [x] Fix request invalidation and snapshot ownership in the component: invalidate
      obsolete work as query inputs or scope change, guard facet success and
      failure updates, cancel scheduled searches on deactivation, and prevent
      stale responses from changing results, filters, loading, or feedback.
- [x] Confirm the regressions pass and active-panel search, pagination, and retry
      still work. Record this fix and its checks in a separate reviewable
      checkpoint before extracting the controller.

Work:

- [x] Extract a query controller that owns debouncing, request identity, provider
      and filter snapshots, pagination, facets, loading/errors, and disposal.
- [x] Preserve suppression of requests while the panel is inactive and prevent
      obsolete requests from updating the current query state, using the
      correctness checkpoint above as the baseline.
- [x] Extract asset/font import-and-placement operations with explicit editor,
      SDK, provider, and persistence dependencies.
- [x] Keep favorites/recents persistence behind a small asset-library interface;
      preserve existing storage keys and saved records.
- [x] Keep tile selection, pointer drag setup, and presentation in the component.
      Separate search feedback from import/placement feedback.
- [x] Preserve hashing, font metadata, image profiles, resource reuse, insertion
      dimensions, and explicit drop coordinates.

Validation: `external-resources.test.ts`, `external-resources.spec.ts`, and
editor asset-browser, drop, favorites, import, and font tests. Add focused tests
for the extracted controller's query lifecycle and retain the component-level
race regressions from the prerequisite checkpoint. Any additional characterization
tests must pass against the corrected component before extraction begins.

Completion: querying and placement can each be tested without rendering the
panel; component extraction does not change when network or storage work occurs.

## Phase 6: extract the editor-metadata codec

Source: `packages/studio-editor/src/lib/sdk-document.ts`.

Work:

- [x] Create an internal `editor-metadata.ts` owning metadata types, encoding,
      validation, and element restoration precedence.
- [x] Keep canonical SDK types, geometry/unit conversion, resources, and canonical
      element mapping in `sdk-document.ts`.
- [x] Make intrinsic visibility/lock restoration explicit while retaining
      effective values in canonical output.
- [x] Preserve unknown canonical extensions and the existing fallback for absent
      or malformed editor metadata; keep derived columns and continuous settings.
- [x] Avoid circular imports: the codec should depend on domain types rather than
      importing the complete SDK conversion module.

Validation: schema compatibility and round-trip tests for metadata-free documents,
malformed metadata, unknown extensions, derived columns, fonts, image rendering,
continuous settings, and hidden/locked groups. Compare representative exported
fixtures before and after the extraction.

Completion: adding an editor-only field has one codec boundary for encoding,
validation, and restoration, without changing canonical output compatibility.

## Phase 7: isolate Canvas interaction state

Sources: `Canvas.svelte`, `gestures.ts`, geometry helpers, immutable commands,
and selection actions in `LabelEditor.svelte`, `SelectionBar.svelte`, and Inspector.

Work:

- [x] Extract pure resize/coordinate calculations first and characterize their
      existing rounding, snapping, and modifier behavior.
- [x] Add a controller for pointer transitions, drag/draw/resize/rotate preview
      state, animation-frame scheduling, and commit/cancel behavior.
- [x] Use explicit interaction variants so incompatible gestures cannot own the
      same preview state. Keep DOM hit-testing, pointer capture, measurements,
      accessibility, and markup in Canvas.
- [x] Keep previews transient and commit through existing immutable commands;
      do not move document mutation into pointer handlers.
- [x] Give shared selection operations typed move/resize/group/ungroup requests
      and consistent post-command selection. Preserve the recent group-aware
      Inspector and stale-selection fixes.
- [x] Preserve second-finger cancellation, pointer cancellation, group descendants,
      locks, zone coordinates, history behavior, and selection after grouping.
- [x] Move one interaction at a time, retaining browser tests after each step.

Validation: command/store/group-placement tests, `group-properties.spec.ts`,
editor pointer/keyboard/draw/resize tests, viewport tests, and `perf.spec.ts`.
Compare performance under the same fixture and browser conditions: preserve
existing test budgets for renders, persistence writes, drag work, and long tasks.
Do not relax performance thresholds to accommodate the extraction.

Completion: Canvas presents interaction state and performs DOM work; one controller
owns interaction transitions, scheduling, and commit/cancel decisions.

## Delivery and validation gates

Each phase is a separate change, with 3A/3B and geometry/controller extraction
reviewed separately. Its description should name the removed duplication or
ownership problem, the new boundary, preserved behavior, and actual checks run.

For each phase:

1. Add any missing characterization tests and confirm they pass before extraction.
2. Extract and migrate callers, then remove the replaced implementation.
3. Run affected unit/browser tests, `npm run check`, lint, formatting, and
   `git diff --check`. Check package exports whenever module boundaries change.
4. Confirm there are no unrelated behavior, dependency, schema, or UI changes.
5. Record passing checks and known environmental limitations before moving on.

At the final integration gate, run:

```sh
npm test
npm run check
npm run check:runes
npm run check:breakpoints
npm run lint
npm run format:check
npm run check:workflows
npm run check:licenses
npm run build
npm run test:package
npm run test:pwa-release
npm run test:browser
```

Use the existing CI setup for pinned visual baselines and real local-API process
tests, which require the sibling printer CLI. Run the existing visual check
workflow as well; this plan does not authorize updating baselines to accept UI
changes. Report unavailable hardware or environment-dependent checks explicitly.
Printer mock tests do not establish physical device qualification.

The work is complete when every phase's criteria and the integration gate pass,
all eight correctness regressions remain covered, and the reusable package and
PWA retain their existing external behavior apart from the separately reviewed
asset-query fixes, whose regressions must also remain covered. Keep each extraction reversible by
avoiding storage migrations, contract changes, and unrelated cleanup.
