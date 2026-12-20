# Inkscape-inspired tools and selection plan

Status: proposed implementation plan
Date: 2026-09-09

## Direction

Bring the Studio editor closer to Inkscape in drawing, selection, node editing,
and contextual tool controls while preserving precise millimetre geometry and
selected-printer thermal output. The screenshots are the visual reference for
the settings bars, not a claim that the current implementation supports them.

Prioritize predictable geometry and interaction before adding advanced modes.
Every visible setting must affect the resulting artwork. Preview, selection,
export, and thermal rendering must derive from the same document geometry.

The screenshot containing Turns, Divergence, and Inner Radius describes spiral
settings. Those controls belong to the spiral tool; the node tool gets node and
segment editing controls.

## 1. Geometry-aware selection

Fix the current behavior where selecting or dragging a line acts like selecting
a rectangular area around it.

- Hit-test a line against its transformed segment, with a small tolerance in
  screen pixels that stays usable at every zoom level.
- Hit-test open paths against their actual strokes. Use adaptive curve
  subdivision or equivalent geometric evaluation for curved segments.
- Hit-test filled shapes against their fill and stroke. Unfilled interiors
  should allow clicks through to artwork below them.
- Respect rotation, zone offsets, groups, visibility, locking, and stacking.
- Select the topmost eligible geometry; provide a deliberate modifier action
  to cycle through overlapping objects.
- Highlight the actual selected line or path. A single line gets endpoint
  handles rather than a rectangular selection outline over the artwork.
- Keep optional transform bounds for resize and rotation operations and for
  multiple selections. Keep them distinct from the geometry highlight.
- Remove rectangular move overlays that intercept clicks in otherwise empty
  areas around a selected line or open path.
- Define marquee behavior separately: default to fully enclosed objects, with
  an explicit modifier for intersecting geometry.
- Keep rotation handles and contextual controls clear of endpoint and node
  handles. Clamp controls to the viewport without covering active geometry.

Acceptance:

- Clicking on a rotated or horizontal line selects it; clicking beside it does
  not, outside the interaction tolerance.
- Selecting or moving a line does not paint a rectangular shape.
- Filled and unfilled triangles, polygons, and stars retain their appearance
  during hover and selection.
- Objects beneath empty path bounds remain reachable.
- Touch targets remain usable without enlarging printed geometry.

## 2. Shared tool architecture and settings bar

Separate the active editor tool from stored element types. Multiple tools can
produce a normal path; existing line and path elements remain loadable.

- Tool rail: Select, Nodes, Pen, Pencil, Dip Pen, Rectangle, Ellipse, Triangle,
  Star/Polygon, 3D Box, Spiral, Text, Barcode, and QR.
- Replace the separate Line and Bezier creation entries with Pen. Straight
  lines remain available by placing two pen nodes and finishing the path.
- Geometry tools activate drawing by default. Pen uses successive clicks and
  handle drags; freehand tools use continuous strokes; shapes use drag gestures.
- Keep Text, Barcode, and QR on their existing insertion workflow initially.
- Add a contextual settings bar for the active tool, with labelled controls,
  units, accessible names, tooltips, keyboard access, and compact layouts.
- Preserve per-tool creation defaults. Distinguish changing those defaults
  from editing compatible selected objects.
- Provide fill, stroke, stroke width, and reset controls where applicable.
- Keep the active drawing tool after completing an object; Escape cancels an
  unfinished operation, then returns to selection when no draft remains.

Acceptance:

- Selecting a tool immediately shows its relevant controls.
- Defaults persist across tool switches and do not silently restyle unrelated
  selected objects.
- Settings remain reachable on desktop and narrow screens.

## 3. Pen tool

Replace the current drag-generated cubic with a multi-node pen interaction.

- Click to place a corner node and create a straight segment.
- Click-drag to set a tangent and create a cubic segment.
- Continue adding straight and curved segments within one path.
- Show committed draft segments, nodes, handles, and the next-segment preview.
- Click the first node to close the path; Enter finishes an open path.
- Backspace removes the last draft node; Escape cancels the draft.
- Undo/redo during a pen draft changes draft steps only, as defined in the
  shared keyboard routing below; it never changes persistent document history.
- Support angle snapping and independent handle adjustment through documented
  modifiers, without conflicting with canvas pan shortcuts.
- Store ordinary geometry using M, L, C, and Z commands.
- Commit creation as one undoable action.

Settings scope:

- Implement ordinary Bezier and straight-segment modes first.
- Add the reference toolbar's advanced curve and constrained segment modes in
  subsequent increments, each with an actual geometry implementation.
- Add Shape and Scale controls when a path-profile transformation is supported;
  do not expose placeholder options.

