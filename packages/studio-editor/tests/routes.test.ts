// SPDX-License-Identifier: AGPL-3.0-or-later
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRoutes, viewKey, type RoutesConfig } from '../../../apps/pwa/src/app/routes.svelte.js';
import { createEditorStore, defaultDocument, type LabelDocument } from '../src/index.js';
import { effectScope, reactiveValue } from './helpers/runes.svelte.js';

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

/** Storage that refuses every call, as a browser with storage blocked does. */
const blockedStorage = {
  getItem: () => {
    throw new DOMException('blocked', 'SecurityError');
  },
  setItem: () => {
    throw new DOMException('blocked', 'SecurityError');
  },
} as unknown as Storage;

function savedDocument(title: string): LabelDocument {
  return { ...defaultDocument(), title };
}

/** Stands in for the page: the elements focus can move to, found by selector. */
function page() {
  const element = (visible = true) => ({ focus: vi.fn(), checkVisibility: () => visible });
  const elements = {
    review: element(),
    data: [element(false), element()],
    graphic: element(),
    template: element(),
  };
  const root = {
    querySelector: vi.fn((selector: string) =>
      selector === '[data-workspace="review"]'
        ? elements.review
        : selector === '.studio-home [data-home-return="graphic"]'
          ? elements.graphic
          : selector === '.studio-home [data-home-return="template"]'
            ? elements.template
            : null,
    ),
    querySelectorAll: vi.fn((selector: string) => (selector === '[data-workspace="data"]' ? elements.data : [])),
  };
  return { root: root as unknown as ParentNode, elements };
}

/** Drive's open resolves true once the file is open, and undefined when it is not. */
function fakeDrive(open: (launch: unknown) => Promise<true | undefined> = async () => true) {
  const state = reactiveValue({ busy: false });
  return {
    state,
    drive: {
      get busy() {
        return state.busy;
      },
      open: vi.fn((_file: unknown, launch: unknown) => open(launch)),
      disconnect: vi.fn(() => {
        state.busy = false;
      }),
    },
  };
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
});

function fixture(options: Partial<RoutesConfig> = {}) {
  const original = createEditorStore(defaultDocument());
  const status = reactiveValue({ value: 'Ready' });
  const documents = Array.from({ length: 8 }, (_, i) => savedDocument(`Saved ${i}`));
  const database = {
    listDocuments: vi.fn(async () => documents),
    saveRecent: vi.fn(async () => {}),
  };
  const storage = memoryStorage();
  const confirm = vi.fn(() => true);
  const { root, elements } = page();
  const config = {
    original,
    database,
    drive: undefined,
    status: { get: () => status.value, set: (value: string) => (status.value = value) },
    launch: undefined,
    storage,
    confirm,
    root,
    ...options,
  } as RoutesConfig;
  const scope = effectScope(() => createRoutes(config));
  flushSync();
  cleanups.push(scope.dispose);
  return {
    routes: scope.value,
    original,
    status,
    database,
    documents,
    storage: config.storage!,
    confirm,
    elements,
    dispose: scope.dispose,
  };
}

/** Lets promises settle, then runs the effects they scheduled. */
async function settle() {
  await new Promise((resolve) => setTimeout(resolve));
  flushSync();
}

