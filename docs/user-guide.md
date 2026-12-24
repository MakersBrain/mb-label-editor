<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
# User guide

Create a label with the toolbar, then set exact media dimensions and optional
independent or cloned zones in **Media & zones**. The inspector edits element
geometry, content, resources, overflow, rotation, and zone assignment. Layers,
alignment, distribution, ordering, grouping, snapping, rulers, touch pan/zoom,
and bounded undo/redo are available without a printer.

Import CSV in **Data & templates**, map each text/barcode/QR element to a field,
preview records, and use **Batch** to inspect page/zone placement. Template
expressions use the SDK allowlist only; arbitrary code is never evaluated.
Export the current label as physical-size PNG or PDF, or export a batch PDF.
For a batch, choose **Print → Batch printing → Export batch PDF**.
The download contains up to 1,000 pages including copies. Each page uses
the physical dimensions of its label.

By default, the browser stores documents, autosaves, preferences, templates,
recents, favorites and private assets locally. Saving to Drive and backing
up settings each require an explicit action. `.mbs.json` files are
portable v4 documents. `.mb-assets` collections are private imports excluded from
public build output. Ambiguous interrupted print jobs require an explicit retry
after inspecting the physical printer.

Use **Library** to explicitly save, list, and reopen labels stored in this
browser. Toolbar controls toggle the grid, rulers, and snapping, set grid
spacing, and create, edit, or remove manual guides. These view preferences are
restored on the next visit.

Hold Shift while resizing to preserve aspect ratio. CSV mappings can apply a
safe allowlisted transform from the Data panel. Media may be clamped to the
selected SDK printer capability. The Library also supports renaming and local
deletion, and private asset collections can be exported back to `.mb-assets`.

The app works offline after its first successful load. Device permission and
local-service pairing cannot be completed offline. PDF import, as an asset or
a La Poste sheet, loads its PDF reader (about 1.3 MB) on first use: import one
PDF while online, and later imports work offline.

## Open a Studio document from Google Drive