Acceptance:

- A two-node straight path follows the two clicked positions exactly.
- Dragged handles control the curve before pointer release.
- No rectangular drawing preview appears.
- Open, closed, mixed-segment, cancelled, and undone paths behave consistently.

## 4. Pencil tool

- Capture pointer samples, including coalesced events when available.
- Preview the actual freehand stroke during drawing.
- Simplify redundant samples and fit curves with configurable smoothing.
- Preserve intentional corners at low smoothing values.
- Finish the path on release and commit one undo entry.
- Allow subsequent editing with the node tool.
- Initially store a constant-width centerline as an ordinary path. Nodes edits
  that centerline; the existing scalar stroke width remains sufficient.

Settings:

- Drawing mode and smoothing, initially 15 to match the reference.
- Cap style, including Round.
- Defer pressure input and minimum/maximum width controls until the shared
  filled-outline implementation in the calligraphy milestone is complete.
  Do not show these controls in the initial pencil milestone.
- Shape and Scale once profile geometry is implemented.
- Fill and stroke defaults.

Acceptance:

- Slow curves and fast strokes remain continuous.
- Smoothing changes geometry without moving the stroke far from the input.
- Pressure-disabled drawing works with a mouse.
- Large sample counts do not stall the editor.

Pressure extension, after shared outline support:

- Convert the pressure-varying centerline into an ordinary filled outline;
  a single scalar stroke width cannot represent this output.
- Define minimum/maximum widths in millimetres and use the same stable mouse
  fallback as calligraphy. Preview, save, SVG export, and thermal output must
  use the same generated outline.
- Initially commit the outline as an ordinary path: Nodes edits its boundary,
  and pressure settings apply to new strokes. Regeneration from a retained
  centerline is a later feature requiring validated generator metadata and an
  explicit conversion action before arbitrary boundary editing.
- Verify width variation and fallback after save/reload and at each supported
  printer resolution before enabling these controls.

## 5. Dip pen / calligraphy tool

Generate a filled outline representing a variable-width nib stroke. The final
outline must be printable and editable without depending on browser-only
stroke effects.

Provide shared filled-outline generation for calligraphy and the later pencil
pressure extension, with tool-specific width and nib-orientation policies.

Settings based on the supplied reference:

- Preset selector, initially Dip pen.
- Width: 4 mm.
- Pressure sensitivity toggle and width profile controls.
- Thinning: 10.
- Mass: 2.
- Angle: 30 degrees.
- Fixation: -90, with its meaning and range defined during implementation.
- Additional parameters in an expandable panel.

Behavior:

- Derive width from configured width, pointer pressure, and thinning behavior.
- Use mass to control motion filtering and angle/fixation to control nib
  orientation; document the parameter semantics.
- Use a stable constant-pressure fallback for mouse input.
- Handle tight turns, short strokes, caps, joins, and self-intersections.
- Preserve source samples and settings if non-destructive regeneration is
  supported; expose conversion to ordinary path nodes explicitly.

Acceptance:

- Every exposed parameter produces a defined change in stroke geometry.
- Pressure and fallback input produce finite, valid outlines.
- SVG and thermal output contain the same filled outline.

## 6. Node tool

Edit existing paths independently of creation tools.

- Show path nodes and the relevant control handles.
- Click or Shift-click nodes; support node marquee selection.
- Drag one or multiple nodes and adjust control handles.
- Support cusp, smooth, and symmetric node constraints.
- Insert a node on a segment while preserving the curve shape.
- Delete nodes with explicit reconnect behavior.
- Convert selected segments between straight lines and curves.
- Join endpoints, distinguishing merging endpoints from adding a connecting
  segment. Support endpoints from separate compatible paths.
- Break a path at selected nodes, close subpaths, and reverse direction.
- Preserve element identity, style, rotation, and the world-space geometry of
  unaffected subpaths. Recompute bounds and normalized coordinates using the
  shared policy below; stored bounds may change without moving other nodes.
- Group a complete node drag into one undo step.

Toolbar:

- Insert/delete, join/break, open/close, and reverse actions.
- Cusp/smooth/symmetric node actions.
- Straight/curve segment actions.
- Selected-node coordinates in millimetres and handle visibility controls.

Acceptance:

- Editing transformed paths follows the pointer correctly.
- Inserting a node does not alter the original curve.
- Joining and splitting work without unexpected coordinate shifts.
- Nodes and handles can move beyond every original bound without clamping,
  shifting unaffected nodes, or clipping exported/printed artwork, including
  rotated paths in groups and zones and horizontal/vertical paths.
- Undo restores the entire prior edit state in one step.

## 7. Combined star/polygon tool

