// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DataTable } from '@makersbrain/studio-editor';

export const maxRows = 25_000;
export const maxColumns = 256;
export const maxCells = 500_000;
export const maxCellLength = 32_768;
export const maxTables = 256;

export function checkShape(rows: number, columns: number) {
  if (rows > maxRows || columns > maxColumns || rows * columns > maxCells)
    throw new Error('Choose a smaller table or range. The limits are 25,000 rows, 256 columns and 500,000 cells.');
}

/** Bound both cell count and expanded strings, even for compressed sources. */
export function tableBuilder(names: string[]) {
  const fields = Array.from(names, (name) => name?.trim() ?? '');
  if (!fields.length || fields.some((name) => !name || name.length > 1024) || new Set(fields).size !== fields.length)
    throw new Error('Choose a header row with unique, non-empty column names of at most 1,024 characters.');
  checkShape(0, fields.length);
  const rows: string[][] = [];
  const rowNumbers: number[] = [];
  let length = 0;
  function add(row: string[], number: number) {
    checkShape(rows.length + 1, fields.length);
    if (row.slice(fields.length).some((value) => value))
      throw new Error('Row ' + number + ' has more values than headers. Check the delimiter and header row.');
    rows.push(
      fields.map((_, index) => {
        const value = row[index] ?? '';
        if (value.length > maxCellLength) throw new Error('A cell in row ' + number + ' exceeds 32,768 characters.');
        length += value.length;
        if (length > 16 * 1024 * 1024)
          throw new Error('Table text exceeds 16 million characters. Choose a smaller range.');
        return value;
      }),
    );
    rowNumbers.push(number);
  }
  return { add, result: { fields, rows, rowNumbers } };
}

export function normalizeTable(matrix: string[][], header = 1, startRow = 1): DataTable {
  const names = matrix[header - 1];
  if (!Number.isInteger(header) || header < 1 || !names?.length)
    throw new Error('Choose a header row within the data.');
  const table = tableBuilder(names);
  for (let i = header; i < matrix.length; i++) {
    const row = matrix[i];
    if (row?.some(Boolean)) table.add(row, i + startRow);
  }
  return table.result;
}

export function quotedIdentifier(name: string) {
  if (name.includes('\0')) throw new Error('Invalid database identifier.');
  return '"' + name.replaceAll('"', '""') + '"';
}
