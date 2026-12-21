// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DataSource } from '@makersbrain/studio-editor';
import { checkShape, maxTables, normalizeTable } from '@makersbrain/studio-editor/data';
import { tr } from '../../locale.js';
import { DriveError } from './google.js';
import type { DriveFile } from './index.js';

type ReadSheet = (suffix: string, byteLimit: number, signal: AbortSignal) => Promise<unknown>;
const invalidSheet = () => new DriveError(tr('Invalid Google Sheets response.', 'Réponse Google Sheets invalide.'));

/** Restrict A1 input to coordinates on the tab the user selected. */
function coordinates(table: string, input = '') {
  const cells = input.trim().toUpperCase();
  const cell = /^[A-Z]{1,3}[1-9]\d{0,7}$/;
  const columns = /^[A-Z]{1,3}(?:[1-9]\d{0,7})?:[A-Z]{1,3}(?:[1-9]\d{0,7})?$/;
  const rows = /^[1-9]\d{0,7}:[1-9]\d{0,7}$/;
  if (cells && !cell.test(cells) && !columns.test(cells) && !rows.test(cells))
    throw new DriveError(tr('Use a range such as A1:D50.', 'Utilisez une plage telle que A1:D50.'));
  const start = Number(cells.split(':')[0].match(/\d+$/)?.[0] ?? 1);
  const quoted = "'" + table.replaceAll("'", "''") + "'";
  const range = encodeURIComponent(quoted + (cells ? '!' + cells : ''));
  return { range, start };
}

function grid(response: unknown) {
  if (!response || typeof response !== 'object') throw invalidSheet();
  if (!('values' in response)) return [];
  const rows: unknown = response.values;
  if (!Array.isArray(rows)) throw invalidSheet();
  for (const row of rows) {
    if (!Array.isArray(row)) throw invalidSheet();
    checkShape(rows.length - 1, row.length);
    for (let i = 0; i < row.length; i++) {
      const value: unknown = row[i];
      if (value !== null && !['string', 'number', 'boolean'].includes(typeof value)) throw invalidSheet();
      row[i] = String(value ?? '');
    }
  }
  return rows as string[][];
}

export async function sheetSource(file: DriveFile, signal: AbortSignal, read: ReadSheet): Promise<DataSource> {
  const metadata = await read('?fields=sheets(properties(title,sheetType))', 1024 * 1024, signal);
  if (!metadata || typeof metadata !== 'object' || !('sheets' in metadata) || !Array.isArray(metadata.sheets))
    throw invalidSheet();
  const tables: string[] = [];
  for (const tab of metadata.sheets) {
    if (tab?.properties?.sheetType === 'OBJECT') continue;
    const name: unknown = tab?.properties?.title;
    if (typeof name !== 'string' || !name) throw invalidSheet();
    tables.push(name);
  }
  if (!tables.length)
    throw new DriveError(tr('No worksheets in this spreadsheet.', 'Ce classeur ne contient aucune feuille.'));
  if (tables.length > maxTables || new Set(tables).size !== tables.length)
    throw new DriveError(
      tr('Choose a spreadsheet with up to 256 tabs.', 'Choisissez un classeur de 256 onglets au maximum.'),
    );
  return {
    kind: 'sheet',
    name: file.name,
    driveId: file.id,
    tables,
    async read(table, { range, header }, stop) {
      stop.throwIfAborted();
      if (!tables.includes(table)) throw new DriveError(tr('Choose a worksheet.', 'Choisissez une feuille de calcul.'));
      const cells = coordinates(table, range);
      const path = '/values/' + cells.range + '?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE';
      const values = await read(path, 16 * 1024 * 1024, stop);
      stop.throwIfAborted();
      return normalizeTable(grid(values), header, cells.start);
    },
  };
}
