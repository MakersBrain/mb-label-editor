<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Data view for Studio

**Implementation status.** The editor has a full Data view and a Review
dialog. The sidebar keeps the Data tab and names its editable panel Records.
The [user guide][guide] describes the controls. This plan records the design
intent and the prototype examples. Structured queries run on a bounded
snapshot. Arbitrary SQL and larger databases remain outside this release.

Give **Data** a full view alongside
**Design** and **Review**. An operator can start with a spreadsheet, find the
products they need and only then choose a label. Someone making a single label
can go straight to Design.

Keep the existing [Data panel and editable sheet][records] in Design under
the name **Records**. Data answers “Which rows do I want?” Records answers
“How does this label look with this row?” A source can have many more rows
than a print job.

## Paths through the editor

| Starting point | Next steps |
| --- | --- |
| Home → Data | Open a source → query and select rows → choose a saved template or create a label → map fields → Design or Review. |
| Design → Records → Choose data | Keep the current layout and suggest its fields. Select and map rows, then come back to the same canvas. |
| Labels from Sheets → Review | Keep the direct route to print or PDF. **Edit labels** opens Design with the template and records. **Choose rows** opens Data on the received rows only. |

Reuse the selection and mapping screens across paths. For a received
Sheets snapshot, start with the supplied rows checked and keep the existing
mapping and quantities. Only the columns sent by the add-on are available.
Opening the full spreadsheet requires an explicit source choice. Back
preserves filters, checked rows, scroll position and unsaved design changes.

## What to prototype first

Use a fixture with 2,400 inventory rows. The operator wants blue mugs in
stock, omits a display sample and prints the quantity on hand. Make the
following desktop view usable before connecting any external service.

```text
  [Data]     Design     Review
  Inventory / Products / A1:F2401          Change source     Refresh
  Search [mug        ]   Colour = Blue   Stock > 0    + Filter   Reset
  2,400 rows     3 match     2 selected                Show selected

  [-]   Source row   SKU       Product         Colour     Stock v
  [x]           18   0018      Mug, large      Blue            4
  [x]           72   0072      Mug, small      Blue            2
  [ ]          211   0211      Mug, sample     Blue            1

  Select page     Select all 3 matches     Clear selection
  Cancel                               2 rows     [Choose template]
```

Disable the next action until at least one row is checked. With a template
already open, the primary action reads **Map 2 rows**.
Mapping opens beside the results on wide screens. Show the selected template,
source column, sample value and a live label preview together. Let the user
move through the two checked rows without leaving the mapping screen.

```text
  [Back to results]   Shelf label     [Change template]
  Label field         Source           Sample         Preview   1 of 2
  {{sku}}             SKU              0018           [Mug, large]
  {{name}}            Product          Mug, large     [0018      ]
  Copies              Stock            4

  2 rows   0 skipped   0 invalid   6 labels          [Use 2 rows]
```

**Use 2 rows** creates a working copy with those records. Offer **Edit label**
and **Review 6 labels**. With a new label, start in Design with the chosen
columns available to insert as fields. No action in Data sends a print job.

### Phones and tablets

Below 640 px, use a full screen for each step. Show a compact list with a
checkbox, identifier and two chosen columns. Tap a row to inspect all values.
Keep the selected count and next action pinned above the keyboard. Filters
open in a sheet with **Show 3 matches**. Mapping and preview share a screen
with a collapsible preview. From 640 to 767 px, use a drawer for filters and
mapping. Allow a wider grid and side preview when space permits.

Use 44 px touch targets, keyboard selection, labelled checkboxes and spoken
count updates. Restore focus after closing a picker. Test long column names,
English and French copy, large text and both themes.

## Opening a source

Show three actions on an empty Data view and under **Change source**.
Keep **File → Open** for label documents.

| Action | What the operator chooses |
| --- | --- |
| **Import from device** | A local data file. This path also works offline for formats already available on the device. |
| **Load from Google Drive** | A supported file in Google Picker. A native spreadsheet continues into the Sheets flow below. |
| **Open Google Sheets** | A picker restricted to spreadsheets, then a tab, range and header row with a preview. No add-on installation is required. |

