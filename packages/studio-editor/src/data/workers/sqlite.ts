// SPDX-License-Identifier: AGPL-3.0-or-later
import initSqlJs from 'sql.js';
import { installFileWorker, type FileRequest, type FileRequestHandler } from '../file-worker.js';
import { maxRows, maxTables, quotedIdentifier, tableBuilder } from '../table.js';

/** Reads a base table of a SQLite database with sql.js. */
export async function readSqliteFile({ file, table, urls }: FileRequest): ReturnType<FileRequestHandler> {
  // The host passes the URL of sql-wasm-browser.wasm. sql.js's own lookup fails in a bundled worker.
  const wasm = urls?.wasm;
  if (!wasm) throw new Error('The SQLite reader needs the URL of its WebAssembly module.');
  const SQL = await initSqlJs({ locateFile: () => wasm });
  const db = new SQL.Database(new Uint8Array(await file.arrayBuffer()));
  try {
    db.run('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');
    // Exclude views, virtual tables and their shadow tables. Never execute a
    // stored query or allow a requested name that wasn't in the file listing.
    const listing = db.exec(
      "SELECT name FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name LIMIT " +
        (maxTables + 1),
    );
    const tables = listing[0]?.values.map(([name]) => String(name)) ?? [];
    if (table === undefined) return tables;
    if (!tables.includes(table)) throw new Error('Choose a base table.');
    const columns = db.exec('SELECT name FROM pragma_table_xinfo(?) WHERE hidden=0 ORDER BY cid', [table])[0].values;
    const names = columns.map(([name]) => String(name));
    const data = tableBuilder(names);
    // Convert integers inside SQLite to preserve 64-bit identifiers.
    const fields = names.map((name) => {
      const field = quotedIdentifier(name);
      return 'CASE WHEN typeof(' + field + ") = 'blob' THEN hex(" + field + ') ELSE CAST(' + field + ' AS TEXT) END';
    });
    const statement = db.prepare(
      'SELECT ' + fields.join(', ') + ' FROM main.' + quotedIdentifier(table) + ' LIMIT ' + (maxRows + 1),
    );
    try {
      while (statement.step())
        data.add(
          statement.get().map((value) => String(value ?? '')),
          data.result.rows.length + 1,
        );
    } finally {
      statement.free();
    }
    return data.result;
  } finally {
    db.close();
  }
}

installFileWorker(readSqliteFile);
