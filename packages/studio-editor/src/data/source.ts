// SPDX-License-Identifier: AGPL-3.0-or-later
export interface DataReadOptions {
  range?: string;
  /** One-based header position within the requested range. */
  header?: number;
  delimiter?: string;
}

/** Display strings stay unchanged when a query interprets a column as a number or date. */
export interface DataTable {
  fields: string[];
  rows: string[][];
  rowNumbers?: number[];
}

export interface DataSource {
  name: string;
  tables: string[];
  kind: 'text' | 'json' | 'sheet' | 'database' | 'snapshot';
  driveId?: string;
  read(table: string, options: DataReadOptions, signal: AbortSignal): Promise<DataTable>;
  close?(): void;
}
