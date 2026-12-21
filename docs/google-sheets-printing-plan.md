<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Print inventory labels from Google Sheets

Proposed on 2026-12-17 for the MakersBrain label editor.

## 1. Operator workflow

Select rows in Google Sheets and choose **MakersBrain > Print selected rows**.
Review the labels in the editor and click **Print N labels** to send them to
a Phomemo M110. This works without a CSV export, PDF download or terminal.

| Sheets menu item | Action |
| --- | --- |
| Print selected rows | Prepare the rows touched by the current selection. |
| Print current sheet | Prepare all data rows on the active tab. |
| Preview labels | Inspect the chosen rows or tab without connecting to a printer. |
| Printer settings | Open the editor's saved template and printer settings without sending rows. |

For the first run, open the operator's local `label.json` through the existing
v3 importer. Validate the resulting v4 document and save it in the browser's
Library as a reusable template. Select the M110 and confirm 30 × 20 mm stock
at 203 dpi. Keep the template and printer preferences separate from the
imported records. Do not ship a customer's logo, device identifier, workbook
ID or inventory with the public editor.

The review screen shows the tab, source row numbers, SKU, product name, price,
copies, excluded rows, warnings and total. Include a label preview for each
product, a copy-column selector, optional batch, printer, connection method,
**Connect**, **Print N labels** and **Cancel**. Changing the template, batch
or quantity column invalidates the previous preview. Changing the printer or
route requires a new connection check. Only **Print N labels** confirms the
reviewed data and destination. **Cancel** stops later rows immediately.
While the current job is being cancelled, show its status and warn that the
printer may still produce labels.

## 2. Integration boundary

```text
Google Sheets                         Studio in a new HTTPS tab
Bound Apps Script menu
  -> capture and review rows
  -> Open preview  -----------------> validate snapshot and map fields
                                      -> render with the existing WASM SDK
                                      -> review, connect and print
                                         | Web Bluetooth -> M110
                                         | paired local service -> BLE -> M110
```

Use a workbook-bound [Apps Script menu][menus] and a small [dialog][dialogs].
Google [sandboxes HTML Service][sandbox] in an iframe. Cross-origin frames
need [Bluetooth permission delegation][permissions]. Keep the device picker
and printing in the top-level editor, where the operator can grant access.
Offer the paired local service on Linux when Web Bluetooth is unavailable.
The [Chrome Bluetooth guide][bluetooth] documents the user gesture requirement
and the experimental Linux support.

Keep Google-specific code in the bound script and PWA. The reusable editor
package accepts records and copy counts without a Google login. The proposed
first release needs no new hosted backend, cloud print account, public
spreadsheet, Google access token in the editor or printer protocol changes.
The Linux route requires coordinated changes to the existing `mb-printer`
loopback service and editor client in section 5. Preview, Web Bluetooth
and existing CSV import remain available independently.

## 3. Capture and transfer

### Bound script

Add `integrations/google-sheets/` with `Code.gs`, a dialog, an Apps Script
manifest and setup instructions. Install it through **Extensions > Apps
Script** in a test workbook first. Use `onOpen` for the menu and
[`@OnlyCurrentDoc`][auth] to scope authorization to the workbook. Inspect
the consent screen. The script only reads cells and never marks rows printed.

Every [workbook editor can change its bound script][bound], including the
destination origin and the dialog. Use this installation only in workbooks
whose editors are trusted to maintain that code. Before enabling the menu,
review the editor list, script and manifest against the approved release and
confirm the destination independently. Repeat after access or script changes.
If that trust cannot be established, use CSV import. `@OnlyCurrentDoc`
limits the scope of access to files. It does not protect the script from edits.

- Capture the active tab and [range list][selection] at menu invocation.
  Include each touched row once, in sheet order, even for overlapping or
  disjoint ranges. Exclude row 1 and bound full-column selections to the last
  data row. An empty selection must never expand to the full tab.
- Define **current sheet** as all populated data rows including hidden and
  filtered rows. State this in the dialog before transfer. Skip completely
  blank rows. Use the same frozen selection for preview and printing. To
  refresh after a sheet edit, start a new import.
