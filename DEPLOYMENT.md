<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# Install and deploy

Run `npm ci`, `npm run check`, `npm test`, `npm run check:licenses`, then
`npm run build`. Deploy all of `apps/pwa/dist` at one HTTPS origin with an HTML
navigation fallback and short caching for `sw.js`. HTTPS or localhost is
required for device APIs, service workers, and Local Network Access.

Include the `@makersbrain/printer-sdk` WASM package. The local route expects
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

Autosave stays in the browser. Closing the tab, disconnecting or an expired
grant clears the link. Reconnect and save a copy to preserve local edits.
If creation is uncertain, check the selected folder before trying again.
Drive updates compare the opened version to the latest editable version.
An edit between this check and the write can still be lost. Avoid concurrent
editing. On a conflict, save a copy or explicitly confirm reloading.
Use only a disposable file for an approved live check.

[drive-file]: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
[tabs]: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/get
[values]: https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values/get
