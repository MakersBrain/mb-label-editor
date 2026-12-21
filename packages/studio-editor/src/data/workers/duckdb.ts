// SPDX-License-Identifier: AGPL-3.0-or-later
import { AsyncDuckDB, VoidLogger } from '@duckdb/duckdb-wasm';
import { installFileWorker, type FileRequest, type FileRequestHandler } from '../file-worker.js';
import { maxRows, maxTables, quotedIdentifier, tableBuilder } from '../table.js';

/** Reads a base table of a DuckDB database with DuckDB-Wasm. */
export async function readDuckdbFile({ file, table, urls }: FileRequest): ReturnType<FileRequestHandler> {
  // The host passes the URLs of duckdb-eh.wasm and duckdb-browser-eh.worker.js.
  if (!urls?.wasm || !urls.worker)
    throw new Error('The DuckDB reader needs the URLs of its WebAssembly module and worker.');
  const db = new AsyncDuckDB(new VoidLogger(), new Worker(urls.worker));
  try {
    await db.instantiate(urls.wasm);
    await db.registerFileBuffer('input.duckdb', new Uint8Array(await file.arrayBuffer()));
    const conn = await db.connect();
    // Only the private in-memory file and its journal probe are allowed.
    // Lock settings before attaching any user-controlled database.
    await conn.query(
      [
        'SET autoinstall_known_extensions=false',
        'SET autoload_known_extensions=false',
        'SET allow_community_extensions=false',
        "SET memory_limit='64MB'",
        "SET allowed_paths=['input.duckdb','input.duckdb.wal']",
        'SET enable_external_access=false',
        'SET lock_configuration=true',
      ].join('; '),
    );
    await conn.query("ATTACH 'input.duckdb' AS dataset (READ_ONLY)");
    const metadata = await conn.query(
      "SELECT schema_name, table_name, sql FROM duckdb_tables() WHERE database_name = 'dataset' AND NOT internal ORDER BY schema_name, table_name LIMIT " +
        (maxTables + 1),
    );
    const tables = metadata.toArray().map((row) => ({
      name: row.schema_name === 'main' ? row.table_name : row.schema_name + '.' + row.table_name,
      path: 'dataset.' + quotedIdentifier(row.schema_name) + '.' + quotedIdentifier(row.table_name),
      generated: /\bGENERATED\s+ALWAYS\b/i.test(row.sql),
    }));
    if (table === undefined) return tables.map((t) => t.name);
    const selected = tables.find((t) => t.name === table);
    if (!selected || selected.generated) throw new Error('Choose a base table without generated columns.');
    const columns = await conn.query('SELECT * FROM ' + selected.path + ' LIMIT 0');
    const names = columns.schema.fields.map((f) => f.name);
    const data = tableBuilder(names);
    const fields = names.map((name) => 'CAST(' + quotedIdentifier(name) + ' AS VARCHAR)');
    const stream = await conn.send(
      'SELECT ' + fields.join(', ') + ' FROM ' + selected.path + ' LIMIT ' + (maxRows + 1),
      true,
    );
    for await (const batch of stream) {
      const vectors = names.map((_, i) => batch.getChildAt(i));
      for (let i = 0; i < batch.numRows; i++)
        data.add(
          vectors.map((v) => String(v?.get(i) ?? '')),
          data.result.rows.length + 1,
        );
    }
    return data.result;
  } finally {
    await db.terminate();
  }
}

installFileWorker(readDuckdbFile);
