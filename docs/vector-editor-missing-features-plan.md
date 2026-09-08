# Vector Editor Roadmap: Inkscape-Informed Parity

## Objective

Reach the level of vector-editing fundamentals users expect from Inkscape, without attempting to reproduce Inkscape's full illustration feature set. The editor should remain optimized for labels, barcodes, QR codes, physical dimensions, and thermal printing.

The comparison target is capability-based, not UI-based. Each feature is complete when it is predictable in the editor, preserved by SVG import/export, and represented correctly in printed output where applicable.

## Current baseline

The following capabilities are already available and should be protected by regression tests:

- SVG import and export with editable vector metadata
- QR and barcode vector export
- Shape tools, polygons, stars, and Bézier paths
- Path data editing and graphical Bézier control editing
- Boolean operations on vector shapes and curved paths
- Fill and stroke editing
- Template materialization for exported values
- Thermal SVG fallbacks and metadata restoration

## Priority 1: Core editing workflow

### Selection and object management

- Marquee selection and modifier-based add/remove selection
- Multi-object move, resize, rotate, and delete
- Group, ungroup, duplicate, and lock/unlock
- Object tree with visibility, z-order, and selection state
- Consistent keyboard shortcuts for common operations

Acceptance criteria:

- A user can select and transform several objects without losing their individual geometry.
- Grouped objects can be edited as a unit and restored to individual objects.
- Locked or hidden objects cannot be accidentally modified or exported incorrectly.

### Transform and layout tools

- Numeric position, size, rotation, and scale controls
- Transform origin and center-preserving rotation
- Align and distribute against page, selection, or key object
- Duplicate with configurable offset
- Snap settings for grid, guides, nodes, paths, and object bounds

Acceptance criteria:

- Numeric edits produce exact physical dimensions in millimetres.
- Align/distribute operations are deterministic for mixed shapes and groups.
- Snapping can be enabled or disabled without changing stored geometry.

## Priority 2: Path and shape operations

### Path editing

- Add, delete, join, break, and reverse nodes
- Convert nodes between corner, smooth, and symmetric types
- Convert shapes and text to paths
- Path simplify with a controllable tolerance
- Offset/inset paths for borders, cut lines, and bleed
- Reliable handling of holes and compound paths

Acceptance criteria:

- Imported paths remain editable after round-trip SVG export/import.
- Offset and inset preserve winding direction and holes.
- Simplification reduces node count without visibly changing label-critical geometry.

### Boolean and cutting operations

- Union, difference, intersection, exclusion
- Division, cut path, combine, and break apart
- Operations across shapes, groups, and curved paths
- Clear handling of invalid or self-intersecting geometry

Acceptance criteria:

- Boolean results preserve fill rules, holes, transforms, and editability.
- Failed operations return a visible error and do not corrupt the document.

## Priority 3: Styling and typography

### Fill and stroke parity

- Solid, transparent, and sampled colors
- Stroke width, dash pattern, cap, join, and miter limit
- Opacity and fill/stroke opacity
- Linear and radial gradients
- Pattern fills where useful for label backgrounds
- Eyedropper and reusable style application

Acceptance criteria:

- Styling survives SVG round trips and thermal rendering with predictable fallbacks.
- Stroke placement and joins do not unexpectedly change physical label bounds.

### Text workflow

- Font family, weight, size, alignment, spacing, and line height
- Multiline text and bounded text boxes
- Text on path
- Text-to-path conversion
- Explicit fallback behavior for unavailable fonts

Acceptance criteria:

- Text has the same measured position in browser preview, SVG export, and print output.
- Text-to-path conversion produces editable vector geometry.
- Missing fonts are reported rather than silently substituted without notice.

## Priority 4: Label-production workflow

### Document and page controls

- Page/media size in millimetres
- Margins, bleed, safe area, and cut-line overlays
- Rulers, guides, and configurable grids
- Round, rectangular, and custom label shapes
- Print preview with physical scale indicators

### Production objects

- QR and barcode validation before export
- Quiet zones and minimum-size warnings
- Barcode human-readable text controls
- Cut lines and registration marks
- Roll/repeat layouts and batch preview
- Correct DPI, rotation, and coordinate conversion for thermal printers

Acceptance criteria:

- A label exported at 100% measures the declared physical dimensions.
- Invalid or unreadable symbols are blocked or clearly warned before printing.
- Print output matches SVG/PDF preview for position, scale, and rotation.

## Priority 5: Interchange and reliability

### SVG and document interchange

- Preserve transforms, groups, clipping, masks, gradients, and compound paths where supported
- Import common Inkscape SVG constructs without flattening unnecessarily
- Export standards-compliant SVG with stable `data-mb` metadata
- Define explicit fallbacks for unsupported features
- Preserve editor-specific data through save, reload, and export/import cycles

### Reliability requirements

- Undo/redo for every mutating editor action
- Autosave or recovery for active documents
- Large-document performance budget
- Clear diagnostics for invalid SVG, unsupported fonts, and failed geometry
- Migration strategy for serialized documents as the editor evolves

## Delivery order

1. Marquee multi-selection, object tree, grouping, locking, and z-order
2. Numeric transforms, align/distribute, guides, and snapping
3. Path node operations, text-to-path, offset/inset, and simplify
4. Complete fill/stroke controls and gradients
5. Text layout, font fallback, and text on path
6. Page, bleed, cut-line, and print-preview controls
7. SVG interchange hardening and unsupported-feature diagnostics
8. Roll layouts, batch preview, and advanced production marks

## Deferred from the Inkscape comparison

These are not required for the label-editor target unless users demonstrate a concrete need:

- Freehand drawing and calligraphy brushes
- Extensive filter and live-effect libraries
- Mesh gradients and advanced painting tools
- Animation and presentation features
- Desktop publishing workflows
- Full EPS/PDF authoring parity
- Inkscape-compatible extension execution

## Definition of done

The roadmap is successful when a designer can create and revise a production label using familiar vector operations, round-trip the document through SVG without losing important geometry, and print it with physically accurate dimensions and machine-readable symbols. Feature parity should be measured against these workflows rather than against the total size of Inkscape.
