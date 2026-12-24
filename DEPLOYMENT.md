<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Install and deploy

Run `npm ci`, `npm run check`, `npm test`, `npm run check:licenses`, then
`npm run build`. Deploy all of `apps/pwa/dist` at one HTTPS origin with an HTML
navigation fallback and short caching for `sw.js`. HTTPS or localhost is
required for device APIs, service workers, and Local Network Access.

Include both WASM packages: `@makersbrain/studio-sdk`, built with
`npm run build`, and `@makersbrain/printer-sdk`, built without its Studio code
with `npm run build:printers`. The local route expects
`mb-printer api` at `127.0.0.1:9847` with the deployed origin allowlisted.
Public deployments may contain only publication-policy output; private
collections stay in browser IndexedDB.

For the Access-protected development Docker deployment, serve the asset API at
same-origin `/v1/` with `Cache-Control: no-store`, keep the service worker away
from `/v1/` and all cross-origin requests, and preserve the printer service's
loopback bind. Give the editor container `ASSET_CATALOG_API_KEY` as well: its
nginx injects that bearer token into `/v1/` requests that carry Cloudflare's
`Cf-Access-Authenticated-User-Email` header and no token of their own, so an
Access-authenticated user needs no session token in the editor. Requests without
the Access header, or an image started without the key, still reach the
catalogue unauthenticated and receive its 401. Cloudflare Access protects
network delivery but does not erase an already installed offline shell or
browser-local documents.

## Public Sheets editor

The `public-editor` Docker target serves the static editor on port 8080.
It has no dependency on the development tunnel, Google Drive client or asset
catalogue. Requests under `/v1/` return 404. The authenticated Compose stack
continues to use the default `runtime` target.

