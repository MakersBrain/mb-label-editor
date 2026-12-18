// SPDX-License-Identifier: AGPL-3.0-or-later
/** @OnlyCurrentDoc */

// Set in the uploaded copy by sheets:pilot. Manual installations use Script Properties.
const pilotEditorOrigin = '';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('MakersBrain')
    .addItem('Aperçu des lignes sélectionnées', 'previewSelectedRows')
    .addItem('Aperçu de la feuille entière', 'previewCurrentSheet')
    .addToUi();
}

function previewSelectedRows() {
  showPreview_('selection');
}

function previewCurrentSheet() {
  showPreview_('sheet');
}

function showPreview_(scope, intent = 'preview') {
  const ui = SpreadsheetApp.getUi();
  const origin = pilotEditorOrigin || PropertiesService.getScriptProperties().getProperty('EDITOR_ORIGIN');
  if (!origin || !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(origin)) {
    ui.alert('Dans les propriétés du script, indiquez pour EDITOR_ORIGIN le site HTTPS approuvé, sans chemin ni barre oblique finale.');
    return;
  }
  const selection = SpreadsheetApp.getActiveSpreadsheet().getSelection();
  const sheet = selection.getActiveSheet();
  const list = scope === 'selection' && selection.getActiveRangeList();
  const snapshot = capture_(sheet, scope, list ? list.getRanges() : [], intent);
  if (snapshot.error) {
    ui.alert(snapshot.error);
    return;
  }
  // Reserve space for the request ID that the dialog generates on consent.
  const body = JSON.stringify({ ...snapshot, requestId: '0'.repeat(32) });
  if (Utilities.newBlob(body).getBytes().length > 256 * 1024) {
    ui.alert('Cet aperçu dépasse 256 Kio. Sélectionnez moins de lignes.');
    return;
  }
  const dialog = HtmlService.createTemplateFromFile('Dialog');
  dialog.transfer = JSON.stringify({ origin, snapshot });
  ui.showModalDialog(dialog.evaluate().setWidth(500).setHeight(465), 'Étiquettes MakersBrain');
}

function capture_(sheet, scope, ranges, intent = 'preview') {
  const last = sheet.getLastRow();
  const spans =
    scope === 'sheet'
      ? [[2, last]]
      : ranges.map((range) => [Math.max(2, range.getRow()), Math.min(last, range.getLastRow())]);
  // Merge intervals before reading. A full-column selection never allocates a list of row numbers.
  const blocks = [];
  for (const [start, end] of spans.sort((a, b) => a[0] - b[0])) {
    if (start > end) continue;
    const previous = blocks[blocks.length - 1];
    if (previous && start <= previous[1] + 1) previous[1] = Math.max(previous[1], end);
    else blocks.push([start, end]);
  }
  const empty = { error: 'Aucune ligne de stock. Sélectionnez des données sous les titres de la première ligne.' };
  if (!blocks.length) return empty;
  const headers = sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getDisplayValues()[0]
    .map((s) => s.trim());
  const fields = {
    name: 'Name',
    sku: 'Internal Reference',
    salesPrice: 'Sales Price',
    quantityOnHand: 'Quantity On Hand',
    labelQuantity: "Qté d'étiquettes",
  };
  const columns = {};
  for (const [key, header] of Object.entries(fields)) {
    const index = headers.indexOf(header);
    if (index < 0 && key === 'labelQuantity') continue;
    if (index < 0) return { error: 'Titre manquant à la ligne 1 pour ' + header };
    if (headers.lastIndexOf(header) !== index) return { error: 'Titre en double à la ligne 1 pour ' + header };
    columns[key] = index + 1;
  }

  const rows = [];
  if (intent !== 'preview' && !columns.labelQuantity)
    return { error: "Colonne Qté d'étiquettes manquante." };
  for (const [first, end] of blocks) {
    for (let start = first; start <= end; start += 250) {
      const count = Math.min(250, end - start + 1);
      const values = {};
      for (const [key, column] of Object.entries(columns)) {
        const range = sheet.getRange(start, column, count, 1);
        values[key] = key === 'name' || key === 'sku' ? range.getDisplayValues() : range.getValues();
      }
      for (let offset = 0; offset < count; offset++) {
        const row = { row: start + offset };
        let populated = false;
        for (const [key, cells] of Object.entries(values)) {
          const value = cells[offset][0];
          if (typeof value !== 'string' || value.trim()) populated = true;
          if (typeof value === 'string' && value.length > 1024)
            return { error: 'Une cellule dépasse 1 024 caractères à la ligne ' + row.row + '.' };
          // Dates, checkboxes and other unsupported types must never turn into valid numbers.
          row[key] = typeof value === 'string' || typeof value === 'number' ? value : null;
        }
        // A whole-sheet request only shares explicitly requested rows. Keep
        // malformed counts for review instead of silently omitting them.
        if (intent === 'requested' && row.labelQuantity !== null &&
          /^(?:0+(?:[.,]0+)?)?$/.test(String(row.labelQuantity).trim())) continue;
        if (populated) rows.push(row);
        if (rows.length > 100) return { error: 'Sélectionnez 100 lignes remplies au maximum par aperçu.' };
      }
    }
  }
  if (!rows.length) return intent === 'requested' ? { error: "Renseignez Qté d'étiquettes avant de continuer." } : empty;
  return { version: 1, type: 'inventory.' + intent, tab: sheet.getName(), scope, rows };
}
