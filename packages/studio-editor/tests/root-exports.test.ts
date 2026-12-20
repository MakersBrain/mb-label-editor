// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from 'vitest';
import storedNames from './fixtures/root-exports.json';

/**
 * The root entry `@makersbrain/studio-editor` keeps every runtime export, deprecated ones included, until the v6 major
 * release. The stored list was generated from `src/index.ts`; change it only together with a deliberate API change.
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