1. Follow the [add-on origin checks](integrations/google-sheets/addon/README.md#approve-the-add-on-separately-in-the-editor)
   for the production script. Verify the sidebar and dialog separately. Put
   the exact origins on one comma-separated line in the private file
   `~/.config/makersbrain/studio-addon/studio.makersbrain.app.origins`.
2. Check out the reviewed commits of the editor, printer SDK, Studio SDK and
   UI in sibling directories. From the editor checkout run the build below.
   The build uses committed sources, including the Docker and nginx recipes.
   Record the four revisions and the resulting image ID for rollback.

   ```sh
   nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" \
     -c bash scripts/build-public-editor.sh
   ```

3. Configure an exact HTTPS route for `studio.makersbrain.app` to port
   8080 on the private container network, ahead of any tenant wildcard.
   Preserve the opener relationship between Sheets and the editor. Keep the
   previous image available until the new release passes the following checks.
4. Verify the footer build tag, a 200 response for `/sw.js`, WebAssembly
   responses with `application/wasm`, and 404 for `/v1/health`. In a
   synthetic workbook test the template picker, confirmation dialog and PDF
   export. Repeat with a second account before distributing the listing.

### Independent GitHub release

The manual **Release public Studio** workflow on `main` is separate
from GitHub Pages, npm and the Apps Script deployment. Restrict its staging
and production environments to `main` and require production reviewers.
Set the staging build variable `SHEETS_ADDON_ORIGINS` to the verified
production frame list above. The same image runs in both environments.
Keep development frame origins out of this list. Keep the signed image independent of the Google project. For Studio, the
operator supplies `MB_DRIVE_ORIGIN`, `MB_DRIVE_CLIENT_ID`,
`MB_DRIVE_PICKER_KEY` and `MB_DRIVE_PROJECT_NUMBER` at container startup.
Use each environment's reviewed public values and a Picker-only browser key.
The entrypoint validates the complete set and inserts it into the HTML on
tmpfs. The browser requires an exact origin match. Leave all four unset for
a release without Drive. Never pass an OAuth secret or operator credentials.

1. Select `build-staging`. The workflow checks the printer SDK, Studio SDK and
   UI pins against their repositories' `main`, smoke-tests the image and signs
   its GHCR digest.
2. From the infrastructure repository, run
   `bash scripts/deploy-service.sh staging studio sha256:…` using the digest
   from the workflow summary. Verify the staging editor at
   `https://studio.staging.makersbrain.net`. The production Sheets script
   continues to open its approved production URL.
3. Select `promote-production` with that digest. The workflow checks the
   staging signature, live release digest, editor, service worker and API
   isolation before signing the same digest for production. The operator
   activates it with `bash scripts/deploy-service.sh production studio sha256:…`.
   Repeat the workbook checks above. To roll back, activate an earlier
   production-approved digest.

The public image starts with no default asset connection. To opt in, add
`https://assets.makersbrain.app` in the editor's external resources and
supply the catalog bearer token for the session. Use
`https://assets.staging.makersbrain.net` for staging. The editor can run
without either catalog.

## Open with MakersBrain Studio in Drive

Before inviting external users, follow the
[Google OAuth verification plan](docs/studio-google-oauth-verification.md)
to check the public pages, project-wide consent and review status.

1. Enable [Google Drive access](#optional-google-drive-access) for this editor build.
   In the same Google Cloud project, configure the
   [Drive UI integration](https://developers.google.com/workspace/drive/api/guides/enable-sdk).
   Set the app name to **MakersBrain Studio** and use the deployed HTTPS origin
   followed by `/drive-open` as the **Open URL**, for example
   `https://studio.makersbrain.app/drive-open`. Keep the automatic consent,
   Google Workspace import and file creation options off.
2. Register `mbs.json` as the Studio file extension, without a leading dot.
   Files contain ordinary `application/json`. Test with a real
   `atelier-products.mbs.json` file. If Drive only matches the final
   extension, register `json` as a secondary extension. This can offer
   Studio for unrelated JSON files. The editor checks the full suffix and
   validates the document before replacing the current draft.

   Studio will have a second file type, the zip package `.mbs` with the
   media type `application/vnd.makersbrain.studio+zip`
   ([plan 5.1](docs/universal-editor-plan.md#51-native-file-a-zip-package)).
   Today's editor cannot open it, so do not register it yet. With the
   release of epic E3, which opens packages, the project owner (the Google
   project administrator of the OAuth plan) changes the Drive UI
   integration of each project when that project's environment gets the E3
   build: development, then staging, then production. Registering it earlier
   would offer Studio for files the deployed editor refuses.
   - Default (primary) MIME types: `application/vnd.makersbrain.studio+zip`,
     the first MIME type Studio registers.
   - Default (primary) file extensions: `mbs` and `mbs.json`.
   - Secondary file extensions: `json` only if still needed, as above.
   - Do not register `application/zip`, `application/octet-stream` or
     `zip`, which would offer Studio for every zip or binary file. A `.mbs`
     that a user uploads may arrive with one of those types; the `mbs`
     extension matches it, and the editor checks the package's own
     `mimetype` entry.
   - Keep the Open URL, the application icons and the other options as
     they are. Google's page says "Document icons are deprecated", so only
     application icons exist and there is no icon per file type to add. The
     grid shows the thumbnail that each save attaches
     ([thumbnails plan](docs/studio-drive-thumbnails-plan.md#studio-packages-mbs)).
   - Record the same values in mb-infra's
     `environments/studio-google-drive.json`. Then repeat step 5 with a
     disposable `.mbs` file and an unrelated zip renamed to `.mbs`, and keep
     the results as section 3 of the
     [OAuth plan](docs/studio-google-oauth-verification.md) says. No scope
     changes.
3. Configure the `https://www.googleapis.com/auth/drive.install` scope on
   the consent screen. The **File → Add Studio to Google Drive** command
   requests this grant separately and discards the token. Regular file
   opens use `drive.file`. Settings backup uses its own grant.
4. Serve the app shell at `/drive-open` with the original query intact.
   Exclude the launch URL from caches, analytics and request logs at the
   edge and any sign-in proxy. Both included nginx configurations skip
   access logging and send `Cache-Control: no-store` on this route.
   The app removes the query from browser history and keeps any
   [resource key](https://developers.google.com/workspace/drive/api/guides/resource-keys)
   in memory for requests to that file.
5. Test installation with an authorized account. Refresh Drive, right-click
   a disposable Studio file and select **Open with → MakersBrain Studio**.
   Confirm the account and file. Check that the editor opens without Picker.
   Save explicitly, reopen, then repeat with read-only access. Verify that
   cancellation leaves the local draft intact. Test each deployed origin
   with its own configured Drive app.

## Optional Google Drive access

Leave all three browser values empty to disable Drive. To enable it, supply
`VITE_GOOGLE_CLIENT_ID`, `VITE_GOOGLE_PICKER_API_KEY` and
`VITE_GOOGLE_CLOUD_PROJECT_NUMBER` together to Vite or as Docker build
arguments, then rebuild. Use a web client registered for this exact editor
origin, a website and API restricted Picker key, and the same project's
decimal number. These values are public. Keep deployment credentials and
OAuth client secrets outside the build. Sheets frame approvals remain separate.

Enable Google Picker and the Drive API in that project. For **Data → Open
Google Sheets**, enable the Sheets API too. The [per-file grant][drive-file]
also covers reading [worksheet names][tabs] and [formatted values][values].
If your reverse proxy sets a Content Security Policy, allow connections to
`https://sheets.googleapis.com` alongside `https://www.googleapis.com`.

**Load from Google Drive** and **Open Google Sheets** prompt for sign-in on
first use. Both read selected sources without writing to them. A native
spreadsheet opens the tab and range picker. This path works independently
of the Sheets add-on. Check it with a test spreadsheet containing a formatted
identifier such as `0018`, a hidden row and a second tab. Choose a range and
confirm that the grid includes the hidden row, retains the identifier and
uses the original row numbers.

In **File**, choose **Connecter Google Drive** to load Google Identity Services
and grant `drive.file` in this tab. Choose files and folders through Picker.
**Enregistrer dans Drive** updates the linked file or asks for a folder on
first save. **Enregistrer une copie Drive** switches to the new copy.
**Créer un modèle Drive sans données** exports a separate layout with empty
records and leaves the current document linked to its original file.
Use **Importer un logo Drive** for PNG and SVG artwork.

**Assets → My Drive** uses the same per-file permission. Test the
[three folder layouts](docs/user-guide.md#choosing-a-folder-in-my-drive)
with writable folders owned by a test account. Verify a nested parent,
file selection through Picker and rediscovery on a second device using
the same Cloud project. An active library offers Labels and Templates as
destinations. Existing files in a selected folder may need individual
authorization through **Add from Drive**.

For optional settings backup, configure
`https://www.googleapis.com/auth/drive.appdata` on the Google consent
screen. The settings dialog requests this [app data permission][drive-appdata]
separately. Verify accepting and declining it independently of file access.
No server credentials or additional Vite keys are needed. See the
[pilot checklist](docs/google-drive-asset-library-plan.md#pilot-and-rollback)
before deploying to users.

Autosave stays in the browser. Closing the tab, disconnecting or an expired
grant clears the link. Reconnect and save a copy to preserve local edits.
If creation is uncertain, check the selected folder before trying again.
Drive updates compare the opened version to the latest editable version.
An edit between this check and the write can still be lost. Avoid concurrent
editing. On a conflict, save a copy or explicitly confirm reloading.
Use only a disposable file for an approved live check.

[drive-file]: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
[drive-appdata]: https://developers.google.com/workspace/drive/api/guides/appdata
[tabs]: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get
[values]: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get
