<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Google OAuth verification for MakersBrain Studio

**20 December 2026 · Planning only.** No verification request was submitted.

The goal is for someone opening a Studio file from Google Drive to recognize
MakersBrain, understand what they are granting and find a working way to
remove their data. Use the existing `makersbrain-production` project. Treat
the public editor release, OAuth audience, verified branding, data access
and the Sheets Marketplace listing as separate decisions.

**Start with the public site** and the disclosures beside Studio's
Google controls. The editor already offers Drive access. The current policy
describes basic Google sign-in and promises an update before additional data
is used. Prioritize this gap before inviting more users or submitting to Google.

## What we verified

| Area | Finding | What remains |
| --- | --- | --- |
| Public site | The [homepage][home], [privacy policy][privacy] and [terms][terms] returned 200 signed out. The homepage links to both legal pages. The `/studio/` path currently serves the general homepage. | Add a visible Studio section to the homepage. Explain the optional Google features in the policy. |
| Production | [Studio][editor] serves the signed release from [PR 30][release]. Its page title still says “MakersBrain Label Editor”. | Align the product name across the site, editor, Drive integration and consent screen. |
| Google projects | Drive and Picker APIs were enabled in staging and production. The Sheets API was absent in both. | Decide whether to enable direct spreadsheet import or hide that entry point. The add-on handoff is a separate path. |
| Browser evidence | The real Google sign-in form opened. Simulated file access and Sheets rows produced three 30 × 20 mm PDF pages. | Complete a real installed-user test with a disposable file and account. |
| Google review | The current published branding, audience, complete project scope list, verification status and domain ownership remain unconfirmed. | Inspect the Console and Search Console before editing anything. The CLI check depended on an inactive Cloud Run API. Verify in Search Console directly. |

## 1. Inventory the production project

**Owner — Google project administrator.** Record the current values privately
so the team can compare the draft with what users see today.

- [ ] In Google Auth Platform, check [Branding][branding], [Audience][audience],
      [Clients][clients], [Data Access][access] and [Verification Center][center].
      Record any existing approval, active request, outstanding feedback,
      support address and developer contacts. Resume an existing review if one
      is open. Keep development and staging separate.
- [ ] Compare every production client with the inventory in
      `mb-infra/docs/google-oauth-clients.md`. The project also supports
      MakersBrain sign-in. Preserve that client's callbacks, credentials and
      identity scopes. Check which Cloud project the standalone Sheets
      add-on actually uses before deciding which scopes belong here.
- [ ] Confirm ownership of `makersbrain.app` in [Search Console][search]
      using a verified domain owner who is also a project Owner or Editor.
      If needed, use the DNS verification record issued for that property.
      Inventory all domains used by production app links, web origins and
      callbacks. Resolve unexpected domains before submission.
