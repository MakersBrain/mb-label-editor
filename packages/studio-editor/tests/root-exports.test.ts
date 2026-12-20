// SPDX-License-Identifier: AGPL-3.0-or-later
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import storedNames from './fixtures/root-exports.json';
import storedTypeNames from './fixtures/root-type-exports.json';

/**
 * The root entry `@makersbrain/studio-editor` keeps every export, deprecated ones included, until the v6 major
 * release. The stored lists were generated from `src/index.ts` (runtime names) and the built `dist/index.d.ts` (the
 * type-only names); change them only together with a deliberate API change.
 */
describe('root entry exports', () => {
  it('stores a sorted list without duplicates', () => {
    expect(storedNames).toEqual([...new Set(storedNames)].sort());
  });

  it('exports exactly the stored names', async () => {
    const actualNames = Object.keys(await import('../src/index.js')).sort();
    const stored = new Set(storedNames);
    const actual = new Set(actualNames);
    const added = actualNames.filter((name) => !stored.has(name));
    const removed = storedNames.filter((name) => !actual.has(name));
    expect(
      { added, removed },
      'The root exports of @makersbrain/studio-editor changed. A removed name breaks consumers; ' +
        'an added name must be added to tests/fixtures/root-exports.json.',
    ).toEqual({ added: [], removed: [] });
  });
});

describe('root entry type-only exports', () => {
  it('stores a sorted list without duplicates and without runtime names', () => {
    expect(storedTypeNames).toEqual([...new Set(storedTypeNames)].sort());
    const runtime = new Set(storedNames);
    expect(storedTypeNames.filter((name) => runtime.has(name))).toEqual([]);
  });

  it('re-exports every stored type name from the file that npm run check guards', () => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'root-type-exports.ts'), 'utf8');
    const list = /export type \{([^}]*)\} from '\.\.\/src\/index\.js';/.exec(source)?.[1] ?? '';
    const guarded = list
      .split(',')
      .map((name) => name.trim())
      .filter(Boolean);
    const stored = new Set(storedTypeNames);
    const inGuard = new Set(guarded);
    expect(
      {
        missingFromGuard: storedTypeNames.filter((name) => !inGuard.has(name)),
        missingFromList: guarded.filter((name) => !stored.has(name)),
      },
      'tests/root-type-exports.ts must re-export exactly the names of tests/fixtures/root-type-exports.json.',
    ).toEqual({ missingFromGuard: [], missingFromList: [] });
  });
});