describe('createRoutes', () => {
  describe('the view a page load starts on', () => {
    it('is Home on a first visit, which lists six designs saved in this browser', async () => {
      const { routes, storage, database, documents } = fixture();
      expect(routes.home).toBe(true);
      expect(storage.getItem(viewKey)).toBe('home');
      await settle();
      expect(database.listDocuments).toHaveBeenCalledTimes(1);
      expect(routes.recent).toEqual(documents.slice(0, 6));
      expect(routes).toMatchObject({ browsing: false, dataStarted: false, reviewing: '', homeAssets: false });
      expect(routes.workingCopy).toBeUndefined();
    });

    it('is the editor when the user left it there, and Recent stays empty', async () => {
      const { routes, storage, database } = fixture({ storage: memoryStorage({ [viewKey]: 'editor' }) });
      expect(routes.home).toBe(false);
      await settle();
      expect(storage.getItem(viewKey)).toBe('editor');
      expect(database.listDocuments).not.toHaveBeenCalled();
      expect(routes.recent).toEqual([]);
    });

    it('is Home for any other saved value', () => {
      const { routes } = fixture({ storage: memoryStorage({ [viewKey]: 'data' }) });
      expect(routes.home).toBe(true);
    });

    it('is Home when storage is blocked, and saving the view fails quietly', () => {
      const { routes } = fixture({ storage: blockedStorage });
      expect(routes.home).toBe(true);
      routes.leaveHome();
      expect(() => flushSync()).not.toThrow();
      expect(routes.home).toBe(false);
    });

    it('is the editor for a Drive launch, even when Home was saved, and saves the editor', () => {
      const storage = memoryStorage({ [viewKey]: 'home' });
      const { routes } = fixture({ storage, launch: { id: 'file' } });
      expect(routes.home).toBe(false);
      expect(routes.launch).toEqual({ id: 'file' });
      expect(storage.getItem(viewKey)).toBe('editor');
    });

    it('is the editor for an invalid Drive launch too', () => {
      const { routes } = fixture({ launch: 'invalid' });
      expect(routes.home).toBe(false);
      expect(routes.launch).toBe('invalid');
    });
  });

  describe('Home', () => {
    it('leaves for the editor and saves it, and New returns to Home and lists the designs again', async () => {
      const { routes, storage, database } = fixture();
      await settle();
      routes.leaveHome();
      flushSync();
      expect(routes.home).toBe(false);
      expect(routes.startTab).toBeUndefined();
      expect(storage.getItem(viewKey)).toBe('editor');
      routes.openHome();
      flushSync();
      expect(routes.home).toBe(true);
      expect(storage.getItem(viewKey)).toBe('home');
      await settle();
      expect(database.listDocuments).toHaveBeenCalledTimes(2);
    });

    it('lists no designs when the database cannot list them', async () => {
      const { routes, database } = fixture();
      await settle();
      expect(routes.recent).toHaveLength(6);
      database.listDocuments.mockRejectedValueOnce(new Error('closed'));
      routes.leaveHome();
      flushSync();
      routes.openHome();
      flushSync();
      await settle();
      expect(routes.recent).toEqual([]);
    });

    it('hands the editor a start tab, which it forgets once the editor has read it', async () => {
      const { routes } = fixture();
      routes.leaveHome('assets');
      expect(routes.startTab).toBe('assets');
      flushSync();
      expect(routes.startTab).toBe('assets');
      await settle();
      expect(routes.startTab).toBeUndefined();
    });

    it('forgets an earlier start tab when the editor is shown without one', async () => {
      const { routes } = fixture();
      routes.leaveHome('assets');
      routes.leaveHome();
      expect(routes.startTab).toBeUndefined();
      flushSync();
      await settle();
      expect(routes.startTab).toBeUndefined();
      expect(routes.home).toBe(false);
    });

    it('opens the asset chooser on a tab and returns focus to the button that opened it', async () => {
      const { routes, elements } = fixture();
      routes.openHomeAssets('template');
      expect(routes).toMatchObject({ homeAssets: true, homeAssetKind: 'template', home: true });
      // The chooser binds its tab; focus still returns to the button that opened it.
      routes.homeAssetKind = 'font';
      expect(routes.homeAssetKind).toBe('font');
      await routes.closeHomeAssets();
      expect(routes.homeAssets).toBe(false);
      expect(elements.template.focus).toHaveBeenCalledTimes(1);
      expect(elements.graphic.focus).not.toHaveBeenCalled();
      routes.openHomeAssets('graphic');
      await routes.closeHomeAssets();
      expect(elements.graphic.focus).toHaveBeenCalledTimes(1);
    });

    it('closes the chooser without moving focus when an inserted asset opens the editor', async () => {
      const { routes, elements } = fixture();
      routes.openHomeAssets('graphic');
      routes.dismissHomeAssets();
      routes.leaveHome();
      await settle();
      expect(routes).toMatchObject({ homeAssets: false, home: false });
      expect(elements.graphic.focus).not.toHaveBeenCalled();
    });

    it('opens a recent design in the original store and records it as opened', async () => {
      const { routes, original, status, database } = fixture();
      const document = savedDocument('Shelf label');
      await routes.openRecent(document);
      expect(routes.home).toBe(false);
      expect(routes.editor).toBe(original);
      expect(original.document).toEqual(document);
      expect(status.value).toBe('Opened Shelf label from this browser.');
      expect(database.saveRecent).toHaveBeenCalledWith({
        id: document.id,
        kind: 'document',
        openedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
      });
    });

    it('reports the opened design before recording it finishes', async () => {
      const { routes, original, status, database } = fixture();
      let recorded!: () => void;
      database.saveRecent.mockReturnValueOnce(new Promise<void>((resolve) => (recorded = resolve)));
      const opening = routes.openRecent(savedDocument('Crate'));
      expect(database.saveRecent).toHaveBeenCalledTimes(1);
      expect(status.value).toBe('Opened Crate from this browser.');
      expect(routes.home).toBe(false);
      expect(original.document.title).toBe('Crate');
      recorded();
      await opening;
    });

    it('opens a recent design even when recording it fails', async () => {
      const { routes, database, original } = fixture();
      database.saveRecent.mockRejectedValueOnce(new Error('full'));
      await expect(routes.openRecent(savedDocument('Jar'))).resolves.toBeUndefined();
      expect(original.document.title).toBe('Jar');
    });
  });

  describe('Data', () => {
    it('opens over Design and returns to it, with focus on the visible Data switch', async () => {
      const { routes, elements } = fixture({ storage: memoryStorage({ [viewKey]: 'editor' }) });
      routes.chooseData();
      expect(routes).toMatchObject({ browsing: true, dataStarted: true, reviewing: '' });
      await routes.returnToDesign();
      // The Data page stays mounted, hidden, with its rows.
      expect(routes).toMatchObject({ browsing: false, dataStarted: true });
      expect(elements.data[0].focus).not.toHaveBeenCalled();
      expect(elements.data[1].focus).toHaveBeenCalledTimes(1);
    });

    it('closes Review when chosen from it', () => {
      const { routes } = fixture();
      routes.openReview('sheet');
      routes.chooseData();
      expect(routes).toMatchObject({ browsing: true, reviewing: '' });
    });

    it('chosen from Home keeps Home underneath, so Back to Design shows Home again', async () => {
      const { routes, storage } = fixture();
      routes.chooseData();
      flushSync();
      expect(routes.home).toBe(true);
      expect(storage.getItem(viewKey)).toBe('home');
      await routes.returnToDesign();
      expect(routes).toMatchObject({ home: true, browsing: false });
    });

    it('applied rows open a working copy in Design, also from Home, and leave the original as it was', async () => {
      const { routes, original, status, storage, elements } = fixture();
      original.setView({ gridSize: 7, zoomMode: 'manual' });
      const before = original.document;
      routes.chooseData();
      const draft = { document: savedDocument('With rows'), quantity: '' };
      routes.useData(draft);
      flushSync();
      const working = routes.workingCopy;
      expect(working).toBeDefined();
      expect(working).not.toBe(original);
      expect(routes.editor).toBe(working);
      expect(working?.document).toEqual(draft.document);
      expect(working?.view).toMatchObject({ gridSize: 7, zoomMode: 'fit' });
      expect(original.document).toBe(before);
      expect(routes).toMatchObject({ home: false, browsing: false, dataStarted: true, startTab: undefined });
      expect(storage.getItem(viewKey)).toBe('editor');
      expect(status.value).toBe('Editing a temporary copy. Your original label is still open.');
      await settle();
      expect(elements.data[1].focus).toHaveBeenCalledTimes(1);
    });

    it('applied again in a working copy replaces it and keeps its view', () => {
      const { routes } = fixture();
      routes.useData({ document: savedDocument('First'), quantity: '' });
      const first = routes.workingCopy!;
      first.setView({ gridSize: 3 });
      routes.chooseData();
      routes.useData({ document: savedDocument('Second'), quantity: '' });
      expect(routes.workingCopy).not.toBe(first);
      expect(routes.editor.document.title).toBe('Second');
      expect(routes.editor.view.gridSize).toBe(3);
    });

    it('ends the working copy only after the user confirms, and returns to the original', () => {
      const { routes, original, status, confirm } = fixture();
      routes.chooseData();
      routes.useData({ document: savedDocument('Rows'), quantity: '' });
      confirm.mockReturnValueOnce(false);
      routes.endData();
      expect(confirm).toHaveBeenCalledWith(
        'Close this working copy and return to the original label? Unsaved edits and records will be discarded.',
      );
      expect(routes.workingCopy).toBeDefined();
      expect(routes.dataStarted).toBe(true);
      expect(status.value).toBe('Editing a temporary copy. Your original label is still open.');
      routes.endData();
      expect(routes.workingCopy).toBeUndefined();
      expect(routes.editor).toBe(original);
      expect(routes).toMatchObject({ dataStarted: false, home: false, browsing: false });
      expect(status.value).toBe('Returned to the original label.');
    });

    it('asks with the browser dialog by default', () => {
      const ask = vi.fn(() => false);
      vi.stubGlobal('confirm', ask);
      try {
        const { routes } = fixture({ confirm: undefined });
        routes.useData({ document: savedDocument('Rows'), quantity: '' });
        routes.endData();
        expect(ask).toHaveBeenCalledTimes(1);
        expect(routes.workingCopy).toBeDefined();
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe('Review', () => {
    it('opens on a tab a menu asks for; without one, on the tab it shows now, or Print labels when closed', async () => {
      const { routes } = fixture();
      routes.openReview();
      expect(routes.reviewing).toBe('print');
      routes.openReview('laposte');
      expect(routes.reviewing).toBe('laposte');
      routes.openReview();
      expect(routes.reviewing).toBe('laposte');
      routes.openReview('export');
      expect(routes.reviewing).toBe('export');
      await routes.leaveReview();
      routes.openReview();
      expect(routes.reviewing).toBe('print');
    });

    it('returns to Design with focus on the Review switch', async () => {
      const { routes, elements } = fixture();
      routes.openReview('sheet');
      await routes.leaveReview();
      expect(routes.reviewing).toBe('');
      expect(elements.review.focus).toHaveBeenCalledTimes(1);
      routes.openReview();
      expect(routes.reviewing).toBe('print');
    });

    it('works without a page to focus', async () => {
      const { routes } = fixture({ root: undefined });
      routes.openReview();
      await expect(routes.leaveReview()).resolves.toBeUndefined();
      routes.chooseData();
      await expect(routes.returnToDesign()).resolves.toBeUndefined();
      routes.openHomeAssets('graphic');
      await expect(routes.closeHomeAssets()).resolves.toBeUndefined();
    });
  });

  describe('Drive launch', () => {
    const launch = { id: 'label', resourceKey: 'rk' };

    it('opens the launched file and closes the dialog', async () => {
      const { drive } = fakeDrive();
      const { routes } = fixture({ drive, launch });
      await routes.openDriveLaunch();
      expect(drive.open).toHaveBeenCalledWith(undefined, launch);
      expect(routes.launch).toBeUndefined();
      expect(routes.launchError).toBe('');
    });

    it('keeps the dialog and shows the status when the file does not open, and clears it on a retry', async () => {
      let result = false;
      const { drive } = fakeDrive(async () => (result ? true : undefined));
      const { routes, status } = fixture({ drive, launch });
      status.value = 'Choose a .mbs.json file in Drive.';
      await routes.openDriveLaunch();
      expect(routes.launch).toEqual(launch);
      expect(routes.launchError).toBe('Choose a .mbs.json file in Drive.');
      result = true;
      const retry = routes.openDriveLaunch();
      expect(routes.launchError).toBe('');
      await retry;
      expect(routes.launch).toBeUndefined();
    });

    it('does nothing without Drive, for an invalid launch, after the dialog closed or while Drive is busy', async () => {
      const { routes: withoutDrive } = fixture({ launch });
      await withoutDrive.openDriveLaunch();
      expect(withoutDrive.launch).toEqual(launch);

      const { drive, state } = fakeDrive();
      const { routes: invalid } = fixture({ drive, launch: 'invalid' });
      await invalid.openDriveLaunch();
      const { routes: none } = fixture({ drive, launch: undefined });
      await none.openDriveLaunch();
      state.busy = true;
      const { routes: busy } = fixture({ drive, launch });
      await busy.openDriveLaunch();
      expect(drive.open).not.toHaveBeenCalled();
      expect(busy.launch).toEqual(launch);
    });

    it('cancelling closes the dialog and stops a launch that is opening, without an error', async () => {
      let finish!: (opened: true | undefined) => void;
      const { drive, state } = fakeDrive(() => new Promise<true | undefined>((resolve) => (finish = resolve)));
      const { routes } = fixture({ drive, launch });
      const opening = routes.openDriveLaunch();
      state.busy = true;
      routes.cancelDriveLaunch();
      expect(drive.disconnect).toHaveBeenCalledTimes(1);
      expect(routes.launch).toBeUndefined();
      finish(undefined);
      await opening;
      expect(routes.launchError).toBe('');
    });

    it('cancelling before opening leaves Drive connected', () => {
      const { drive } = fakeDrive();
      const { routes } = fixture({ drive, launch: 'invalid' });
      routes.cancelDriveLaunch();
      expect(drive.disconnect).not.toHaveBeenCalled();
      expect(routes.launch).toBeUndefined();
      expect(routes.home).toBe(false);
    });
  });

  it('stops saving the view and listing designs once its component is gone', async () => {
    const { routes, storage, database, dispose } = fixture();
    await settle();
    dispose();
    routes.leaveHome();
    flushSync();
    expect(storage.getItem(viewKey)).toBe('home');
    routes.openHome();
    flushSync();
    await settle();
    expect(database.listDocuments).toHaveBeenCalledTimes(1);
  });
});
