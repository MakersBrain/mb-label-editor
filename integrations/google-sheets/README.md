<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Inventory labels from Google Sheets

For an account-wide menu, use the
[MakersBrain Labels Editor add-on](addon/README.md). Its release tooling
and column mapping are independent of these workbook installations.

The standalone preview pilot opens a frozen copy of selected inventory fields in the label editor.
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
in a dedicated `~/.config/makersbrain/label-editor-pilot/gcloud` directory.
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

The local `~/.config/makersbrain/label-editor-pilot/pilot.json` contains the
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
in `${XDG_CONFIG_HOME:-$HOME/.config}/makersbrain/label-editor-pilot/<editor-host>.origins`.
Use the full editor hostname for `<editor-host>`, without a scheme or path.
The workspace launcher supplies the build argument on each rebuild.
To update only the editor in an already running dev1 stack, run this from
the editor repository.

```sh
nix develop --no-write-lock-file "path:$HOME/projects-caddy/nix-dev-shells/makersbrain" -c \
  ../scripts/infisical-label-stack.sh --workspace dev1 -- up --build --no-deps -d label-editor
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
   ou choisissez un modèle dans la bibliothèque. Utilisez une étiquette JSON
   v3 ou v4 au format souhaité. Vérifiez les dimensions dans l’aperçu.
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
