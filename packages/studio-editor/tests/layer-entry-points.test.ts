// SPDX-License-Identifier: AGPL-3.0-or-later
import { readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Each layer's `index.ts` is the entry point `@makersbrain/studio-editor/<layer>`. It exports every runtime name its
 * modules declare, and leaves a name that a module re-exports from a lower layer to that layer's entry point, so no
 * name comes from two entry points. The modules in `INTERNAL` stay out of every entry point. The runtime check
 * compares module values; the type check below compares every name, type-only ones included, with the TypeScript
 * compiler. The data file workers in `data/workers/` are entry points of their own (`/data/workers/<name>`): `/data`
 * leaves them out, so that it loads none of their readers.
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
// Modules no entry point exports: the generated OpenAPI types, whose clients are the public API; the generated v6
// document types, which stay internal until E3 moves the editor to them; the output binding, a contract of E1-08
// that nothing uses until E6a stores bindings; the engine contract of E1-09, which stays internal until E2
// implements it, with the message host of E2-25 and its v5 method table, which the worker SDK of E2-28
// (`engine/worker-sdk.ts`) uses without exporting them, as it uses the resource store of E2-31 and the Studio module's
// errors of E2-36, with the adapter's wrapping of the printer module's errors of E2-37 (`engine/printer-calls.ts`);
// and the format adapter contract of E1-10, which stays internal until E5 moves the formats to it.
const INTERNAL = [
  'output/cloud-print/schema.ts',
  'sources/asset-catalog/schema.ts',
  'model/generated.ts',
  'output/output-binding.ts',
  'engine/engine.ts',
  'engine/host.ts',
  'engine/document-methods.ts',
  'engine/resource-store.ts',
  'engine/studio-errors.ts',
  'engine/printer-calls.ts',
  'formats/format-adapter.ts',
];
type Exports = Record<string, unknown>;

const modules = import.meta.glob<Exports>(
  [
    '../src/{model,core,engine,persistence,formats,sources,output,data}/**/*.ts',
    '!**/*.d.ts',
    '!../src/data/workers/**',
  ],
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
      if (layerOf(path) !== layer || path.endsWith('/index.ts') || INTERNAL.includes(path.slice('../src/'.length)))
        continue;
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

describe('layer entry point types', () => {
  const src = resolve(dirname(fileURLToPath(import.meta.url)), '../src');
  const files = (Object.keys(MAY_IMPORT) as Layer[]).flatMap((layer) =>
    readdirSync(join(src, layer), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
      .map((file) => join(src, layer, file))
      .filter((file) => !file.startsWith(join(src, 'data', 'workers') + sep)),
  );
  // Every entry point of the package: the root, each layer's index and the data workers.
  const workers = join(src, 'data', 'workers');
  const entries = [
    join(src, 'index.ts'),
    ...(Object.keys(MAY_IMPORT) as Layer[]).map((layer) => join(src, layer, 'index.ts')),
    ...readdirSync(workers)
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
      .map((file) => join(workers, file)),
  ];
  const program = ts.createProgram([...files, ...entries], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    resolveJsonModule: true,
    strict: true,
    noEmit: true,
    skipLibCheck: true,
  });
  const checker = program.getTypeChecker();
  // Each exported name with the symbol that declares it, so that a re-export counts as the same name.
  const exportsOf = (file: string) => {
    const module = checker.getSymbolAtLocation(program.getSourceFile(file)!)!;
    return checker
      .getExportsOfModule(module)
      .map(
        (symbol) =>
          [symbol.name, symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol] as const,
      );
  };
  const path = (file: string) => relative(src, file).split(sep).join('/');
  const entry = Object.fromEntries(
    (Object.keys(MAY_IMPORT) as Layer[]).map((layer) => [layer, new Map(exportsOf(join(src, layer, 'index.ts')))]),
  ) as Record<Layer, Map<string, ts.Symbol>>;

  it.each(Object.keys(MAY_IMPORT) as Layer[])('%s/index.ts exports every name its layer declares', (layer) => {
    const missing: string[] = [];
    for (const file of files) {
      const name = path(file);
      if (name.split('/')[0] !== layer || name === `${layer}/index.ts` || INTERNAL.includes(name)) continue;
      for (const [exported, symbol] of exportsOf(file)) {
        if (MAY_IMPORT[layer].some((lower) => entry[lower].get(exported) === symbol)) continue;
        if (entry[layer].get(exported) !== symbol) missing.push(`${name}: ${exported}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('exports no name of an internal module from any entry point', () => {
    const leaked = entries.flatMap((file) =>
      exportsOf(file)
        .filter(([, symbol]) =>
          symbol.declarations?.some((declaration) => INTERNAL.includes(path(declaration.getSourceFile().fileName))),
        )
        .map(([exported]) => `${path(file)}: ${exported}`),
    );
    expect(leaked).toEqual([]);
    // The root entry imports Svelte components the compiler here cannot read; its other exports must still resolve.
    expect(exportsOf(join(src, 'index.ts')).length).toBeGreaterThan(200);
  });

  it.each(Object.keys(MAY_IMPORT) as Layer[])('%s/index.ts exports no name of another layer', (layer) => {
    const foreign = [...entry[layer]]
      .map(([exported, symbol]) => [exported, path(symbol.declarations![0].getSourceFile().fileName)] as const)
      .filter(([, declared]) => !declared.startsWith('../') && declared.split('/')[0] !== layer);
    expect(foreign).toEqual([]);
  });
});
