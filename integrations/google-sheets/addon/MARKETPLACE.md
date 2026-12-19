<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# MakersBrain Labels listing draft

Review both language versions before submission. The editor
destination depends on the release environment and the user's preference.

## English

### Name

MakersBrain Labels

### Short description

Prepare labels from Google Sheets. Choose your columns, check quantities
and print on a Phomemo M110 or M110S.

### Detailed description

Keep your existing column names. In Google Sheets, open Extensions,
then MakersBrain Labels and Configure columns. Choose a label template,
check the suggested column matches and save. Use one label per row
or choose a column for the number of copies. Printing requested quantities
requires a count column.

Print selected rows or prepare all requested quantities in the tab.
Hidden and filtered rows count. Blank or zero quantities produce no labels.

Check the editor address before each transfer. You can use your own trusted
HTTPS site running MakersBrain if it accepts this add-on. The address and
your language choice apply to all your spreadsheets. Open Settings to
change the destination, choose English or French, or follow your Google
language. Select Save to apply your changes.

Once you confirm, the editor receives the tab name, row numbers, template
reference, counts and mapped values. Your choices are personal and saved
per tab and template. The add-on leaves your cells unchanged.

Open a template from your device, your browser library or Google Drive
if enabled. Review the labels and total quantity before connecting the
printer and confirming the print job.

Use desktop Google Sheets with a compatible Chromium browser. Export a PDF
at the template's actual size or print directly with a Phomemo M110 or
M110S on compatible labels at 203 dpi. Access to a MakersBrain
editor is required. Each transfer supports up to 100 rows, 256 KiB and
1,000 labels, with up to 100 copies per row.

## Français

### Nom

MakersBrain Labels

### Description courte

Préparez vos étiquettes à partir de Google Sheets. Choisissez les colonnes,
vérifiez les quantités et imprimez sur une Phomemo M110 ou M110S.

### Description détaillée

Gardez les noms de colonnes de votre atelier. Ouvrez le menu Extensions,
puis MakersBrain Labels et Configurer les colonnes. Choisissez un modèle,
vérifiez les colonnes proposées et enregistrez. Imprimez une étiquette par
ligne ou choisissez une colonne de quantités. L’impression des quantités
demandées nécessite une colonne de quantités.

Choisissez les lignes à imprimer ou préparez toutes les quantités demandées
dans l’onglet. Les lignes masquées et filtrées sont incluses. Une quantité vide
ou égale à zéro ne produit aucune étiquette.

Avant chaque transfert, vérifiez l’adresse de l’éditeur MakersBrain.
Dans Paramètres, vous pouvez indiquer l’adresse de votre propre instance
HTTPS. Cette adresse s’applique à tous vos classeurs. Utilisez
uniquement un éditeur de confiance configuré pour accepter le module.
Dans la même fenêtre, choisissez le français, l’anglais ou la langue de votre
compte Google. Cliquez sur Enregistrer pour appliquer ces choix.

Après confirmation, l’éditeur reçoit le nom de l’onglet, les numéros de ligne
ainsi que la référence du modèle, les quantités et les valeurs associées.
Les associations sont personnelles et propres à chaque onglet et modèle. Le module ne modifie pas les cellules.

Dans l’éditeur, choisissez un modèle local ou enregistré dans votre
bibliothèque. Si l’intégration Google Drive est activée, vous pouvez aussi
sélectionner un modèle dans Drive. Contrôlez les aperçus et le nombre total
avant de connecter l’imprimante et de confirmer l’impression.

Utilisez Google Sheets sur ordinateur avec un navigateur Chromium compatible.
Exportez un PDF au format du modèle ou imprimez directement sur une Phomemo
M110 ou M110S avec des étiquettes compatibles à 203 dpi.
L’accès à une instance de MakersBrain est nécessaire. Chaque envoi est limité
à 100 lignes, 256 Kio et 1 000 étiquettes, avec 100 exemplaires au maximum
par ligne.

## Submission checklist

- Use the production **Sheets Editor add-on** script ID and the verified
  production version number. Keep the dev test project separate.
- Proposed distribution is public unlisted, with individual installation.
  Confirm the audience before saving visibility. Decide the pricing category
  with the service owner.
- Request only `spreadsheets.currentonly` and `script.container.ui` in the
  add-on. Keep the separate deployer and optional Drive client out of this
  consent screen. Review the actual consent text in a fresh account.
- Confirm the [website](https://makersbrain.app/),
  [terms](https://makersbrain.app/terms/) and
  [privacy policy](https://makersbrain.app/privacy/) are public and accurate.
  The current site source explains sign-in. Review coverage of column settings,
  the editor URL, data transfer to a chosen host, Drive access and retention
  before submission. Supply a public support page with contact details.
- Attach the 32 and 128 pixel icons, the 220 × 140 card banner and a
  1280 × 800 screenshot of the integration in Sheets for each language using
  synthetic data.
  Confirm the screenshot does not expose a user identity or development URL.
  See [Google's listing requirements](https://developers.google.com/workspace/marketplace/create-listing).
- Test the production editor in a fresh account. Check authorization, frame
  origin, template access and print confirmation. Record a previous working
  version for [rollback](README.md#release-and-recover).