- [ ] Check the Studio browser origin `https://studio.makersbrain.app`,
      the Drive Open URL `https://studio.makersbrain.app/drive-open` and
      the `mbs.json` primary and `json` secondary extensions against
      `mb-infra/environments/studio-google-drive.json`. From the E3 release
      on, check the `mbs` extension and the package media type there too
      ([Studio packages](#studio-packages-mbs)). Check the Picker
      key restrictions and the Drive UI branding. Keep operator credentials
      and private review files out of the submission.

### Scope register

Compare the Console grants with the [browser implementation][scopes],
[authorization flow][auth] and [add-on manifest][manifest]. Google lists
the following three [Drive scopes][drive] as **non-sensitive**. Start with
brand verification for the public app. Let the full project inventory and
Verification Center determine whether additional review is needed.

| Permission | User action and justification | Evidence |
| --- | --- | --- |
| `drive.file` | Open, create or update a file the user chooses or creates with Studio. Read chosen artwork, fonts or spreadsheet rows. | Picker, a selected file, explicit save and a read-only case. |
| `drive.install` | Add Studio to Drive's **Open with** menu when the user requests installation. | Separate installation prompt and launch through Drive. |
| `drive.appdata` | Save and restore selected preferences and favorites in Studio's private Drive app-data folder. | Separate backup consent, preview, restore and delete. |

The full scope prefix is `https://www.googleapis.com/auth/`. The infrastructure
registration file currently lists the file and installation scopes. Include
the optional backup grant in the review and reconcile that inventory with
the code. Avoid adding full Drive access or broad spreadsheet access.

The backend uses `openid`, `email` and `profile`. The Sheets add-on manifest
requests `spreadsheets.currentonly` and `script.container.ui`. Account for
those permissions if the add-on shares the production project. The release
operator's Apps Script grant belongs to deployment tooling. Keep [Marketplace
review][marketplace] separate from this browser release.

### Studio packages (`.mbs`)

**Answered 21 December 2026 (story E1-20).** Epic E3 adds a second Studio
file type: the zip package `.mbs`, with the media type
`application/vnd.makersbrain.studio+zip`
([plan 5.1](universal-editor-plan.md#51-native-file-a-zip-package)). The flat
`.mbs.json` stays. Opening a package through **Open with** needs no scope
beyond `drive.file` and `drive.install`, so the scope register above and
the Data Access list do not change:

- The media types and extensions are settings of the
  [Drive UI integration][ui], not OAuth scopes. Adding one changes which
  files Drive offers Studio for, not what Studio may access.
- `drive.install` stays the grant that adds Studio to **Open with**. It
  names no file type, so the same grant covers the new one.
- Drive sends the Open URL the id of the chosen file whatever its type,
  and Studio reads it with the per-file `drive.file` grant, as it does for
  `.mbs.json` today ([`launch.ts`][launch], step 3 of the
  [deployment guide][deploy]). Reading only the zip's directory and the
  entries it needs with HTTP range requests is the same download of the
  same file.
- Saving the package and attaching its grid thumbnail as
  `contentHints.thumbnail` are writes to a file Studio created or opened,
  also under `drive.file`, as the [thumbnails plan][thumbnails] already
  assumes for flat files.
- Do not add `drive.readonly`, full Drive access or `drive.metadata`
  to find or read packages. The Drive library keeps listing only files
  Studio created or the user chose.

This was checked against Google's documentation on 2026-12-21. The
[scope list][drive] describes `drive.install` as "Allow apps to appear as an
option in the 'Open with' or the 'New' menu" and `drive.file` as "Create new
Drive files, or modify existing files, that you open with an app or that the
user shares with an app while using the Google Picker API". Neither those
descriptions nor the [UI integration guide][ui] tie a scope to a file type
or extension. The one open check is the installed-user test of section 3
once E3 ships: open a disposable `.mbs` with only `drive.file` and
`drive.install` granted, and check that Verification Center asks for
nothing new. The console change itself is a manual step
for the project owner with E3's release, listed in the
[deployment guide][deploy]; nothing is changed in the console before then.

**Exit check** — Every configured permission has an owner, a user action and
a reason. No existing product loses a grant or callback.

## 2. Prepare the public pages and Studio UI

**Owners — site and Studio maintainers, with the business owner reviewing
the disclosures.** Use the existing `mb-site` pages. Keep the root as the
proposed OAuth homepage because it can cover both sign-in and Studio.

| Public URL | Implementation in mb-site | Acceptance criteria |
| --- | --- | --- |
| [makersbrain.app/][home] | `src/routes/+page.svelte` | Name MakersBrain Studio prominently. Describe label design, local use, optional Drive and Sheets workflows. Include an “Open Studio” link, support, privacy and terms. |
| [makersbrain.app/privacy/][privacy] | `src/routes/privacy/+page.svelte` | Distinguish basic sign-in from optional Studio grants. Describe access, purpose, storage, sharing, protection, retention, deletion and revocation for each data type. |
| [makersbrain.app/terms/][terms] | `src/routes/terms/+page.svelte` | Check that the existing terms cover the standalone editor, user files, artwork and fonts, optional Google services and printing. Keep the policy and support links visible. |
| [studio.makersbrain.app][editor] | Studio `apps/pwa/index.html`, manifest and Google connection controls | Use the agreed product name and expose privacy, support and a short explanation before each grant. Provide English and French UI text. |

- [ ] Confirm the operator's legal identity, monitored support mailbox,
      deletion process and actual retention periods. The site source
      names `hello@makersbrain.app`. Confirm that it works and select a
      supported Google contact in the Console. Follow the site repository's
      existing business and legal review checklist before publishing.
- [ ] Trace selected Drive files, spreadsheet values, embedded artwork,
      file IDs, browser drafts, offline caches, settings snapshots, PDF
      exports and optional print destinations. Cover who receives each,
      when it leaves the device and what persists. Check edge logging for
      launch URLs. Avoid promises about storage or deletion until tested.
- [ ] Explain how to disconnect, revoke the grant in Google Account, clear
      local data, remove saved Drive files and delete settings backups.
      Disconnecting leaves local copies and existing documents intact.
      Use the [user guide][guide] and [Google user data policy][policy].
- [ ] Prepare English and French copy with equivalent disclosures. Check
      that a language switch preserves the links. Keep canonical links stable.
- [ ] Extend `mb-site/scripts/check-build.mjs` to check the Studio heading,
      launch link and both legal links in rendered HTML. Run the site's
      `npm test` through its Nix development shell. Check the deployed
      pages signed out on desktop and mobile, including with JS disabled.
      Verify the text and canonical URL on each page. The fallback route
      can return 200 even when the requested page is missing.

**Exit check** — The owner has reviewed the copy and a signed-out visitor
can follow the app, privacy, terms and support links from the public site.

## 3. Test the production consent flow

**Owner — release operator.** Test staging first, then production with an
authorized test account. Use synthetic content and disposable files only.

- [ ] Decide whether to ship **Data → Open Google Sheets**. For this
      feature, enable the Sheets API in the appropriate projects, then
      read a selected sheet with `drive.file` and verify a formatted
      identifier such as `0018`. Otherwise hide or disable the control and
      omit this claim from the public pages. Test the add-on separately.
- [ ] Open the editor without signing in. Check that local editing still
      works when a user declines each optional permission.
- [ ] Choose **File → Add Studio to Google Drive**. Refresh Drive, use
      **Open with → MakersBrain Studio** on a disposable [Atelier template][label]
      and confirm that the file opens after confirmation and the launch
      query disappears. Test cancellation, explicit save, reopen, read-only
      access and rejection of an unrelated JSON file. From the E3 release
      on, repeat with a disposable `.mbs` package, and check that an
      unrelated zip renamed to `.mbs` is refused.
- [ ] Choose one file through Picker. Verify that only intended files are
      handled. Exercise separate settings backup, restore and deletion.
      Disconnect and revoke access, then verify reconnect and local drafts.
- [ ] Verify ordinary MakersBrain sign-in still works. If it shares the
      OAuth project, repeat this smoke test after publishing the brand.

**Exit check** — Store dated results, the tested revision, redacted
screenshots and any short demonstration privately. Exclude real customer
data, file identifiers, grants and account details. Record failures before
deciding whether the affected feature is ready to advertise.

## 4. Submit, publish and follow up

**Owner — production project owner or authorized editor.**

1. Review the proposed project-wide name, logo, support email, developer
   contacts, authorized domains and the three public links. Prefer
   **MakersBrain** for a shared consent screen and **MakersBrain Studio**
   for the editor and Drive entry. Explain their relationship on the
   homepage. Confirm the final name with the owner before changing it.
2. Review the current audience and publishing status. Keep test users and
   clients intact. Releasing to external users is a separate decision
   from publishing a verified brand. Check the [OAuth app states][states].
3. With the production draft approved, follow [Google's brand verification
   steps][brand]. Choose **Verify Branding**, resolve any findings, and
   choose **Publish branding** once the draft is ready. Save dated evidence
   of both actions. A saved draft alone leaves the public brand unchanged.
4. Check [Verification Center][center]. If it requests data-access review,
   provide the exact scope justifications, reviewer steps, a redacted
   demonstration and any other evidence requested. Submit that review and
   record the case ID if Google provides one. If none is required, record
   that outcome. Keep the existing review active while addressing feedback.
5. Monitor the support and developer inboxes. After approval, repeat the
   production tests with a fresh account eligible for the selected audience.
   Confirm that the published name, links, scopes and behavior agree.
   If a change breaks access, pause expansion, preserve existing users'
   files and revert the affected release or disclosure as appropriate.
   Recheck Google review requirements before changing published branding.

**Done** — Record the production project, published brand, audience,
review status, public URLs, release revision, test date and follow-up
owner. Track the Marketplace listing independently. A successful image
deployment or login prompt alone does not establish verification.

[home]: https://makersbrain.app/
[privacy]: https://makersbrain.app/privacy/
[terms]: https://makersbrain.app/terms/
[editor]: https://studio.makersbrain.app/
[release]: https://github.com/MakersBrain/mb-label-editor/pull/30
[branding]: https://console.cloud.google.com/auth/branding?project=makersbrain-production
[audience]: https://console.cloud.google.com/auth/audience?project=makersbrain-production
[access]: https://console.cloud.google.com/auth/scopes?project=makersbrain-production
[clients]: https://console.cloud.google.com/auth/clients?project=makersbrain-production
[center]: https://console.cloud.google.com/auth/verification?project=makersbrain-production
[search]: https://search.google.com/search-console
[scopes]: ../apps/pwa/src/integrations/google-drive/google.ts
[auth]: ../apps/pwa/src/integrations/google-drive/index.ts
[manifest]: ../integrations/google-sheets/appsscript.json
[guide]: user-guide.md
[label]: ../integrations/google-sheets/atelier-products.mbs.json
[drive]: https://developers.google.com/workspace/drive/api/guides/api-specific-auth
[ui]: https://developers.google.com/workspace/drive/api/guides/enable-sdk
[launch]: ../apps/pwa/src/integrations/google-drive/launch.ts
[deploy]: ../DEPLOYMENT.md#open-with-makersbrain-studio-in-drive
[thumbnails]: studio-drive-thumbnails-plan.md#studio-packages-mbs
[policy]: https://developers.google.com/terms/api-services-user-data-policy
[brand]: https://developers.google.com/identity/protocols/oauth2/production-readiness/brand-verification
[states]: https://developers.google.com/identity/protocols/oauth2/production-readiness/overview
[marketplace]: https://developers.google.com/workspace/marketplace/configure-oauth-consent-screen
