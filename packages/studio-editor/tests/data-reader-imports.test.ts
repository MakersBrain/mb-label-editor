// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it, vi } from 'vitest';

/**
 * The file readers are optional peer dependencies (docs/stories/e0-layers.md, E0-17): `/data` must load none of them,
 * and only the worker entries import them. Each reader is replaced by a stand-in that records when it loads.
 */
const loaded = vi.hoisted(() => [] as string[]);
vi.mock('@duckdb/duckdb-wasm', () => (loaded.push('@duckdb/duckdb-wasm'), {}));
vi.mock('fflate', () => (loaded.push('fflate'), {}));
vi.mock('hyparquet', () => (loaded.push('hyparquet'), {}));
vi.mock('hyparquet-compressors', () => (loaded.push('hyparquet-compressors'), {}));
vi.mock('sql.js', () => (loaded.push('sql.js'), { default: {} }));
vi.mock('ssf', () => (loaded.push('ssf'), { default: {} }));

describe('data file readers', () => {
  it('stay out of the /data entry point', async () => {
    const data = await import('@makersbrain/studio-editor/data');
    expect(data.openDataFile).toBeTypeOf('function');
    expect(loaded).toEqual([]);
  });

  it.each([
    ['text', 'readTextFile', []],
    ['excel', 'readExcelFile', ['fflate', 'ssf']],
    ['parquet', 'readParquetFile', ['hyparquet', 'hyparquet-compressors']],
    ['sqlite', 'readSqliteFile', ['sql.js']],
    ['duckdb', 'readDuckdbFile', ['@duckdb/duckdb-wasm']],
  ])('load with the %s worker entry, which exports %s', async (name, handler, readers) => {
    loaded.length = 0;
    const entry: Record<string, unknown> = await import(`../src/data/workers/${name}.ts`);
    expect(Object.keys(entry)).toEqual([handler]);
    expect(entry[handler]).toBeTypeOf('function');
    expect(loaded.sort()).toEqual(readers);
  });
});