- Replace separate rail entries with one tool and a Star/Polygon mode switch.
- Controls: corners/sides, spoke ratio, rounded amount, randomized amount,
  and reset.
- Apply spoke ratio only in Star mode.
- Drag from center to define radius and orientation; provide angle snapping.
- Preview the actual polygon or star instead of a circular placeholder.
- Generate rounded geometry consistently across preview and export.
- Store a deterministic random seed so randomized shapes do not change during
  hover, redraw, reload, or printing.
- Preserve existing polygon and star documents.

Acceptance:

- Switching mode updates a compatible selected shape predictably.
- A newly drawn shape matches its draft preview.
- Filled and outline-only variants have matching borders in both render modes.

## 8. Spiral tool

Settings from the screenshot:

- Turns: 3.
- Divergence: 1.
- Inner radius: 0.
- Direction and standard fill/stroke controls.

Behavior:

- Drag from the center to define radius and orientation.
- Generate and preview the actual spiral continuously.
- Retain generator parameters for later adjustments and offer conversion to
  an ordinary path for arbitrary node editing.
- Bound input ranges and curve approximation error to keep geometry stable.

Acceptance:

- All three main parameters visibly affect the shape as defined.
- Reloading preserves parameters and geometry.
- Output remains consistent at different zoom levels and printer resolutions.

## 9. 3D box tool

- Create a perspective box with editable faces and perspective handles.
- Keep box parameters together so the object remains editable as a box.
- Provide horizon and vanishing-point guides only during editing.
- Start with one-point perspective, then implement two-point perspective and
  independent axis controls as the next milestone.
- Allow face fill/stroke editing and movement of the complete box.
- Use a dedicated box-editing interaction for perspective handles; conversion
  to ordinary face paths enables general node editing.
- Flatten visible faces into normal vector geometry for SVG and thermal
  rendering. Editing guides must never print.

Acceptance:

- Faces share exact vertices without gaps caused by inconsistent transforms.
- Perspective adjustments update every connected face together.
- Save/reload preserves editability; conversion preserves appearance.

## 10. Interaction and geometry foundation

- Introduce explicit states for idle, shape drag, pen draft, freehand stroke,
  node drag, move, resize, rotate, and cancellation.
- Use a shared screen-to-document transform for drawing, hit-testing, previews,
  and edits, including zoom, pan, rotation, groups, and zone offsets.
- Capture pointers and track the initiating pointer identity.
- Handle pointer cancellation, lost capture, tool switches, and document
  switches without leaving drafts or committing accidental objects.
- Define how a second touch transitions to navigation during a draft.
- Apply consistent snapping and document modifier behavior.
- Keep drafts outside persistent history until completion.
- Share geometry generation between draft preview and committed objects.
- Keep minimum hit target sizes separate from physical artwork dimensions.

Path coordinates and bounds (required before pen and node implementation):

- Keep persisted path commands normalized against element width and height.
  Perform edits in local millimetres using an invertible transform captured at
  gesture start; do not clamp nodes or handles to the original `[0, 1]` range.
- Recompute local bounds and renormalize every subpath together after geometry
  changes. Include anchors and control points so normalized commands remain
  representable, including existing quadratic commands. Insertion and other
  shape-preserving operations must preserve quadratic and cubic geometry.
- Preserve rotation and compensate translation for changes to the bounds
  center, which is the rotation pivot. All unaffected points must retain their
  world positions. Resolve group and zone placement through the shared
  transform; never independently rebase subpaths of the same element.
- Give zero-extent axes a finite normalization extent using the existing
  0.1 mm minimum, without changing node positions or adding physical thickness.
  A horizontal or vertical path must remain exactly horizontal or vertical.
- Distinguish normalization bounds from painted bounds. Measurement and thermal
  SVG viewports must include stroke caps, joins, and width. Carry any viewport
  padding through SDK resource placement so padding neither clips nor scales
  or shifts the artwork. Use the same geometry for preview and committed data.
- Commit commands, compensated transform, and bounds as one undoable change.

Keyboard routing:

- Route shortcuts through focused controls first, then the active interaction
  or tool, then global editor actions. Include contenteditable fields; preserve
  native text editing and control activation. A handled event must not also
  reach the window-level object shortcut handler.
- During a pen draft, Backspace removes the last node, Enter commits, and
  Escape cancels. Ctrl/Cmd+Z undoes a draft step and the platform redo shortcuts
  restore it; a new draft step clears draft redo. Empty draft undo/redo must
  not fall through to document history. Keep this history transient.
- During an active pointer gesture, Escape cancels and restores the pre-gesture
  state. Consume document undo/redo and destructive object shortcuts until the
  gesture finishes or is cancelled; pen draft shortcuts resume after release.
