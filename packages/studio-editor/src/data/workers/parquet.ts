// SPDX-License-Identifier: AGPL-3.0-or-later
import { parquetMetadata, parquetRead, parquetSchema } from 'hyparquet';
import { compressors } from 'hyparquet-compressors';
import { installFileWorker, type FileRequest, type FileRequestHandler } from '../file-worker.js';
import { checkShape, maxCells, tableBuilder } from '../table.js';

function asText(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (value && typeof value === 'object')
    return JSON.stringify(value, (_, v) => (typeof v === 'bigint' ? String(v) : v));
  return String(value ?? '');
}

// DuckDB-Wasm downloads a remote extension for Parquet. Use a bundled local
// decoder instead, including the common compression codecs.
export async function readParquetFile({ file }: FileRequest): ReturnType<FileRequestHandler> {
  const buffer = await file.arrayBuffer();
  const metadata = parquetMetadata(buffer);
  const fields = parquetSchema(metadata).children.map((c) => c.element.name);
  checkShape(Number(metadata.num_rows), fields.length);
  const data = tableBuilder(fields);
  let bytes = 0n;
  let values = 0n;
  let rows = 0n;
  for (const group of metadata.row_groups) {
    rows += group.num_rows;
    if (group.num_rows < 0n) throw new Error('Invalid Parquet row count.');
    for (const column of group.columns) {
      const meta = column.meta_data;
      if (column.file_path || !meta) throw new Error('Choose a self-contained Parquet file.');
      if (meta.total_uncompressed_size < 0n || meta.num_values < 0n) throw new Error('Invalid Parquet column size.');
      bytes += meta.total_uncompressed_size;
      values += meta.num_values;
    }
    if (bytes > 32n * 1024n * 1024n) throw new Error('Choose a Parquet file up to 32 MiB uncompressed.');
    if (values > BigInt(maxCells)) throw new Error('Choose a Parquet file up to 500,000 values.');
  }
  if (rows !== metadata.num_rows) throw new Error('Invalid Parquet row count.');
  await parquetRead({
    file: buffer,
    metadata,
    compressors,
    onComplete: (records) => {
      records.forEach((row, i) => data.add(row.map(asText), i + 1));
    },
  });
  if (BigInt(data.result.rows.length) !== rows) throw new Error('Incomplete Parquet table.');
  return data.result;
}

installFileWorker(readParquetFile);
