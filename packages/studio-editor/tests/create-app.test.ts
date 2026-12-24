// SPDX-License-Identifier: AGPL-3.0-or-later
/// <reference types="vite/client" />
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoogleDriveService } from '../../../apps/pwa/src/integrations/google-drive/index.js';
import {
  createEditorStore,
  defaultDocument,
  EditorDatabase,
  type EditorPreferences,
  type PrinterDefinition,
} from '../src/index.js';
import { effectScope, reactiveValue } from './helpers/runes.svelte.js';

declare global {
  /** Declared for the PWA in apps/pwa/src/vite-env.d.ts, which this package's type check does not load. */
  interface Window {
    __mbPerf?: {
      render: number;
      measure: number;
      materialize: number;
      page: string[];
      worker: string[];
      workerJson: number[];
      posted: number[];
      received: number[];
      workers: number;
      crashOn?: string;
      trapNext(name: string): void;
      reset(): void;
    };
  }
}

/** The WebAssembly SDK and Google Drive need a browser: the tests give stand-ins. */
const fakes = vi.hoisted(() => ({
  loadSdk: vi.fn(),
  drive: undefined as unknown,
  /** What the app gives the engine's retainer (story E2-47): each open document's source, and each change. */
  open: vi.fn(),
  changed: vi.fn(),
  replacing: vi.fn(),
  /** What the app gives the Drive asset source, once it builds one. */
  driveAssets: undefined as { open(file: File): Promise<unknown> } | undefined,
  sources: [] as (() => { session: unknown; document: unknown } | undefined)[],
}));
vi.mock('../../../apps/pwa/src/app/printer-sdk.js', () => ({
  loadPrinterSdk: fakes.loadSdk,
  openEngineDocument: fakes.open,
  engineDocumentsChanged: fakes.changed,
  replacingEngineDocument: fakes.replacing,
}));
vi.mock('../../../apps/pwa/src/integrations/google-drive/index.js', async (original) => ({
  ...(await original<typeof import('../../../apps/pwa/src/integrations/google-drive/index.js')>()),
  configuredDrive: () => fakes.drive,
}));

vi.mock('../../../apps/pwa/src/integrations/google-drive/asset-source.js', async (original) => {
  const module = await original<typeof import('../../../apps/pwa/src/integrations/google-drive/asset-source.js')>();
  return {
    ...module,
    createDriveAssetSource: (options: Parameters<typeof module.createDriveAssetSource>[0]) => {
      fakes.driveAssets = options;
      return module.createDriveAssetSource(options);
    },
  };
});

const { createApp } = await import('../../../apps/pwa/src/app/create-app.svelte.js');
type AppConfig = import('../../../apps/pwa/src/app/create-app.svelte.js').AppConfig;

const printer = { id: 'p12', displayName: 'P12' } as PrinterDefinition;
const sdk = { printerDefinitions: vi.fn(async () => [printer]) };
const preferences: EditorPreferences = {
  gridSize: 2,
  showGrid: false,
  showRulers: true,
  snapping: false,
  theme: 'dark',
  defaultRoute: 'local-api',
};

function memoryStorage(entries: Record<string, string> = {}): Storage {
  const values = new Map(Object.entries(entries));
  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => void values.delete(key),
    setItem: (key, value) => void values.set(key, String(value)),
  };
}