- Resolve headers in row 1. Reject missing or ambiguous required headers.
  Read ranges in blocks. Use [display values][values] for text and SKUs to
  preserve leading zeros, and raw numeric values for prices and counts.
  Serialize only the fields below. Omit notes, pictures, formulas and other
  columns. Treat cells as data, including text containing HTML or braces.
- Show a summary, the full destination origin and an **Open preview** button.
  Keep the exact HTTPS origin in deployment configuration outside the cells.
  The operator can cancel before sharing data with that origin.

### Browser handoff

First prove the following exchange in real Sheets against the hosted editor.
Use a fresh window and a short-lived, random request ID per import.

1. Open a dedicated editor view such as `#google-sheets` synchronously from
   **Open preview**. Keep the returned window reference. The URL contains no
   records, credentials or printer instructions.
2. Send a small versioned hello using [`postMessage`][messages] to the exact
   editor origin. Only the import view listens. Verify the opener reference,
   an approved Apps Script frame origin, message type, version and request ID.
   Return readiness to the verified sender origin. The dialog checks the
   reply's origin, window reference and request ID. Never use a wildcard.
3. Send the snapshot once. Validate its schema and size again in the PWA,
   acknowledge receipt and remove listeners. Reject stale, duplicate or
   unsolicited transfers. The receipt confirms import only. Incoming messages
   cannot choose a device, authorize printing or start a job.
4. Retry only the empty hello while the tab loads, with a bounded timeout.
   Test popup blocking, sign-in redirects, changing Apps Script frame origins
   and [opener isolation][opener]. On failure explain how to reopen the
   editor or use CSV import. If the deployed origin cannot be verified or
   window references are severed, redesign the handoff before rollout.
   Preserve the site's existing isolation policy.

Use a small versioned payload. This example contains synthetic values.

```json
{
  "version": 1,
  "type": "inventory.preview",
  "requestId": "example-request",
  "tab": "Example inventory",
  "scope": "selection",
  "rows": [
    {
      "row": 4,
      "name": "Tasse bleue",
      "sku": "0007",
      "salesPrice": 30,
      "quantityOnHand": 2,
      "labelQuantity": 2
    }
  ]
}
```

### Storage and recovery

Keep the snapshot, materialized documents, previews and request bodies in
memory. Exclude them from autosave, recent files, caches, analytics and logs.
Use a separate recovery record for Sheets. The existing [job journal][journal]
can save full documents or request bodies before the first write. Bypass
those saves for both routes. Never pass a Sheets job to the normal retry UI.

At confirmation, save the opaque run ID, route and ordered list of source
row numbers and copy counts. Mark each row pending before dispatch, then
record its remote job ID when known and its outcome code. This distinguishes
unsent rows from interrupted ones even after reload. Never save cell values,
tab names, device addresses, credentials or raw errors in recovery data.
Stop before dispatch if the pending state cannot be saved. A later storage
failure stops subsequent rows without losing track of an accepted job in memory.

On reload, show the recorded row numbers and counts. Query known local jobs
by ID only. Treat an interrupted direct write or a lost submission response
without an ID as uncertain. Never reconstruct a job from a sheet that may
have changed. After inspection the operator can import the remaining rows,
review any adjusted quantities and explicitly confirm a new run.

## 4. Inventory mapping

Define a configurable ceramics preset in the editor. Keep the SKU and QR
rules in the preset so the script never needs access to a label document.

| Source | Destination and rule |
| --- | --- |
| `Name` | `name`, required on printable rows |
| `Internal Reference` | `sku` and `ref`, preserve text and leading zeros |
| `Sales Price` | `price` and `price_short`, decimal comma, omit trailing fractional zeros in the short form. The template supplies € |
| `Quantity On Hand` | Default copies per row |
| `Qté d'étiquettes` | Optional alternate copy column. Show discrepancies before printing |
| Batch field in the review | `batch`, empty by default |
| QR preset | `qr`, append the SKU and include the slash and batch only for a nonempty batch |

Match the existing CLI's QR output for this preset.

