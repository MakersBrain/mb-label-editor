<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# MakersBrain Labels for Google Sheets

This [Sheets Editor add-on](https://developers.google.com/workspace/add-ons/concepts/types)
runs from **Extensions** in desktop Sheets. A Marketplace installation follows
the user's account. An Apps Script test deployment covers a specific workbook.
The [bound pilot](../README.md) and Gestion retain their own menus and permissions.

## Choose your language

Open **Extensions → MakersBrain Labels → Settings**. In the dialog,
**Language / Langue**
offers **Automatic (Google)**, **English** and **Français**. Automatic follows
your Google language and uses English for languages other than French.
Choose **Save** to apply your changes across spreadsheets or **Cancel** to
discard them. Menus in other spreadsheets update on the next add-on action.
Reopen any existing column sidebar or preview to use the new language.
Column names, label text and QR data stay unchanged.

Dans **Extensions → MakersBrain Labels → Paramètres**,
choisissez **Automatique (Google)**, **English** ou **Français** dans
**Language / Langue**. Cliquez sur **Enregistrer** pour appliquer vos choix
à tous vos classeurs ou sur **Annuler** pour les abandonner. Dans les
autres classeurs, le menu se met à jour dès que vous utilisez le module.
Rouvrez le panneau des colonnes et les aperçus pour changer de langue.
Les titres des colonnes et le contenu des étiquettes restent inchangés.

Before the add-on is activated in a spreadsheet, Google allows the first
menu to read only the [account locale](https://developers.google.com/workspace/add-ons/concepts/editor-auth-lifecycle).
Your saved preference applies once the add-on can access User Properties.
Deploy the editor before the add-on. English reviews open at
`/#google-sheets/en`. The original `/#google-sheets` route remains French.
Both routes use the same origin checks and message format.

## Choose a label and map its columns

1. Put unique headers in row 1 and open **Extensions → MakersBrain Labels →
   Configure columns**. Choose a saved template or click **Choose template**.
   Check the editor destination shown in the sidebar.
2. In the editor, choose a Drive file, a local JSON file or a browser library
   document. **Create a label** opens the full editor. Save the new label
   to the browser and refresh the list. Check the template dimensions and
   resolution before selecting it. The file limit is 8 MiB.
3. Review the fields and click **Use this template**. The editor sends the
   template source, ID, title and field names to the sidebar. A local file is
   saved as a new browser library copy without embedded data rows. For Drive,
   the add-on keeps the file ID and the editor requests Drive access when
   you load it. No Google token is passed between the two applications.
4. Check the suggested columns, then choose **Save columns**. For example,
   a badge with `{{attendee}}` and `{{ticket}}` can use **Full name** and
   **Booking code**. Text, barcode and QR expressions can share a column.
   For computed fields, map the inputs to the formula. The editor handles
   built-ins such as `{{@date}}`. Displayed cell text preserves leading zeros.
   If your template contains `{{price_short}}€`, format the price column
   as a number so the currency symbol appears only once.
5. Leave **One per row** selected or choose a separate count column.
   **Print selection** uses the selected rows. **Print requested quantities**
   requires a count column and scans the tab, skipping blanks and zeros.
   A static label with no fields also requires a count column. Counts must
   be whole numbers from 0 to 100. Hidden and filtered rows count.
6. Verify the destination, template and columns in the dialog before sharing
   the tab name, row numbers, template reference, counts and mapped values.
   Use **Preview** for a review without printer controls. For a print job,
   review the total, connect an M110 or M110S in desktop Chromium and confirm
   **Print**. Limits per job are 100 populated rows, 256 KiB and 1,000 labels.

Previews appear one row at a time. **Connect printer** becomes available
when the entire batch has passed its checks. The editor keeps the reviewed
black-and-white images in memory and uses them for printing. Changing the
template, printer model or QR size starts a new review.

For templates with QR codes, **QR size** in the preview applies to all codes
in the current job. **Use template settings** keeps each code's existing size.
**Fit with 1-module margin** matches the default margin in `mb-cli-printer`.
**Full size (no margin)** fills the largest square inside the box. Leave white
space around the box and scan a test print before printing a batch. To keep
the choice in the template, select a QR code in the editor, change **QR size**
in the Inspector and save the label.

### Edit or export a batch

Choose **Choose rows** to filter, sort or uncheck rows in the received
selection. Confirm the subset to recalculate the batch. **Restore original
batch** restores the received snapshot. To include other spreadsheet rows,
start again from Sheets or open **Data → Open Google Sheets** in the editor.

Choose **Edit in Label Editor** from either preview or print review. The
editor opens a copy of the label with the **Data** tab selected. Edit the
design on the canvas or change a cell. Each imported row appears once.
The **Copies** column controls the number of labels for that row. If that
name is already taken, the editor shows the new column name in the footer.
Removing the quantity column switches to one label per row.

Choose **Review changes** to check the revised labels before exporting or
printing. Row numbers now refer to the editor. **Cancel** drops the current
round of changes. **Restore original batch** returns to the imported rows
and template. Edits stay in the tab and do not update Sheets or Drive.
To keep a new layout, choose **Label → Library → Save template without data**
while editing. Closing the review discards the working copy.

Choose **Export PDF** to download `labels.pdf` without connecting a printer.
The browser creates one page at the label's actual size for each copy, up to
1,000 pages. To resize the batch, choose **Edit in Label Editor → Label →
Media & zones** and then **Review changes**. Direct printing requires media
and resolution supported by the selected printer. PDF export remains available
when the label exceeds the printer's limits.
Copies stay together in row order. Blank and zero quantities are skipped.
When printing the PDF, select matching stock and **Actual size** or **100%**.

### Saved mappings

The add-on saves each mapping for the current user, spreadsheet, tab, editor
and template in [User Properties](https://developers.google.com/apps-script/guides/properties).
It supports up to 64 fields, 128 characters per field or header, and 9 KiB
per saved mapping. Reordering headers works. If you rename a mapped header,
reopen **Configure columns**. If the template inputs change, pick the template
again and confirm the new mapping. Browser templates stay in the browser
profile where you saved them. Use Drive to work across devices.

**Workshop · Inventory** keeps the original four-column setup, including
price formatting, the optional batch and QR codes based on the reference.
Existing inventory mappings continue to work.

### Use the Atelier Products template

On the **Products** tab choose **Configure columns → Choose template**.
Open [atelier-products.mbs.json](../atelier-products.mbs.json), select **Use this
template**, then check the three columns below. The sidebar recognizes
translations on separate lines in one header. It leaves ambiguous matches
blank so you can select the right column.

| Template field | Products header |
| --- | --- |
| `reference` | Référence / Reference |
| `unit_price` | Prix unitaire / Unit price |
| `description` | Désignation / Description |

Keep **One per row** and choose **Save columns**. Select the product rows
and choose **Preview selected rows**. The QR code encodes the reference
exactly as displayed. The template uses the displayed price, including
the currency symbol. Choose **Export PDF** for one 30 × 20 mm page per label.

### Build a QR code from mapped values

Choose **Custom text or formula** in a template field to enter a constant,
leave it blank, or combine other mapped fields. For example, map `ref` to
**Référence**, then open **Paste --data values** and paste

```text
--data batch="" --data qr="https://instagram.com/c_marteau_ceramics/#{{sku}}[[/{{batch}}]]"
```

Click **Apply values**, check the updated fields and choose **Save columns**.
When the template has only `ref` or `sku`, either name reads that field.
For reference `0007` the URL ends in `#0007`. To include a batch, select a
column such as **Lot** for `batch` or enter fixed text such as `L26`. The
same expression then produces `#0007/L26`. No QR column is needed.

The sidebar accepts simple `--data field="value"` assignments for fields
on the selected label. Sheets resolves dependencies in any field order.
It drops an optional `[[...]]` block when all its fields are blank. Use
mapped field names, without filters or nested blocks. Sheet cells stay
literal. The add-on never runs a shell command or reads unassigned columns
to fill a formula. It sends the resulting values to the editor after
you confirm the preview. Each value may contain up to 1,024 characters.

### Optional Gemini suggestions

Local matching uses names and common English and French equivalents. It
leaves ambiguous matches open for review. With access to
[Gemini in Sheets](https://support.google.com/docs/answer/14356410?hl=en),
expand **Get help from Gemini**. Check the prompt before copying it into
**Ask Gemini**. It includes the template field names and available headers.
Paste the JSON response into **Gemini reply** and choose **Fill unmatched
fields**. Review the suggestions before saving. Unknown headers and malformed
answers are rejected. The helper leaves earlier choices and counts unchanged.
The add-on never calls an AI service or writes to spreadsheet cells.

### Utilisation en français

Ouvrez **Extensions → MakersBrain Labels → Configurer les colonnes**.
Cliquez sur **Choisir un modèle**, ouvrez une étiquette depuis Drive, un
fichier ou la bibliothèque du navigateur, puis cliquez sur **Utiliser ce
modèle**. Vérifiez les titres proposés pour chaque champ. Choisissez **Une
par ligne** ou une colonne de quantités, puis **Enregistrer les colonnes**.
Pour demander de l’aide à Gemini, copiez la demande proposée dans Gemini
pour Sheets, collez sa réponse JSON et cliquez sur **Remplir les champs libres**.
Vérifiez les associations avant d’enregistrer. L’impression des quantités
demandées nécessite une colonne de quantités.

Les aperçus apparaissent ligne par ligne. **Connecter l’imprimante** devient
disponible après vérification de tout le lot. L’éditeur utilise les images
en noir et blanc de l’aperçu pour l’impression.

Cliquez sur **Modifier dans l’éditeur** pour ajuster le modèle ou les valeurs
dans l’onglet **Data**. La colonne **Exemplaires** indique le nombre
d’étiquettes par ligne. Si vous supprimez cette colonne, chaque ligne
produit une étiquette. Cliquez sur **Vérifier les modifications** pour
revenir à l’aperçu ou sur **Annuler** pour abandonner les dernières
modifications. **Rétablir le lot initial** récupère les lignes et le modèle
importés. Les modifications restent dans cet onglet. Pour conserver le
modèle sans les données, utilisez **Label → Library → Save template without data**.

**Exporter en PDF** télécharge `labels.pdf` sans connexion à une imprimante.
Chaque exemplaire occupe une page au format de l’étiquette, dans l’ordre des lignes,
jusqu’à 1 000 pages. Choisissez **Taille réelle** ou **100 %** à l’impression.
L’impression directe nécessite un format et une résolution compatibles avec
l’imprimante sélectionnée. L’export PDF reste disponible pour les autres formats.

Dans l’aperçu, **Taille du QR code** s’applique à tous les codes du lot en
cours. **Pleine taille (sans marge)** remplit le plus grand carré possible
dans le cadre. Laissez du blanc autour du code et testez une étiquette
avant d’imprimer le lot.

## Choose your own editor

In **Extensions → MakersBrain Labels → Settings**, enter a trusted HTTPS
editor origin in **Editor destination** and choose **Save**. A
nonstandard port is
allowed, for example `https://labels.example.org:8443`. Paths, credentials,
queries and fragments are rejected. Choose **Restore default address** and
**Save** to remove the override. The preference follows your account
across workbooks for this
add-on. It never comes from a cell. It affects new dialogs only.

Dans **Paramètres**, indiquez l’adresse HTTPS d’un éditeur de confiance dans
**Destination de l’éditeur**, puis cliquez sur **Enregistrer**. Pour revenir
à l’adresse initiale, cliquez sur **Rétablir l’adresse par défaut**, puis sur
**Enregistrer**. Les associations de colonnes restent dans le panneau
**Configurer les colonnes**.

The chosen site receives the selected data when you confirm. Verify the
displayed destination first. The site's operator must approve the exact
add-on frame origin. The bound pilot and Gestion keep their existing settings.

## Build and test offline

Run from the root of `mb-label-editor`. The add-on build uses Node built-ins.
The CI job tests and packages all three environments without Google credentials.

```sh
profile="path:$HOME/projects-caddy/nix-dev-shells/makersbrain"
run_labels() {
  nix develop --no-write-lock-file "$profile" -c npm run sheets:addon -- --env "$@"
}
nix develop --no-write-lock-file "$profile" -c npm run test:sheets
run_labels dev
run_labels dev --build
```

The plan prints a SHA-256 digest of normalized script contents. The bundle
in `dist/sheets-addon/dev.json` contains only Code, Dialog, Columns,
Settings and the
manifest. It uses the shared capture code with its own menu and destination.
Keep the verified digest with the commit and Apps Script version.

| Target | Standalone project title | Default editor destination |
| --- | --- | --- |
| dev | MakersBrain Labels (dev) | `https://studio.dev1.makersbrain.net` |
| staging | MakersBrain Labels (staging) | `https://studio.staging.makersbrain.net` |
| prod | MakersBrain Labels | `https://studio.makersbrain.app` |

Confirm that the target editor is hosted and approved for the intended
accounts. Building a bundle does not verify a route or change Google.

## Provision once per environment

1. Choose a dedicated Google user with access only to the intended scripts.
   The [Apps Script API](https://developers.google.com/apps-script/api/concepts)
   requires user credentials. Enable the API in the deployment Cloud project
   and enable [account access](https://script.google.com/home/usersettings).
   Configure OAuth consent and a dedicated Desktop app client. Keep its JSON
   outside Git. The deployer requests `script.projects`, which allows changes
   to other accessible scripts. The add-on itself requests only
   `spreadsheets.currentonly` and `script.container.ui`.
2. Run the following for development, substituting your private OAuth file.

```sh
run_labels dev --login /private/path/desktop-client.json
run_labels dev --create
run_labels dev --check
```

The command creates a standalone project with no parent, uploads its files
and reads them back. It never writes a spreadsheet. Keep the environment
directory under `${XDG_CONFIG_HOME:-$HOME/.config}/makersbrain/label-editor-addon/`
private. It holds `project.json` with the script ID and last verified digest,
and a separate `gcloud/` directory for the operator.

3. Open the printed project link. Link the intended
   [standard Google Cloud project](https://developers.google.com/workspace/add-ons/how-tos/publish-add-on-overview)
   before publication. Keep the title unchanged. Under **Deploy → Test
   deployments → Editor add-on**, choose latest code and a synthetic test
   spreadsheet. Save and execute. Repeat in another workbook with a different
   tab name. See [Google's test instructions](https://developers.google.com/workspace/add-ons/how-tos/testing-editor-addons).
4. Open an add-on preview and compare the origin shown at the bottom with
   the actual Apps Script HTML frame in developer tools. Cancel before
   sending rows. Verify with each pilot account and after changing the
   Cloud project. Check that the editor is reachable when signed in.

## Approve the add-on separately in the editor

Build the PWA with `VITE_GOOGLE_SHEETS_ADDON_ORIGINS` set to the exact,
verified HTTPS frame origins separated by commas. Leave it empty to disable
the add-on. Never use wildcards. Check both the sidebar and dialog
origins for each account. The picker routes `/#google-sheets/template` and
`/#google-sheets/template/en` accept only add-on origins. Test with synthetic
rows after deploying the editor and before promoting the new add-on.
The existing `VITE_GOOGLE_SHEETS_ORIGINS`
continues to authorize the bound pilot and Gestion only.

For the MakersBrain dev1 stack, save the verified comma-separated list on
one line in the following private file.

```text
${XDG_CONFIG_HOME:-$HOME/.config}/makersbrain/label-editor-addon/studio.dev1.makersbrain.net.origins
```

Rebuild the editor with the workspace's usual Drive settings. Keep the
optional Drive browser configuration separate from the deployment account.

```sh
nix develop --no-write-lock-file "$profile" -c \
  ../scripts/infisical-label-stack.sh --workspace dev1 -- \
  up --build --no-deps -d label-editor
```

Repeat the preview and check a one-label job with consent. A new frame
origin requires verification and a rebuild. If origins differ between users,
resolve onboarding for those users before offering broad distribution.

## Release and recover

Run the following on the reviewed commit. Use the same target throughout.
Only one operator or workflow should update a given project at a time.
[Updating content](https://developers.google.com/apps-script/api/reference/rest/v1/projects/updateContent)
replaces the full project. An edit between the last read and write could be lost.

```sh
run_labels dev --apply
run_labels dev --check
# After testing HEAD in Sheets
run_labels dev --version
```

- `--apply` refuses a different binding, title or unexpected remote edit.
  It skips identical content. `--check` only reads the script.
- `--version` requires matching HEAD and verifies the immutable version by
  reading its contents. It reuses an existing snapshot with the same digest.
  After a lost upload or version response, repeat the same command.
- After an uncertain project creation, check Apps Script for the new project.
  Confirm the title, standalone status and ID before replacing the pending
  record with `{"scriptId":"confirmed-id"}` and running `--apply`. If no
  project was created, reset the record to `{}` before retrying `--create`.
  Remove an abandoned empty `deploy.lock` only after checking no writer is active.
- For unexpected edits, inspect and reconcile the remote source first.
  Applying a checkout matching the verified remote content refreshes local state.
  To restore HEAD, apply the last known good source from a reviewed checkout.
  To roll back a listing, select the previously verified version in Marketplace.

## Optional GitHub deployment

After local provisioning, configure [GitHub environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)
named `sheets-addon-dev`, `sheets-addon-staging` and `sheets-addon-prod`
as needed. Limit them to protected main and configure deployment reviewers
where available. Use a deployment-only user per environment.

- Set environment variable `SHEETS_ADDON_SCRIPT_ID` to the verified standalone ID.
- Set environment secret `SHEETS_ADDON_ADC` to the dedicated
  `gcloud/application_default_credentials.json` from that environment.
  This contains a refresh token. Keep it out of logs, artifacts and workflow
  inputs. Rotate or revoke the grant on handover. Use local releases if the
  environment cannot adequately protect that credential.

Dispatch **Sheets add-on** on main. Choose `check`, `apply` or `version`.
For `apply`, supply the previous verified bundle digest from the last successful
release. The job builds the selected commit and rejects unexpected drift.
It never creates a project or publishes a listing. After a runner update,
use `--apply` locally at the same commit to synchronize the local receipt.

## Marketplace handoff

Review the [English and French listing drafts and submission checklist](MARKETPLACE.md).

For the production version, enable the [Marketplace SDK](https://developers.google.com/workspace/marketplace/enable-configure-sdk)
and configure an **Editor add-on for Sheets** using the script ID and
verified version number. Align OAuth scopes, consent, store listing, support
and privacy information with the add-on. Choose individual installation if
users should install it themselves. Decide visibility before saving.

Private limits installation to a Workspace domain. Public unlisted allows
access through a direct listing URL and requires Google review. Anyone with
the URL can find the listing. Complete applicable OAuth verification and
[publication steps](https://developers.google.com/workspace/add-ons/how-tos/publish-add-on-overview).
After approval, verify an installation from the listing in a fresh account
and use two workbooks before distributing the link.

## Development verification on 2026-12-18

The release tool verified version 6 and matching HEAD. Both private test
deployments use **Latest Code**. In the signed-in Atelier workbook the
QR formula produced the same decoded URLs as `mb-cli-printer` for two
references, both with a mapped lot and with an empty batch. The blank
batch configuration persisted after reopening the sidebar. Its consent
dialog excluded the unused QR and lot columns.

A Chromium test against the dev1 editor
used the version 5 bundle with simulated Sheets and Drive services.
The local file and Drive paths produced identical thermal previews.
The five French headers matched automatically, two QR codes decoded,
and two rows requested three labels. No print job was sent.

The signed-in Chrome check also passed on dev1. The **CMA - Test** tab
in the Atelier test workbook matched all five French headers, retained
the Drive mapping after the sidebar reopened, and skipped a zero-copy row.
The editor reopened the v3 file by ID and rendered two 240 × 160 previews.
Both QR codes decoded to the same values as the CLI previews.

For v3 labels, the Sheets print path uses DejaVu Sans regular and bold
for generic sans text, respects embedded fonts and keeps the original
text size even when the element is shorter than its font. The renderer
uses the legacy inset and alignment defaults. The printer SDK and
`mb-cli-printer` can still differ by a few dots in glyph positioning.
The standard printer setting reserves four blank modules around QR codes.

| Version 4 test | Result in Google Sheets |
| --- | --- |
| Invalid editor path and language change | French validation message, no changes saved after cancellation |
| French and a custom port saved in Atelier | Marché showed both preferences in Paramètres |
| Restore default address in Marché | French remained selected and the dev1 address returned |
| Configure columns in both languages | Four column selectors with the existing mappings |
| Restore automatic language | Atelier showed the Google language and the dev1 address |

The temporary port was used only to check settings. No rows were sent to it.

| Version 3 test | Result in the hosted dev1 editor |
| --- | --- |
| Atelier, automatic English | English sidebar, dialog and print review |
| Marché, French set from Atelier | French sidebar, dialog and print review with saved custom columns |
| Marché, authorized menu refresh | All five menu commands switched to French |
| English set from Marché | English menu and print review in Atelier |
| Requested quantities in both languages | Two products, three labels per spreadsheet |
| Reset to automatic from Marché | Atelier picked up automatic English |
| Atelier, preview entire sheet | Three rows, no printer controls |

Version 2 also covered these cases.

| Test | Result in the hosted dev1 editor |
| --- | --- |
| Atelier, selected second row | One preview for Tasse bleue |
| Atelier, requested quantities | Two products, three labels |
| Marché, custom French headers | Two products, three labels, no notes |
| Personal HTTPS destination with port | Both tabs reached a local test build |
| Reset from Marché | Atelier picked up the dev1 default again |

The tests used synthetic data. They stopped before device connection.
Only one account's dialog origin was verified. The editor displayed the
Drive action. Opening a Drive template was outside this check.

- Normalized add-on SHA-256
  `10f85a805ccab1e31c502f00d64d871ab2adee08844ff93e8bf06e8a5dd0f02c`
- Dev1 editor image SHA-256
  `1680886dbb9e29b21a7c109475cf09e094b5228a6426d69a9bec3ff5c2b56a06`
- Previous local image tag
  `mb-dev1-labels-label-editor:before-i18n-a16b131baecd`
