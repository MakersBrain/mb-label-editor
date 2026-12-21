// SPDX-License-Identifier: AGPL-3.0-or-later
import { vi } from 'vitest';
import type { StudioApp } from '../../../../apps/pwa/src/app/create-app.svelte.js';
import { createIntegrationHost, type IntegrationHostConfig } from '../../../../apps/pwa/src/app/integrations.svelte.js';
import type { StudioRoutes } from '../../../../apps/pwa/src/app/routes.svelte.js';
import {
  createEditorStore,
  defaultDocument,
  type EditorPreferences,
  type PrinterDefinition,
  type PrintProgress,
  type PrintRoute,
} from '../../src/index.js';
import { effectScope, reactiveValue } from './runes.svelte.js';

export function memoryStorage(entries: Record<string, string> = {}): Storage {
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

export const printers = [
  { id: 'm110', displayName: 'M110' },
  { id: 'm200', displayName: 'M200' },
] as PrinterDefinition[];

/** A print route that only has an id and a label. */
export const fakeRoute = (id: string) => ({ id, label: id.toUpperCase() }) as PrintRoute;

/**
 * The integration host as `App.svelte` builds it, over a stand-in for the app: its state is reactive like the app's,
 * `studio` holds the services the test gives, and the routes are created after the host, as in the app.
 */
export function hostFixture(studio: Partial<StudioApp> = {}, options: Partial<IntegrationHostConfig> = {}) {
  const state = reactiveValue({
    status: 'Ready',
    dialog: '',
    printerId: '',
    outputError: '',
    saveState: 'Saved',
    progress: undefined as PrintProgress | undefined,
  });
  const editor = createEditorStore(defaultDocument());
  const remembered: string[] = [];
  const closed = vi.fn();
  const preferences = { read: vi.fn(() => ({ theme: 'dark' }) as EditorPreferences), restore: vi.fn(async () => {}) };
  const app = {
    database: {},
    session: {
      get saveState() {
        return state.saveState;
      },
      ready: true,
    },
    drive: undefined,
    driveService: undefined,
    driveSettings: undefined,
    ...studio,
  } as unknown as StudioApp;
  let routes: StudioRoutes | undefined;
  const config: IntegrationHostConfig = {
    studio: app,
    routes: () => {
      if (!routes) throw new Error('The routes do not exist yet.');
      return routes;
    },
    editor: () => editor,
    status: (value) => (state.status = value),
    printer: () => printers.find((item) => item.id === state.printerId),
    usePrinter: (id) => (state.printerId = id),
    progress: (value) => (state.progress = value),
    dialog: {
      get: () => state.dialog,
      set: (name) => (state.dialog = name),
      close: () => {
        closed();
        state.dialog = '';
      },
    },
    outputError: () => state.outputError,
    rememberRoute: (id) => remembered.push(id),
    preferences,
    ...options,
  };
  const scope = effectScope(() => createIntegrationHost(config));
  return {
    host: scope.value,
    state,
    editor,
    studio: app,
    remembered,
    closed,
    preferences,
    /** Creates the routes, as `App.svelte` does once the integrations registered. */
    createRoutes(value: Partial<StudioRoutes> = {}) {
      routes = { leaveHome: vi.fn(), ...value } as unknown as StudioRoutes;
      return routes;
    },
    dispose: scope.dispose,
  };
}
