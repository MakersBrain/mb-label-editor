// SPDX-License-Identifier: AGPL-3.0-or-later
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExternalResourceProvider } from '../src/index.js';

/** Counts the databases the defaults create; none of them opens IndexedDB until it is used. */
const databases = vi.hoisted(() => ({ created: 0 }));
vi.mock('../src/persistence/database.js', async (original) => {
  const actual = await original<typeof import('../src/persistence/database.js')>();
  return {
    ...actual,
    EditorDatabase: class extends actual.EditorDatabase {
      constructor() {
        super();
        databases.created++;
      }
    },
  };
});

const { createDefaultServices } = await import('../src/ui/default-services.js');
const { createAssetLibrary } = await import('../src/ui/assets/asset-library.svelte.js');
const { EditorDatabase } = await import('../src/persistence/database.js');

const provider = (connectionId: string, displayName: string) =>
  ({ connectionId, kind: 'test', displayName }) as ExternalResourceProvider;

beforeEach(() => {
  databases.created = 0;
});

describe('createDefaultServices', () => {
  it('keeps the host library and builds no library of its own', () => {
    const library = createAssetLibrary(new EditorDatabase());
    databases.created = 0;
    const defaults = createDefaultServices({ library, resourceProvider: () => undefined });
    expect(defaults.assets.library).toBe(library);
    expect(databases.created).toBe(0);
  });

  it('builds a library in a database of its own without a host library', () => {
    const defaults = createDefaultServices({ resourceProvider: () => undefined });
    expect(defaults.assets.library.savedResources).toEqual([]);
    expect(databases.created).toBe(1);
  });

  it('builds the sources the first time they are read, once', () => {
    const defaults = createDefaultServices({ resourceProvider: () => undefined });
    expect(databases.created).toBe(1);
    const sources = defaults.assets.sources;
    expect(databases.created).toBe(2);
    expect(defaults.assets.sources).toBe(sources);
    expect(databases.created).toBe(2);
  });

  it('offers This browser alone without a connection', () => {
    const { sources } = createDefaultServices({ resourceProvider: () => undefined }).assets;
    expect(sources.sources().map((source) => [source.id, source.label])).toEqual([['browser', 'This browser']]);
  });

  it('follows the connection: This browser and one source for the current provider', () => {
    let current: ExternalResourceProvider | undefined = provider('one', 'First');
    const { sources } = createDefaultServices({ resourceProvider: () => current }).assets;
    const [browser, first] = sources.sources();
    expect(browser.id).toBe('browser');
    expect([first.label, first.account]).toEqual(['First', 'one']);
    expect(sources.sources()[1]).toBe(first);

    current = provider('two', 'Second');
    const [again, second] = sources.sources();
    expect(again).toBe(browser);
    expect([second.label, second.account]).toEqual(['Second', 'two']);

    current = undefined;
    expect(sources.sources()).toEqual([browser]);
  });
});
