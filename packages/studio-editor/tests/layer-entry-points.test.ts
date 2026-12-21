// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';

/**
 * Each layer's `index.ts` is the entry point `@makersbrain/studio-editor/<layer>`. It exports every runtime name its
 * modules declare, and leaves a name that a module re-exports from a lower layer to that layer's entry point, so no
 * name comes from two entry points. The generated OpenAPI schemas export only types. Type-only names leave nothing to
 * compare at runtime; `npm run check` type-checks the indexes.
 */
const MAY_IMPORT = {
  model: [],
  core: ['model'],
  engine: ['model', 'core'],
  persistence: ['model', 'core'],
  formats: ['model', 'core', 'engine', 'persistence'],
  sources: ['model', 'core', 'engine', 'persistence', 'formats'],
  output: ['model', 'core', 'engine', 'persistence', 'formats'],
  data: ['model', 'core', 'engine', 'persistence', 'formats'],
} as const;
type Layer = keyof typeof MAY_IMPORT;
type Exports = Record<string, unknown>;

const modules = import.meta.glob<Exports>(
  ['../src/{model,core,engine,persistence,formats,sources,output,data}/**/*.ts', '!**/*.d.ts'],
  { eager: true },
);
const layerOf = (path: string) => path.split('/')[2] as Layer;
const indexOf = (layer: Layer) => modules[`../src/${layer}/index.ts`];

describe('layer entry points', () => {
  it.each(Object.keys(MAY_IMPORT) as Layer[])('%s/index.ts exports the names its layer declares', (layer) => {
    const index = indexOf(layer);
    expect(index, `src/${layer}/index.ts is missing`).toBeDefined();
    const lower = MAY_IMPORT[layer].map(indexOf);
    const declared = new Set<string>();
    for (const [path, exports] of Object.entries(modules)) {
      if (layerOf(path) !== layer || path.endsWith('/index.ts')) continue;
      for (const [name, value] of Object.entries(exports))
        if (!lower.some((entry) => name in entry && entry[name] === value)) declared.add(name);
    }
    expect(Object.keys(index).sort()).toEqual([...declared].sort());
  });

  it('exports each runtime name from one entry point only', () => {
    const owners = new Map<string, Layer[]>();
    for (const layer of Object.keys(MAY_IMPORT) as Layer[])
      for (const name of Object.keys(indexOf(layer))) owners.set(name, [...(owners.get(name) ?? []), layer]);
    expect([...owners].filter(([, layers]) => layers.length > 1)).toEqual([]);
  });
});
