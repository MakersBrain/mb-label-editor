<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Inventory labels from Google Sheets

For an account-wide menu, use the
[MakersBrain Studio add-on](addon/README.md). Its release tooling
and column mapping are independent of these workbook installations.

The standalone preview pilot opens a frozen copy of selected inventory fields in Studio.
It renders the labels and checks each job against the M110 model offline.
It has no Connect or Print action. Keep the production workbook on its existing
workflow until the checks below pass in a private copy.

The Gestion installer also offers **MakersBrain → Étiquettes** for its
`INVENTAIRE` sheet. The two print preparation actions send a frozen selection
or the rows with requested quantities to the same approved editor. The
operator reviews the quantities, connects a printer, and explicitly confirms
the total. The original preview action remains isolated. See the
[printing guide](../../docs/user-guide.md#gestion-inventory-labels).

For a managed workspace use the approved inventory installer on the mapped
`Inventory` workbook. It reads `Code.gs`, `Dialog.html` and `appsscript.json`
from this directory. Skip the standalone provisioning steps below, which
create a separate spreadsheet. Verify the dialog origin for each account.
The [Drive browser settings](../../DEPLOYMENT.md#optional-google-drive-access)
are independent of the approved Sheets origins.

## Deploy a private pilot automatically

The local `sheets:pilot` command creates one private spreadsheet with nine
synthetic rows and [binds a script project](https://developers.google.com/apps-script/api/reference/rest/v1/projects/create)
to it. It uploads only `Code.gs`, `Dialog.html` and `appsscript.json` and verifies
the result by reading it back. The editor origin is set in the uploaded copy
of the script. No Script Properties or web app deployment is needed for this path.

### One-time Google setup

1. Use a dedicated test account and a Google Cloud project with the
   [Sheets API](https://console.cloud.google.com/apis/library/sheets.googleapis.com),
   [Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com)
   and [Apps Script API](https://console.cloud.google.com/apis/library/script.googleapis.com)
   enabled. Enable [Apps Script API access](https://script.google.com/home/usersettings)
   for that account as well.
2. Configure the OAuth consent screen and add the pilot account as a test user
   if applicable. Create a [Desktop app OAuth client](https://console.cloud.google.com/apis/credentials)
   and download its JSON file outside the repository. Keep the file private.
3. Use the MakersBrain shell from the repository root. Replace the client path
   and example editor origin below with your own. The first command is an
   offline dry run, so you can also try it before configuring Google.

```sh
nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c npm run sheets:pilot -- --origin https://labels.example.org
nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c npm run sheets:pilot -- --login /path/to/desktop-client.json
nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c npm run sheets:pilot -- --origin https://labels.example.org --apply
```

The deployment command uses [gcloud user credentials](https://docs.cloud.google.com/sdk/gcloud/reference/auth/application-default/login)
in a dedicated `~/.config/makersbrain/studio-pilot/gcloud` directory.
The deployment scopes are `drive.file` for the
[spreadsheet](https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/create)
and `script.projects` for script management. The latter can modify other
scripts accessible to the signed-in user. Review the [Google account access setting](https://developers.google.com/apps-script/api/how-tos/enable)
before granting it. Neither credential is sent to the editor. The bound script
has its own narrower consent screen.

Open the printed workbook link, reload Sheets, and choose **MakersBrain >
Aperçu de la feuille entière**. Complete [the browser checks](#verify-the-dialog-and-configure-the-editor)
before opening the preview. The seeded inventory totals 20 labels from stock
or 15 from the alternate quantity column.

### Check and update

```sh
nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c npm run sheets:pilot -- --check
nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c npm run sheets:pilot -- --apply
```

`--check` compares the deployed project with the local files without writing.
`--apply` skips unchanged code. It never reseeds the inventory. Keep the pilot
private and avoid concurrent edits while deploying. Google’s
[update operation](https://developers.google.com/apps-script/api/reference/rest/v1/projects/updateContent)
replaces the full project. The command checks workbook ownership and sharing,
the script’s parent and the last verified content before updating. A change
made between that check and the write could still be lost.

The local `~/.config/makersbrain/studio-pilot/pilot.json` contains the
pinned editor origin, Google IDs and last verified hash. Keep it with the
pilot. If a creation response is lost, the command stops before repeating it.
Inspect Drive and **Extensions > Apps Script**. Record any confirmed new ID in
`sheetId` or `scriptId` and remove the `pending` field only after establishing
the result. If a process was killed, remove the empty `deploy.lock` directory
only after confirming no deployment is active. Run `--apply` again to reconcile.

## Install manually in an existing test workbook

The browser path uses the bound Apps Script editor directly. It needs no
desktop OAuth client. Keep using **Extensions > Apps Script** to maintain
this workbook. Running `sheets:pilot --apply` without a saved API deployment
creates a separate pilot.

1. Use a test workbook with synthetic data. Review its sharing settings first.
   [Workbook editors can modify the bound script](https://developers.google.com/apps-script/guides/bound),
   including the dialog and its destination. Only install it if you trust every
   editor to maintain the integration. Compare the script, manifest and destination
   with the approved version again after any access or script change. Use CSV
   import if you cannot establish that trust.
2. In **Extensions > Apps Script**, replace the contents of `Code.gs` with
   [Code.gs](Code.gs) and add an HTML file named `Dialog` with [Dialog.html](Dialog.html).
   In **Project Settings**, show the manifest file and copy [appsscript.json](appsscript.json)
   into it. These files assume a dedicated test script. Preserve any existing
   workbook automation if you merge the menu into another script.
3. In **Project Settings > Script Properties**, set `EDITOR_ORIGIN` to the
   independently verified HTTPS origin, for example `https://labels.example.org`.
   The pilot expects a lowercase DNS name, default HTTPS port and the editor
   served at the origin root. Omit the trailing slash. Never put this in a cell.
4. Save, add the [sample inventory](#prepare-the-sheet-and-template), reload
   the workbook and open **MakersBrain > Aperçu de la feuille entière**.

## Verify the dialog and configure the editor

1. Inspect the consent screen. The manifest requests access to the
   [current workbook](https://developers.google.com/apps-script/reference/spreadsheet/selection)
   and [container UI](https://developers.google.com/apps-script/reference/base/ui).
   The script only reads cells. Cancel if the scope or destination is unexpected.
2. Before sharing rows, compare the dialog origin shown at the bottom with
   the actual Apps Script HTML frame origin in browser developer tools.
   Cancel the dialog. Approve only that exact HTTPS origin in the PWA build.
   Do not approve a parent frame, hostname suffix or wildcard.
3. Set `VITE_GOOGLE_SHEETS_ORIGINS` when building the PWA or pass the same
   Docker build argument. For multiple verified origins, separate them with
   commas. The default is empty and disables receipt. Rebuild and deploy to
   the approved test origin following the [deployment guide](../../DEPLOYMENT.md).
   Confirm the tab is running the new build before testing.

For the MakersBrain development stack, put the verified origins on one line
in `${XDG_CONFIG_HOME:-$HOME/.config}/makersbrain/studio-pilot/<editor-host>.origins`.
Use the full editor hostname for `<editor-host>`, without a scheme or path.
The workspace launcher supplies the build argument on each rebuild.
To update only the editor in an already running dev1 stack, run this from
the editor repository.

```sh
nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c \
  ../scripts/infisical-studio-stack.sh --workspace dev1 -- up --build --no-deps -d studio
```

Dismiss any expired dialog, then start a new preview from Sheets. Reloading
an old preview tab does not repeat the transfer.

## Prepare the sheet and template

Use the following headers in row 1. The last column is optional. The column
order can vary. Enter SKUs as text or use a number format that displays the zeros.

| Name | Internal Reference | Sales Price | Quantity On Hand | Qté d'étiquettes |
| --- | --- | ---: | ---: | ---: |
| Tasse bleue | 0007 | 30 | 5 | 2 |
| Petit bol | 0008 | 12.50 | 0 | 1 |

### Vérifier les étiquettes

1. Dans **MakersBrain**, choisissez **Aperçu des lignes sélectionnées** ou
   **Aperçu de la feuille entière**. Les lignes masquées et filtrées sont
   incluses. Les titres, les lignes vides et les sélections répétées sont exclus.
2. Vérifiez la feuille, le nombre de lignes et la destination. **Annuler**
   ferme la fenêtre sans envoi. **Ouvrir l’aperçu** transmet les données une
   seule fois. Relancez l’import après toute correction dans Sheets.
3. Choisissez **Ouvrir un modèle Drive** et autorisez uniquement l’accès aux
   fichiers sélectionnés. Choisissez le fichier JSON dans votre compte.
   Si Drive est désactivé, si l’accès est refusé ou si la connexion expire,
   utilisez **Ouvrir un fichier** avec [example-label.json](example-label.json)
   ou choisissez un modèle dans la bibliothèque. Utilisez une étiquette
   MakersBrain Studio (document v5) au format souhaité. Vérifiez les dimensions dans l’aperçu.
4. Dans **Quantité à utiliser**, sélectionnez `Quantity On Hand` pour voir
   20 étiquettes sur neuf produits ou `Qté d'étiquettes` pour en voir 15 sur
   huit produits avec les données de démonstration. Vérifiez le prix et la
   référence. **Lot** est facultatif. Corrigez les lignes invalides dans la
   feuille et recommencez.
5. **Enregistrer dans la bibliothèque** conserve uniquement le modèle vide
   dans ce navigateur. La sélection, le lot et les aperçus restent en mémoire.
   **Fermer l’aperçu** les efface sans modifier Drive, le stock ou le journal.
   Aucune impression n’est lancée.

The ceramics preset supplies `{{name}}`, `{{sku}}`, `{{ref}}`, `{{price}}`,
`{{price_short}}`, `{{batch}}` and `{{qr}}`. The template supplies the currency
symbol. A price of 12.50 becomes `12,50` or `12,5`. **Réglages du QR code** controls the
prefix. The editor appends the displayed SKU and adds `/` and the literal batch
only when one is provided. Changes to these settings last for this preview.

The pilot limits each snapshot to 100 populated rows, 1,024 characters per
field and 256 KiB of UTF-8 JSON. Allow up to 100 copies per row and 1,000 labels
in total. Template files can be up to 8 MiB. The editor checks the serialized
layout size times the number of distinct printable rows against a 16 MiB budget
before rendering. Split large selections or simplify the artwork if necessary.

## Verify the hosted handoff

- Check the dialog destination, frame origin and consent with each test account.
  Try disjoint selections, a hidden row and a filtered row. Edit the sheet after
  capture and confirm the open preview keeps its original values.
- Try both an existing sign-in and a fresh sign-in. Confirm a single receipt
  per click, no records in the address bar, and unchanged editor and browser
  storage apart from explicitly saved templates. Verify the review works without
  Bluetooth. Compare both QR variants with an independent scanner.
- Block popups, close the new tab, change the allowed origin and let the
  connection expire. Only the empty handshake retries, for up to 45 seconds.
  Sign in separately, allow popups and start a fresh preview, or use CSV import.
  If the actual frame origin changes unexpectedly or a redirect breaks the
  opener relationship, stop the pilot. Keep site isolation intact.

The browser tests use a simulated cross-origin iframe. Real Sheets, consent,
hosted redirects and physical output still need separate verification.

## Template contract for v6 (C3)

This section records how the Sheets integration uses label templates, for
the switch to the v6 document format in epic E3 of the
[universal editor plan](../../docs/universal-editor-plan.md) (contract C3
in section 10.5, story E1-19 of the
[E1 stories](../../docs/stories/e1-v6-schema.md)). Nothing in it changes
behaviour today: the editor still reads and writes v5. Paths that start
with `pwa/` are under `apps/pwa/src/`, and paths that start with `editor/`
are under `packages/studio-editor/src/`. Line numbers were checked on
2026-12-21 at mb-studio `3d4ca70`.

### What the code does today

The Apps Script code never reads a template file. Neither `Code.gs` nor
`addon/Addon.gs` calls Drive, and the manifest that both use,
`appsscript.json`, asks only for the current spreadsheet and the container
UI. The add-on stores a template
reference with four keys: a `source` (`drive` or `library`), an `id`, a
`title` and up to 64 field names. `validMapping_`
(`addon/Addon.gs:110-138`) checks it together with the stored `columns`
and `quantity`: the id matches `^[\w-]{1,256}$`, the title is not blank
and has at most 256 characters, and each field is unique, has no
surrounding spaces, is not `__proto__`, `constructor` or `prototype`, and
matches `^[^@{}|][^{}|]{0,127}$` (`addon/Addon.gs:129`). `saveColumns`
(`addon/Addon.gs:218-235`) saves the mapping in User Properties under a key
that ends in `<source>/<id>` (`addon/Addon.gs:225`), so a mapping belongs
to one template reference, and refuses a mapping over 9 KiB
(`addon/Addon.gs:227`). The PWA checks a received reference with the
same rules in `validTemplate` (`pwa/integrations/google-sheets/handoff.ts:54-74`).

The PWA builds the reference in `describeLayout`
(`pwa/integrations/google-sheets/templates.ts:18-34`):

- `fields` is `documentInputs(layout).fields` (`templates.ts:24`,
  `editor/core/template/placeholders.ts:30-42`), not the template's own
  field list. `documentFields` (`placeholders.ts:17-27`) collects the field
  names in the `{{field | transform}}` expressions of every text element's
  `text` and every barcode and QR element's `value`, in element order.
  Hidden elements are included: the code does not look at `visible`,
  although the comment on `documentInputs` (`placeholders.ts:29`) speaks of
  visible expressions. `placeholderFields` (`placeholders.ts:5-14`) trims
  each name, keeps what comes before the first `|` and skips names that
  start with `@`, which are built-ins such as `@date`. `documentInputs`
  then walks the derived columns (`template.derived`) from last to first:
  a derived column that is needed is replaced by the fields its own
  expression names. The result is the record fields that the label needs,
  directly or through derived columns. These are the places where
  `materializeRecord` substitutes values
  (`editor/core/template/materialize.ts:16-24`), after `resolveRecord`
  has computed the derived columns (`editor/core/template/derived.ts:33-51`).
  E3 deletes this TypeScript evaluator, so the engine's field extraction
  must return the same names as `placeholderFields`.
- `id` is the Drive file id for a Drive template, and otherwise `layout.id`
  (`templates.ts:22`). A `library` reference names a document in the
  IndexedDB `documents` store of one browser, whose key is the document id
  (`editor/persistence/database.ts:78-80`); the picker sends the id of the
  library document chosen (`TemplatePicker.svelte:47-48`). Which id that
  is depends on how the document reached the library. A file opened and
  saved in the editor keeps the id written in the file
  (`makersbrain.editor:state` `id`, `editor/engine/editor-metadata.ts:200`,
  `editor/engine/sdk-document.ts:574`) and is stored under it
  (`pwa/app/document-session.svelte.ts:93`). A file chosen in the Sheets
  picker or in Review goes through `readLayout`, whose `emptyLayout` gives
  it a new random id (`templates.ts:12`,
  `editor/core/template/layout.ts:119`), and is saved under that id
  (`TemplatePicker.svelte:64`, `:78`; `Review.svelte:302`). A copy saved
  from the editor also gets a new id (`pwa/App.svelte:73`), as does a
  library save without the data rows
  (`editor/ui/components/LibraryPanel.svelte:24`).
  The pilot's Review also remembers its last template in the
  `makersbrain.sheets.layout` local storage key (`Review.svelte:168`,
  `:305`), a second pointer to a library document. A `drive` reference
  names a Drive file.
- `title` is the document title, trimmed and cut to 256 characters, or
  "Untitled label" when it is blank (`templates.ts:23`). It is only shown,
  in the add-on's template list (`addon/Columns.html:247-250`) and in the
  editor. Nothing compares it.
- A template must have a positive width, height and resolution
  (`validMedia`, `pwa/integrations/google-sheets/preview.ts:22-24`), and a
  reference that breaks the rules above is refused with "Invalid template
  ID or fields" (`templates.ts:26-32`).

When the add-on sends rows, Review (`Review.svelte`) loads the template
again. A `library` reference is read from the browser library and must
still carry the same id (`Review.svelte:144-148`). A `drive` reference is
opened by its file id (`Review.svelte:234`, `:243`). Both Drive and local
files are read with `readLayout` (`templates.ts:8-16`), which refuses
files over 8 MiB (`maxTemplateBytes`, `preview.ts:21`) and anything that
does not parse as a Studio document. `mappedLayout` (`templates.ts:36-49`)
then recomputes the reference and refuses the template when its fields
differ from the stored ones, compared as a set: the order may change, but
not the names or their number. It keeps only the derived columns that the
fields need (`templates.ts:47`).

Only flat JSON documents reach this path. Both file inputs accept
`.json,application/json` (`TemplatePicker.svelte:103`, `Review.svelte:472`),
Drive's `label` picker lists `application/json`, `text/plain` and
`application/octet-stream` (`pwa/integrations/google-drive/google.ts:159`),
and `openDocument` parses the whole file as JSON
(`editor/formats/files.ts:33-38`, `:55-65`), so a zip package is refused:
the picker says "Choose a valid Studio label." (`templates.ts:14`) and
Review says "Invalid template. Choose a Studio file (.mbs.json)."
(`Review.svelte:288-291`). The Drive picker already lists
`application/octet-stream`, so a package uploaded with that type is
offered, and the refusal in `readLayout` is the real guard.

### The v6 contract

- Sheets templates are flat `.mbs.json` v6 documents. The `.mbs` package
  is not a Sheets template: the picker and Review keep refusing it, as
  they do today.
- A Sheets template has one page. Its DPI is the `dpi` of the document's
  default output (`defaultOutput`, or the first profile when it is absent)
  when that profile is `thermal`, which the schema requires to have a
  `dpi`. A template with more than one page, or whose default output is
  not thermal, is refused, as a template without a positive DPI is refused
  today.
- The conversion keeps each document's `id` and `title` (rows H1 and H2 of
  Appendix C of the E1 stories). Row H1 matters for documents that were
  saved from the editor, which carry the file's id. The v6 id pattern,
  `^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`, admits UUIDs and the converter's
  `v5-` ids, which the reference rule accepts. It also admits `.` and `:`,
  which the reference rule refuses: a v6 document with such an id can be
  opened but not chosen as a `library` template. Studio itself gives
  documents UUIDs.
- The reference's `fields` are the v6 equivalent of `documentInputs`: the
  field names in the `{{...}}` expressions of every story's `text` and of
  every barcode and `qr-code` element's `data`, on every page, hidden
  elements and group children included, plus the fields that the needed
  `data.derived` columns name, folded from last to first as today. Names
  are read as `placeholderFields` reads them: trimmed, cut at the first
  `|`, and without the `@` built-ins. A story's `runs` join to its
  `text`, so `text` is enough, and the `text` of a path's `outlinedText` is
  not an input, as a path's `sourceText` is not one today. Every v5 input
  source has a v6 equivalent: a text element's `text` and runs become its
  story's `text` and `runs` (rows T1 and T2), barcode and QR `value`
  become `data` (M14 and M15), and `template.derived` becomes
  `data.derived` (D2). The conversion drops no element that can carry an
  expression.
- The add-on's field rule, `^[^@{}|][^{}|]{0,127}$` with at most 64 fields,
  is stricter than the schema, whose field keys and derived names are any
  1 to 128 characters. It stays an add-on rule, checked by the add-on and
  by `validTemplate` in the PWA. A v6 document whose inputs break it is
  refused as a Sheets template, as a v5 document is today.
- The reference format does not change: the same four keys, the same rules,
  the same 9 KiB cap on a stored mapping and the same storage key. Saved
  mappings keep working as long as the reference's `source` and `id` still
  lead to the template and its inputs are the same set of names.

### Work for E3

- Rewrite `documentInputs` and `documentFields` for stories, barcode and
  QR `data`, and `data.derived`, as the contract above says.
- Rewrite `emptyLayout` (`editor/core/template/layout.ts:106-130`) for v6:
  pages, stories, resources keyed by hash, `data` without records, and the
  profile's raster setting instead of the `makersbrain.render:dither`
  extension. It keeps giving the copy a new id.
- Rewrite `validMedia` (`preview.ts:22-24`), which requires `media.dpi`, to
  check the page size and the DPI of the thermal profile, since v6 pages
  have no DPI. The other readers of `media` in this path change with it:
  `validMedia` in `preparePreviews` (`preview.ts:100`), `mediaSize`
  (`preview.ts:26-31`), `checkDirectPrint` (`preview.ts:40-79`), the logo
  sizing and the continuous branch in `thermal.ts:41-54` and `:74`, the
  check in `EditLabels.svelte:21`, and the size and DPI shown by
  `TemplatePicker.svelte:125` and `Review.svelte:411`. The `validMedia`
  filters on the library lists (`TemplatePicker.svelte:35`,
  `Review.svelte:165`) would otherwise hide every v6 document without a
  word.
- Keep `.mbs` packages out of the Sheets path. Once `openDocument` reads
  packages, `readLayout` must refuse them itself. Drive's `label` picker is
  shared with the editor's own Open, so if it lists the package media type
  the Sheets picker needs its own list.
- Convert the team's Drive templates in place: the conversion runbook of
  E1-18 (task 3) updates each file's content and keeps its Drive file id,
  so every `drive` reference to it keeps working. Under decision D6, Drive
  templates of users outside the team are not converted; their saved
  references fail in Review with "Invalid template. Choose a Studio file
  (.mbs.json)." until the user converts or replaces the file.
- Documents stored in the browser are not migrated (decided by the
  product owner on 2026-12-21). The library, the autosaves, the recent
  list and the `makersbrain.sheets.layout` key hold today's editor model or
  point at it. At the switch they are not converted or exported, and no
  download is offered: Studio v6 clears that storage, since it does not
  open v5 content (D6). Users start from their v6 files and choose Sheets
  library templates again. Mappings saved against `library` templates stop
  working: Review says "Template unavailable in this browser. Choose it
  again in Sheets." (`Review.svelte:150-153`).
- Update the user-facing copy that calls a template a "document v5"
  (line 173 of this file).

### Template files that E3 replaces

E3 replaces these two v5 files with the converted v6 documents from story
E1-18:

- `integrations/google-sheets/atelier-products.mbs.json`
- `integrations/google-sheets/example-label.json`

They are referenced from these places, which change with them:

- `apps/pwa/src/integrations/google-sheets/Review.svelte:7`: bundles
  `example-label.json` as the built-in workshop template, so the editor
  must read the v6 file on the day it is replaced.
- `tests/browser/mock-drive.ts:8`: the mock Drive serves
  `example-label.json` as the content of every Drive file, for the
  `google-drive`, `google-data` and `google-sheets` specs, and through
  `library-drive.ts` for the `google-drive-library`, `asset-sources` and
  `google-settings` specs.
- `tests/browser/google-sheets.spec.ts:34` and `:36`: the file name and
  contents of `example-label.json`, uploaded as a template.
- `tests/browser/google-sheets.spec.ts:119-121`: reads
  `atelier-products.mbs.json` and takes the v5 `fields[].key` and `name`
  for a reference. In v6 these are `data.fields[].key` and `title`.
- `README.md` (this file), line 171: `example-label.json` for **Ouvrir un
  fichier**.
- `addon/README.md:128`: the Atelier Products walkthrough.
- `DEPLOYMENT.md:106`: the Drive **Open with** check uses a real
  `atelier-products.mbs.json`.
- `docs/studio-google-oauth-verification.md:198`: the `[label]` link, used
  at line 135.
- `docs/studio-drive-thumbnails-plan.md:88`: the `[template]` link, used at
  line 14.
- `docs/universal-editor-plan.md:796` and the E1 stories
  (`docs/stories/e1-v6-schema.md`: E1-11 at line 644, Appendix A and
  finding P14), which name the files as conversion inputs.
- mb-studio-sdk `schema/studio-v6.md:305` (decision W7) and its copy in
  `crates/mb-studio-render/schema/studio-v6.md:305`, which cite
  `example-label.json:60` for a text element with no embedded face.