Use the same readers for uploaded and Drive files. Show only supported
formats for each release. Ask for the relevant part of a file before loading
the grid.

| Source | Scope |
| --- | --- |
| CSV, TSV | Preview delimiter and headers. Allow corrections before continuing. |
| JSON, JSONL | Choose an array of records or one object per line. Pick the fields to expose from nested objects. |
| Google Sheets, Excel | Pick a worksheet and range. Show whether hidden or filtered rows are included. |
| SQLite, DuckDB | Browse tables, inspect columns and query one table at a time initially. |
| Parquet | Select columns and filter the file as a table. |

For direct Sheets reads, state **All rows in this range, including hidden
rows** before selection. Preserve displayed values such as `0018`. Provide
the standalone path on phones and other computers because [Editor add-ons
are desktop only][addon]. Keep device-local templates and recent sources
clearly labelled. A user on another computer can pick a Drive template and
spreadsheet again.

## Query and selection rules

1. **Find rows.** Search across the chosen columns. Add conditions by column,
   operator and value. Start with **Match all** and offer **Match any**.
   Support text contains and equals, number and date ranges, and empty values.
   Combine search with the condition group using AND. Display active filters
   and offer individual removal and **Reset filters**.
2. **Preserve values.** Use text by default for identifiers. Let the user
   confirm numeric or date interpretation for comparisons and sorting.
   Flag ambiguous values and show how many could not be compared. Keep the
   original display strings for labels.
3. **Choose rows.** Start a fresh source with none checked. Focusing a row
   updates the preview only. Distinguish **Select page** from **Select all N matches**,
   including pages outside the viewport. Allow individual exclusions.
   Disable select-all until the full result count is known.
4. **Keep selection predictable.** Identify rows by source snapshot and row
   identity, never by screen position or SKU. Paging and sorting preserve
   checks, including duplicate products. If a filter would hide checked rows,
   show how many and offer **Apply and deselect** or **Cancel**. Widening
   the query never checks new rows.
   **Show selected** only changes the view. Output follows the chosen sort
   with source order breaking ties.
5. **Handle slow queries.** Show progress and Cancel. Ignore late responses
   from older queries. Distinguish an empty source from zero matches and
   offer **Change range** or **Reset filters** accordingly.

Use these controls across every source. Defer an optional **SQL** tab for
database files until there is a tested read-only execution environment.
Editing SQL creates a new result and requires a fresh selection.

## From selected rows to output

- Suggest mappings using header names and show unresolved inputs. Use
  `documentInputs` for text, barcode, QR and formula dependencies. Preserve
  derived fields and built-ins. Let the operator map a column, supply a
  constant or explicitly leave an optional value blank.
- For a new source, default to **One label per row**. Alternatively choose
  a fixed count from 1 to 100 or a quantity column. With a column, blank or
  zero skips a row. Flag negative, fractional, nonnumeric or over-100 values
  against the source row. Block output if no labels remain or errors need
  correction. Allow the operator to exclude invalid rows.
- Review shows selected, skipped, invalid and printable totals. Resolve one
  ordered list of labels and copy counts for preview, print and PDF. Apply
  copies once. Rebuild the review after changes to records, layout or order.
  Keep an explicit final confirmation for printing.
- For this workflow, allow up to **1,000 labels after copies** per batch.
  If over, show the excess and return to selection without truncating.
  Export one label per PDF page at the label's physical size. Keep A4 and
  Letter sheet layouts separate. Retain printer and PDF size checks.
- Keep the [Sheets add-on][handoff] handoff limits of 100 rows and 256 KiB
  separate from browsing limits. The example above must yield four pages
  for `0018`, then two for `0072`, even when the source has 2,400 rows.

## Returning, refreshing and saving