On an [enabled deployment](../DEPLOYMENT.md#open-with-makersbrain-studio-in-drive),
choose **File → Add Studio to Google Drive** and approve the installation.
Refresh Drive, right-click a single `.mbs.json` file and choose **Open with →
MakersBrain Studio**. Click **Open Studio file** to load it in this tab.
Choose **File → Enregistrer dans Drive** to update the same file or
**Enregistrer une copie Drive** to make a copy. Use a copy for a read-only
document. Browser autosave stays local.

Dans **File**, cliquez sur **Ajouter Studio à Google Drive**. Après autorisation,
actualisez Drive. Faites un clic droit sur un fichier `.mbs.json`, puis choisissez
**Ouvrir avec → MakersBrain Studio** et **Ouvrir le fichier Studio**.
Pour conserver l’original, choisissez **Enregistrer une copie Drive**.

## Choosing a folder in My Drive

With [Google access enabled][google-setup], open **Assets → My Drive →
Set up My Drive**. Check the account, then open a previous library or
choose a folder you own and can edit. Shared Drives are unsupported.

| Folder layout | If you select a folder named Workshop |
| --- | --- |
| **Create MakersBrain folder** | Click **Choose parent folder** to put files in `Workshop/MakersBrain/Assets`. Choose **Top of My Drive** to create MakersBrain at the top level instead. |
| **Use this folder as the library** | Use `Workshop/Assets` or click **Choose existing Assets subfolder** to reuse a direct child with any name. |
| **Use this folder for assets only** | Save directly in `Workshop`. Choose separate folders for Labels and Templates on first use. |

Use **Show in Drive** to check the folder, especially when names repeat.
Uploads use your quota and may inherit sharing permissions. Choose
**Confirm destination** to create or mark the folders. **Change folder**
redirects future uploads and leaves existing files and linked labels in
place. Cancelling leaves the current destination unchanged.

Choose **Upload from device** to review images or fonts before uploading.
Use **New link** for an HTTP or HTTPS address you want to insert as a QR
code or text. Only upload fonts you have the right to store and embed.
You can save to category subfolders or directly into your chosen folder.
If an upload is unconfirmed, check that folder before retrying.
If setup stops after creating the main folder, confirm the remaining
Assets folder or use **Finish setup** when reconnecting.

The library accepts PNG and JPEG files up to 16 MiB and 24 megapixels,
static SVG artwork up to 2 MiB and supported fonts up to 16 MiB. A label
or template can be up to 8 MiB including embedded files. If a photo is
too large for the label, you can insert a smaller copy while preserving
the original in Drive.

After adding files outside the editor, click **Refresh**. If a file is
missing, select it with **Add from Drive**. Google may require you to
authorize each file even when you selected its folder. For files elsewhere,
choose **Use once** or **Save a copy to Assets**. Both leave the original
in place. On another device, reconnect with the same account to find your
library.

Select an item and insert it, or drag artwork onto the canvas. Labels keep
their own copy, so later Drive edits do not affect them. **Keep a local
copy** makes artwork or a font available under **This browser** to anyone
using that browser profile. **Disconnect Drive** clears cached Drive files
and leaves local copies and labels intact. On an offline start, use those
local copies or reopen a saved label.

## Saving labels and templates in Google Drive

Use **File → Connecter Google Drive** if you have not connected yet.
**Enregistrer dans Drive** updates a linked file. For a new file, pick a
folder or confirm the active library's Labels destination. You can also
choose **Save label in another folder**. **Enregistrer une copie Drive**
creates and switches to a new copy. To put the copy elsewhere, choose
**Save a copy in another folder**. Edits made during the upload stay in
the editor and need another save.

Choose **Créer un modèle Drive sans données** to save a reusable layout in
a folder of your choice. The original label stays open and linked as before.
Templates omit records, unused images and fonts, and third-party extensions.
They keep formulas, text, codes and artwork, including hidden layers. Review
those before sharing. A full label can include customer records.

In **Assets**, a search under **This browser** stays local when you switch
to the online catalogue. SVG logos imported from Drive or the catalogue
stay intact. Opening a standalone editor-generated QR code or barcode SVG
from your device can restore it as an editable code.

## Backing up settings in Drive

Open **File → Drive settings backup → Connect settings backup**. This
requests separate access to the editor's private app data in Drive. Use
the same account as your files. **Back up settings** saves theme, grid,
rulers, snapping, sheet layout and the current library's favorites. It
excludes printer settings, credentials, labels, records and print jobs.

Use **Preview** to choose which settings to restore. You can undo preference
changes while the dialog is open. Favorites merge when you connect the matching
library. After a verified backup, you may keep all snapshots or permanently
delete selected older ones. Clearing app data in Drive can remove backups.

## Gestion inventory labels

In the Gestion workbook, select products in **INVENTAIRE**. Choose
**MakersBrain → Étiquettes → Imprimer la sélection** or **Imprimer les
quantités demandées**. Check the dialog destination and click **Préparer
les étiquettes**. The second command includes hidden and filtered rows,
skips empty and zero counts, and uses only `Qté d'étiquettes`. Both modes
allow up to 100 populated rows and 1,000 labels per run. Invalid rows block
printing. Correct them in Sheets and reimport.

The print view starts with a 30 × 20 mm workshop layout or the last layout
saved to the Library from this view. Select the M110 or M110S and inspect
the thermal previews before connecting. In desktop Chromium choose a
supported Bluetooth LE, Bluetooth SPP or USB connection and select the
intended device. Try a single copy first. **Imprimer N étiquettes** sends
one job per product, in sheet order, with its own copy count.

**Annuler l’envoi** stops later rows. Inspect the physical output before
restarting because the current row may have printed. The browser keeps
row numbers, counts, connection method, run ID and progress for interrupted
runs. No product fields or print documents enter the job journal. The app
never automatically resends uncertain jobs or changes sheet quantities.

## Getting around the editor

The label fits the window when it opens and after the media changes. The zoom
control in the bottom-right corner of the canvas has a slider, a Fit button and
presets at 50, 100, 200 and 400 percent; any wheel, pinch, slider or preset
switches to manual zoom until you press Shift+1 to fit again. Ctrl+0 (Cmd+0 on
a Mac) is 100 percent, Shift+2 is 200 percent, and Ctrl+= and Ctrl+- step in
and out. Rulers re-tick as you zoom.

The tool rail on the left inserts elements at the visible centre of the label;
a second insert of the same kind steps aside so nothing piles up. Shift+click a
tool, or press R, E, T or L, to arm it: the next drag on the label draws a
rectangle, ellipse, text or line at that size, and Escape puts the tool away.
Double-click a text element to edit it in place; Ctrl+Enter commits and Escape
cancels.

The layer list shows an icon per element kind and a short description taken
from the content (the text, the barcode value, the image name or the group
size) beside the element's name. Double-click a name or press F2 to rename it,
use Raise and Lower or Alt+Arrow to reorder, and the More menu to bring to
front, send to back, duplicate or delete.

With elements selected, the arrow keys nudge by 0.1 mm (1 mm with Shift),
Ctrl+Arrow resizes by the same steps, Ctrl+Alt+Arrow rotates a single element
by one degree and the bracket keys rotate by 15 degrees (one with Shift).
Press ? for the full shortcut list. The status bar under the label shows the
media size, shape and dpi, the pointer position in millimetres, the size and
position of the selection, and the zoom.

## QR codes

A QR code fills its box with whole printer dots per module and keeps a quiet
zone of blank modules around the symbol; the standard asks for 4. Properties
lets you set the quiet zone from 0 to 16 modules when a design needs the code
tighter to its box, with a warning below 2 because many scanners then fail.
Shorter data and a lower error correction level also give larger modules in
the same box.

## Fonts

Text size is set in points (1 pt is 25.4/72 mm) and stored in millimetres for
the printer; the field's tooltip shows the millimetre value. Bold switches to
the family's bold face, embedding it when the editor ships or can read one.

The Font menu in Properties lists the faces embedded in the label, the common
families (Inter, Roboto, Open Sans, Lato, Montserrat, Oswald, Arial, Helvetica,
Playfair Display, Merriweather, Georgia, Times New Roman, Roboto Mono, Source
Code Pro, Courier New, Impact, Comic Sans) and, after Load system fonts, the
fonts installed on the device. Inter, Roboto, Open Sans, Lato, Montserrat,
Oswald, Playfair Display, Merriweather, Roboto Mono and Source Code Pro ship
with the editor in regular and bold and embed at once. Arial, Helvetica,
Georgia, Times New Roman, Courier New, Impact and Comic Sans are system fonts:
load system fonts to embed the installed copy, or the asset catalogue is asked.
A family that cannot be embedded is only named: the canvas shows it if the
browser has it, and a warning says the printer will use its default face.

## Phones, tablets and wide screens

Below 640 px the menus collapse behind one Menu button, the tool rail runs
along the top, and the side panels rise as a bottom sheet from the Panels
button; tap the dimmed label to close it. Between 640 and 768 px the panels
open as a drawer over the right of the label. On larger screens the panel sits
beside the label and can be dragged to at most half the window. From 1440 px
the layers and properties get their own pinned rail and the tabs hold assets,
data and the printer. Dialogs fill the screen on phones. On touch screens every
control is at least 44 px.

## Appearance

The editor follows the operating system's light or dark preference. A host
page can pin either look by setting `data-theme="light"` or
`data-theme="dark"` on the root element; that choice beats the system
setting in both directions. People who ask their OS for reduced motion get an
editor without transitions.

## Choose data for a batch

Open **Data** in the top menu, **Menu → Data** on a phone, or **Choose data**
in the Data sidebar. You can start from a blank canvas or an existing label.

1. Choose **Import from device**, **Load from Google Drive**, or **Open Google
   Sheets**. The Google options require [Google setup][google-setup] and ask
   for access when you use them. The editor reads a spreadsheet directly,
   without installing the Sheets add-on.
2. Pick the table, worksheet or array when prompted. For spreadsheets, choose
   a range such as `A1:F2401` or leave it blank for the whole tab. Count the
   header from the top of the range. Hidden and filtered rows are included.
   **Source settings** lets you change the range, header or delimiter.
3. Enter a search term and press Enter. Under **Filters**, add conditions and
   choose **Match all** or **Match any**, then **Apply filters**. Numeric
   comparisons accept a decimal point or comma without grouping. Use
   `YYYY-MM-DD` dates. Click a heading to sort, then choose the sort type.
   Filter and sort operations preserve the original display values.
4. Check the rows to use. The header checkbox selects one page. **Select all**
   includes all matches across pages. Click a row number to inspect every
   column. Changing a filter asks before dropping checked rows. Sorting sets
   the output order.
5. Choose a template or map the selected rows to the open label. You can pick
   a local file, a browser library label or a Drive template. On a blank
   canvas, choose columns and the first four become editable text elements.
   For an existing layout, match the fields to columns or enter constants.
6. Choose a fixed number of copies or a quantity column. Blank and zero
   quantities skip a row. Correct invalid values or exclude those rows.
   Each row allows up to 100 copies. The batch limit is 1,000 labels after
   copies. For example, two mugs with stock counts of four and two yield
   six labels.
7. Choose **Use rows** to open a working copy. Edit the design or the
   **Copies** column. Choose **Review** to check the totals and thermal
   previews, then **Print batch** or **Export batch PDF**. The PDF uses
   label-sized pages. On standard single-label stock each copy gets one page.
   Multi-zone media follows the selected zone layout. For A4 or Letter
   adhesive sheets, see [Printing on label sheets](#printing-on-label-sheets).

### Files and limits

Local and Drive imports support CSV, TSV, JSON arrays, JSON Lines, Excel
(`.xlsx`), SQLite, DuckDB and Parquet. Use unique, nonempty headers. Excel
reads cached formula results. JSON object keys become columns. Store
identifiers such as `0018` as strings. Database imports read individual
tables. Filters run in the browser. Files can be up to 16 MiB, with up to
25,000 rows, 256 columns and 500,000 cells per table. Choose a smaller
range or split a file if it exceeds a limit.

The first use of each local format needs a connection to load the reader.
DuckDB downloads about 36 MB on first use. Once the installed app has cached
the reader, local imports can work offline.

### Returning to a batch

**Data** reopens the selection. **Refresh** reads Drive again or asks you to
reselect a local file. A successful refresh clears the checked rows.
Check the new results before replacing edited records. The source stays
unchanged. **Return to original** discards the working copy.

The working copy has autosave off. Closing the tab loses unsaved edits.
In **File**, **Save template** saves a layout without records and **Save
with records** saves a separate copy in this browser's library. **Export
JSON with records** downloads the copy. Printer recovery can retain submitted
labels. **Remember source on this device** optionally stores the last file
reference, range, query, mapping and constants. Use **Change source → Forget**
to clear that setting. On another computer choose the source and template
again.

[google-setup]: ../DEPLOYMENT.md#optional-google-drive-access

## Data records

The Data tab can start a sheet from the fields the label already references in
`{{field}}` expressions, or load a small sample CSV, as well as importing your
own CSV. Expand sheet moves the record sheet under the label on desktop or into
a dialog on small screens; edits there update the label at once.

Use `{{price | decimals:2}}` to print at most two decimals while dropping
trailing zeros (30.0 prints as 30, 4.5 stays 4.5); `number:2` always prints
two.

Derived columns compute a value from the other columns with the same
`{{field | transform}}` expressions the label uses, for example
`{{price | number:0}} €` as `price_short`. They evaluate in order, so a later
formula may use an earlier derived column, and they behave like any other
field on the label, in field mapping, in batch output and in the CSV export
(which can leave them out). The sheet shows them read-only with a formula
editor.

## Artwork for a print shop

On **Home**, **Print shop** starts a design at the size a VistaPrint product is
printed at. Choose the country (France, United Kingdom or United States), then
the product: business cards, flyers, postcards, stickers, product labels, hang
tags or thank-you cards. Each country has its own sizes, and not every product
is listed for every country.

The canvas shows three lines:

- The solid line is the finished edge, where the piece is cut.
- The dashed line outside it is the bleed. Extend backgrounds and pictures to
  this line, so that no white edge shows if the cut is slightly off.
- The dashed line inside it is the safe area. Keep text and logos within it.

**File → Export print PNG** downloads the design in colour at 300 DPI with the
bleed included and without the guide lines. Upload that file on the shop's own
site and check its preview before you order. A two-sided piece needs one design
for each side.

The PNG is RGB; the shop converts it to its inks, so strong colours can print
duller than on screen. The sizes were read from VistaPrint's templates in
December 2026: if its preview shows a different size, follow the preview. Studio
is not affiliated with VistaPrint.

## Printing on label sheets

Use **Print → Label sheet…** to place the current label on adhesive sheets for
a general-purpose inkjet or laser printer. This workflow produces a PDF; it does
not send printer-language commands and does not use the thermal print routes.

1. Finish the label design and confirm its width and height.
2. Choose **Current label copies** and enter a copy count, or choose **CSV
   records** to materialize every imported record in its displayed order. CSV
   mode is unavailable until the document contains records. Selecting a subset
   of records is not currently exposed in the panel.
3. Select one of the generic A4 or US Letter grids, or select **Custom grid**.
   A custom grid defines paper size, orientation, rows, columns, label width and
   height, top and left margins, horizontal and vertical gaps, and fill order.
   Invalid grids are rejected, and the document width and height must exactly
   match the selected slot dimensions before export.
4. Select **Rows first** or **Columns first**. Choose the **First unused label**
   by number or click it in the first-sheet preview. Earlier slots on the first
   page are left empty; subsequent pages start at their first slot.
5. Select **Export sheet PDF** to download `label-sheet.pdf`, or **Open print
   PDF** to open the generated PDF in a new tab or window. Opening the PDF does
   not print automatically. If the browser blocks the new window, allow the
   popup for this app or use the download action instead.
6. In the PDF viewer, select the matching A4 or Letter paper, choose **Actual
   size** or **100%**, and disable **Fit to page**, **Shrink oversized pages**,
   or any equivalent scaling option. Test on plain paper before loading label
   stock.

Sheet rasterization is currently fixed at 300 DPI monochrome. The generated PDF
uses the selected paper and slot dimensions, calculated in integer micrometres.
That establishes the software geometry; it does not guarantee that every
printer, driver, paper path, or PDF viewer will place ink at the same physical
position. Non-printable margins, automatic scaling, duplex settings, tray
selection, feed skew, humidity, and repeated-feed tolerances can all affect the
result. Qualify each printer, driver, and stock combination before production
use with the [label-sheet qualification checklist](label-sheet-qualification.md).

The current preset catalogue is generic and contains no branded product claims.
A branded preset may be added only from a verified primary manufacturer
specification that states the paper size, label dimensions, margins, pitch or
gaps, and row/column count. A reseller listing, community template, measured
sample, or similarly named product is not sufficient evidence. Record the
source and revision with the preset and physically qualify it; manufacturer
dimensions still do not guarantee a particular printer's accuracy.

Planning and PDF generation run locally and can work offline after the app and
printer SDK have completed their first successful load and are cached. Opening
or printing the local PDF does not require a cloud print service, although the
browser PDF viewer and operating-system printer driver must already be
available. Browser popup policy applies to **Open print PDF**. Browser download
policy applies to **Export sheet PDF**. Mobile and embedded browsers may offer
fewer paper-size and scaling controls than a desktop PDF viewer.
