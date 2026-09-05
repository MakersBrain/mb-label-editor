# Refactoring progress

Implementation follows [the plan](code-refactoring-plan.md). Each extraction is
committed separately from correctness fixes.

## Baseline

- Original revision: `d84001a0941003bf37f816b1f3ba7871d60895e4`.
- Preceding correctness fixes: checkpoint `c414770` (14 files).
- SDK pin and local SDK revision: `f9042172f9b7ed7d34317708599d21593be3f94d`.
- Node: `v24.19.0`; local Chromium: `152.0.7977.75`.
- Unit tests: 195 passing across 27 files.
- Type checks: no errors or warnings. Lint: passes with 84 existing warnings.
- Formatting, build, and package-boundary checks: pass.
- Browser baseline: 91 passing (editor, external resources, cloud print,
  viewports, performance, and group properties), using system Chromium, a fresh
  server on port 4183, and one worker. The bundled Playwright browser cannot launch on this NixOS host
  because `libglib-2.0.so.0` is unavailable to it.
- Raw local logs and the original working-tree patch/untracked archive are in
  `/tmp/mb-label-refactoring-baseline/` for this session.

Physical printer behavior remains mock-tested; no hardware qualification is claimed.

## Phase 1: downloads

All four download callers now use `downloadBytes`; serialization and File System
Access handling remain in their callers. Added browser characterization tests for
UTF-8 document bytes, private collection JSON, and SDK PDF bytes; all three passed
before and after migration. Existing CSV derived-field/non-ASCII and file-handle
checks also pass (9 affected browser tests total). Browser-file unit tests (6),
type checks, lint, formatting, and whitespace checks pass.

## Phase 2: printer output policy

`continuousLimitsForPrinter` owns the four repeated policies and reuses the
existing generic limits. It is exported through the existing continuous-media
exports because the PWA consumes the package boundary. Capability validation
remains separate. The 19 affected unit tests, type checks, lint, build, package
checks, formatting, and whitespace checks pass. After rebuilding the package,
23 affected browser tests pass, including the Phase 1 checks against built callers.
Browser checks must follow a package build: the PWA consumes `dist`, and a stale
build initially prevented the new helper from loading.

## Phase 3A: direct execution

One private execution method owns acquisition, preflight, execution bookkeeping,
journal completion, ambiguous-outcome prohibition, and transient cleanup. Public
operations retain exclusivity and validation; plan factories and progress adapters
retain single/batch differences. Six new characterization cases passed before
extraction (planning failure, cancellation during planning, and partial cancellation
with queued jobs, each for single and batch). All 35 affected unit tests and 19
browser printer/SDK checks pass, as do types, lint, build, formatting, and whitespace.

## Phase 3B: cloud transitions

Single and batch calls now share submission persistence, accepted-ID persistence,
polling, and uncertain/terminal transitions. Request construction, progress
adapters, and explicit recovery retain their own boundaries. Before extraction,
added batch uncertain-POST replay and accepted-ID recovery tests; all 7 cloud unit
tests pass before and after. Both cloud browser tests, type checks, lint, build,
formatting, and whitespace checks pass.

## Phase 4: PWA persistence ownership

The internal document-session controller owns handles, session matching, open/save,
autosave, template persistence, recent documents, saved state, and cleanup.
A typed file service wraps the browser API; preference persistence has a separate
controller. App composes these services and applies interface preferences.
The autosaver accepts only the database operation it uses, allowing controllable
services in tests without unsafe casts. Fourteen persistence/controller unit tests,
types, lint, formatting, and whitespace checks pass. Twelve affected browser checks
pass, including library reopen and all file-ownership regressions. The performance
fixture retains one autosave transaction and stays within unchanged timing budgets.

## Phase 5 prerequisite: asset-query correctness

Six deterministic component regressions failed before the fix and pass afterward:
stale facet success/failure, kind/provider changes during the debounce window,
deactivation with a scheduled search, and response consumption after disposal.
The component now invalidates requests at scope changes, captures response routing,
and cancels inactive timers. Seven existing asset/font/retry browser tests pass;
types, lint, build, formatting, and whitespace checks pass. This checkpoint is the
corrected baseline for the extraction, not a behavior change hidden inside it.

## Phase 5: asset query, library, and placement boundaries

`asset-query.svelte.ts` owns the corrected asynchronous query lifecycle;
`asset-library.svelte.ts` owns browser-library state and persistence;
`asset-placement.ts` owns import and placement with explicit service dependencies.
The panel retains filter controls, selection, drag setup, and presentation.
All 7 focused unit tests and 15 affected browser tests pass, including all six
race regressions and collection export. Type checks, lint (83 warnings), build,
package-boundary checks, formatting, and whitespace checks pass.

## Phase 6: editor metadata codec

The internal codec owns metadata encoding, validation, default completion, derived
field restoration, and intrinsic element-state precedence. Canonical mapping,
resources, units, and extension preservation remain in `sdk-document.ts`.
Twenty-six schema/continuous/derived unit tests and 14 affected browser checks pass.
Representative SDK and product-label fixtures export byte-identically before and
after extraction (generated identity/time fields normalized identically for the
comparison). Types, lint, build, formatting, and whitespace checks pass.

## Phase 7, geometry checkpoint

Pure resize, rotation, pointer-delta, and drawing-placement calculations are now
in `canvas-geometry.ts`. All eight handle/preview/commit browser characterizations
passed before extraction. Three focused geometry unit tests and 15 affected browser
tests pass after extraction, including zone snapping and drawing. Type checks,
lint, build, formatting, and whitespace checks pass. Interaction state is next.
