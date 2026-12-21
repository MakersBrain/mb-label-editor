// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * The data layer: data sources, queries and field mapping, the data table limits, and the data file protocol with
 * `openDataFile`. The file readers are separate entry points, `@makersbrain/studio-editor/data/workers/<name>`, that
 * the host starts as workers: this entry point loads none of them.
 */
export * from './file-worker.js';
export * from './files.js';
export * from './mapping.js';
export * from './query.js';
export * from './source.js';
export * from './table.js';