```text
https://instagram.com/c_marteau_ceramics/#{{sku}}[[/{{batch}}]]
```

Build the final URL from the two literal field values before materialization.
Do not assume the SDK parses the Python CLI's optional segment syntax.
Verify both empty and populated batches with an independent QR decoder.

Accept whole counts such as `5`, `5.00` and `5,00`. Show zero-copy rows as
skipped. For the selected copy column reject blanks on populated rows,
negatives, fractions, non-numeric values and counts above the editor's
current limit of 100 per row. Reject ambiguous prices and missing printable
fields with the sheet row number. Preserve distinct source rows with matching
SKUs. Disable printing for errors or zero total. Check payload and total
work limits before allocating labels. Define and test these limits with the
SDK's resource limits in the first prototype.

## 5. Print execution

The local SDK probe imported and validated the original v3 layout at 30 ×
20 mm. It resolved all nine sample records and generated individual M110
plans for **5, 5, 1, 1, 2, 2, 2, 1, 1** copies, totaling **20 labels**.
The SDK rejected a native multi-document M110 batch. This was an offline
plan-generation check. Physical output and browser permissions remain untested.

The current [batch executor](../packages/studio-editor/src/output/print/batch.ts)
has one copy count and may choose `printBatch` based on route support alone.
Add a separate ordered executor for records with individual counts. Share
the editor's [materializer](../packages/studio-editor/src/engine/materialization.ts)
and [print interfaces](../packages/studio-editor/src/output/print-types.ts).
Leave existing CSV, continuous roll and native batch workflows intact.

1. Materialize one immutable document per printable row. Validate and
   preflight every document before sending the first one. Use the same
   documents for preview and output. Never multiply both rows and copies.
2. On **Print**, freeze the reviewed records, route and printer. Acquire
   an exclusive [Web Lock][locks] with `ifAvailable: true` across the entire
   run. Use one lock name across same-origin editor tabs for direct and local
   printing. Ordinary print entry points take that lock in shared mode so
   they can still run alongside each other. On contention, report busy and
   require a fresh click. Never queue another run. If locking is unavailable,
   keep Sheets in preview mode.
3. Give the executor a single-row operation and an explicit cancel operation
   for the active route. Submit one document with its copy count. Advance
   only after a terminal `completed` result and a fresh cancellation check.
   Hold the lock through cancellation and status checks. Before starting
   another run, check for unresolved recovery records from a closed tab.
4. Display current row, completed rows, copies in completed jobs and the
   total. Distinguish transport completion from confirmed paper output.
   Stop on cancellation, failure, disconnect or an unknown outcome.
5. After a partial or uncertain send, identify the affected row and
   remaining rows. Require physical inspection and a new explicit decision
   about remaining copies. Never switch transports automatically or infer
   the number of printed labels from bytes sent.

### Web Bluetooth

Reuse [DirectPrintRoute](../packages/studio-editor/src/output/print/direct.ts)
and the
[browser transport](../packages/studio-editor/src/output/transports/browser-transports.ts).
Call connect from a user click. Keep the chosen GATT connection for the
whole run and require a new confirmation after disconnect. Do not invoke
the editor's automatic status query on connect in this view. The M110
status query writes commands to the device. Send nothing until **Print**.

The transport currently retries smaller fragments on errors including
`unknown reason`. Remove that heuristic for this path. Use the conservative
20-byte BLE payload limit when a larger safe size is unknown and let the
SDK pace each physical write. Only reduce the size and retry if rejection
before transmission is certain. On an ambiguous write, stop immediately,
report `outcome-unknown` and require inspection. Never resend those bytes.
Pass the abort signal through to the SDK and stop between physical writes.

### Local service on Linux

Add `{ kind: 'ble', address: string }` to the [local client][local] and
support BLE in connection selection and readiness checks. Pair the exact
editor origin using the authenticated loopback API. Keep the service private
to the host. Keep new pairing credentials in memory in the Sheets view.
On **Connect**, check live readiness and show the saved connection ID,
model and BLE address for review. Freeze these values for **Print**.
See the [local deployment plan](development-cloudflare-tunnel-local-print-plan.md).

