<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Personal asset library in Google Drive

**Status** — The PWA includes folder selection, library browsing, uploads,
label and template destinations and opt-in settings backup. Tests use a
simulated Google account. The [live pilot](#pilot-and-rollback) remains
open. See the [operator instructions][guide] and [Google setup][setup].

An operator uploads a logo once from a laptop. On a second computer they
connect the same Google account, open **Assets → My Drive**, find the logo
and place it on a label. They save the label in the browser or download
the JSON file. They can print that local label offline even if someone
later moves or deletes the logo in Drive.

Use the operator's own Drive for storage. Keep **This browser** for local
work and the existing MakersBrain catalogue for published assets. This
feature needs no upload endpoint in `mb-print-asset-catalog`, storage bucket,
MakersBrain account, server credentials or background sync service.

Start with [the setup and upload flow](#user-experience). The
[implementation sequence](#implementation-sequence) splits the work into
six milestones with [release checks](#verification-and-release).

## What goes where

Let the operator [choose a folder in My Drive](#connect-and-choose-a-destination).
The layout below puts a new MakersBrain folder inside the selected
parent. The operator can also choose the top of My Drive explicitly
or use a folder they already have. Set up the library root and Assets on
confirmation. Create the other folders on first use and show the
destination as part of each save.

```text
MakersBrain/
  Assets/
    Logos/
    Photos/
    Icons/
    Fonts/
    Links/
  Labels/
  Templates/
```

| Item | Stored form | Reuse |
| --- | --- | --- |
| Logo or icon | Validated SVG or PNG | Place or drag onto the canvas. |
| Product photo | JPEG or PNG | Insert with the photo print profile. Keep the original in Drive. |
| Font | Supported font file with family, weight and style | Add a face to the label and expose it in the font menu. |
| Link | Small versioned JSON file containing a title and URL | Insert editable QR content or text. |
| Label | Portable `.mbs.json` | Reopen for editing. A full label can contain records. |
| Template | Fresh `.mbs.json` layout without records | Start a new label or map fields in Data or Sheets. |
| Preferences | Optional private settings snapshot in `appDataFolder` | Restore selected preferences on another device. |

Keep assets as ordinary, individually usable files. A user can download a
photo or share a template in Drive. **Show in Drive** opens the selected
item using its Drive web link. **Copy Drive link** copies that link without
changing permissions. A saved product URL is a separate kind of asset.
Do not encode a private Drive preview link into a customer's QR code by
default.

## User experience

### Connect and choose a destination

1. Add **My Drive** beside **This browser** and the configured catalogue in
   Assets. Show **Set up My Drive** only in a Drive-enabled build. Keep the
   existing File, Data and Sheets actions usable without setting up a library.
2. On the first explicit library action, connect Google Drive if needed.
   Display the active account and look for a previously configured library.
   Ordinary sign-in, opening a spreadsheet or restoring a local autosave
   must never create folders or upload anything.
3. During setup and from **Change folder**, offer the choices below.
   Use [Google Picker in folder mode][folder-picker] to select a single
   folder anywhere in My Drive. Also offer **Keep using this browser**.
4. Before writing, show the selected folder name and a **Show in Drive**
   link so users can distinguish same-named folders. Preview the paths
   relative to that folder and identify folders to create or mark. Explain
   inherited sharing and that the user owns the uploads and uses their
   Drive quota. Require confirmation. Canceling Picker or the preview
   leaves the prior destination intact and creates or marks nothing.
5. Keep **Change folder**, **Refresh**, **Disconnect Drive** and **Clear
   cached Drive files** available after setup. Switch only after validating
   the new library. Leave existing files, markers and linked labels in
   place. Disconnect ends the tab's connection.

| Choice | Example if the operator selects `Workshop` | What the editor does |
| --- | --- | --- |
| **Create MakersBrain folder** | `Workshop/MakersBrain/Assets/` | Offer **Choose parent folder** and **Top of My Drive**. Create MakersBrain inside the selected parent and leave the parent unmarked. |
| **Use this folder as the library** | `Workshop/Assets/` | Use Workshop as the root, with Assets, Labels and Templates directly inside it. Keep its name. |
| **Use this folder for assets only** | `Workshop/` | Use Workshop itself as Assets. Ask separately for Labels and Templates on first save. Never assume permission to write into Workshop's parent. |

If the selected folder already belongs to a library, offer to open that
library. When reusing a root, let the operator pick its existing Assets
subfolder or confirm creation of a new one. Never adopt a folder by name.

For the first release, let users rename, move, share or trash files in
Drive and refresh the library afterwards. **Remove local copy** deletes
only that browser copy. No library action should silently change sharing
or delete a remote asset.

### Add and reuse an asset

- **Upload from device** accepts one or more files. **Save to My Drive**
  copies a selected local asset after confirmation. Show the file name,
  category, original size and destination. Let the user correct the category
  and save directly in the chosen Assets folder or in a category subfolder.
  Offer **Change folder** before upload. After a change, show the revised
  destinations and ask for confirmation again. Report results per item.
- **Add from Drive** opens Google Picker with multiple selection. For a
  supported file already in a library folder, authorize and index it in
  place. For a file elsewhere, offer **Use once** or **Save a copy to
  Assets**. Leave the source untouched. Explain the difference before
  copying. **New link** asks for a title and destination URL.
- Provide category filters, name search, favorites, thumbnails and a detail
  pane. Display the file name, type, location and availability before
  insertion. Only download preview data for visible items. Provide keyboard
  and touch equivalents to drag and drop.
- **Insert** places an independent copy. Updating the source affects later
  insertions. Existing labels keep their embedded content. A future
  **Replace selected asset** can be an explicit, undoable command.
- **Keep a local copy** saves a separate item in **This browser** and
  explains that anyone using this browser profile can access it. Opening
  or previewing a Drive asset alone must never add it to that list.

Use English and French strings through the PWA's localization boundary.
Support the mobile panel, keyboard focus return after Picker, announced
progress and cancellation. Distinguish **Saved in this browser**, **Saved
to Drive**, **Offline copy** and **Upload unconfirmed**.

## Authorization and folder discovery

### Use the existing per-file grant

Keep the current [optional Google configuration][setup] and the tab-scoped
[Google Identity Services token flow][gis]. The library uses only
[`drive.file`][scopes]. Keep `include_granted_scopes: false`, check the
actual grant and load Google scripts only after a user action. No full
Drive or read-only Drive scope is needed.

**Selecting a folder does not authorize all its contents.** Files created
by the editor or explicitly picked for it are discoverable under this
grant. Someone dropping a photo into the folder in the Drive UI may need
to choose it once through **Add from Drive**. Refresh alone cannot grant
access. Show that action even on an empty list. Use [Picker multiple
selection][picker] so a user can authorize a batch. Verify this
[folder permission boundary][folder-test] with a real account during the pilot.

Treat another Google Cloud project, application or account as a separate
authorization context. Sharing a folder with a colleague does not
automatically authorize their editor to enumerate its contents. Other
applications can use the files through their own Drive permissions.
Defer team libraries, Shared Drives and automatic cross-app discovery.

### Locate the library on a clean device

Use Drive IDs for identity. Folder names can collide and users can rename
them. Keep discovery independent of settings backup and browser storage.

1. After an explicit library connection, call [`about.get`][about] with
   `fields=user(permissionId,displayName,emailAddress)`. Use the
   [Drive user ID][user] and configured project number to partition local
   state. Display name and email are optional UI hints. If the ID is
   unavailable, keep account-specific caches closed and offer one-off Picker
   actions. Never infer identity from the previous session.
2. Use [`files.list`][list] with `spaces=drive`, `corpora=user` and the
   following [search expression][search] for the Assets anchor. Resolve
   other roles by `mbLibraryId` and verify their expected parent IDs.
   Unless marked `mbStandalone='true'`, Assets must be a direct child
   of the marked root. Discovery needs no access to the root's ancestors.

   ```text
   trashed = false and mimeType = 'application/vnd.google-apps.folder'
     and 'me' in owners
     and appProperties has { key='mbRole' and value='assets' }
   ```

3. Confirm the result by ID. With exactly one valid library, open it.
   With several, show the choices and remember the choice locally per
   account. A fresh device asks again when ambiguous. Never auto-select
   by name or recency. A cached ID is a hint that must be revalidated.
4. If the user renames the anchor, follow its ID. If a category moves out
   of the library, a folder is trashed, or access disappears, stop writes
   there. Offer **Locate folder**, **Choose another folder** or local work.
   Search for `mbRole='root'` as well as `assets` to find interrupted
   setups. Offer to locate the missing Assets folder or finish setup
   under the confirmed root. Never recreate or merge a tree on a failed
   or incomplete search.

### Set up the selected location

1. Require a real, user-owned My Drive folder with `canAddChildren`
   for each parent or destination and sufficient rights for any marker
   changes. Reject shortcuts and Shared Drive targets. Recheck the
   [file capabilities][files], parent relationship and sharing status of
   the actual destination before writing, including on later visits.
   Warn that uploads to shared folders may [inherit permissions][sharing].
   Require confirmation for shared destinations and ask again if sharing
   changes or cannot be verified.
2. For a new MakersBrain folder, pass the selected parent ID in
   `parents: [parentId]` on [folder creation][folders]. Use Drive's
   `root` alias only when the operator chooses the top of My Drive.
   Never fall back to the top level if a chosen parent becomes unavailable.
   For an existing library root or standalone Assets folder, use the
   selected ID directly. Never mark the top of My Drive as a library.
3. Assign a random `mbLibraryId` to a new library. Put it and an
   `mbRole` on each managed folder using [private app properties][props].
   Roles are `root`, `assets`, `logos`, `photos`, `icons`, `fonts`, `links`,
   `labels` and `templates`. Set `mbStandalone='true'` only on an assets-only
   folder. Set properties at creation or, for an existing user-selected
   folder, patch only these keys after confirmation. Reuse compatible
   markers. Never silently take over a different library's role.

When a managed child has no marker, offer to create it or select the
existing subfolder through Picker. Verify the selected child's parent ID
before marking it. Categories belong directly under Assets. The default
Assets, Labels and Templates folders belong directly under the library
root. For an assets-only library, let the user pick independent Labels
and Templates destinations on first use. Offer to remember each choice
by marking it with the matching role and library ID after confirmation.
A one-time destination stays unmarked. Drive may contain a same-named
folder the app cannot see. Explain that possibility before creating one.

## Drive operations and data integrity

### Listing and refresh

List direct children of Assets and its configured category folders using
`'<folderId>' in parents and trashed = false`. Use the same approach
separately for Labels and Templates. Do not crawl arbitrary subtrees.
List supported visible files even when they have no MakersBrain metadata.
Infer a category from the parent and validated type. Let the user choose
one for ambiguous images. Files in other subfolders remain available
through Picker.

Request only the fields needed for the current operation. Keep `id`,
`name`, `mimeType`, `parents`, `size`, `version`, `modifiedTime`,
`sha256Checksum`, `appProperties` and relevant capability flags. Use
`webViewLink` for **Show in Drive** and **Copy Drive link**.
Validate the destination before opening it. Preserve
Drive versions as decimal strings. Follow every `nextPageToken`, including
after an empty page. If a token is rejected, restart that listing once.
Mark interrupted or incomplete results as partial. Only a complete refresh
can remove missing entries from the local index.

Render the first page immediately, then fetch more while the panel is open.
Search the authorized metadata locally and show when results are partial.
Start with 100 metadata entries per request, the existing 24 tiles per
page and two concurrent preview downloads. Cancel stale work on a filter,
folder, document or account change. Revoke preview object URLs on disposal.

Keep separate search text and category filters for **This browser**,
**My Drive** and the catalogue. Give the catalogue search and facet
callbacks only the catalogue's own inputs. Switching sources or reopening
the panel must never send local or Drive terms to a provider. Clear Drive
filters when the account or library changes.

### Upload and repeat use

1. Validate the selected file before uploading. Compute SHA-256 over
   the exact bytes being saved. Preserve originals for supported images
   and fonts. Keep print dithering and scaling local to the label.
2. Check for identical content in the destination using Drive's
   `sha256Checksum` when available or a digest verified for the current
   file version. Offer **Use existing** or **Save another copy**. Equal
   names alone never establish equality. If the name matches different
   bytes, suggest a new name. Start with copy creation for assets.
3. Use [pre-generated Drive IDs][ids] for new library folders and files.
   Record the pending ID under an account-specific hash of the destination,
   name, metadata and digest before sending.
   Serialize writes within a session. Attach `mbKind` and optional short
   font attributes in `appProperties`. Do not place link targets, tokens
   or document data in metadata. Do not depend on a global manifest.
4. Use [metadata-only folder creation][folders] and [typed uploads][uploads].
   The one-off JSON writer hardcodes `application/json`. The library
   uses a separate path with the validated MIME type. Use multipart up to 5 MB
   and resumable uploads above that threshold. Keep resumable session
   URLs in memory and validate their Google origin before sending data.
5. Re-read the returned ID, parent, size and version. Check the server
   checksum when present. After a lost response, reconcile by the pending
   ID before offering retry. A matching item means success. On uncertainty,
   show **Check Drive**. Never repeat a create with a fresh ID on timeout.
   Two devices can still create duplicate folders or content. Present
   duplicates for selection and leave cleanup to the owner.
6. Before insertion, enforce a byte limit on both metadata and streamed
   content, recheck the version after download and verify the checksum
   when available. Discard changed content and offer refresh. Complete
   validation before changing the canvas. Make insertion one undo step.

### Formats and limits

The following are the library's initial limits. Exercise the boundaries
on phones and adjust them from pilot results. Keep existing one-off file
actions independent of these new library limits.

| Input | Initial limit | Validation and use |
| --- | --- | --- |
| PNG, JPEG | 16 MiB and 24 megapixels | Check signature, dimensions and decoding. Preserve aspect ratio. Offer a smaller copy when necessary. |
| SVG | 2 MiB | Reject active content and external references. Render an isolated preview. Embed the complete validated SVG as artwork. Never inject markup into the DOM. |
| TTF, OTF, WOFF, WOFF2, TTC | 16 MiB | Check the signature and actual face loading. Offer only formats that pass the editor and output tests. |
| `.mb-link.json` | 8 KiB | Require version 1, bounded title and an absolute HTTP or HTTPS URL without embedded credentials. Never fetch the URL for a preview. |
| Label or template | 8 MiB for the library pilot | Validate v3/v4 with the SDK. Enforce the existing Sheets template limit and separate batch preview limits. |

Store a shop link in `Assets/Links/shop.mb-link.json` using this format.

```json
{
  "version": 1,
  "title": "Shop",
  "url": "https://example.com/shop"
}
```

Show the full destination before creating a QR code. Run normal QR fit
checks for the selected media. Validate incoming SVG, fonts and embedded
label resources even if the file was previously uploaded by the editor.
Flag a font that cannot be embedded or printed. Do not automatically copy
system fonts, catalogue content or private `.mb-assets` collections to
Drive. Ask users to confirm they may store and embed the selected fonts.

Use the same SVG bytes for preview, placement, drag and drop, and local
copies. Use `importAsset` with `preserveSvg: true` for Drive and catalogue
artwork. A QR or barcode group inside a logo must never replace the rest
of the drawing. Keep editable recovery for standalone local codes separate
from library placement. Decode XML attributes exactly once so scanning a
recovered code returns the original value, including URL query parameters.

Check the prepared label size after embedding. A photo may fit the asset
limit yet exceed the label limit once encoded in JSON. Before insertion,
offer to downscale a local copy or cancel. Preserve the original in Drive.
If the complete label exceeds the pilot limit, explain the constraint
before saving and keep local export available.

## Labels and templates

- Keep the existing **Save in Drive** behavior for a linked label. Offer
  the library's Labels folder for a new label and Templates for a new
  template, with **Choose another folder** available. Confirm whether
  records are included before uploading a populated label.
- Prepare output through the existing SDK pipeline and serialize canonical
  v4 JSON. For **Save template**, call `emptyLayout` on the source before
  substituting any record. Give the template a fresh ID. Keep field names,
  labels, formulas, placeholders and quantity settings. Clear records and
  reset the record index. Keep only the images and fonts referenced by the
  layout, including hidden layers, implicit font matches and outlined text.
- Rebuild editor metadata from the cleaned layout. Drop unknown extensions
  and cached row values. Retain only validated rendering settings and
  legacy print density. Explain that authored text, codes and referenced
  artwork remain in the template. Saving it must leave the source document
  and save target intact. Full label saves preserve records and extensions.
- **Open label** establishes a Drive save target after validation and
  confirmation of unsaved changes. **Use template** starts an unlinked
  working copy. Asset insertion, library browsing and a temporary Data
  working copy must never redirect the original document's next save.
- Pass the Drive file ID to existing Sheets template references. Preserve
  stock, field and quantity checks. If a file is inaccessible, ask the
  operator to pick it again. A new copy has a different ID and needs its
  own mapping. Keep add-on User Properties independent.
- Keep the existing edit capability and version preflight for updates.
  Offer **Keep local edits**, **Reload** with confirmation or **Save a
  copy** on conflict. A concurrent edit between the read and write can
  still be lost. Do not claim atomic updates or live collaboration.

### Independent copies and autosaves

Use the Drive file ID and version for remote updates. Give each separately
opened Drive file a fresh browser draft ID because copies made in Drive
can contain identical JSON. A linked update preserves the file's embedded
document ID. A confirmed reload reuses the current draft ID.

For **Save a copy**, including conflict recovery, put a fresh document ID
in the uploaded JSON. Switch the working draft and its undo and redo
history to that ID only after the create succeeds in the same session.
Keep edits made during the upload and mark them unsaved. Flush the prior
draft before a pending autosave can be replaced. Cancellation, failure or
an unconfirmed upload leaves the original ID and target in place.

## Offline behavior and account isolation

Use a separate PWA IndexedDB database for rebuildable Drive data. Keep
the current browser library and autosaves intact. Hold the active file
list in memory. Key cached bytes by project, permission ID, library ID,
file ID and Drive version. Store pending create receipts separately.
Keep Google responses out of the service worker cache.

- While connected, cache validated files on use. Start with a 64 MiB
  per-account budget, evict least recently used bytes first and handle
  browser quota errors without failing insertion. Mark cached items as
  potentially stale while offline. Disable Drive writes and offer local
  storage. Reconnection never starts an upload automatically.
- On a cold offline start, expose local documents, embedded resources and
  explicit local copies only. A remembered account ID cannot authenticate
  a returning user. Reopen the Drive cache only after confirming the
  account. Explain that IndexedDB shares the browser profile's trust
  boundary. This partition prevents accidental mixing in the UI.
- On disconnect, expiry or account switch, abort requests, invalidate the
  session generation, clear selections, previews and Drive handles, and
  hide account-specific results. Preserve edits and embedded resources.
  Clear cached bytes and metadata on explicit disconnect. Keep unresolved
  operation IDs isolated for reconciliation or let the user forget them.
- Keep access tokens in memory. Never include credentials, upload URLs
  or account metadata in exported labels, preview URLs, persistent logs,
  catalogue requests, print requests or Sheets messages. A library file
  reference must never be required to render a portable label.

## Separate opt-in settings backup

**File → Drive settings backup** offers **Back up settings** and
**Restore settings**. Explain the data included before requesting
[`drive.appdata`][appdata]. Request it separately from `drive.file` using
an isolated in-memory grant. Check the returned scope and active account
before accessing a snapshot. If both features are connected, require the
same Drive user ID. Cancellation, mismatch or denial leaves library access
and local preferences unchanged.

1. Build a versioned allowlist from the current preferences. Include theme,
   grid size and visibility, rulers, snapping, validated sheet layout and
   fill order, and favorites identified by library and Drive file IDs.
   Exclude local-only favorites, printer IDs, routes, calibration, pairing,
   connection details, tokens, history, documents, records and print jobs.
2. On explicit backup, validate and serialize the version, timestamp and
   allowlisted fields within 256 KiB. Create a new file in `appDataFolder`
   using a [pre-generated ID][generate-ids] for that space. Read it back
   under the same account, compare its size and SHA-256 with the submitted
   bytes, and validate it with the restore parser. Report success only
   after verification. Reconcile a lost response by ID. Leave all older
   snapshots intact on cancellation, quota failure or uncertainty.
3. Keep ten snapshots as a retention target. After verification, refresh
   the complete snapshot list in `appDataFolder`. Show time and size and
   let the user choose older backups to remove. Explain that
   [deletion is permanent][delete] because [app data cannot be
   trashed][appdata]. Confirm the exact IDs and recheck the account and
   verified replacement before deleting. Never automatically delete a
   concurrent backup. Allow temporary excess if cleanup is declined,
   interrupted or fails. Refresh before offering cleanup again.
4. On restore, reject snapshots over 256 KiB and validate the schema,
   types and ranges before applying.
   Preview changes and offer a choice of sections. Merge only confirmed
   fields into current preferences. Keep a local rollback copy. Ignore
   inaccessible favorites with a count. If the library is disconnected,
   defer restoring favorites until the same account reconnects. Never
   reset device settings or replace the label. Unknown versions fail
   without changes.
5. Explain that clearing app data in Drive can remove snapshots. The
   visible asset library remains independently discoverable. Defer
   automatic preference sync until conflict handling and consent for
   background writes are designed.

## Implementation sequence

Paths below are relative to the repository. The table describes the
intended milestones. The PWA adapter lives in [google-drive][adapter].
`DriveSetup.svelte` and `folders.ts` handle selection and validation.
`DriveAssets.svelte` and `DriveBrowser.svelte` use the package's optional
personal asset panel. `settings.ts` handles separate settings snapshots.
Data and Sheets can still select Drive templates through their existing
file pickers.

| Milestone | Main changes | Exit condition |
| --- | --- | --- |
| 1. Drive adapter | Extend `apps/pwa/src/integrations/google-drive/{google,index}.ts` and `tests/browser/mock-drive.ts`. Add identity, multi-select, metadata listing, folder creation, typed uploads and cancellation. | Two simulated accounts can list only their authorized files. Existing Drive and Sheets tests pass. |
| 2. Library setup | Reuse the single-folder Picker for location selection. Add discovery and account state under `apps/pwa/src/integrations/google-drive/`. Wire `App.svelte` and `session.svelte.ts`. | Create the library under a chosen parent or reuse a selected folder. Cancel a change and rediscover a renamed library on a clean device. |
| 3. First usable release | Add an optional library interface to `packages/studio-editor/src/lib/components/LabelEditor.svelte` and `AssetPanel.svelte`. Implement image upload, reuse, search, validation and cache isolation. | Upload a logo on device A, place it on B, then reopen and print a locally saved label offline. |
| 4. Remaining asset types | Extend `imports.ts`, `asset-placement.ts` and `asset-library.svelte.ts` under the package's `src/lib/`. Cover fonts, links, favorites and explicit local copies. | A saved link creates an editable QR code. A font renders consistently after reopening. |
| 5. Document destinations | Integrate `LibraryPanel.svelte`, Drive saves, Data selection and `apps/pwa/src/integrations/google-sheets/templates.ts`. | Reuse a template in Design and Sheets without leaking records or changing the original label's target. |
| 6. Preference snapshots | Add a separate settings adapter and connect it to `apps/pwa/src/app/preference-persistence.svelte.ts`. Update Google consent and deployment instructions. | Restore a verified snapshot in a clean browser. A failed backup preserves earlier snapshots. Denying the extra scope leaves the library usable. |

Keep Google-specific types, grants and HTTP calls in the PWA. Give the
reusable component an optional typed interface for listing, reading,
uploading and selecting items with cancellation. Retain the current
`ExternalResourceProvider` for catalogue search and delivery. A host that
omits the new interface must see the same UI and make no Google requests.
Separate validation and placement from the existing automatic
`saveResource` calls so Drive inserts do not silently become local assets.

### Failure handling

| Condition | Expected response |
| --- | --- |
| Popup blocked, canceled selection or denied scope | Preserve local work and the previous destination. Offer an explicit retry. |
| Expired token or HTTP 401 | Clear the affected grant and ask to reconnect. Never replay a write. |
| Read-only destination, missing file or HTTP 403/404 | Check the Drive error reason. Offer another folder or Picker authorization for access failures. |
| Rate limit, 429 or transient server error | Retry reads with bounded backoff and jitter. Reconcile uncertain writes before retry. |
| Drive quota exhausted | Explain where storage is full and offer a local save. Keep completed items in a batch. |
| Corrupt, changed or oversized content | Reject that item, preserve canvas and undo history, and allow another selection. |
| Late response after disconnect or document switch | Ignore the result in the new session. Check any uncertain create in its original account. |

## Verification and release

The [Drive unit tests][unit] and [browser suite][browser] cover the
one-off file actions. The library tests model authorization independently
from folder membership, share a mock file store across two browser
contexts and simulate an account change. Use this checklist for pilot
sign-off, including checks that need a real Drive account or device.

- [ ] With Drive disabled or before a user action, assert zero Google
      requests, working offline startup and unchanged browser/catalogue UI.
- [ ] Test an empty Drive and all location choices with same-named folders.
      Verify parent IDs and markers on asset, label and template saves.
- [ ] Cancel Picker or confirmation without writes. Change folders before
      upload and verify that existing files and save targets stay intact.
- [ ] Test interrupted setup, duplicate markers, rename, move, trash,
      sharing changes and lost access. Never fall back to the top level.
- [ ] Put an unauthorized photo next to an authorized logo. Only the logo
      appears until the operator explicitly picks the photo. Verify no
      extra copy is created for a file already in the destination.
- [ ] Exercise pagination with empty intermediate pages, stale requests,
      partial listings, a 1,000-item fixture and bounded preview concurrency.
- [ ] Check hashes, duplicate names, interrupted multipart and resumable
      uploads, lost create responses, rejected Picker IDs and quota errors.
- [ ] Test boundary sizes, invalid image and font signatures, malicious
      SVG, disallowed URLs, corrupted labels and an unsupported snapshot.
- [ ] Verify image placement, font embedding, a decoded QR value, undo,
      and offline PNG/PDF or printer output after deleting the source.
- [ ] Verify v3 import, v4 output, empty template records, intact formulas,
      unchanged save targets and stale Sheets mappings.
- [ ] Switch accounts during a download, upload and restore. Check every
      browser store, Cache API, exported document and outgoing request for
      credentials and cross-account leaks. Check explicit local copies
      separately from the Drive cache.
- [ ] Round-trip settings with consent granted, denied and partially
      granted. Preserve printer configuration and test rollback.
- [ ] Test French and English, touch, keyboard and both themes. Recheck
      Drive-free builds and the standalone package without the new props.

Keep these regression checks in the release suite.

| Scenario | Required result |
| --- | --- |
| Switch from a private search to the catalogue and back | Search and category requests use only the catalogue's previous filters. Private filters remain local. |
| Import artwork containing a code and a logo, then a standalone QR with `?a=1&b=2` | Preserve all artwork. The editable local QR recovers the exact URL, including literal XML entities in the original value. |
| Delete a logo and save a template from a label with records and a vendor cache | Inspect the serialized JSON for row values, unused font and logo bytes and stale metadata. All are absent. Referenced artwork, fonts and formulas still work. A full label still contains its records and extensions. |
| Open two identical Drive files and save a copy while editing | Recover both drafts after a rapid switch. Undo and redo retain the copy ID. Failed, canceled and late creates leave the active target unchanged. |
| Back up with ten existing snapshots | Simulate quota failure, corrupt readback, lost responses and concurrent creates. Preserve prior backups until verification and explicit cleanup. A cleanup failure or cancellation leaves the verified replacement usable. |

Run the [storage tests][storage-tests], [folder and asset tests][asset-tests]
and [backup tests][backup-tests] on the local server with
`PLAYWRIGHT_BASE_URL` unset.

```sh
profile="path:$HOME/projects-caddy/nix-dev-shells/web"
nix develop --no-write-lock-file "$profile" -c npm run build
nix develop --no-write-lock-file "$profile" -c npm run check
nix develop --no-write-lock-file "$profile" -c npm test
nix develop --no-write-lock-file "$profile" -c bash -ec '
  unset PLAYWRIGHT_BASE_URL
  export CHROMIUM_PATH="$PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH"
  npm run test:browser -- google-drive.spec.ts google-drive-library.spec.ts \
    google-settings.spec.ts google-data.spec.ts google-sheets.spec.ts \
    external-resources.spec.ts asset-query-races.spec.ts
  npm run test:pwa-release
'
```

### Pilot and rollback

Use disposable files and a test Google project before production. Run
the two-device example with a parent folder selected several levels
inside My Drive. Rename it and verify that the same library opens on
the second device with the same account. Then switch accounts.
Verify the granted scopes, actual child visibility after folder
selection, marker discovery after clearing site data, upload recovery on
mobile and offline output. Check that sharing a file in Drive changes
access only as intended. Record outcomes without real file IDs, tokens
or customer artwork.

Release the image library first and settings backup separately. Document
the setup, file selection limitation, local-copy behavior and recovery
steps in the [user guide][guide] and [deployment guide][setup]. Verify
the Google consent configuration per environment before enabling backup.
For rollback, redeploy the previous editor build. Keep Drive files,
folder markers and snapshots untouched. Existing label files must remain
usable through File → Open and the one-off Drive picker.

[setup]: ../DEPLOYMENT.md#optional-google-drive-access
[adapter]: ../apps/pwa/src/integrations/google-drive/index.ts
[storage-tests]: ../packages/studio-editor/tests/drive-library.test.ts
[asset-tests]: ../tests/browser/google-drive-library.spec.ts
[backup-tests]: ../tests/browser/google-settings.spec.ts
[guide]: user-guide.md
[unit]: ../packages/studio-editor/tests/google-drive.test.ts
[browser]: ../tests/browser/google-drive.spec.ts
[gis]: https://developers.google.com/identity/oauth2/web/guides/use-token-model
[scopes]: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
[picker]: https://developers.google.com/workspace/drive/picker/reference/picker.feature
[folder-picker]: https://developers.google.com/workspace/drive/picker/reference/picker.docsview.setselectfolderenabled
[folder-test]: https://nango.dev/blog/fix-google-drive-api-404-file-not-found
[about]: https://developers.google.com/workspace/drive/api/reference/rest/v3/about/get
[user]: https://developers.google.com/workspace/drive/api/reference/rest/v3/User
[props]: https://developers.google.com/workspace/drive/api/guides/properties
[list]: https://developers.google.com/workspace/drive/api/reference/rest/v3/files/list
[search]: https://developers.google.com/workspace/drive/api/guides/search-files
[files]: https://developers.google.com/workspace/drive/api/reference/rest/v3/files
[sharing]: https://developers.google.com/workspace/drive/api/guides/manage-sharing
[ids]: https://developers.google.com/workspace/drive/api/guides/create-file
[generate-ids]: https://developers.google.com/workspace/drive/api/reference/rest/v3/files/generateIds
[delete]: https://developers.google.com/workspace/drive/api/reference/rest/v3/files/delete
[folders]: https://developers.google.com/workspace/drive/api/guides/folder
[uploads]: https://developers.google.com/workspace/drive/api/guides/manage-uploads
[appdata]: https://developers.google.com/workspace/drive/api/guides/appdata