Keep the source read-only. Browsing, cancelling or failing to load a source
leaves the open document and its records intact. Applying a selection to a
label with existing records shows the replacement count and offers a way
back to the original. Edits in Records affect only the working copy.
Returning to Data keeps that copy active until **Use rows** is confirmed
again. Replacing edited records requires confirmation and keeps the latest
layout. Cancelling returns to the edited copy.

**Refresh** reads a new snapshot on demand. Retain compatible filters and
mappings, flag renamed or missing columns and clear row selection. If there
are local edits, offer to keep the current copy or discard edits before
replacing it. Require review of the new selection. On cancellation, expired
access, offline status or a failed read, keep the previous copy and offer
retry, reconnect or a local file.

Default to **Use for this session**. Explain that closing the tab loses
temporary records. **Save template** saves the layout and formulas.
**Save with records** explicitly includes the chosen data. An optional
**Remember source on this device** saves the source reference, range, filters
and mapping after showing what will be stored. Recent sources require fresh
access when needed. Never store authorization tokens with a source.

## Implementation boundaries

- The PWA owns sign-in, picking and downloads. Extend the [Drive picker][drive]
  using [per-file access][access]. Read [tab metadata][tabs] and
  [formatted range values][values] through the Sheets API. Verify API
  enablement and the deployment's connection policy. Keep the trusted
  [add-on handoff][bridge] independent of direct access.
- The reusable editor owns the grid, filters, selection, mapping and preview.
  Give readers a common interface for listing tables, describing columns,
  counting matches, fetching ordered pages, resolving selected rows and
  cancelling work. Start with a fixture and the existing CSV parser.
- Keep source and query state outside the label model. On **Use rows**,
  build `TemplateData` from mapped strings only, tracking source references
  and quantities separately. Reuse the [Sheets draft][draft] pattern.
  Isolate temporary records from [document autosave][session], template
  storage, Drive saves, undo history of the original and offline caches.
- Adapt [batch printing][batch] to handle variable counts while preserving
  route limits, cancellation and cut settings. Reuse [batch PDF export][pdf].
- Measure file size, memory, query time and cancellation on phones and
  desktops before setting format limits. Bound downloads and parsed data,
  page large results and isolate heavy readers in workers. Reject oversized
  or corrupt files with a recovery action. Disable writes, extension loading
  and external file or network access for database queries.

## Delivery order and acceptance

| Stage | What to demonstrate before moving on |
| --- | --- |
| 1. Redesign prototype | Run the mug example from Home and an existing label on desktop and phone. Test Back, Cancel, hidden selections and duplicate SKUs with fixture data. |
| 2. First working flow | Local CSV and JSON through selection, mapping, Design, Review and PDF. Verify the six pages, 1,000 and 1,001 copies in total, and zero leakage into saved labels. |
| 3. Google access | Drive files, native Sheets and the add-on shortcut. Test denied access, a changed range, a second computer and real mobile browsers. Verify print order against PDF. |
| 4. More readers | Add TSV, JSONL, Excel and SQLite. Test offline loading, large files, malformed input, cancelled queries and refresh with local edits. |
| 5. Larger datasets | Qualify DuckDB and Parquet on measured device budgets. Add advanced SQL only if its isolation and cancellation tests pass. |

The first design review should settle whether operators can find Data
without opening a label, distinguish focused and checked rows, predict the
final count and return to edit a selection without losing their layout.

[records]: user-guide.md#data-records
[guide]: user-guide.md#choose-data-for-a-batch
[addon]: https://developers.google.com/workspace/add-ons/guides/editor-restrictions
[handoff]: ../integrations/google-sheets/addon/README.md
[drive]: ../apps/pwa/src/integrations/google-drive/google.ts
[access]: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
[tabs]: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get
[values]: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get
[bridge]: ../apps/pwa/src/integrations/google-sheets/handoff.ts
[draft]: ../apps/pwa/src/integrations/google-sheets/editing.ts
[session]: ../apps/pwa/src/app/document-session.svelte.ts
[batch]: ../packages/studio-editor/src/output/print/batch.ts
[pdf]: ../packages/studio-editor/src/output/print/batch-pdf.ts
