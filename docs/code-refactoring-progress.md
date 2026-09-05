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