const cleanups: Array<() => void> = [];
beforeEach(() => {
  // Every test starts with an empty browser database.
  globalThis.indexedDB = new IDBFactory();
  fakes.loadSdk.mockReset().mockResolvedValue(sdk);
  fakes.drive = undefined;
  fakes.driveAssets = undefined;
  fakes.sources = [];
  fakes.changed.mockReset();
  fakes.replacing.mockReset();
  fakes.open.mockReset().mockImplementation((source: (typeof fakes.sources)[number]) => {
    fakes.sources.push(source);
    return () => fakes.sources.splice(fakes.sources.indexOf(source), 1);
  });
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function fixture(storage = memoryStorage()) {
  const editor = createEditorStore(defaultDocument());
  const state = reactiveValue({ status: 'Ready', online: true, printerId: '', gridSize: 1 });
  const statuses: string[] = [];
  const host = {
    onStorageSettings: vi.fn(),
    get persistData() {
      return state.online;
    },
  };
  const config = {
    editor,
    status: {
      get: () => state.status,
      set: (value: string) => {
        statuses.push(value);
        state.status = value;
      },
    },
    prepare: vi.fn(async (document) => ({ document })),
    online: () => state.online,
    printerId: () => state.printerId,
    onPrinter: vi.fn(),
    host,
    preferences: {
      read: () => ({ ...preferences, gridSize: state.gridSize }),
      apply: vi.fn((_value: EditorPreferences) => {}),
      view: () => [state.gridSize],
    },
    storage,
  } satisfies AppConfig;
  const scope = effectScope(() => createApp(config));
  flushSync();
  cleanups.push(() => {
    scope.value.dispose();
    scope.dispose();
  });
  return { app: scope.value, config, state, statuses, editor, host, dispose: scope.dispose };
}

describe('createApp', () => {
  it('gives the editor its services through getters and the host group as given', async () => {
    const { app, config, state, host } = fixture();
    const { printing, assets } = app.services;
    for (const [group, name] of [
      [printing, 'sdk'],
      [printing, 'materializer'],
      [printing, 'printers'],
      [printing, 'printerId'],
      [assets, 'resourceProvider'],
      [assets, 'sources'],
      [assets, 'revision'],
    ] as const)
      expect(Object.getOwnPropertyDescriptor(group, name)?.get, name).toBeTypeOf('function');
    expect(app.services.host).toBe(host);
    expect(assets.library).toBe(app.assetLibrary);
    expect(assets.sources).toBe(app.assetSources);
    // The database comes from the /persistence entry point: one module, the same class as the root entry's.
    expect(app.database).toBeInstanceOf(EditorDatabase);

    state.printerId = 'p12';
    expect(printing.printerId).toBe('p12');
    printing.onPrinter('m110');
    expect(config.onPrinter).toHaveBeenCalledWith('m110');

    expect(printing.sdk).toBeUndefined();
    expect(printing.printers).toEqual([]);
    await expect(app.ensureSdk()).resolves.toBe(sdk);
    await app.ensureSdk();
    expect(fakes.loadSdk).toHaveBeenCalledOnce();
    expect(printing.sdk).toBe(sdk);
    expect(printing.materializer).toBe(sdk);
    expect(printing.printers).toEqual([printer]);
    expect(app.printers).toEqual([printer]);
  });

  it('reports the SDK loading on the status line only while nothing else is shown', async () => {
    const quiet = fixture();
    await quiet.app.ensureSdk();
    expect(quiet.statuses).toEqual(['Loading printer SDK…', 'Ready']);

    const busy = fixture();
    busy.state.status = 'Opened label';
    await busy.app.ensureSdk();
    expect(busy.statuses).toEqual([]);
    expect(busy.state.status).toBe('Opened label');

    const failing = fixture();
    fakes.loadSdk.mockRejectedValueOnce(new Error('no WebAssembly'));
    await failing.app.start();
    await vi.waitFor(() => expect(failing.state.status).toBe('no WebAssembly'));
  });

  it('starts with the preferences, then the autosave, then the SDK', async () => {
    const stored = new EditorDatabase();
    await stored.savePreferences(preferences);
    const recovered = defaultDocument();
    recovered.title = 'Recovered';
    await stored.autosave(recovered);

    const { app, config, editor, statuses } = fixture();
    const titles: string[] = [];
    config.preferences.apply.mockImplementation(() => void titles.push(editor.document.title));
    fakes.loadSdk.mockImplementation(async () => {
      titles.push(editor.document.title);
      return sdk;
    });
    expect(app.session.ready).toBe(false);
    await app.start();
    expect(config.preferences.apply).toHaveBeenCalledWith(preferences);
    expect(editor.document.title).toBe('Recovered');
    expect(app.session.ready).toBe(true);
    expect(statuses.some((value) => value.startsWith('Recovered autosave from'))).toBe(true);
    await vi.waitFor(() => expect(app.sdk).toBe(sdk));
    expect(titles).toEqual(['Untitled label', 'Recovered']);
  });

  it("gives the engine the original's and the working copy's documents, and reports each change (E2-47)", async () => {
    const { app, editor } = fixture();
    expect(fakes.sources).toHaveLength(0);
    await app.start();
    expect(fakes.sources).toHaveLength(2);
    const [original, copy] = fakes.sources;
    expect(original()).toEqual({ session: editor.documentSession, document: editor.document });
    expect(copy()).toBeUndefined();
    fakes.changed.mockClear();
    editor.replace(defaultDocument());
    flushSync();
    expect(original()?.session).toBe(editor.documentSession);
    expect(fakes.changed).toHaveBeenCalled();
    app.dispose();
    expect(fakes.sources).toHaveLength(0);
  });

  it('stops the engine keeping the open document once a file is chosen, and ends that once the open ends', async () => {
    const { app } = fixture();
    await app.start();
    const order: string[] = [];
    fakes.replacing.mockImplementation((source: (typeof fakes.sources)[number]) => {
      order.push(`replacing ${source === fakes.sources[0] ? 'original' : 'other'}`);
      return () => order.push('ended');
    });
    const open = vi.spyOn(app.files, 'open').mockImplementation(async (_file, beforeCheck) => {
      order.push('picked');
      beforeCheck?.();
      order.push('read');
      throw new Error('Document validation failed: bad');
    });
    expect(await app.session.open()).toBe(false);
    expect(order).toEqual(['picked', 'replacing original', 'read', 'ended']);
    // A cancelled picker sends no list.
    order.length = 0;
    fakes.replacing.mockClear();
    open.mockRejectedValue(new DOMException('The user aborted a request.', 'AbortError'));
    expect(await app.session.open()).toBe(false);
    expect(fakes.replacing).not.toHaveBeenCalled();
    expect(order).toEqual([]);
  });

  it('stores the preferences when the view changes after start, and not after dispose', async () => {
    const started = fixture();
    await started.app.start();
    flushSync();
    const save = vi.spyOn(started.app.database, 'savePreferences');
    started.state.gridSize = 5;
    flushSync();
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith({ ...preferences, gridSize: 5 }), { timeout: 2000 });

    const disposed = fixture();
    await disposed.app.start();
    flushSync();
    const unsaved = vi.spyOn(disposed.app.database, 'savePreferences');
    disposed.state.gridSize = 6;
    flushSync();
    disposed.app.dispose();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(unsaved).not.toHaveBeenCalled();
  });

  it('stores no preferences after it is disposed while starting, as when App.svelte unmounts', async () => {
    const { app, state, dispose } = fixture();
    let restore!: (value: EditorPreferences) => void;
    vi.spyOn(app.database, 'getPreferences').mockReturnValue(new Promise((resolve) => (restore = resolve)));
    const save = vi.spyOn(app.database, 'savePreferences');
    const starting = app.start();
    // The component is destroyed before the stored preferences arrive: its effects end, then App.svelte disposes.
    // This holds without the `disposed` check in start() too: the effects ending is what prevents the save.
    dispose();
    app.dispose();
    restore(preferences);
    await starting;
    flushSync();
    state.gridSize = 7;
    flushSync();
    await new Promise((resolve) => setTimeout(resolve, 1200));
    expect(app.session.ready).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it('offers This browser and the external connections, and searches again when they change', () => {
    const { app, state } = fixture();
    expect(app.drive).toBeUndefined();
    expect(app.assetSources?.sources().map((source) => source.id)).toEqual(['browser', 'library']);
    expect(app.services.assets.revision).toBe(0);
    app.refreshExternalSources();
    expect(app.services.assets.revision).toBe(1);
    app.searchAssetsAgain();
    expect(app.services.assets.revision).toBe(2);
    state.online = false;
    flushSync();
    expect(app.services.assets.revision).toBe(3);

    expect(app.resourceProvider?.connectionId).toBe('default-asset-catalog');
    const selected = app.selectResourceConnection('default-asset-catalog');
    expect(selected?.connectionId).toBe('default-asset-catalog');
    expect(app.services.assets.resourceProvider).toBe(selected);
  });

  it('loads the stand-in asset sources in test mode when the switch is set', async () => {
    const { app } = fixture(memoryStorage({ 'mb-studio:test-asset-sources': '1' }));
    // The registry exists from the start, so Home's Assets button and Template card never see a build
    // without sources while the stand-ins load: they join it later and the chooser searches again.
    const registry = app.services.assets.sources;
    expect(registry).toBeDefined();
    expect(registry).toBe(app.assetSources);
    expect(registry?.sources()).toEqual([]);
    const revision = app.services.assets.revision;
    await vi.waitFor(() => expect(registry?.sources().map((source) => source.label)).toContain('This browser'));
    expect(app.services.assets.sources).toBe(registry);
    expect(app.services.assets.revision).toBe(revision + 1);
  });

  it('builds the Drive session, its settings service and its disconnection from a configured Drive', () => {
    const settings = { connect: vi.fn() } as unknown as GoogleDriveService;
    const service = {
      settings: () => settings,
      connect: vi.fn(),
      disconnect: vi.fn(),
      pickFile: vi.fn(),
      inspectFile: vi.fn(),
      openSpreadsheet: vi.fn(),
      open: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    } satisfies GoogleDriveService;
    fakes.drive = service;
    const { app } = fixture();
    expect(app.driveService).toBe(service);
    expect(app.driveSettings).toBe(settings);
    expect(app.drive?.connected).toBe(false);
    app.dispose();
    expect(service.disconnect).toHaveBeenCalled();
  });

  it('stops the engine keeping the open document before a Drive template is read, and ends that after', async () => {
    fakes.drive = {
      connect: vi.fn(),
      disconnect: vi.fn(),
      pickFile: vi.fn(),
      inspectFile: vi.fn(),
      openSpreadsheet: vi.fn(),
      open: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      storage: { project: 'test' } as GoogleDriveService['storage'],
    } satisfies GoogleDriveService;
    const { app } = fixture();
    await app.start();
    expect(fakes.driveAssets).toBeDefined();
    const order: string[] = [];
    fakes.replacing.mockImplementation((source: (typeof fakes.sources)[number]) => {
      order.push(`replacing ${source === fakes.sources[0] ? 'original' : 'other'}`);
      return () => order.push('ended');
    });
    const template = defaultDocument();
    vi.spyOn(app.files, 'open').mockImplementation(async () => {
      order.push('read');
      return { document: template };
    });
    expect(await fakes.driveAssets!.open(new File(['{}'], 'template.mbs.json'))).toBe(template);
    expect(order).toEqual(['replacing original', 'read', 'ended']);
    // A file that fails its check ends it too.
    order.length = 0;
    vi.mocked(app.files.open).mockRejectedValueOnce(new Error('Invalid Studio document.'));
    await expect(fakes.driveAssets!.open(new File(['{'], 'broken.mbs.json'))).rejects.toThrow();
    expect(order).toEqual(['replacing original', 'ended']);
    app.dispose();
  });
});
