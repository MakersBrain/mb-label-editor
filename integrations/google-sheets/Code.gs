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

function showPreview_(scope, intent = 'preview', mapping, addonOrigin, language = 'fr') {
  const en = language === 'en';
  const ui = SpreadsheetApp.getUi();
  const origin = mapping
    ? addonOrigin
    : pilotEditorOrigin || PropertiesService.getScriptProperties().getProperty('EDITOR_ORIGIN');
  if (!origin || (!mapping && !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(origin))) {
    ui.alert(
      'Dans les propriétés du script, indiquez pour EDITOR_ORIGIN le site HTTPS approuvé, sans chemin ni barre oblique finale.',
    );
    return;
  }
  const selection = SpreadsheetApp.getActiveSpreadsheet().getSelection();
  const sheet = selection.getActiveSheet();
  const list = scope === 'selection' && selection.getActiveRangeList();
  const snapshot = capture_(sheet, scope, list ? list.getRanges() : [], intent, mapping, language);
  if (snapshot.error) {
    ui.alert(snapshot.error);
    return;
  }
  // Reserve space for the request ID that the dialog generates on consent.
  const body = JSON.stringify({ ...snapshot, requestId: '0'.repeat(32) });
  if (Utilities.newBlob(body).getBytes().length > 256 * 1024) {
    ui.alert(
      en
        ? 'This preview exceeds 256 KiB. Select fewer rows.'
        : 'Cet aperçu dépasse 256 Kio. Sélectionnez moins de lignes.',
    );
    return;
  }
  const dialog = HtmlService.createTemplateFromFile('Dialog');
  dialog.transfer = JSON.stringify({
    origin,
    snapshot,
    language,
    ...(mapping?.template && {
      sharedHeaders: [...new Set([...mappedHeaders_(mapping), mapping.quantity].filter(Boolean))],
    }),
  });
  ui.showModalDialog(
    dialog.evaluate().setWidth(500).setHeight(465),
    en ? 'MakersBrain Labels' : 'Étiquettes MakersBrain',
  );
}

function capture_(sheet, scope, ranges, intent = 'preview', mapping, language = 'fr') {
  const en = language === 'en';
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
  const empty = {
    error: en
      ? 'No data rows. Select rows below the headers in row 1.'
      : 'Aucune ligne de stock. Sélectionnez des données sous les titres de la première ligne.',
  };
  if (!blocks.length) return empty;
  const headers = sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getDisplayValues()[0]
    .map((s) => s.trim());
  // Use positional keys for templates. A field called "row" or "labelQuantity"
  // must never overwrite job metadata. Read a reused column only once.
  const generic = !!mapping?.template;
  const unique = generic ? mappedHeaders_(mapping) : [];
  const fields = generic
    ? {
        ...unique,
        ...(mapping.quantity && { labelQuantity: mapping.quantity }),
      }
    : mapping || {
        name: 'Name',
        sku: 'Internal Reference',
        salesPrice: 'Sales Price',
        quantityOnHand: 'Quantity On Hand',
        labelQuantity: "Qté d'étiquettes",
      };
  const columns = {};
  for (const [key, header] of Object.entries(fields)) {
    const index = headers.indexOf(header);
    if (!mapping && index < 0 && key === 'labelQuantity') continue;
    if (index < 0)
      return { error: (en ? 'Missing header in row 1 for ' : 'Titre manquant à la ligne 1 pour ') + header };
    if (headers.lastIndexOf(header) !== index)
      return { error: (en ? 'Duplicate header in row 1 for ' : 'Titre en double à la ligne 1 pour ') + header };
    columns[key] = index + 1;
  }

  const rows = [];
  const mappedValues = generic && compileMapping_(mapping);
  if (generic && !mappedValues)
    return { error: en ? 'Check the custom field values.' : 'Vérifiez les valeurs personnalisées.' };
  if ((intent === 'requested' || (!generic && intent !== 'preview')) && !columns.labelQuantity)
    return { error: en ? 'Missing label quantity column.' : "Colonne Qté d'étiquettes manquante." };
  for (const [first, end] of blocks) {
    for (let start = first; start <= end; start += 250) {
      const count = Math.min(250, end - start + 1);
      const values = {};
      for (const [key, column] of Object.entries(columns)) {
        const range = sheet.getRange(start, column, count, 1);
        const displayed = generic ? key !== 'labelQuantity' : key === 'name' || key === 'sku';
        values[key] = displayed ? range.getDisplayValues() : range.getValues();
      }
      for (let offset = 0; offset < count; offset++) {
        const row = { row: start + offset };
        if (mapping && !generic) row.quantityOnHand = null;
        let populated = false;
        for (const [key, cells] of Object.entries(values)) {
          const value = cells[offset][0];
          if (typeof value !== 'string' || value.trim()) populated = true;
          if (typeof value === 'string' && value.length > 1024)
            return {
              error:
                (en ? 'A cell exceeds 1,024 characters in row ' : 'Une cellule dépasse 1 024 caractères à la ligne ') +
                row.row +
                '.',
            };
          // Dates, checkboxes and other unsupported types must never turn into valid numbers.
          row[key] = typeof value === 'string' || typeof value === 'number' ? value : null;
        }
        // A whole-sheet request only shares explicitly requested rows. Keep
        // malformed counts for review instead of silently omitting them.
        if (
          intent === 'requested' &&
          row.labelQuantity !== null &&
          /^(?:0+(?:[.,]0+)?)?$/.test(String(row.labelQuantity).trim())
        )
          continue;
        if (populated) {
          const output = generic && mappedValues(row);
          if (generic && !output)
            return {
              error:
                (en
                  ? 'A custom value exceeds 1,024 characters in row '
                  : 'Une valeur personnalisée dépasse 1 024 caractères à la ligne ') +
                row.row +
                '.',
            };
          rows.push(
            generic
              ? {
                  row: row.row,
                  values: output,
                  labelQuantity: mapping.quantity ? row.labelQuantity : 1,
                }
              : row,
          );
        }
        if (rows.length > 100)
          return {
            error: en
              ? 'Select at most 100 filled rows per preview.'
              : 'Sélectionnez 100 lignes remplies au maximum par aperçu.',
          };
      }
    }
  }
  if (!rows.length)
    return intent === 'requested'
      ? {
          error: en
            ? 'Enter the number of labels to print before continuing.'
            : mapping
              ? 'Indiquez le nombre d’étiquettes avant de continuer.'
              : "Renseignez Qté d'étiquettes avant de continuer.",
        }
      : empty;
  return {
    version: generic ? 2 : 1,
    type: (mapping ? 'labels.' : 'inventory.') + intent,
    tab: sheet.getName(),
    scope,
    rows,
    ...(generic && { template: mapping.template }),
  };
}