#### Proposed service contract

Add a versioned `private-print-runs-v1` capability to `mb-printer-cli`
and document it in `docs/openapi.yaml` and `docs/api.md` there. Check
`GET /v1/capabilities` before sending any document. If unsupported, disable
this route for Sheets and explain the required upgrade. Never fall back to
ordinary `POST /v1/jobs`, which saves the document in `Job.resumable`.

| Proposed operation | Service guarantee |
| --- | --- |
| `POST /v1/print-runs` | Atomically compare the reviewed connection ID, model and normalized BLE address with current settings. Reserve the physical address for this origin and run. Return an opaque run ID. |
| `POST /v1/print-runs/{runId}/jobs` | Accept one document and count with a distinct `Idempotency-Key` per row. Reject concurrent rows, expired runs and changed bindings before any device write. Return the existing job status shape. |
| `POST /v1/print-runs/{runId}/close` | Atomically stop accepting rows. For a supplied row key, return its job ID and status or confirm it was never accepted. Release the reservation once the active job is terminal. Apply the same rule on idle expiry. |

Use the reserved address for every BLE connection, even if the service
reconnects for each row. Reject a conflicting job or connection change,
including through another saved ID for the same device. Apply this check
to ordinary local jobs too. Browser locks alone cannot cover other origins
or service clients. Require authentication and the initiating origin on all
run operations. A run ID alone grants no access.

In `src/api/jobs.rs`, keep the document and plan in memory for execution.
Omit `Job.resumable` from the first save onward. Persist only bounded job
status, opaque IDs, counts, timing, the origin-scoped idempotency key and
request digest. Use sanitized error codes. Apply the same rules to temporary
files and logs. Generate row keys randomly without cell values. For retained
jobs, an exact repeat returns the same job ID and conflicting bytes return
HTTP 409. Preserve those results and status lookup across restart. Invalidate
active runs on restart and restore interrupted jobs as `outcome-unknown`.
Leave ordinary job retention unchanged.

#### Cancellation and recovery

Record acceptance and the job ID in memory as soon as the service replies,
before awaiting any journal write or poll. Expose that ID to the executor.
The [current client][local] uses journal state to infer acceptance and an
aborted poll only stops watching the job. Handle these cases explicitly.

| Event | Required behavior |
| --- | --- |
| Cancel before dispatch | Return `cancelled-before-send` without submitting. |
| Cancel during submission | Stop scheduling. Keep listening for the bounded submission response so a newly accepted job can be cancelled. If it is lost, close the run and check for acceptance. |
| Cancel after acceptance | Send `POST /v1/jobs/{id}/cancel` with a fresh signal. Poll `GET /v1/jobs/{id}` until terminal or timeout. `cancel-requested` is provisional. |
| Completion races with cancel | Count a terminal `completed` row once. Keep all later rows unsent. |
| Poll or cancel fails after acceptance | Attempt bounded status reconciliation. If unresolved, report `outcome-unknown` even with journaling disabled. For a revoked grant, offer re-pairing and status lookup only. |
| Definite rejection before acceptance | Report the rejection as `failed`. A timeout or dropped connection does not establish rejection. |

Close the run on every exit path. If the submission reply was lost, include
the pending row's key in the close request. If the service returns a job ID,
cancel that job if requested and reconcile its status. A missing or expired
run cannot prove rejection. If acceptance or completion remains
uncertain, report `outcome-unknown` and warn that the job may still print.
Require inspection before reprinting. Never replay a submission to recover
status.

## 6. Delivery and acceptance

