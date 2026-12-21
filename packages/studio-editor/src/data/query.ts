// SPDX-License-Identifier: AGPL-3.0-or-later
import type { DataTable } from './source.js';

export const operators = {
  contains: 'contains',
  equals: 'equals',
  empty: 'is empty',
  filled: 'has a value',
  gt: 'greater than',
  lt: 'less than',
  between: 'number between',
  before: 'before',
  after: 'after',
  dates: 'date between',
} as const;
type Mode = 'text' | 'number' | 'date';
export interface Condition {
  field: string;
  op: keyof typeof operators;
  value: string;
  end: string;
}
export interface DataQuery {
  search: string;
  column: string;
  any: boolean;
  filters: Condition[];
  sort?: { field: string; mode: Mode; descending: boolean };
}
export const emptyQuery = (): DataQuery => ({ search: '', column: '', any: false, filters: [] });
export function comparison(op: Condition['op']): Mode {
  if (['gt', 'lt', 'between'].includes(op)) return 'number';
  if (['before', 'after', 'dates'].includes(op)) return 'date';
  return 'text';
}
function parse(value: string, mode: Mode) {
  const raw = value.trim();
  if (mode === 'date') {
    if (!/^\d{4}-\d\d-\d\d$/.test(raw)) return;
    const date = new Date(raw);
    if (!Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === raw) return date.valueOf();
  } else if (mode === 'number') {
    if (!/^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(raw)) return;
    const n = Number(raw.replace(',', '.'));
    if (Number.isFinite(n)) return n;
  } else return raw.toLowerCase();
}

/** Use the original array index as the key throughout a snapshot, including duplicate rows. */
export function queryTable(table: DataTable, query: DataQuery) {
  const field = (name: string) => {
    const index = table.fields.indexOf(name);
    if (index < 0) throw new Error(`Column “${name}” is missing. Update the query.`);
    return index;
  };
  const search = query.search.trim().toLowerCase();
  const searchColumn = query.column ? field(query.column) : -1;
  const filters = query.filters.map(({ field: name, op, value, end }) => {
    const col = field(name);
    const mode = comparison(op);
    const a = parse(value, mode);
    const b = parse(end, mode);
    if (!(op in operators) || a === undefined || ((op === 'between' || op === 'dates') && (b === undefined || b < a)))
      throw new Error(`Check the ${mode} filter for ${name}.`);
    return { col, op, mode, a, b };
  });
  const sort = query.sort;
  const sortColumn = sort ? field(sort.field) : -1;
  const keys = new Map<number, string | number>();
  const matches: number[] = [];
  let invalid = 0;
  table.rows.forEach((row, id) => {
    if (
      search &&
      !(searchColumn < 0
        ? row.some((v) => v.toLowerCase().includes(search))
        : row[searchColumn]?.toLowerCase().includes(search))
    )
      return;
    let failed = false;
    const satisfies = filters.map(({ col, mode, a, b, op }) => {
      const raw = row[col] ?? '';
      if (op === 'empty') return !raw.trim();
      if (op === 'filled') return !!raw.trim();
      const v = parse(raw, mode);
      if (v === undefined) {
        failed = true;
        return false;
      }
      if (op === 'contains') return String(v).includes(String(a));
      if (op === 'equals') return v === a;
      if (op === 'gt' || op === 'after') return v > a;
      if (op === 'lt' || op === 'before') return v < a;
      return b !== undefined && v >= a && v <= b;
    });
    if (!filters.length || (query.any ? satisfies.some(Boolean) : satisfies.every(Boolean))) {
      matches.push(id);
      if (sort) {
        const key = parse(row[sortColumn] ?? '', sort.mode);
        if (key === undefined) failed = true;
        else keys.set(id, key);
      }
    }
    if (failed) invalid++;
  });
  if (sort)
    matches.sort((l, r) => {
      const a = keys.get(l),
        b = keys.get(r);
      if (a === b) return l - r;
      if (a === undefined) return 1;
      if (b === undefined) return -1;
      return (a < b ? -1 : 1) * (sort.descending ? -1 : 1);
    });
  return { matches, invalid };
}