- In Nodes, Delete/Backspace deletes selected nodes, arrows nudge selected nodes
  in document space, and Ctrl/Cmd+A selects editable nodes of the active paths.
  Consume these shortcuts even when no nodes are selected, preventing fallback
  to object deletion, selection, or movement. Escape clears node selection,
  then returns to Select when no node selection remains.
- In Nodes with no active gesture, undo/redo operates on completed document
  commands. Restore or reconcile node selection after history changes so stale
  node references cannot target a different segment.
- Return to global object shortcuts in Select with no active interaction.
  Tool switches and document switches discard transient draft undo/redo along
  with the draft. Update the shortcuts help with these context-specific rules.

## 11. Document model, persistence, and printing

- Reuse ordinary path geometry for pen and pencil output wherever possible.
- Preserve editable generator metadata for spirals, boxes, and calligraphy
  only where supported by persistence and schema validation.
- Assess model/schema and printer SDK support before introducing new stored
  element types. Lower generated objects to supported geometry at the print
  boundary where necessary.
- Preserve existing document compatibility and define versioned migrations
  for any required schema changes.
- Add undoable creation, node, segment, generator-parameter, and conversion
  commands. Tool defaults belong to editor preferences rather than document
  undo history unless they change artwork.
- Use one geometry source for SVG artwork and the thermal raster input.
- Keep grid, bleed guides, selection, nodes, and perspective guides in a
  separate editor overlay layer.
- Ensure stroke width, caps, joins, fill rules, and transforms survive export.

## 12. Implementation order

1. Geometry-aware selection and line/path highlights; fix hover/fill regressions.
2. Shared tool state, contextual settings bar, keyboard routing, path coordinate
   normalization, painted bounds, and draft foundations.
3. Real pen creation and basic node editing, including undo and cancellation.
4. Complete node operations and combined star/polygon controls.
5. Constant-width pencil sampling, simplification, and smoothing.
6. Parameterized spirals and path conversion.
7. Shared filled-outline generation, dip pen pressure behavior, and then the
   pencil pressure extension with ordinary outline node editing.
8. Perspective boxes, first one-point and then two-point behavior.
9. Advanced pen/pencil modes and profile settings from the references.
10. Cross-tool browser acceptance and print-parity verification.

Each milestone must include working geometry, controls, persistence where
applicable, undo behavior, and verification before its tool is considered done.

## 13. Verification and release criteria

Automated geometry and command coverage:

- Line and path hit-testing at different rotations, zoom levels, and stroke
  widths, including overlapping objects and transparent interiors.
- Pen straight/curved segments, closure, and draft cancellation.
- Curve-preserving node insertion, node constraints, joins, splits, reversals,
  and undo/redo.
- Bounds rebasing beyond all original edges, rotation-pivot compensation,
  unaffected subpaths, existing quadratic curves, group/zone placement, and
  finite normalization of horizontal/vertical paths.
- Pencil fitting error and pressure fallback.
- Calligraphy outline validity and parameter effects.
- Deterministic polygon/star generation and spiral parameter boundaries.
- Box face connectivity and perspective export.
- Save/reload compatibility and lowering generated objects for the printer.

Browser interaction coverage:

- Actual pointer selection near line strokes and through empty path bounds.
- Selection and hover without unexpected fills or rectangular artwork.
- Preview-to-commit position agreement at multiple zoom/pan settings.
- Pointer capture, Escape, Backspace, Enter, tool switching, and touch input.
- Draft undo/redo isolation, including empty undo/redo stacks; node deletion,
  nudging, and select-all without object shortcut fallthrough; native shortcuts
  in focused controls and contenteditable fields.
- Cancellation during pointer gestures and node selection after undo/redo.
- Toolbar, node, endpoint, and rotation handles without overlap.
- Desktop and narrow viewport usability.

Rendering coverage:

- Compare SVG geometry with the thermal raster input using representative
  open paths, filled shapes, fine strokes, rounded stars, spirals, and boxes.
- Exercise supported printer resolutions and distinguish expected raster
  quantization from incorrect transforms or missing geometry.
- Confirm all editor overlays are excluded from exported and printed output.
- Verify moved nodes outside original bounds and strokes with round/square caps
  and miter joins survive thermal viewport padding without clipping or placement
  changes. Include degenerate-axis paths and pressure outlines after save/reload.

Release gate:

- Relevant automated tests, Svelte/type checks, and package build pass.
- Browser interactions above are exercised; package checks alone do not prove
  drawing or selection correctness.
- Every visible setting works and every geometry tool previews its real shape.
- Lines select and highlight as lines; paths remain editable through Nodes.
- Existing labels load and print without regressions.