function mappedHeaders_(mapping) {
  return [...new Set(mapping.columns.filter((column) => typeof column === 'string'))];
}

// Resolve only explicitly mapped fields. Compile before reading rows so column order
// is irrelevant and text supplied by cells can never introduce another expression.
function compileMapping_({ template, columns, quantity }) {
  const headers = mappedHeaders_({ columns });
  if (!headers.length && !quantity) return;
  const names = new Map(template.fields.map((name, i) => [name, i]));
  if (!names.has('sku') && names.has('ref')) names.set('sku', names.get('ref'));
  if (!names.has('ref') && names.has('sku')) names.set('ref', names.get('sku'));
  const order = new Map();
  const visiting = new Set();
  function compile(i) {
    if (order.has(i)) return true;
    if (visiting.has(i)) return false;
    visiting.add(i);
    const source = columns[i];
    if (typeof source === 'string') {
      const index = headers.indexOf(source);
      order.set(i, (row) => row[index]);
      return true;
    }
    if (
      !source ||
      Array.isArray(source) ||
      Object.keys(source).length !== 1 ||
      typeof source.expression !== 'string' ||
      source.expression.length > 1024
    )
      return false;
    const parts = [];
    let target = parts;
    for (const token of source.expression.split(/(\[\[|\]\]|\{\{[^{}]*\}\}|\{\{|\}\})/g)) {
      if (token === '[[') {
        if (target !== parts) return false;
        target = [];
      } else if (token === ']]') {
        if (target === parts || !target.some(Number.isInteger)) return false;
        parts.push(target);
        target = parts;
      } else if (token.startsWith('{{')) {
        const index = names.get(token.slice(2, -2).trim());
        if (index === undefined || !compile(index)) return false;
        target.push(index);
      } else if (token === '}}') return false;
      else if (token) target.push(token);
    }
    if (target !== parts) return false;
    order.set(i, (_, values) => {
      const text = (part) => (typeof part === 'number' ? values[part] : part);
      let output = '';
      for (const part of parts) {
        if (!Array.isArray(part)) output += text(part);
        else if (part.some((ref) => typeof ref === 'number' && values[ref].trim())) output += part.map(text).join('');
        if (output.length > 1024) return;
      }
      return output;
    });
    return true;
  }
  for (let i = 0; i < columns.length; i++) if (!compile(i)) return;
  return (row) => {
    const values = [];
    for (const [i, read] of order) {
      const value = read(row, values);
      if (value === undefined) return;
      values[i] = value;
    }
    return values;
  };
}