| Step | Work and exit check |
| --- | --- |
| 1. Prove the handoff | Review workbook access and the deployed script. Test a minimal receiver in a private workbook. Confirm origins, consent, popup behavior and one-time receipt across a sign-in. No printer connection. |
| 2. Prepare previews | Add the import view under `apps/pwa/src`, with mapping, totals, template selection and SDK rendering. Verify the nine-row fixture and QR values without altering an open editor document. |
| 3. Implement safe printing | Add the ordered executor, cross-tab lock, recovery records and BLE changes under `packages/studio-editor/src/output/print` and `apps/pwa/src`. Implement and test the private run API in `mb-printer-cli`. Pass the failure cases below before hardware tests. |
| 4. Qualify hardware | Start with one test label per route. On Linux use a BLE-enabled `mb-printer` build and BlueZ. Scan the QR, check text, logo, alignment and feed. With operator approval print the reference run and reconcile all 20 copies in order. Record browser, OS, SDK, service, media and device results separately per route. |
| 5. Roll out | Document workbook trust, installation, service compatibility, pairing, recovery and reprints in the [user guide](user-guide.md) and [device guide](device-guide.md). Pilot in a copy of the workbook. Enable the production menu after acceptance. |

### Regression tests

- Cover overlapping selections, hidden rows, empty tabs, accented names,
  duplicates, zero and invalid quantities, mismatched count columns, leading
  zeros and literal template-like cell text. Verify that changing cell contents
  cannot change the destination.
- In Playwright, test wrong origins and windows, replay, timeout,
  unsupported Bluetooth, chooser cancellation, stale previews and double
  clicks. Assert no device writes before confirmation. Use synthetic data
  in committed tests. Repeat the handoff in real Sheets.
- For both routes, assert nine sequential single-document calls with the
  exact counts above and no native batch call. Interrupt the third job.
  Show two completed jobs totaling ten copies, flag the third product for
  inspection and leave the remaining six jobs unsent.
- Start two editor tabs and attempt direct and local runs simultaneously.
  Verify the rejected click never prints later. Try replacing a connection
  between rows and submitting through an alias for the reserved BLE address.
  Assert no writes to another printer and no interleaving. Test tab closure,
  idle expiry and service restart while a job is active.
- Inject a Web Bluetooth `NetworkError` containing `unknown reason` during
  a 128-byte write. Assert a single attempt, an uncertain outcome and no
  further writes. Check SDK pacing with the 20-byte limit separately.
- Cancel before dispatch and assert zero submissions. Cancel during submission,
  polling and completion. Verify active jobs receive a cancel request, a
  provisional response keeps the run stopped and counts match the terminal
  state. Drop the submission response and test close before and after the
  service accepts the row. Verify no replay or cancellation of a prior row.
- Return HTTP 401 after acceptance with the journal enabled, disabled and
  failing to save. Confirm an unknown outcome, then re-pair and recover by
  status lookup without another submission. Test polling timeout and missing
  job IDs. An older service must receive no Sheets documents.
- Put unique synthetic strings in each sensitive field. Inspect browser
  storage, service `jobs.json`, temporary writes and logs during submission,
  cancellation, completion and restart. Verify no records, document bodies
  or credentials leak. Verify identical keys and payloads deduplicate and
  conflicting payloads are rejected.
- Run `npm run check`, `npm test`, `npm run build` and
  `npm run test:browser` through `nix develop` in the MakersBrain shell.
  In `mb-printer-cli` run `cargo reapi -- test --locked --features bluetooth-linux`
  in the same shell. Verify CSV printing, ordinary editor sessions and
  existing local job retention with Sheets disabled.

[menus]: https://developers.google.com/apps-script/guides/menus
[bound]: https://developers.google.com/apps-script/guides/bound
[journal]: ../packages/studio-editor/src/output/jobs.ts
[local]: ../packages/studio-editor/src/output/print/local-api.ts
[locks]: https://developer.mozilla.org/en-US/docs/Web/API/LockManager/request
[dialogs]: https://developers.google.com/apps-script/guides/dialogs
[sandbox]: https://developers.google.com/apps-script/guides/html/restrictions
[permissions]: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Permissions-Policy/bluetooth
[bluetooth]: https://developer.chrome.com/docs/capabilities/bluetooth
[auth]: https://developers.google.com/apps-script/guides/services/authorization
[selection]: https://developers.google.com/apps-script/reference/spreadsheet/selection
[values]: https://developers.google.com/apps-script/reference/spreadsheet/range
[messages]: https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage
[opener]: https://developer.mozilla.org/en-US/docs/Web/API/Window/open
